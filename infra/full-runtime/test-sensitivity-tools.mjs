import assert from 'node:assert/strict';
import {openModelLab} from './model-lab-client.mjs';
import {createSensitivityTools} from './sensitivity-tools.mjs';
import {loadSensitivity} from './sensitivity-client.mjs';
import {evaluateCalibrationGrid} from './calibration-payoff.mjs';
import {session} from './test-session.mjs';
import {createConversationJournal,recoverHistoricalMessages} from './conversation-client.mjs';

const parameter='our desired safety margin',output='Our Weapons';
const plan={name:'Merlin sensitivity control',method:'grid',numRuns:3,variables:[{variableName:parameter,distribution:'incremental',min:0.05,max:0.15}]};
export async function exerciseSensitivityTools(request,other,key,useProvider,reference){
 const lab=await openModelLab(request),identity=lab.identity(),client=createSensitivityTools(request,lab);
 const journal=await createConversationJournal(request,{mode:'sfd',agent:'merlin',provider:'cloudflare'},identity);
 let turn=0,reportId,summary;
 const steps=[
  ()=>['client_create_sensitivity_analysis',plan],
  ()=>['client_list_sensitivity_analyses',{}],
  ()=>['client_run_sensitivity',{sensitivityIndex:0,variablesToPlot:[output]}],
  ()=>['client_get_sensitivity_report',{analysis_id:reportId}],
  ()=>['client_run_sensitivity',{sensitivityIndex:0,variablesToPlot:[output]}]
 ];
 useProvider((model,wire)=>{
  assert(!wire.response_format);
  assert(client.names.every(name=>wire.tools.some(t=>t.function.name==='client_'+name)));
  assert(!wire.tools.some(t=>t.function.name==='client_write_file'));
  if(turn>0){
   const result=wire.messages.find(m=>m.role==='tool'&&m.tool_call_id==='sensitivity-'+turn);
   assert(result,'MISSING_DYNAMIC_RESULT');
   if(turn===1){const value=JSON.parse(result.content);assert.equal(value.status,'created');assert.equal(value.sensitivityIndex,0);}
   if(turn===2){const value=JSON.parse(result.content);assert.equal(value.sensitivityAnalyses[0].status,'defined');}
   if(turn===3){
    summary=JSON.parse(result.content);reportId=summary.analysis_id;
    assert.equal(summary.status,'completed');assert.equal(summary.revision,identity.revision);
    assert.equal(summary.scenarios.length,3);
    assert.deepEqual(summary.scenarios.map(s=>s.statistics[output].final),reference.runs.map(r=>r.series[output].at(-1)));
   }
   if(turn===4)assert.deepEqual(JSON.parse(result.content),summary);
   if(turn===5)assert.match(result.content,/SENSITIVITY_PLAN_ALREADY_ATTEMPTED/);
  }
  const message={role:'assistant'};
  if(turn<steps.length){
   const [name,args]=steps[turn++]();
   message.tool_calls=[{type:'function',id:'sensitivity-'+turn,function:{name,arguments:JSON.stringify(args)}}];
  }else message.content='Controlled fixture obtained a completed sensitivity report and observed the repeated-plan rejection.';
  return {model,usage:{prompt_tokens:50,completion_tokens:20},choices:[{index:0,finish_reason:message.tool_calls?'tool_calls':'stop',message}]};
 });
 await session({key,mode:'sfd',agent:'merlin',edit:true,model:lab.model,journal,deadline:Date.now()+180000,scenario:{
  message:'Define and run a grid of three safety margins, inspect the completed report and confirm a repeated attempt on the same plan is rejected.',
  readOnly:true,requireTerminal:true,capabilities:{tools:client.definitions},clientToolNames:client.names,clientReply:client.clientReply,
  verify(model,trace){
   assert.deepEqual(model,lab.model);
   const completed=trace.filter(t=>t.event==='tool_call_completed');
   for(const name of client.names)assert(completed.some(t=>t.name==='client_'+name&&!t.isError),name);
   assert(completed.some(t=>t.name==='client_run_sensitivity'&&t.isError),'DYNAMIC_ERROR_NOT_PROPAGATED');
  }
 }});
 assert.equal(turn,5);assert(reportId);
 const report=await loadSensitivity(request,reportId);
 assert.deepEqual(report.runs.map(r=>r.series[output]),reference.runs.map(r=>r.series[output]));
 assert.deepEqual(lab.identity(),identity);
 const list=await (await request('/project/sensitivity')).json();
 assert.deepEqual(list.items.map(x=>x.analysis_id),[reference.analysis_id,reportId]);
 assert.equal((await other('/project/sensitivity/'+reportId)).status,404);
 // Direct negative controls through the same dynamic adapter; no simulation.
 const invoke=(callId,toolName,args,model=lab.model)=>client.clientReply({type:'tool_call_request',callId,toolName,arguments:args},model);
 const invalid=await invoke('invalid','create_sensitivity_analysis',{...plan,method:'sobolSequence'});
 assert(invalid.isError);assert.match(invalid.result,/GRID_UNSUPPORTED_PLAN/);
 const missing=await invoke('missing','get_sensitivity_report',{analysis_id:'00000000-0000-4000-8000-000000000001'});
 assert(missing.isError);assert.match(missing.result,/SENSITIVITY_UNAVAILABLE_404/);
 const duplicate=await invoke('missing','list_sensitivity_analyses',{});
 assert(duplicate.isError);assert.match(duplicate.result,/SENSITIVITY_CALL_ID/);
 const stale=lab.model;stale.variables[0].equation='999';
 assert((await invoke('stale','list_sensitivity_analyses',{},stale)).isError);
 const history=await recoverHistoricalMessages(request,journal.conversationId);
 assert(history.some(m=>m.type==='agent_text'));
 return {report,journalId:journal.conversationId,history};
}
export async function reopenSensitivityTools(request,state){
 assert.deepEqual(await loadSensitivity(request,state.report.analysis_id),state.report);
 assert.deepEqual(await recoverHistoricalMessages(request,state.journalId),state.history);
 const lab=await openModelLab(request),client=createSensitivityTools(request,lab);
 const value=await client.clientReply({type:'tool_call_request',callId:'reopen',toolName:'get_sensitivity_report',arguments:{analysis_id:state.report.analysis_id}},lab.model);
 assert.equal(value.isError,false);assert.equal(value.result.analysis_id,state.report.analysis_id);
 // Independent synthetic observations, not copied from the solver or from a fitted run.
 const report=await loadSensitivity(request,state.report.analysis_id);
 const times=[0,10,20,30,40,50],values=[];
 const analytic=margin=>{
  let x=10,y=0;const sampled=[];
  for(let i=0;i<=400;i++){
   if(i%80===0)sampled.push(x);
   [x,y]=[x+0.125*((1+margin)*y-x)/5,y+0.125*(1.2*x-y)/5];
  }
  return sampled;
 };
 values.push(...analytic(0.1));
 const raw=JSON.stringify({source:{kind:'synthetic_control',label:'independent Euler recurrence; margin 0.1'},timeUnits:'years',time:times,observations:{[output]:{units:'missiles',values}}});
 const definition={name:'Known margin fit',method:'equal_variable_scaled_mse',elements:[{variableName:output,scale:10}]};
 const evaluated=await evaluateCalibrationGrid(report,raw,definition);
 for(const r of evaluated.evaluations){
  const expected=analytic(r.parameter_value).reduce((s,x,i)=>s+((x-values[i])/10)**2/values.length,0);
  assert(Math.abs(r.score-expected)<1e-10*Math.max(1,Math.abs(expected)));
 }
 assert(evaluated.best_evaluated.score<1e-16);
 assert.deepEqual(evaluated.best_evaluated.run_ids,[report.runs[1].run_id]);
 assert.deepEqual(await loadSensitivity(request,report.analysis_id),report);
 assert.deepEqual(lab.identity(),{revision:report.base.revision,model_sha256:report.base.model_sha256});
 console.log('BUFFALO_B1_CALIBRATION_PAYOFF_CONTROL '+JSON.stringify({analysis_id:report.analysis_id,dataset_sha256:evaluated.dataset_sha256,payoff_sha256:evaluated.payoff_sha256,method:definition.method,source:'synthetic_control',scores:evaluated.evaluations.map(r=>({parameter:r.parameter_value,score:r.score})),best:evaluated.best_evaluated,commercial_calls:0}));
 console.log('BUFFALO_B1_MERLIN_DYNAMIC_SENSITIVITY_REOPENED '+JSON.stringify({analysis_id:state.report.analysis_id,revision:state.report.base.revision,scenarios:state.report.runs.length,provider:'controlled',commercial_calls:0}));
 return {report,raw,definition,evaluated};
}
