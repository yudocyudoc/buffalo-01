import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {session} from '../../../infra/full-runtime/test-session.mjs';
import {GEMMA} from '../../../infra/private-merlin/gemma-response.mjs';
import {LLMWrapper} from '../../../utilities/LLMWrapper.js';
import {SOURCE,CONTRACT,prepareAcceptedCase,matchedSingleCallWires,blindPacket,verifyCaptureReceipt} from './semantic-packets.mjs';
const schema=LLMWrapper.prototype.generateSeldonResponseSchema(true).toJSONSchema();
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export async function exerciseSemanticCapture(request,key,useProvider,file,sourcePath,caseId,{receiptOffset=0,marker='CONTROLLED_NESTED_OUTPUT_NOT_SCIENTIFIC_EVIDENCE',final='CONTROLLED_FINAL_OUTPUT_NOT_SCIENTIFIC_EVIDENCE',onToolCompleted=()=>{},feedbackVariant='resolved',guardedVariant=false,actionIds=['capture-1','capture-2','capture-3'],onSessionCreated=()=>{},onSocket=()=>{},onSessionCompleted=()=>{},fixtureFrameTransform=null}={}){
 assert.equal(actionIds.length,3);assert.equal(new Set(actionIds).size,3);
 assert(['no-demand','resolved','unresolved'].includes(feedbackVariant),'FEEDBACK_VARIANT');
 const demands=feedbackVariant!=='no-demand',expectedNested=demands?2:1,expectedCalls=4+expectedNested,latestFlag=feedbackVariant==='unresolved';
 const report={contract:guardedVariant?'BUFFALO_CONTROLLED_WS_VARIANT_V1':CONTRACT,source:SOURCE,caseId,...(guardedVariant?{feedback_variant:feedbackVariant}:{}),status:'PENDING',origin:'controlled_fixture',semantic_accuracy:'not_measured',live_provider_calls:0,calls:[],requests:[],receipts:[],tool_results:[]};
 const save=()=>writeFileSync(file,JSON.stringify(report,null,2)+'\n');save();
 try{
  const raw=readFileSync(sourcePath,'utf8');report.source_json_sha256=createHash('sha256').update(raw).digest('hex');
  const p=await prepareAcceptedCase(JSON.parse(raw),caseId),[a,b]=p.selected;
  report.evidence_sha256=p.evidence_sha256;report.manifest=p.manifest;report.behavior=p.behavior;report.feedback=p.feedbacks;report.reference=p.reference;report.question=p.question;save();
  const actions=[['get_run_info',{}],['get_variable_data',{runIds:p.ids,variableNames:p.names,detailed:false}],['discuss_model_across_runs',{prompt:p.question,difficulty:'normal',runName:b.id,parameters:{runIds:p.ids}}]];
  let turn=0,nested=0;

  useProvider((model,wire)=>{
   const call={model,wire,wire_sha256:sha(wire)};report.calls.push(call);save();
   assert.equal(model,GEMMA);assert(report.calls.length<=expectedCalls);
   let message={role:'assistant'};
   if(wire.response_format){
    assert.equal(turn,3);assert(++nested<=expectedNested);assert.deepEqual(wire.response_format,{type:'json_schema',json_schema:schema});
    const user=wire.messages.filter(m=>m.role==='user').map(m=>m.content).join('\n');
    assert(user.includes(JSON.stringify(p.manifest)));assert(user.includes(JSON.stringify(p.behavior)));assert(user.includes(p.question));
    assert(!user.includes('BUFFALO_INTERVENTION_REFERENCE_V1'));
    if(nested===1)assert(!user.includes('"feedbackLoops"'));
    else {assert(user.includes(JSON.stringify(p.feedbacks,null,2)));assert.deepEqual(report.requests.map(m=>m.type),['get_run_info','get_variable_data','feedback_request']);}
    message.content=JSON.stringify({response:demands&&nested===1?'Feedback is needed.':marker,feedbackInformationRequired:demands&&nested===1||latestFlag});
   }else if(turn<actions.length){
    const [name,args]=actions[turn++];assert(wire.tools.some(t=>t.function.name===name));assert(wire.tools.every(t=>['get_run_info','get_variable_data','discuss_model_across_runs'].includes(t.function.name)));
    message.tool_calls=[{type:'function',id:actionIds[turn-1],function:{name,arguments:JSON.stringify(args)}}];
   }else{
    assert.equal(nested,expectedNested);const tool=wire.messages.find(m=>m.role==='tool'&&m.tool_call_id===actionIds[2]);assert(tool);const data=JSON.parse(tool.content);assert(data.textContent.includes(marker));assert.equal(data.feedbackInformationRequired,latestFlag);message.content=final;
   }
   const response={model,usage:{prompt_tokens:50,completion_tokens:20,total_tokens:70},choices:[{index:0,finish_reason:message.tool_calls?'tool_calls':'stop',message}]};
   call.response=response;save();return response;
  });
  const result=await session({key,mode:'sfd',agent:'merlin',edit:true,deadline:Date.now()+180000,model:b.model,scenario:{
   readOnly:true,message:p.question,onSessionCreated,onSocket,requireTerminal:guardedVariant,fixtureFrameTransform,capabilities:{context:{c1Comparison:p.manifest}},
   async clientRequest(m,current){
    assert.deepEqual(current,b.model);report.requests.push(m);save();
    if(m.type==='get_run_info')return {runs:p.selected.map(s=>({id:s.id,name:'Simlin revision '+s.run.revision,variables:Object.keys(s.run.series).filter(k=>k!=='time')}))};
    assert.deepEqual(m.runIds,p.ids);
    if(m.type==='feedback_request'){assert(demands,'UNEXPECTED_FEEDBACK_REQUEST');assert.equal(nested,1);return {runIds:p.ids,feedbackContent:structuredClone(p.feedbacks)};}
    assert.equal(m.type,'get_variable_data');assert.deepEqual(m.variableNames,p.names);assert.equal(m.detailed,false);return structuredClone(p.behavior);
   },
   async onToolCompleted(m){report.tool_results.push(m);save();await onToolCompleted(m);},
   verify(current,tools){assert.deepEqual(current,b.model);const done=tools.filter(t=>t.event==='tool_call_completed');assert.deepEqual(done.map(t=>t.name),actions.map(x=>x[0]));assert(done.every(t=>!t.isError));if(guardedVariant){assert.deepEqual(done.map(t=>t.callId),actionIds);assert.deepEqual(tools.map(t=>[t.event,t.callId,t.name]),actions.flatMap(([name],i)=>[['tool_call_notification',actionIds[i],name],['tool_call_completed',actionIds[i],name]]));}}
  }});
  await onSessionCompleted(result);
  if(guardedVariant){assert.equal(result.terminal_verified,true);assert.equal(result.output,'<p>'+final+'</p>\n','TERMINAL_OUTPUT_IDENTITY');assert.deepEqual(result.tools.filter(t=>t.event==='tool_call_completed').map(t=>t.callId),actionIds);}else assert(result.output.includes(final));assert.equal(nested,expectedNested);assert.equal(report.calls.length,expectedCalls);
  assert.deepEqual(report.requests.map(m=>m.type),['get_run_info','get_variable_data',...(demands?['feedback_request']:[])]);
  for(let n=1;n<=expectedCalls;n++){
   const res=await request('/project/inference/'+(receiptOffset+n));assert.equal(res.status,200);const receipt=await res.json();report.receipts.push(receipt);
   report.calls[n-1].receipt_verification=verifyCaptureReceipt(receipt,report.calls[n-1],{nested:n>=4&&n<4+expectedNested,schema});save();
  }
  if(demands)assert.notEqual(report.receipts[3].invocation_id,report.receipts[4].invocation_id);
  assert.equal((await request('/project/inference/'+(receiptOffset+expectedCalls+1))).status,404);
  // Single-call candidates are exact provider-facing wire and system-only
  // ablation, not executed arms. Retain full raw response for guided route.
  if(!guardedVariant)report.candidates=Object.fromEntries(Object.entries(matchedSingleCallWires(report.calls[4].wire)).map(([arm,wire])=>[arm,{wire,wire_sha256:sha(wire),status:'NOT_DISPATCHED'}]));
  report.merlin={output:result.output,session_id:result.session_id,status:'CONTROLLED_CAPTURE',...(guardedVariant?{terminal_verified:result.terminal_verified,verified_trace:result.tools}:{})};
  // Exercise blindness mechanically with placeholders, never evaluate them.
  if(!guardedVariant){const packet=blindPacket({caseId,reference:p.reference,question:p.question,records:[{arm:'merlin_guided',text:result.output,origin:'controlled_fixture'},{arm:'ile_direct_full_feedback',text:'Controlled dry-run placeholder one.',origin:'controlled_fixture'},{arm:'ile_system_ablation',text:'Controlled dry-run placeholder two.',origin:'controlled_fixture'}]},{allowControlled:true});report.dry_run_blind_packet=packet;}
  if(guardedVariant)report.terminality={session:'COMPLETED',feedbackInformationRequired:latestFlag,evidence_resolution:latestFlag?'UNRESOLVED_FEEDBACK':'NO_PENDING_FEEDBACK_FLAG',semantic_accuracy:'not_measured'};
  report.status='PASS';save();
  console.log('C1_SEMANTIC_CAPTURE_PASS '+JSON.stringify({caseId,evidence_sha256:p.evidence_sha256,calls:expectedCalls,planner:4,nested:expectedNested,candidate_wires:guardedVariant?0:2,live_provider_calls:0,semantic_accuracy:'not_measured'}));
  return report;
 }catch(e){report.status='FAIL';report.error=String(e.stack??e);save();throw e;}
}
