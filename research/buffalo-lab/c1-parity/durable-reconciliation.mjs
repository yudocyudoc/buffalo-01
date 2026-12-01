import {verifyCaptureReceipt} from './semantic-packets.mjs';
import {verifyThreeWayReceipt} from './dispatch-history.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {marked} from 'marked';
import {POLICY} from './semantic-live-plan.mjs';
import {quotedReserve,quotedUsage,endpoint} from './commercial-contract.mjs';
import {verifyFullTerminal} from './full-saved-runs.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const parsed=a=>JSON.parse(a.response);
const actions=attempts=>attempts.filter(a=>a.kind==='planner').flatMap(a=>parsed(a).choices[0].message.tool_calls??[]);
export function verifyHostTrace(attempts,tools){
 assert(attempts.every(a=>a.status==='RETURNED'),'HOST_ATTEMPTS_NOT_RETURNED');
 const calls=actions(attempts);assert.equal(calls.length,3);assert.equal(new Set(calls.map(a=>a.id)).size,3);
 assert.deepEqual(calls.map(a=>a.function.name),['get_run_info','get_variable_data','discuss_model_across_runs']);
 assert.deepEqual(tools.map(t=>[t.event,t.callId,t.name]),calls.flatMap(a=>[['tool_call_notification',a.id,a.function.name],['tool_call_completed',a.id,a.function.name]]),'HOST_TRACE_IDENTITY');
 assert(tools.filter(t=>t.event==='tool_call_completed').every(t=>t.isError===false),'HOST_TOOL_ERROR');
}
export function verifyHostTerminal(attempts,result,sessionId,requests){
 assert.equal(result.session_id,sessionId);assert.equal(result.terminal_verified,true);
 verifyHostTrace(attempts,result.tools);
 const nested=attempts.filter(a=>a.kind==='engine'),flags=nested.map(a=>JSON.parse(parsed(a).choices[0].message.content).feedbackInformationRequired);
 assert(flags.length===1||flags.length===2);assert.equal(flags.length,flags[0]?2:1,'HOST_FEEDBACK_ROUTE');
 assert.deepEqual(attempts.map(a=>a.kind),['planner','planner','planner','engine',...(flags[0]?['engine']:[]),'planner']);
 assert.deepEqual(requests.map(r=>r.type),['get_run_info','get_variable_data',...(flags[0]?['feedback_request']:[])]);
 const final=parsed(attempts.at(-1)).choices[0].message.content;
 assert(typeof final==='string'&&final.trim());
 assert.equal(result.output,marked.parse(final,{async:false}),'HOST_TERMINAL_IDENTITY');
 return {flags,output:result.output,semantic_accuracy:'not_measured'};
}
export function reconcileHostTransport(snapshot,attempt){
 const r=snapshot.transport_receipts.find(x=>x.attempt_id===attempt.id);
 assert(r&&r.status==='OBSERVED'&&r.http_status===200,'HOST_TRANSPORT_RECEIPT');
 assert.equal(r.request_sha256,attempt.request_sha);assert.equal(hash(attempt.request),attempt.request_sha);
 assert.equal(r.body,JSON.stringify({...JSON.parse(attempt.request),model:POLICY.model}));
 assert.equal(r.body_sha256,hash(r.body));assert.equal(r.response,attempt.response);
 assert.equal(r.response_sha256,attempt.response_sha);assert.equal(hash(r.response),r.response_sha256);
 assert.equal(r.response_bytes,Buffer.byteLength(r.response));
 assert.equal(r.endpoint,endpoint(snapshot.quote_broker.permit.payload.account_id,snapshot.quote_broker.transport));
 assert.equal(attempt.reserved,quotedReserve(JSON.parse(attempt.request)));
 assert.equal(attempt.charged,quotedUsage(parsed(attempt).usage,JSON.parse(attempt.request),snapshot.quote_broker.transport));
 return {attempt_id:attempt.id,request_sha256:attempt.request_sha,rest_body_sha256:r.body_sha256,response_sha256:r.response_sha256};
}

export function verifyDurableSlot({snapshot,slot,attempts,evidence,sessionId,offset,previousInvocationIds,full=false}){
 assert(attempts.length&&attempts.every(a=>a.status==='RETURNED'),'RECONCILIATION_ATTEMPTS');
 const rows=attempts.map(a=>({attempt_id:a.id,...reconcileHostTransport(snapshot,a)}));
 if(sessionId===null){assert.equal(rows.length,1);assert.equal(attempts[0].kind,'engine');assert.equal(evidence,null,'DIRECT_EVIDENCE_UNEXPECTED');return {rows:rows.map(r=>({...r,gateway:null,basis:'DIRECT_NO_GATEWAY'})),terminal:null};}
 assert(evidence&&evidence.result&&Array.isArray(evidence.requests)&&Array.isArray(evidence.receipts)&&Array.isArray(evidence.events),'SESSION_EVIDENCE_REQUIRED');
 const terminal=full?verifyFullTerminal(attempts,evidence.result,sessionId):verifyHostTerminal(attempts,evidence.result,sessionId,evidence.requests);
 if(full){
  assert.deepEqual(evidence.result.tools.filter(t=>t.event==='tool_call_completed').map(t=>t.isError),evidence.events.map(e=>e.isError),'FULL_TOOL_OUTCOMES_CHANGED');
  assert.equal(JSON.parse(slot.result).text,parsed(attempts.at(-1)).choices[0].message.content,'FULL_SLOT_RESULT_CHANGED');
 }else{
  assert.equal(terminal.flags.at(-1),JSON.parse(slot.result).feedbackInformationRequired);
  assert.equal(evidence.events.length,3);
 }
 assert(evidence.events.every(e=>e.sessionId===sessionId));
 const last=snapshot.attempt_history.find(h=>h.attempt===attempts.at(-1).id);
 assert(last,'SESSION_HISTORY_MISSING');
 const history=JSON.parse(last.evidence);
 assert.deepEqual(evidence.events.map(e=>hash(JSON.stringify(e))),history.tool_event_sha256,'SESSION_EVENTS_CHANGED');
 if(full)assert.deepEqual(evidence.requests.map(r=>hash(JSON.stringify(r))),history.client_request_sha256,'FULL_CLIENT_REQUESTS_CHANGED');
 assert.equal(evidence.receipts.length,rows.length,'SESSION_RECEIPT_COUNT');
 const ids=new Set(previousInvocationIds);
 for(const [i,a] of attempts.entries()){
  const receipt=evidence.receipts[i],wire=JSON.parse(a.request),call={wire,wire_sha256:a.request_sha,response:parsed(a)};
  assert.equal(receipt.gateway_attempt_id,offset+i+1,'GATEWAY_ATTEMPT_IDENTITY');
  assert.equal(receipt.request_sha256,a.request_sha,'GATEWAY_REQUEST_HASH');
  assert.equal(receipt.response_sha256,hash(JSON.stringify(call.response)),'GATEWAY_RESPONSE_HASH');
  assert.equal(receipt.channel,a.kind==='engine'?'original-engine':'original-planner','GATEWAY_CHANNEL');
  verifyCaptureReceipt(receipt,call,{nested:a.kind==='engine',schema:wire.response_format?.json_schema});
  verifyThreeWayReceipt(a,call,receipt);
  if(a.kind==='engine'){assert(!ids.has(receipt.invocation_id),'GATEWAY_INVOCATION_REPLAY');ids.add(receipt.invocation_id);}
  rows[i]={...rows[i],gateway:receipt,basis:'GATEWAY_AND_TRANSPORT',gateway_receipt_sha256:hash(JSON.stringify(receipt))};
 }
 return {rows,terminal};
}
