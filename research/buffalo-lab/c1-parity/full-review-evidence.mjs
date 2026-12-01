import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {toolResultToText} from '../../../agent/utilities/ToolResultFormatter.js';
import {verifyFullPilotLedger,fullPilotLedgerForHash} from './full-pilot-plan.mjs';
import {loadFullPilotInputs} from './pilot-permit-handoff.mjs';
import {TARGETS} from './semantic-packets.mjs';
import {sha} from './semantic-live-plan.mjs';
import {savedRunClient} from './full-saved-runs.mjs';

function parseJson(text){
 if(typeof text!=='string')return null;
 try{return JSON.parse(text);}catch{return null;}
}
const wire=a=>JSON.parse(a.request);
const reply=a=>JSON.parse(a.response).choices[0].message.content;
const evidenceKind=type=>type==='feedback_request'?'feedback':'series';
const hashText=text=>createHash('sha256').update(text).digest('hex');

function observedEvidence(session,attempts,client){
 const requests=session.requests.filter(({request})=>['feedback_request','get_variable_data'].includes(request.type));
 const received=[],failed=[];
 for(const entry of requests){
  const request=entry.request;
  const fact={request_id:request.requestId,kind:evidenceKind(request.type)};
  if(entry.is_error){failed.push({...fact,requested_ids:request.runIds,run_bindings:entry.run_bindings});continue;}
  const bindings=[];
  const payload=client(request,bindings);
  assert.equal(sha({result:payload,isError:false}),entry.response_sha256,'REVIEW_EVIDENCE_RESPONSE_HASH');
  if(entry.run_bindings!==undefined)assert.deepEqual(entry.run_bindings,bindings,'REVIEW_EVIDENCE_RUN_BINDINGS');
  if(fact.kind==='series'&&Object.values(payload).every(s=>Object.keys(s).length===1))continue;
  received.push({...fact,payload,run_ids:bindings.map(b=>b.native_run_id)});
 }
 const planner=attempts.filter(a=>a.kind==='planner');
 const readEvents=session.events.filter(e=>e.toolName==='read_file'&&e.isError===false);
 const merlin=[];
 for(const event of readEvents){
  const result=toolResultToText(event.result),data=parseJson(parseJson(result)?.content);
  if(data===null)continue;
  const subsequent=planner.find(a=>wire(a).messages.some(m=>m.role==='tool'&&m.tool_call_id===event.callId&&m.content===result));
  if(!subsequent)continue;
  for(const {payload,...fact} of received)if(isDeepStrictEqual(data,payload)){
   merlin.push({...fact,read_call_id:event.callId,attempt_id:subsequent.id});
  }
 }
 const engines=attempts.filter(a=>a.kind==='engine').map(attempt=>{
  const messages=wire(attempt).messages.map(m=>m.content).filter(s=>typeof s==='string');
  const delivered=[];
  for(const {payload,...fact} of received){
   const value=fact.kind==='feedback'?payload.feedbackContent:payload;
   const candidates=[JSON.stringify(value),JSON.stringify(value,null,2)];
   if(messages.some(message=>candidates.some(candidate=>message.includes(candidate))))delivered.push(fact);
  }
  return {attempt_id:attempt.id,delivered};
 });
 return {client_delivered:received.map(({payload,...fact})=>fact),client_failed:failed,merlin_delivered:merlin,engines};
}

// Create a post-run review packet. Evidence delivery is verified independently
// from manual claim and omission annotation. Coverage records exact matches.
export function prepareFullReview(report,ledger,cases){
 verifyFullPilotLedger(ledger);
 assert.equal(report.ledger.quote_broker.permit.payload.plan_sha256,ledger.plan_sha256,'REVIEW_PLAN_IDENTITY');
 return {contract:'BUFFALO_FULL_POST_RUN_REVIEW_V1',origin:report.origin,
  delivery_basis:'EXACT_ARCHIVED_PAYLOAD_MATCHES',
  annotation_status:report.origin==='controlled_fixture'?'CONTROLLED_OUTPUT_ONLY':'AWAITING_MANUAL_REVIEW',
  cases:ledger.rows.map(row=>{
   const prepared=cases[row.caseId];
   assert.equal(prepared.evidence_sha256,row.evidence_sha256,'REVIEW_SOURCE_IDENTITY');
   const session=report.sessions.find(s=>s.slot===row.id);
   const attempts=report.ledger.attempts.filter(a=>a.slot===row.id&&a.status==='RETURNED');
   for(const attempt of attempts){
    assert.equal(hashText(attempt.request),attempt.request_sha,'REVIEW_REQUEST_HASH');
    assert.equal(hashText(attempt.response),attempt.response_sha,'REVIEW_RESPONSE_HASH');
   }
   const outputs=[];
   function add(actor,attempt,text){
    outputs.push({id:attempt.id,actor,text,output_sha256:hashText(text)});
   }
   if(typeof session?.output_text==='string'){
    const last=attempts.at(-1);
    assert.equal(last?.kind,'planner','REVIEW_TERMINAL_PLANNER');
    assert.equal(reply(last),session.output_text,'REVIEW_TERMINAL_IDENTITY');
    add('Merlin',last,session.output_text);
   }
   for(const engine of attempts.filter(a=>a.kind==='engine')){
    const raw=reply(engine),parsed=parseJson(raw);
    add('nested_engine',engine,parsed?.response??parsed?.narrativeMarkdown??raw);
   }
   const evidence=session?observedEvidence(session,attempts,savedRunClient(prepared.selected,ledger.run_identity)):null;
   return {caseId:row.caseId,session_status:session?.status??'NOT_EXECUTED',evidence,
    review:{question:ledger.question,reference:prepared.reference,targets:[...TARGETS],outputs}};
  })};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 assert.equal(process.argv.length,5,'INPUT_DIR HOST_REPORT REVIEW_JSON');
 const report=JSON.parse(readFileSync(process.argv[3],'utf8'));
 const ledger=fullPilotLedgerForHash(report.ledger.quote_broker.permit.payload.plan_sha256);
 assert(ledger,'REVIEW_FULL_PLAN');
 const {cases}=await loadFullPilotInputs(process.argv[2],{aliases:!!ledger.run_identity});
 writeFileSync(process.argv[4],JSON.stringify(prepareFullReview(report,ledger,cases),null,2)+'\n',{flag:'wx'});
}
