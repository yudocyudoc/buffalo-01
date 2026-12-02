import assert from 'node:assert/strict';
import {openModelLab} from './model-lab-client.mjs';
import {createCalibrationTools} from './calibration-tools.mjs';
import {readCalibrationRecord} from './calibration-client.mjs';
import {session} from './test-session.mjs';
import {createConversationJournal,recoverHistoricalMessages} from './conversation-client.mjs';

export async function exerciseCalibrationTools(request,other,key,useProvider,state){
 const lab=await openModelLab(request),identity=lab.identity();
 const [dataset,,evaluation]=state.triples.map(t=>t[1]);
 const grant={dataset_id:dataset.record.record_id,scales:{'Our Weapons':10},analysis_ids:[state.report.analysis_id]};
 const client=createCalibrationTools(request,lab,grant);
 const journal=await createConversationJournal(request,{mode:'sfd',agent:'merlin',provider:'cloudflare'},identity);
 let turn=0,loaded,created,summary;
 const steps=[
  ()=>['client_load_calibration_data',{requestedVariables:['Our Weapons']}],
  ()=>['client_create_payoff',{name:'Merlin control payoff',isCalibration:true,calibrationRunId:loaded.runId,elements:loaded.elements.map(({variableName,scale})=>({variableName,scale}))}],
  ()=>['client_list_payoffs',{}],
  ()=>['client_evaluate_calibration_grid',{analysis_id:state.report.analysis_id,payoffIndex:created.payoffIndex}],
  ()=>['client_get_calibration_evaluation',{evaluation_id:summary.evaluation_id}],
  ()=>['client_evaluate_calibration_grid',{analysis_id:'00000000-0000-4000-8000-000000000001',payoffIndex:created.payoffIndex}]
 ];
 useProvider((model,wire)=>{
  assert(!wire.response_format);
  assert(client.names.every(name=>wire.tools.some(t=>t.function.name==='client_'+name)));
  assert(!wire.tools.some(t=>t.function.name==='client_run_sensitivity'||t.function.name==='client_upload_calibration_data'));
  if(turn>0){
   const result=wire.messages.find(m=>m.role==='tool'&&m.tool_call_id==='calibration-'+turn);
   assert(result,'MISSING_CALIBRATION_TOOL_RESULT');
   if(turn===1){
    loaded=JSON.parse(result.content);assert.equal(loaded.runId,grant.dataset_id);
    assert.equal(loaded.source.kind,'synthetic_control');assert.deepEqual(loaded.variables,['Our Weapons']);assert.equal(loaded.elements[0].scale,10);
    assert(!Object.hasOwn(loaded,'raw')&&!Object.hasOwn(loaded,'observations'));
   }
   if(turn===2){created=JSON.parse(result.content);assert.equal(created.status,'created');assert.equal(created.payoffIndex,0);}
   if(turn===3)assert.equal(JSON.parse(result.content).payoffs[0].payoff_id,created.payoff_id);
   if(turn===4){
    summary=JSON.parse(result.content);assert.equal(summary.status,'completed');assert.equal(summary.base.revision,identity.revision);
    assert.deepEqual(summary.candidates.map(r=>r.score),evaluation.record.evaluation.evaluations.map(r=>r.score));
    assert.deepEqual(summary.best_evaluated,evaluation.record.evaluation.best_evaluated);
   }
   if(turn===5)assert.deepEqual(JSON.parse(result.content),summary);
   if(turn===6)assert.match(result.content,/CALIBRATION_ANALYSIS_NOT_AUTHORIZED/);
  }
  const message={role:'assistant'};
  if(turn<steps.length){
   const [name,args]=steps[turn++]();
   message.tool_calls=[{type:'function',id:'calibration-'+turn,function:{name,arguments:JSON.stringify(args)}}];
  }else message.content='Controlled calibration fixture obtained a server-calculated candidate comparison and observed an unauthorized-report rejection.';
  return {model,usage:{prompt_tokens:50,completion_tokens:20},choices:[{index:0,finish_reason:message.tool_calls?'tool_calls':'stop',message}]};
 });
 await session({key,mode:'sfd',agent:'merlin',edit:true,model:lab.model,journal,deadline:Date.now()+180000,scenario:{
  message:'Use the authorized calibration data and fixed scales to compare the previously evaluated grid candidates. Confirm an ungranted report cannot be evaluated.',
  readOnly:true,requireTerminal:true,capabilities:{tools:client.definitions},clientToolNames:client.names,clientReply:client.clientReply,
  verify(model,trace){
   assert.deepEqual(model,lab.model);
   const completed=trace.filter(t=>t.event==='tool_call_completed');
   for(const name of client.names)assert(completed.some(t=>t.name==='client_'+name&&!t.isError),name);
   assert(completed.some(t=>t.name==='client_evaluate_calibration_grid'&&t.isError));
  }
 }});
 assert.equal(turn,6);assert(summary);
 const record=await readCalibrationRecord(request,'evaluations',summary.evaluation_id);
 assert.equal(record.sha256,summary.evaluation_record_sha256);
 assert.deepEqual(record.record.evaluation.evaluations,evaluation.record.evaluation.evaluations);
 assert.equal((await other('/project/calibration/evaluations/'+summary.evaluation_id)).status,404);
 const invoke=(callId,toolName,args,model=lab.model)=>client.clientReply({type:'tool_call_request',callId,toolName,arguments:args},model);
 const badScale=await invoke('scale','create_payoff',{name:'bad',isCalibration:true,calibrationRunId:loaded.runId,elements:[{variableName:'Our Weapons',scale:2}]});
 assert(badScale.isError);assert.match(badScale.result,/CALIBRATION_HOST_SCALE_MISMATCH/);
 const badDataset=await invoke('dataset','create_payoff',{name:'bad',isCalibration:true,calibrationRunId:'00000000-0000-4000-8000-000000000001',elements:[{variableName:'Our Weapons',scale:10}]});
 assert(badDataset.isError);assert.match(badDataset.result,/CALIBRATION_PAYOFF_ARGUMENTS/);
 const raw=await invoke('raw','load_calibration_data',{raw:'invented observations'});
 assert(raw.isError);assert.match(raw.result,/CALIBRATION_LOAD_ARGUMENTS/);
 const repeat=await invoke('repeat','evaluate_calibration_grid',{analysis_id:state.report.analysis_id,payoffIndex:0});
 assert(repeat.isError);assert.match(repeat.result,/CALIBRATION_EVALUATION_ATTEMPT_LIMIT/);
 const unauthorized=await invoke('ungranted','get_calibration_evaluation',{evaluation_id:evaluation.record.record_id});
 assert(unauthorized.isError);assert.match(unauthorized.result,/CALIBRATION_EVALUATION_NOT_AUTHORIZED/);
 assert.match((await invoke('ungranted','list_payoffs',{})).result,/CALIBRATION_CALL_ID/);
 const stale=lab.model;stale.variables[0].equation='999';
 assert((await invoke('stale','list_payoffs',{},stale)).isError);
 assert.deepEqual(lab.identity(),identity);
 const history=await recoverHistoricalMessages(request,journal.conversationId);
 assert(history.some(m=>m.type==='agent_text'));
 return {grant,record,summary,journalId:journal.conversationId,history};
}
export async function reopenCalibrationTools(request,state){
 assert.deepEqual(await readCalibrationRecord(request,'evaluations',state.record.record.record_id),state.record);
 assert.deepEqual(await recoverHistoricalMessages(request,state.journalId),state.history);
 const lab=await openModelLab(request),client=createCalibrationTools(request,lab,{...state.grant,evaluation_ids:[state.record.record.record_id]});
 const value=await client.clientReply({type:'tool_call_request',callId:'reopen',toolName:'get_calibration_evaluation',arguments:{evaluation_id:state.record.record.record_id}},lab.model);
 assert.equal(value.isError,false);assert.deepEqual(value.result,state.summary);
 console.log('BUFFALO_B1_MERLIN_DYNAMIC_CALIBRATION_REOPENED '+JSON.stringify({evaluation_id:state.record.record.record_id,revision:state.record.record.base.revision,score:state.summary.best_evaluated.score,provider:'controlled',commercial_calls:0}));
}
