// Provider-independent trusted host orchestration. No credentials or response
// fabrication here. A broker must already be admitted; the live factory is
// disabled. The original loopback runtime supplies session and binding hooks.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {marked} from 'marked';
import {POLICY,sha} from './semantic-live-plan.mjs';
import {prepareAcceptedCase,verifyCaptureReceipt} from './semantic-packets.mjs';
import {verifyThreeWayReceipt} from './dispatch-history.mjs';
import {quotedReserve,quotedUsage,endpoint} from './commercial-contract.mjs';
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
 assert.equal(r.endpoint,endpoint(snapshot.quote_broker.permit.payload.account_id));
 assert.equal(attempt.reserved,quotedReserve(JSON.parse(attempt.request)));
 assert.equal(attempt.charged,quotedUsage(parsed(attempt).usage,JSON.parse(attempt.request)));
 return {attempt_id:attempt.id,request_sha256:attempt.request_sha,rest_body_sha256:r.body_sha256,response_sha256:r.response_sha256};
}
export async function runBrokerPilot({broker,ledger,cases,families,request,key,bindProvider,session,out}){
 const initial=broker.snapshot();
 assert.equal(initial.attempts.length,0,'HOST_FRESH_BROKER_REQUIRED');
 assert(initial.quote_broker&&Array.isArray(initial.transport_receipts));
 const origin=initial.quote_broker.live_transport==='LIVE'?'live_provider_unverified':'controlled_fixture';
 const report={contract:'BUFFALO_BOUND_PILOT_HOST_V1',status:'PENDING',origin,semantic_accuracy:'not_measured',live_provider_calls:origin==='controlled_fixture'?0:null,sessions:[],direct:[]};
 const save=()=>{report.ledger=broker.snapshot();writeFileSync(join(out,'bound-pilot-report.json'),JSON.stringify(report,null,2)+'\n');};save();
 const deny=()=>{throw Error('UNBOUND_PILOT_HOST');};bindProvider(deny);
 let offset=0;
 try{
  for(const row of ledger.rows.filter(r=>r.phase==='pilot')){
   const c=cases[row.caseId],p=await prepareAcceptedCase(families,row.caseId);assert.equal(p.evidence_sha256,row.evidence_sha256);
   const context={caseId:p.caseId,evidence_sha256:p.evidence_sha256,question:p.question,ids:p.ids,names:p.names,manifest:p.manifest,behavior:p.behavior,feedbacks:p.feedbacks};
   if(row.arm!=='merlin_guided'){
    const r=await broker.dispatch({slotId:row.id,kind:'engine',wire:c.candidates[row.arm].wire,context});
    const snap=broker.snapshot(),a=snap.attempts.find(x=>x.id===r.attempt_id);assert.equal(a.status,'RETURNED');report.direct.push({slot:row.id,...reconcileHostTransport(snap,a)});save();continue;
   }
   const rec={slot:row.id,caseId:row.caseId,session:null,requests:[],events:[],status:'PENDING',gateway_receipts:[],links:[]};report.sessions.push(rec);save();
   const runInfo={runs:p.selected.map(s=>({id:s.id,name:'Simlin revision '+s.run.revision,variables:Object.keys(s.run.series).filter(k=>k!=='time')}))};
   let task=null,busy=false;
   const attempts=()=>broker.snapshot().attempts.filter(a=>a.slot===row.id);
   bindProvider((model,wire)=>{
    assert.equal(model,POLICY.model);assert(!busy,'HOST_BINDING_BUSY');busy=true;
    task=(async()=>{
     const kind=wire.response_format?'engine':'planner';
     if(kind==='planner'){
      const expected=attempts().filter(a=>a.kind==='planner').length;
      const until=Date.now()+2000;while(rec.events.length<expected&&Date.now()<until)await new Promise(r=>setTimeout(r,5));
     }
     const r=await broker.dispatch({slotId:row.id,kind,wire,context},{history:{runInfo,events:structuredClone(rec.events),sessionId:rec.session}});
     save();return r.response;
    })().finally(()=>{busy=false;});return task;
   });
   try{
    const result=await session({key,mode:'sfd',agent:'merlin',edit:true,deadline:Date.now()+180000,model:p.selected[1].model,scenario:{
     readOnly:true,requireTerminal:true,message:p.question,capabilities:{context:{c1Comparison:p.manifest}},
     onSessionCreated:id=>{assert.equal(rec.session,null);rec.session=id;save();},
     onToolCompleted:event=>{rec.events.push(structuredClone(event));save();},
     clientRequest(m,current){
      assert.deepEqual(current,p.selected[1].model);
      const expected=['get_run_info','get_variable_data','feedback_request'][rec.requests.length];assert.equal(m.type,expected,'HOST_CLIENT_REQUEST_ORDER');
      rec.requests.push(structuredClone(m));save();
      if(m.type==='get_run_info')return structuredClone(runInfo);
      assert.deepEqual(m.runIds,p.ids);
      if(m.type==='get_variable_data'){assert.deepEqual(m.variableNames,p.names);assert.equal(m.detailed,false);return structuredClone(p.behavior);}
      const nested=attempts().filter(a=>a.kind==='engine');assert.equal(nested.length,1);assert.equal(nested[0].status,'RETURNED');assert.equal(JSON.parse(parsed(nested[0]).choices[0].message.content).feedbackInformationRequired,true,'HOST_UNREQUESTED_FEEDBACK');
      return {runIds:p.ids,feedbackContent:structuredClone(p.feedbacks)};
     },
     verify(current,tools){assert.deepEqual(current,p.selected[1].model);verifyHostTrace(attempts(),tools);}
    }});
    bindProvider(deny);
    if(task)await task;
    const snap=broker.snapshot(),rows=attempts(),terminal=verifyHostTerminal(rows,result,rec.session,rec.requests);
    assert.equal(rec.events.length,3);assert.deepEqual(rec.events.map(e=>e.callId),actions(rows).map(a=>a.id));
    for(const [i,a] of rows.entries()){
     const res=await request('/project/inference/'+(offset+i+1));assert.equal(res.status,200);
     const receipt=await res.json(),wire=JSON.parse(a.request),call={wire,wire_sha256:a.request_sha,response:parsed(a)};
     verifyCaptureReceipt(receipt,call,{nested:a.kind==='engine',schema:wire.response_format?.json_schema});
     rec.gateway_receipts.push(receipt);rec.links.push({...verifyThreeWayReceipt(a,call,receipt),...reconcileHostTransport(snap,a)});save();
    }
    const engineIds=rec.gateway_receipts.filter(r=>r.channel==='original-engine').map(r=>r.invocation_id);assert.equal(new Set(engineIds).size,engineIds.length);
    assert.equal((await request('/project/inference/'+(offset+rows.length+1))).status,404);
    const slot=snap.slots.find(s=>s.id===row.id);assert.equal(slot.status,'RETURNED');assert.equal(JSON.parse(slot.result).feedbackInformationRequired,terminal.flags.at(-1));
    broker.sealSession(row.id,rec.session);Object.assign(rec,{status:'VERIFIED',terminal,trace:result.tools});offset+=rows.length;save();
   }catch(e){
    bindProvider(deny);if(task)await task.catch(()=>{});
    const pending=broker.snapshot().session_seals.find(s=>s.slot===row.id&&s.status==='PENDING');
    if(pending)broker.failSession(row.id,rec.session,'SESSION_VERIFICATION_FAILED');
    rec.status='FAILED';rec.error=String(e.message??e);save();throw e;
   }
  }
  const snap=broker.snapshot();assert.equal(snap.halted,null);assert.equal(snap.slots.filter(s=>s.status==='RETURNED').length,6);assert.equal(snap.slots.filter(s=>s.status==='HELD').length,12);assert.equal(snap.session_seals.filter(s=>s.status==='VERIFIED').length,2);assert.equal(snap.transport_receipts.length,snap.attempts.length);
  assert.equal(snap.attempts.length,offset+4);report.status='PASS';save();console.log('G1_BOUND_PILOT_HOST_PASS '+JSON.stringify({origin,attempts:snap.attempts.length,guided:offset,direct:4,seals:2,held:12,live_provider_calls:report.live_provider_calls}));return report;
 }catch(e){report.status='FAIL';report.error=String(e.stack??e);save();throw e;}finally{bindProvider(deny);}
}
