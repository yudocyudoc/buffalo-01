// Controlled provider for offline rehearsal through the original application.
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {join} from 'node:path';
import {loadFullPilotInputs} from './pilot-permit-handoff.mjs';
import {QUOTE} from './commercial-contract.mjs';
import {POLICY,sha} from './semantic-live-plan.mjs';
import {LocalClaimRegistry,QuoteRehearsalBroker,permitBytes} from './quote-rehearsal-broker.mjs';
import {runFullPilot} from './full-pilot-runner.mjs';
import {prepareFullReview} from './full-review-evidence.mjs';
import {FULL_ALIAS_ERROR,FULL_RUN_ALIASES} from '../../../agent/tools/builtin/fullSavedRunAliases.js';

export const ARCHIVED_INVALID_BASELINE_ID='5789f6bf-bc32-45c8-80be-f924b622f63a';

export async function exerciseFullPilotFixture(input,out,host){
 const {ledger,templates,cases}=await loadFullPilotInputs(input,{aliases:true});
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
 const respond=({attempt_id,body})=>{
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
  const verifyRunInfo=()=>{
   assert.deepEqual(JSON.parse(latestTool.content).runs.map(run=>run.id),runIds,'FULL_FIXTURE_LISTED_ALIASES');
  };
  const schedule=c.caseId==='A'
   ? [()=>[['get_run_info',{}]],()=>{verifyRunInfo();return [['get_feedback_information',{runIds:badRunIds}]];},
     ()=>{assert(latestTool.content.includes(FULL_ALIAS_ERROR),'FULL_FIXTURE_ALIAS_ERROR');return [feedback,variableData];},
     ()=>[readData()],()=>[badEngine,engine]]
   : [()=>[['get_run_info',{}]],()=>{verifyRunInfo();return [variableData];},()=>[readData()],()=>[feedback],()=>[engine]];
  const message={role:'assistant'};
  if(wire.response_format){
   const evidence=wire.messages.map(m=>m.content).join('\n');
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
   trustedPublicKey:publicKey.export({type:'spki',format:'pem'}),registry,respond});
  const report=await runFullPilot({...host,broker,ledger,cases,out});
  assert.equal(report.ledger.attempts.length,14);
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
  assert.equal(report.accounting.totals.tool_errors,2);
  const review=prepareFullReview(report,ledger,cases);
  for(const {evidence} of review.cases){
   assert.deepEqual(evidence.merlin_delivered.map(f=>f.kind),['series']);
   assert.equal(evidence.engines.length,1);
   assert.deepEqual(evidence.engines[0].delivered.map(f=>f.kind).sort(),['feedback','series']);
  }
  return report;
 }finally{try{broker?.close();}finally{registry.close();}}
}
