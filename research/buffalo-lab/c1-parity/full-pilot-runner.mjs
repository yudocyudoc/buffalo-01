import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {POLICY,sha} from './semantic-live-plan.mjs';
import {verifyFullPilotLedger,assertAliasLivePayload} from './full-pilot-plan.mjs';
import {SavedRunRequestError,savedRunClient,verifyFullTrace} from './full-saved-runs.mjs';
import {FACT_CLIENT_TOOLS,FACT_CLIENT_TOOLS_V2,FACT_CLIENT_TOOLS_LAB,createStructuredReview} from './full-calculated-facts.mjs';
import {SAVED_RUN_SELDON_TOOLS} from '../../../infra/full-runtime/gateway.mjs';

// Derive the accounting from durable broker rows and observed WS events, not
// from the fixture schedule. A transport receipt is not proof of provider billing.
export function summarizeFullExecution(ledger,sessions,snapshot){
 const count=(rows,predicate)=>rows.filter(predicate).length;
 const byStatus=rows=>Object.fromEntries([...new Set(rows.map(r=>r.status))].sort().map(status=>[status,count(rows,r=>r.status===status)]));
 const cases=ledger.rows.map(row=>{
  const observed=sessions.find(s=>s.slot===row.id);
  const attempts=snapshot.attempts.filter(a=>a.slot===row.id);
  const ids=new Set(attempts.map(a=>a.id));
  const transports=snapshot.transport_receipts.filter(r=>ids.has(r.attempt_id));
  const events=observed?.events??[],requests=observed?.requests??[];
  const planner=attempts.filter(a=>a.kind==='planner'),engine=attempts.filter(a=>a.kind==='engine');
  const requested=planner.filter(a=>a.status==='RETURNED').reduce((n,a)=>n+(JSON.parse(a.response).choices[0].message.tool_calls?.length??0),0);
  const seal=snapshot.session_seals.find(s=>s.slot===row.id);
  return {caseId:row.caseId,slot:row.id,status:observed?.status??'NOT_EXECUTED',
   slot_status:snapshot.slots.find(s=>s.id===row.id)?.status??null,
   terminal_reason:observed?.status==='VERIFIED'?'PLANNER_STOP_AND_DURABLE_SEAL':observed?.error??seal?.reason??null,
   max_calls:row.max_calls,reservations:attempts.length,planner_reservations:planner.length,engine_reservations:engine.length,
   attempt_statuses:byStatus(attempts),transport_receipts:transports.length,transport_statuses:byStatus(transports),
   gateway_receipts:observed?.gateway_receipts.length??0,reconciled_attempts:count(snapshot.reconciled_attempts,r=>ids.has(r.attempt_id)),
   tools_requested_in_accepted_turns:requested,tools_completed:events.length,tool_errors:count(events,e=>e.isError===true),
   client_requests:requests.length,client_errors:count(requests,r=>r.is_error===true),
   fact_requests:count(requests,r=>r.request?.toolName==='get_saved_comparison_facts'),fact_request_rejections:count(requests,r=>r.fact_outcome==='REQUEST_REJECTED'),fact_partial_deliveries:count(requests,r=>r.fact_outcome==='PARTIAL'),fact_successful_responses:count(requests,r=>r.fact_outcome==='COMPLETE_REQUESTED_SCOPE'||r.fact_outcome==='PARTIAL'),fact_unclassified_requests:count(requests,r=>r.request?.toolName==='get_saved_comparison_facts'&&!r.fact_outcome),
   preflight_rejections:count(snapshot.preflight_rejections,r=>r.slot===row.id),
   reserved_nano_usd:attempts.reduce((n,a)=>n+a.reserved,0),
   charged_or_held_nano_usd:attempts.reduce((n,a)=>n+(a.charged??a.reserved),0)};
 });
 const keys=['reservations','planner_reservations','engine_reservations','transport_receipts','gateway_receipts','reconciled_attempts','tools_requested_in_accepted_turns','tools_completed','tool_errors','client_requests','client_errors','fact_requests','fact_request_rejections','fact_partial_deliveries','fact_successful_responses','fact_unclassified_requests','preflight_rejections','reserved_nano_usd','charged_or_held_nano_usd'];
 return {contract:'BUFFALO_FULL_EXECUTION_ACCOUNTING_V1',basis:'BROKER_RESERVATIONS_AND_OBSERVED_WS_EVENTS',
  billing_basis:'PUBLISHED_RATE_ESTIMATE_NOT_INVOICE',
  live_provider_calls:snapshot.quote_broker.live_transport==='LIVE'?null:0,
  live_provider_calls_basis:snapshot.quote_broker.live_transport==='LIVE'?'EXACT_PROVIDER_EXECUTION_COUNT_NOT_ESTABLISHED_BY_LOCAL_RELAY':'CONTROLLED_FIXTURE_ONLY',
  totals:Object.fromEntries(keys.map(k=>[k,cases.reduce((n,c)=>n+c[k],0)])),cases};
}

export async function runFullPilot({broker,ledger,cases,request,key,bindProvider,session,out,structuredFacts=false,comparisonArm=null,analysisLab=false}){
 const rows=verifyFullPilotLedger(ledger);
 const fresh=broker.snapshot();
 assert.equal(fresh.attempts.length,0,'HOST_FRESH_BROKER_REQUIRED');
 assert.equal(fresh.quote_broker.permit.payload.plan_sha256,ledger.plan_sha256,'HOST_PERMIT_PLAN');
 const live=fresh.quote_broker.live_transport==='LIVE';
 assert(!analysisLab||(!live&&structuredFacts&&!comparisonArm),'ANALYSIS_LAB_OFFLINE_ONLY');
 const auditOnly=!!ledger.comparison_arm;
 assert(!structuredFacts||!live||auditOnly,'FULL_FACTS_CONTROLLED_ONLY');
 assert(comparisonArm===null||structuredFacts&&['full','direct'].includes(comparisonArm)&&(!live||auditOnly),'SELDON_COMPARATOR_CONTROLLED_ONLY');
 if(auditOnly)assert(structuredFacts&&comparisonArm===ledger.comparison_arm,'SIGNED_COMPARISON_ARM_MISMATCH');
 if(live)assertAliasLivePayload(fresh.quote_broker.permit.payload);
 const report={contract:'BUFFALO_SD_AI_FULL_HOST_V1',status:'PENDING',origin:live?'live_provider_unverified':'controlled_fixture',
  semantic_accuracy:'not_measured',live_provider_calls:live?null:0,sessions:[],...(analysisLab?{analysis_lab:true}:{}),...(comparisonArm?{comparison_arm:comparisonArm}:{})};
 const save=()=>{
  report.ledger=broker.snapshot();
  report.accounting=summarizeFullExecution(ledger,report.sessions,report.ledger);
  writeFileSync(join(out,'bound-pilot-report.json'),JSON.stringify(report,null,2)+'\n');
 };
 const deny=()=>{throw Error('UNBOUND_FULL_PILOT');};
 bindProvider(deny);save();
 let offset=0;
 try{
  for(const row of rows){
   const prepared=cases[row.caseId];
   assert.equal(prepared.evidence_sha256,row.evidence_sha256,'FULL_PILOT_SOURCE');
   const model=prepared.selected[1].model,clientRequest=savedRunClient(prepared.selected,ledger.run_identity);
   const observed={slot:row.id,caseId:row.caseId,session:null,requests:[],events:[],gateway_receipts:[],status:'PENDING'};
   const attempts=()=>broker.snapshot().attempts.filter(a=>a.slot===row.id);
   const version=analysisLab?2:ledger.fact_contract_version??1;
   const declarations=analysisLab?FACT_CLIENT_TOOLS_LAB:version===2?FACT_CLIENT_TOOLS_V2:FACT_CLIENT_TOOLS;
   const factual=structuredFacts?createStructuredReview(prepared,{version,analysisLab}):null;
   if(factual)observed.structured_review=factual.history;
   const factTools=auditOnly?declarations.map(t=>t.name==='review_saved_comparison_claims'?{...t,description:t.description.replace('If accepted, finish with exactly approved_terminal; otherwise revise, request facts or declare limits. No unreviewed prose in this experimental structured output.','Optional diagnostic for selected structured claims. It does not certify completeness or constrain the final prose. Answer the original full question, distinguish facts from interpretations and state limitations.')}:t):declarations;
   report.sessions.push(observed);save();
   let task=null,busy=false;
   bindProvider((providerModel,wire)=>{
    assert.equal(providerModel,POLICY.model);assert(!busy&&observed.session,'FULL_BINDING_SESSION');busy=true;
    task=(async()=>{
     const kind=wire.response_format?'engine':'planner';
     if(comparisonArm&&kind==='planner'){
      const offered=(wire.tools??[]).map(t=>t.function.name);
      assert(SAVED_RUN_SELDON_TOOLS.every(n=>offered.includes(n)===(comparisonArm==='full')),'SELDON_ARM_TOOL_BOUNDARY');
     }
     if(comparisonArm==='direct'&&kind==='engine'){
      const last=attempts().filter(a=>a.kind==='planner').at(-1);
      assert(last&&JSON.parse(last.response).choices[0].message.tool_calls.every(t=>!SAVED_RUN_SELDON_TOOLS.includes(t.function.name)),'DIRECT_SELDON_DISPATCH_FORBIDDEN');
     }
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
     ...(ledger.run_identity?{capabilities:{context:{savedRunIdentity:ledger.run_identity},...(factual?{tools:factTools}:{})}}:{}),
     ...(factual?{clientToolNames:FACT_CLIENT_TOOLS.map(t=>t.name)}:{}),
     onSessionCreated(id){assert.equal(observed.session,null);observed.session=id;save();},
     onToolCompleted(event){observed.events.push(structuredClone(event));save();},
     clientReply(message,current){
      assert.deepEqual(current,model,'FULL_MODEL_CHANGED');
      const bindings=ledger.run_identity?[]:undefined;
      let reply;
      try{reply={result:factual&&message.type==='tool_call_request'?factual.handle(message,attempts(),observed.events):clientRequest(message,bindings),isError:false};}
      catch(error){
       if((auditOnly||analysisLab)&&message.type==='tool_call_request'&&error?.code==='ERR_ASSERTION'){
        reply={result:{status:'REVIEW_REQUIRED',error:'INVALID_FACT_OR_CLAIM_ARGUMENTS',instruction:'Correct the arguments or state the limitation.'},isError:false};
       }else{
       if(!(error instanceof SavedRunRequestError))throw error;
       reply={result:error.message,isError:true};
       }
      }
      observed.requests.push({request:structuredClone(message),response_sha256:sha(reply),is_error:reply.isError,
       ...(version===2&&message.toolName==='get_saved_comparison_facts'?{fact_outcome:reply.result?.coverage?.status??'REQUEST_REJECTED',...(reply.result?.error?{fact_error:reply.result.error}:{})}:{}),
       ...(ledger.run_identity?{run_bindings:bindings}:{})});save();
      return reply;
     },
     verify(current,tools){assert.deepEqual(current,model,'FULL_MODEL_CHANGED');verifyFullTrace(attempts(),tools);}
    }});
    bindProvider(deny);if(task)await task;
    const slotAttempts=attempts();
    if(factual){
     const text=JSON.parse(slotAttempts.at(-1).response).choices[0].message.content;
     try{observed.scientific_closure=factual.assertTerminal(text);}
     catch(error){if(!auditOnly||error?.code!=='ERR_ASSERTION')throw error;observed.scientific_closure={status:'AWAITING_POST_RUN_REVIEW',terminal_sha256:sha(text),complete_analysis_certified:false};}
     save();
    }
    for(const [index] of slotAttempts.entries()){
     const receipt=await request('/project/inference/'+(offset+index+1));assert.equal(receipt.status,200);
     observed.gateway_receipts.push(await receipt.json());save();
    }
    assert.equal((await request('/project/inference/'+(offset+slotAttempts.length+1))).status,404);
    broker.sealSession(row.id,observed.session,{result,requests:observed.requests,receipts:observed.gateway_receipts,events:observed.events});
    Object.assign(observed,{status:'VERIFIED',output:result.output,output_text:JSON.parse(slotAttempts.at(-1).response).choices[0].message.content,trace:result.tools});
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
