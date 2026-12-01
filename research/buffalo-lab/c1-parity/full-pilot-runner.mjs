import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {POLICY,sha} from './semantic-live-plan.mjs';
import {verifyFullPilotLedger} from './full-pilot-plan.mjs';
import {SavedRunRequestError,savedRunClient,verifyFullTrace} from './full-saved-runs.mjs';

export async function runFullPilot({broker,ledger,cases,request,key,bindProvider,session,out}){
 const rows=verifyFullPilotLedger(ledger);
 const fresh=broker.snapshot();
 assert.equal(fresh.attempts.length,0,'HOST_FRESH_BROKER_REQUIRED');
 const live=fresh.quote_broker.live_transport==='LIVE';
 const report={contract:'BUFFALO_SD_AI_FULL_HOST_V1',status:'PENDING',origin:live?'live_provider_unverified':'controlled_fixture',
  semantic_accuracy:'not_measured',live_provider_calls:live?null:0,sessions:[]};
 const save=()=>{
  report.ledger=broker.snapshot();
  writeFileSync(join(out,'bound-pilot-report.json'),JSON.stringify(report,null,2)+'\n');
 };
 const deny=()=>{throw Error('UNBOUND_FULL_PILOT');};
 bindProvider(deny);save();
 let offset=0;
 try{
  for(const row of rows){
   const prepared=cases[row.caseId];
   assert.equal(prepared.evidence_sha256,row.evidence_sha256,'FULL_PILOT_SOURCE');
   const model=prepared.selected[1].model,clientRequest=savedRunClient(prepared.selected);
   const observed={slot:row.id,caseId:row.caseId,session:null,requests:[],events:[],gateway_receipts:[],status:'PENDING'};
   const attempts=()=>broker.snapshot().attempts.filter(a=>a.slot===row.id);
   report.sessions.push(observed);save();
   let task=null,busy=false;
   bindProvider((providerModel,wire)=>{
    assert.equal(providerModel,POLICY.model);assert(!busy&&observed.session,'FULL_BINDING_SESSION');busy=true;
    task=(async()=>{
     const kind=wire.response_format?'engine':'planner';
     if(kind==='planner'){
      const expected=attempts().filter(a=>a.kind==='planner').reduce((n,a)=>n+(JSON.parse(a.response).choices[0].message.tool_calls?.length??0),0);
      const until=Date.now()+2000;while(observed.events.length<expected&&Date.now()<until)await delay(5);
     }
     const history=structuredClone({sessionId:observed.session,events:observed.events,requests:observed.requests});
     const dispatch=await broker.dispatch({slotId:row.id,kind,wire,context:prepared},{history});
     save();return dispatch.response;
    })().finally(()=>{busy=false;});
    return task;
   });
   try{
    const result=await session({key,mode:'sfd',agent:'merlin',edit:true,model,deadline:Date.now()+180000,scenario:{
     message:ledger.question,readOnly:true,requireTerminal:true,
     onSessionCreated(id){assert.equal(observed.session,null);observed.session=id;save();},
     onToolCompleted(event){observed.events.push(structuredClone(event));save();},
     clientReply(message,current){
      assert.deepEqual(current,model,'FULL_MODEL_CHANGED');
      let reply;
      try{reply={result:clientRequest(message),isError:false};}
      catch(error){
       if(!(error instanceof SavedRunRequestError))throw error;
       reply={result:error.message,isError:true};
      }
      observed.requests.push({request:structuredClone(message),response_sha256:sha(reply),is_error:reply.isError});save();
      return reply;
     },
     verify(current,tools){assert.deepEqual(current,model,'FULL_MODEL_CHANGED');verifyFullTrace(attempts(),tools);}
    }});
    bindProvider(deny);if(task)await task;
    const slotAttempts=attempts();
    for(const [index] of slotAttempts.entries()){
     const receipt=await request('/project/inference/'+(offset+index+1));assert.equal(receipt.status,200);
     observed.gateway_receipts.push(await receipt.json());save();
    }
    assert.equal((await request('/project/inference/'+(offset+slotAttempts.length+1))).status,404);
    broker.sealSession(row.id,observed.session,{result,requests:observed.requests,receipts:observed.gateway_receipts,events:observed.events});
    Object.assign(observed,{status:'VERIFIED',output:result.output,trace:result.tools});
    offset+=slotAttempts.length;save();
   }catch(error){
    bindProvider(deny);if(task)await task.catch(()=>{});
    const pending=broker.snapshot().session_seals.find(s=>s.slot===row.id&&s.status==='PENDING');
    if(pending)broker.failSession(row.id,observed.session,'SESSION_VERIFICATION_FAILED');
    observed.status='FAILED';observed.error=String(error.message??error);save();throw error;
   }
  }
  const settled=broker.snapshot();
  assert.equal(settled.halted,null);
  assert.equal(settled.session_seals.filter(s=>s.status==='VERIFIED').length,rows.length);
  assert.equal(settled.slot_reconciliations.length,rows.length);
  assert.equal(settled.reconciled_attempts.length,offset);
  assert.equal(settled.transport_receipts.length,offset);
  report.status='PASS';save();return report;
 }catch(error){
  broker.haltPilot('HOST_RECONCILIATION_FAILED');report.status='FAIL';report.error=String(error.stack??error);save();throw error;
 }finally{bindProvider(deny);}
}
