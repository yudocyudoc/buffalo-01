// Controlled provider for offline rehearsal through the original application.
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {join} from 'node:path';
import {loadFullPilotInputs} from './pilot-permit-handoff.mjs';
import {QUOTE} from './commercial-contract.mjs';
import {POLICY,sha} from './semantic-live-plan.mjs';
import {LocalClaimRegistry,QuoteRehearsalBroker,permitBytes} from './quote-rehearsal-broker.mjs';
import {runFullPilot} from './full-pilot-runner.mjs';

export async function exerciseFullPilotFixture(input,out,host){
 const {ledger,templates,cases}=await loadFullPilotInputs(input);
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
  const variableData=['get_variable_data',{runIds:c.ids,variableNames:c.names,detailed:false}];
  const feedback=['get_feedback_information',{runIds:c.ids}];
  const latestTool=wire.messages.filter(m=>m.role==='tool').at(-1);
  const readData=()=>['read_file',{filePath:JSON.parse(latestTool.content).filePath}];
  const engine=['discuss_model_across_runs',{prompt:c.question,difficulty:'normal',runName:c.ids[1],parameters:{runIds:c.ids}}];
  const schedule=c.caseId==='A'
   ? [()=>[['get_run_info',{}]],()=>[feedback,variableData],()=>[readData()],()=>[engine]]
   : [()=>[['get_run_info',{}]],()=>[variableData],()=>[readData()],()=>[feedback],()=>[engine]];
  const message={role:'assistant'};
  if(wire.response_format){
   const evidence=wire.messages.map(m=>m.content).join('\n');
   assert(evidence.includes('"feedbackLoops"')&&evidence.includes(c.ids[0])&&evidence.includes(c.ids[1]),'FULL_FIXTURE_ENGINE_EVIDENCE');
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
  assert.equal(report.ledger.attempts.length,13);
  assert.deepEqual(report.sessions.map(s=>s.requests.map(r=>r.request.type)),[
   ['get_run_info','feedback_request','get_variable_data'],['get_run_info','get_variable_data','feedback_request']
  ]);
  return report;
 }finally{try{broker?.close();}finally{registry.close();}}
}
