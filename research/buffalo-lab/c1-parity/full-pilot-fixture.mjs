// Controlled provider for offline rehearsal through the original application.
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {loadFullPilotInputs} from './pilot-permit-handoff.mjs';
import {QUOTE} from './commercial-contract.mjs';
import {POLICY,sha} from './semantic-live-plan.mjs';
import {LocalClaimRegistry,QuoteRehearsalBroker,permitBytes} from './quote-rehearsal-broker.mjs';
import {runFullPilot} from './full-pilot-runner.mjs';
import {prepareFullReview} from './full-review-evidence.mjs';
import {FACT_TOOL_NAMES} from './full-calculated-facts.mjs';
import {makeAnalysisLabResponder,summarizeAnalysisLab} from './full-analysis-lab.mjs';
import {makeSeldonComparisonResponder,summarizeComparisonArm} from './full-seldon-comparison.mjs';
import {FULL_ALIAS_ERROR,FULL_RUN_ALIASES} from '../../../agent/tools/builtin/fullSavedRunAliases.js';

export const ARCHIVED_INVALID_BASELINE_ID='5789f6bf-bc32-45c8-80be-f924b622f63a';
// Exact arguments of first failed comparative call in run 46774542754.
export const ARCHIVED_E_FIRST_INVALID_ARGS={"difficulty":"hard","parameters":{"problemStatement":"Compare baseline and intervention on the selected saved grid. What changed in the trajectories, structural cycles, activity, relative scores and dominant coalitions? State what cannot be inferred, especially across different normalization groups.","runIds":["baseline","intervention"]},"runName":"Intervention"};


export async function exerciseFullPilotFixture(input,out,host){
 const {ledger,templates,cases}=await loadFullPilotInputs(input,{recovery:true,comparisonArm:host.comparisonArm??null});
 const expectedHead='a'.repeat(40),expectedRunId='b'.repeat(32),accountId='c'.repeat(32);
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const now=Date.now(),payload={
  contract:'BUFFALO_COMMERCIAL_QUOTE_PERMIT_V1',mode:'QUOTE_REHEARSAL_ONLY',plan_sha256:ledger.plan_sha256,
  implementation_head:expectedHead,account_id:accountId,run_id:expectedRunId,model:POLICY.model,phase:ledger.phase,
  max_calls:ledger.provider_calls_max,budget_nano_usd:500000000,quote_sha256:sha(QUOTE),template_sha256:sha(templates),
  not_before_ms:now-1000,expires_ms:now+600000
 };
 const envelope={payload,signature:sign(null,permitBytes(payload),privateKey).toString('base64url')};
 const registry=new LocalClaimRegistry(join(out,'rehearsal-claims.sqlite'));
 const recovery={diagnostic:null,correctedCall:null,engineAttempt:null};
 const comparisonRespond=host.comparisonArm?makeSeldonComparisonResponder(ledger,cases,host.comparisonArm):null;
 const labRespond=host.analysisLab?makeAnalysisLabResponder(ledger,cases):null;
 const respond=({attempt_id,body})=>{
  if(labRespond)return labRespond({attempt_id,body});
  if(comparisonRespond)return comparisonRespond({attempt_id,body});
  const [slot,index]=attempt_id.split(':'),c=cases[ledger.rows.find(r=>r.id===slot).caseId];
  const wire=JSON.parse(body),tools=(wire.tools??[]).map(tool=>tool.function.name);
  const runIds=[...FULL_RUN_ALIASES],badRunIds=[ARCHIVED_INVALID_BASELINE_ID,runIds[1]];
  const variableData=['get_variable_data',{runIds,variableNames:c.names,detailed:false}];
  const feedback=['get_feedback_information',{runIds}];
  const latestTool=wire.messages.filter(m=>m.role==='tool').at(-1);
  const readData=()=>['read_file',{filePath:JSON.parse(latestTool.content).filePath}];
  const engine=c.caseId==='A'?['discuss_model_across_runs',{prompt:c.question,difficulty:'normal',runName:runIds[1],parameters:{runIds}}]:
   ['discuss_model_with_seldon',{prompt:c.question,difficulty:'normal',parameters:{runIds}}];
  const badEngine=[engine[0],{...engine[1],parameters:{runIds:badRunIds}}];
  const archivedBad=['discuss_model_across_runs',structuredClone(ARCHIVED_E_FIRST_INVALID_ARGS)];
  const corrected=['discuss_model_across_runs',{...structuredClone(ARCHIVED_E_FIRST_INVALID_ARGS),
   prompt:ARCHIVED_E_FIRST_INVALID_ARGS.parameters.problemStatement,runName:'intervention'}];
  const recoverE=()=>{
   const diagnostic=JSON.parse(latestTool.content);
   assert.equal(diagnostic.error,'FULL_TOOL_ARGUMENTS_INVALID');
   assert.equal(diagnostic.tool,'discuss_model_across_runs');
   assert.deepEqual(diagnostic.allowed_run_aliases,runIds);
   assert.deepEqual(diagnostic.errors.map(e=>e.path).sort(),['prompt','runName']);
   const previous=wire.messages.find(m=>m.role==='assistant'&&m.tool_calls?.some(t=>t.id===latestTool.tool_call_id));
   assert(previous,'FULL_E_RECOVERY_CALL_LINK');
   const rejected=previous.tool_calls.find(t=>t.id===latestTool.tool_call_id);
   assert.equal(rejected.function.name,archivedBad[0]);
   assert.deepEqual(JSON.parse(rejected.function.arguments),archivedBad[1]);
   recovery.diagnostic={call_id:latestTool.tool_call_id,planner_attempt:attempt_id,payload:diagnostic};
   recovery.correctedCall={planner_attempt:attempt_id,arguments:corrected[1]};
   return [corrected];
  };
  const verifyRunInfo=()=>{
   assert.deepEqual(JSON.parse(latestTool.content).runs.map(run=>run.id),runIds,'FULL_FIXTURE_LISTED_ALIASES');
  };
  const schedule=c.caseId==='A'
   ? [()=>[['get_run_info',{}]],()=>{verifyRunInfo();return [['get_feedback_information',{runIds:badRunIds}]];},
     ()=>{assert(latestTool.content.includes(FULL_ALIAS_ERROR),'FULL_FIXTURE_ALIAS_ERROR');return [feedback,variableData];},
     ()=>[readData()],()=>[badEngine,engine]]
   : [()=>[['get_run_info',{}]],()=>{verifyRunInfo();return [variableData];},()=>[readData()],()=>[feedback],()=>[archivedBad],recoverE];
  const message={role:'assistant'};
  if(host.structuredFacts){
   assert(!wire.response_format,'FACT_FIXTURE_UNEXPECTED_ENGINE');
   assert(FACT_TOOL_NAMES.every(n=>tools.includes(n)),'FACT_TOOLS_NOT_OFFERED');
   const get=(sections,variables=[])=>['client_get_saved_comparison_facts',{sections,variables}];
   const submit=(claims,limits)=>['client_review_saved_comparison_claims',{claims,limits}];
   const read=()=>JSON.parse(latestTool.content);
   const limitsA=['structure','activity','relative_scores','dominance','limits'];
   const limitsE=['trajectories','structure','activity','relative_scores'];
   const n=Number(index);let call;
   if(c.caseId==='A'){
    if(n===1)call=submit([{kind:'peak_to_peak_changed',variable:'inventory',changed:true,fact_id:'not-delivered'}],limitsA);
    if(n===2){const r=read();assert.equal(r.status,'REVIEW_REQUIRED');assert.equal(r.claims[0].execution_evidence,'REQUESTED_SCOPE_FACTS_NOT_ESTABLISHED');assert.equal(r.claims[0].reference_verdict.status,'contradicted');call=get(['trajectories'],['inventory']);}
    if(n===3){const f=read();assert.equal(f.grid.samples,961);assert.equal(f.facts.trajectories[0].delta.min.value,10);call=submit([{kind:'peak_to_peak_changed',variable:'inventory',changed:true,fact_id:f.fact_id}],limitsA);}
    if(n===4){const r=read();assert.equal(r.status,'REVIEW_REQUIRED');assert.equal(r.claims[0].execution_evidence,'REQUESTED_SCOPE_FACTS_DELIVERED');assert.equal(r.claims[0].reference_verdict.status,'contradicted');call=submit([{kind:'peak_to_peak_changed',variable:'inventory',changed:false,fact_id:r.claims[0].claim.fact_id},{kind:'constant_offset',variable:'inventory',value:10,fact_id:r.claims[0].claim.fact_id}],limitsA);}
   }else{
    if(n===1)call=get(['normalization','dominance']);
    if(n===2){const f=read();assert.equal(f.facts.normalization.rules[0],f.facts.normalization.rules[1]);call=submit([{kind:'normalization_method_changed',changed:true,fact_id:f.fact_id},{kind:'coalition_membership_shift',baseline_partition:0,comparison_partition:0,leaving:'P0/B1',entering:'P0/B3',start:1810.125,end:1812,fact_id:f.fact_id}],limitsE);}
    if(n===3){const r=read();assert.equal(r.status,'REVIEW_REQUIRED');assert.deepEqual(r.claims.map(x=>x.reference_verdict.status),['contradicted','supported']);assert.deepEqual(r.claims[1].reference_verdict.observed.retained_members,['P0/B6']);call=submit([{kind:'normalization_method_changed',changed:false,fact_id:r.claims[0].claim.fact_id},r.claims[1].claim],limitsE);}
   }
   if(call)message.tool_calls=[{type:'function',id:slot+'-'+index+'-0',function:{name:call[0],arguments:JSON.stringify(call[1])}}];
   else{const r=read();assert.equal(r.status,'ANNOTATED_CLAIMS_ACCEPTED');message.content=r.approved_terminal;}
   return {status:200,body:JSON.stringify({model:POLICY.model,usage:{prompt_tokens:8000,completion_tokens:20,total_tokens:8020},choices:[{finish_reason:message.tool_calls?'tool_calls':'stop',message}]})};
  }
  if(wire.response_format){
   const evidence=wire.messages.map(m=>m.content).join('\n');
   if(c.caseId==='E'){
    assert(recovery.diagnostic&&recovery.correctedCall,'FULL_E_ENGINE_BEFORE_RECOVERY');
    assert.equal(recovery.engineAttempt,null,'FULL_E_MULTIPLE_ENGINES');
    assert(evidence.includes(ARCHIVED_E_FIRST_INVALID_ARGS.parameters.problemStatement),'FULL_E_ENGINE_PROMPT');
    recovery.engineAttempt=attempt_id;
   }
   const behavior=Object.fromEntries(runIds.map((alias,i)=>[alias,c.behavior[c.ids[i]]]));
   const boundFeedback=c.feedbacks.map((value,i)=>({...value,run_alias:runIds[i]}));
   assert(evidence.includes(JSON.stringify(behavior)),'FULL_FIXTURE_ENGINE_BEHAVIOR');
   assert([JSON.stringify(boundFeedback),JSON.stringify(boundFeedback,null,2)].some(value=>evidence.includes(value)),'FULL_FIXTURE_ENGINE_FEEDBACK');
   message.content=JSON.stringify({response:'Controlled analysis',feedbackInformationRequired:false});
  }else{
   assert(tools.includes('get_feedback_information')&&tools.includes('read_file')&&!tools.includes('run_model'), 'FULL_FIXTURE_TOOLSET');
   const step=schedule[Number(index)-1];
   if(step)message.tool_calls=step().map(([name,args],i)=>{
    assert(tools.includes(name),'FULL_FIXTURE_TOOL_NOT_OFFERED');
    return {type:'function',id:slot+'-'+index+'-'+i,function:{name,arguments:JSON.stringify(args)}};
   });
   else message.content='Controlled terminal output '+c.caseId+'.';
  }
  return {status:200,body:JSON.stringify({model:POLICY.model,usage:{prompt_tokens:8000,completion_tokens:20,total_tokens:8020},
   choices:[{finish_reason:message.tool_calls?'tool_calls':'stop',message}]})};
 };
 let broker;
 try{
  broker=new QuoteRehearsalBroker(out,ledger,envelope,{expectedHead,expectedRunId,accountId,templates,
   trustedPublicKey:publicKey.export({type:'spki',format:'pem'}),registry,respond,analysisLab:host.analysisLab===true});
  const report=await runFullPilot({...host,broker,ledger,cases,out});
  if(host.analysisLab){const lab=summarizeAnalysisLab(report);writeFileSync(join(out,'analysis-lab.json'),JSON.stringify(lab,null,2)+'\n',{flag:'wx'});console.log('BUFFALO_ANALYSIS_LAB '+JSON.stringify({status:lab.status,reservations:lab.accounting.totals.reservations,reconciled:lab.accounting.totals.reconciled_attempts,engine:lab.accounting.totals.engine_reservations,live_provider_calls:0}));return report;}
  if(host.comparisonArm){
   const arm=summarizeComparisonArm(report,ledger,cases,host.comparisonArm);
   writeFileSync(join(out,'comparison-arm.json'),JSON.stringify(arm,null,2)+'\n',{flag:'wx'});
   console.log('BUFFALO_SELDON_ARM '+JSON.stringify({arm:arm.arm,cells:arm.cells.map(c=>[c.caseId,c.accounting.reservations,c.selected_seldon_calls.length]),live_provider_calls:0}));
   return report;
  }
  if(host.structuredFacts){
   assert.equal(report.status,'PASS');assert.equal(report.live_provider_calls,0);
   assert.deepEqual(report.accounting.cases.map(c=>[c.status,c.reservations,c.reconciled_attempts,c.engine_reservations]),[['VERIFIED',5,5,0],['VERIFIED',4,4,0]]);
   assert.deepEqual(report.sessions.map(s=>s.scientific_closure.status),['ANNOTATED_CLAIMS_ACCEPTED','ANNOTATED_CLAIMS_ACCEPTED']);
   assert.deepEqual(report.sessions.map(s=>s.structured_review.filter(x=>x.result).map(x=>x.result.status)),[['REVIEW_REQUIRED','REVIEW_REQUIRED','ANNOTATED_CLAIMS_ACCEPTED'],['REVIEW_REQUIRED','ANNOTATED_CLAIMS_ACCEPTED']]);
   writeFileSync(join(out,'structured-facts-recovery.json'),JSON.stringify({origin:report.origin,sessions:report.sessions.map(s=>({caseId:s.caseId,review:s.structured_review,closure:s.scientific_closure})),accounting:report.accounting,live_provider_calls:0},null,2)+'\n',{flag:'wx'});
   console.log('BUFFALO_FULL_STRUCTURED_FACTS '+JSON.stringify({sessions:report.sessions.map(s=>[s.caseId,s.scientific_closure.status]),reservations:report.accounting.totals.reservations,reconciled:report.accounting.totals.reconciled_attempts,live_provider_calls:0}));return report;
  }
  assert.equal(report.ledger.attempts.length,15);
  assert.deepEqual(report.sessions.map(s=>s.requests.map(r=>r.request.type)),[
   ['get_run_info','feedback_request','feedback_request','get_variable_data'],['get_run_info','get_variable_data','feedback_request']
  ]);
  const [a]=report.sessions;
  assert.deepEqual(a.requests.map(r=>r.is_error),[false,true,false,false]);
  assert.deepEqual(a.requests[1].run_bindings,[
   {requested_id:ARCHIVED_INVALID_BASELINE_ID,native_run_id:null},
   {requested_id:'intervention',native_run_id:cases.A.ids[1]}
  ]);
  assert.deepEqual(a.events.filter(e=>e.isError).map(e=>[e.toolName,JSON.stringify(e.result).includes(FULL_ALIAS_ERROR)]),[
   ['get_feedback_information',true],['discuss_model_across_runs',true]
  ]);
  for(const observed of report.sessions){
   const bindings=FULL_RUN_ALIASES.map((alias,i)=>({requested_id:alias,native_run_id:cases[observed.caseId].ids[i]}));
   for(const entry of observed.requests.filter(r=>!r.is_error))assert.deepEqual(entry.run_bindings,bindings);
  }
  assert.equal(report.accounting.totals.tool_errors,3);
  const e=report.sessions.find(s=>s.caseId==='E'), ec=report.accounting.cases.find(s=>s.caseId==='E');
  assert.equal(e.status,'VERIFIED');
  assert.equal(ec.reservations,8);assert.equal(ec.max_calls,8);
  assert.equal(ec.planner_reservations,7);assert.equal(ec.engine_reservations,1);
  assert.equal(ec.tool_errors,1);assert.equal(ec.client_errors,0);
  assert.equal(ec.gateway_receipts,8);assert.equal(ec.transport_receipts,8);assert.equal(ec.reconciled_attempts,8);
  assert.equal(ec.terminal_reason,'PLANNER_STOP_AND_DURABLE_SEAL');
  const rejected=e.events.find(t=>t.callId===recovery.diagnostic.call_id);
  assert(rejected&&rejected.isError&&rejected.toolName==='discuss_model_across_runs');
  const turns=report.ledger.attempts.filter(t=>t.slot===e.slot);
  const correction=turns.find(t=>t.id===recovery.correctedCall.planner_attempt);
  assert(correction&&correction.kind==='planner');
  const correctionCall=JSON.parse(correction.response).choices[0].message.tool_calls[0];
  assert.equal(correctionCall.function.name,'discuss_model_across_runs');
  assert.deepEqual(JSON.parse(correctionCall.function.arguments),recovery.correctedCall.arguments);
  assert(e.events.some(t=>t.callId===correctionCall.id&&t.toolName==='discuss_model_across_runs'&&!t.isError));
  const engineIndex=turns.findIndex(t=>t.id===recovery.engineAttempt);
  assert.equal(engineIndex,turns.indexOf(correction)+1);
  assert.equal(turns[engineIndex].kind,'engine');
  assert.equal(turns[engineIndex].status,'RETURNED');
  assert.equal(report.live_provider_calls,0);
  writeFileSync(join(out,'e-recovery.json'),JSON.stringify({contract:'BUFFALO_FULL_E_CONTROLLED_RECOVERY_V1',origin:report.origin,
   archived_source_run:46774542754,invalid_arguments:ARCHIVED_E_FIRST_INVALID_ARGS,...recovery,
   corrected_call_id:correctionCall.id,accounting:ec,live_provider_calls:0},null,2)+'\n',{flag:'wx'});
  console.log('BUFFALO_FULL_E_CONTROLLED_RECOVERY '+JSON.stringify({status:e.status,reservations:ec.reservations,reconciled:ec.reconciled_attempts,errors:recovery.diagnostic.payload.errors.map(x=>x.path),live_provider_calls:0}));
  const review=prepareFullReview(report,ledger,cases);
  for(const {evidence} of review.cases){
   assert.deepEqual(evidence.merlin_delivered.map(f=>f.kind),['series']);
   assert.equal(evidence.engines.length,1);
   assert.deepEqual(evidence.engines[0].delivered.map(f=>f.kind).sort(),['feedback','series']);
  }
  return report;
 }finally{try{broker?.close();}finally{registry.close();}}
}
