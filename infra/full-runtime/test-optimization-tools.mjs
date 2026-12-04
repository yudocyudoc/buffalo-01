import assert from 'node:assert/strict';
import {openModelLab} from './model-lab-client.mjs';
import {createOptimizationTools} from './optimization-tools.mjs';
import {loadOptimization} from './optimization-client.mjs';
import {session} from './test-session.mjs';
import {createConversationJournal,recoverHistoricalMessages} from './conversation-client.mjs';
export async function exerciseOptimizationTools(request,other,key,useProvider,reference){
 const lab=await openModelLab(request),identity=lab.identity(),r=reference.report,p=r.plan.parameters[0];
 const grant={dataset_id:r.dataset_id,dataset_record_sha256:r.dataset_record_sha256,payoff_id:r.payoff_id,payoff_record_sha256:r.payoff_record_sha256,
  parameter:p.variableName,min:p.min,max:p.max,minTolerance:r.plan.tolerance,maxSimulations:r.plan.numSims};
 const client=createOptimizationTools(request,lab,grant);
 const journal=await createConversationJournal(request,{mode:'sfd',agent:'merlin',provider:'cloudflare'},identity);
 let turn=0,scope,created,result;
 const plan={...r.plan,name:'Merlin adaptive calibration'};
 const steps=[
  ()=>['client_get_optimization_scope',{}],
  ()=>['client_create_optimization',plan],
  ()=>['client_list_optimization_analyses',{}],
  ()=>['client_run_optimization',{optimizationIndex:created.optimizationIndex}],
  ()=>['client_get_optimization_report',{optimization_id:result.optimization_id}],
  ()=>['client_run_optimization',{optimizationIndex:created.optimizationIndex}]
 ];
 useProvider((model,wire)=>{
  assert(!wire.response_format);
  assert(client.names.every(n=>wire.tools.some(t=>t.function.name==='client_'+n)));
  assert(!wire.tools.some(t=>t.function.name==='client_run_sensitivity'||t.function.name==='client_create_payoff'||t.function.name==='client_upload_calibration_data'));
  if(turn>0){
   const reply=wire.messages.find(m=>m.role==='tool'&&m.tool_call_id==='optimization-'+turn);
   assert(reply,'MISSING_OPTIMIZATION_TOOL_RESULT');
   if(turn===1){scope=JSON.parse(reply.content);assert.equal(scope.payoffName,r.plan.payoff.payoffName);assert.equal(scope.remainingSimulations,grant.maxSimulations);}
   if(turn===2){created=JSON.parse(reply.content);assert.equal(created.status,'created');assert.equal(created.optimizationIndex,0);}
   if(turn===3)assert.equal(JSON.parse(reply.content).optimizations[0].status,'defined');
   if(turn===4){
    result=JSON.parse(reply.content);assert.equal(result.status,'completed');assert.equal(result.model_updated,false);
    assert.equal(result.termination,r.search.termination);assert.equal(result.evaluations,r.search.evaluations);
    assert.deepEqual(result.best_evaluated,r.search.best_evaluated);
    assert.deepEqual(result.candidates.map(({parameter_value,score})=>({parameter_value,score})),r.search.trace);
   }
   if(turn===5)assert.deepEqual(JSON.parse(reply.content),result);
   if(turn===6)assert.match(reply.content,/OPTIMIZATION_PLAN_ALREADY_ATTEMPTED/);
  }
  const message={role:'assistant'};
  if(turn<steps.length){
   const [name,args]=steps[turn++]();
   message.tool_calls=[{type:'function',id:'optimization-'+turn,function:{name,arguments:JSON.stringify(args)}}];
  }else message.content='Controlled optimizer obtained a verified bounded search result and observed the repeated-plan rejection; no parameter was applied.';
  return {model,usage:{prompt_tokens:50,completion_tokens:20},choices:[{index:0,finish_reason:message.tool_calls?'tool_calls':'stop',message}]};
 });
 const invoke=(callId,toolName,args,model=lab.model)=>client.clientReply({type:'tool_call_request',callId,toolName,arguments:args},model);
 // Negative controls before solver execution.
 for(const bad of [{...plan,parameters:[{...p,min:p.min-0.01}]},{...plan,tolerance:plan.tolerance/2},{...plan,numSims:grant.maxSimulations+1}]){
  const denied=await invoke('bad-'+crypto.randomUUID(),'create_optimization',bad);assert(denied.isError);assert.match(denied.result,/OPTIMIZATION_PLAN_OUTSIDE_GRANT/);
 }
 const wrongPay=await invoke('wrong-pay','create_optimization',{...plan,payoff:{...plan.payoff,payoffName:'unapproved'}});
 assert(wrongPay.isError);assert.match(wrongPay.result,/OPTIMIZATION_PAYOFF_MISMATCH/);
 const ungranted=await invoke('ungranted','get_optimization_report',{optimization_id:r.optimization_id});
 assert(ungranted.isError);assert.match(ungranted.result,/OPTIMIZATION_REPORT_NOT_AUTHORIZED/);
 assert.match((await invoke('ungranted','list_optimization_analyses',{})).result,/OPTIMIZATION_CALL_ID/);
 const stale=lab.model;stale.variables[0].equation='999';
 assert((await invoke('stale','get_optimization_scope',{},stale)).isError);
 await session({key,mode:'sfd',agent:'merlin',edit:true,model:lab.model,journal,deadline:Date.now()+240000,scenario:{
  message:'Inspect the authorized scalar calibration scope. Define and execute a bounded search, recover the completed report, and check that replaying the attempted plan is rejected. Do not apply the parameter.',
  readOnly:true,requireTerminal:true,capabilities:{tools:client.definitions},clientToolNames:client.names,clientReply:client.clientReply,
  verify(model,trace){
   assert.deepEqual(model,lab.model);
   const completed=trace.filter(t=>t.event==='tool_call_completed');
   for(const name of client.names)assert(completed.some(t=>t.name==='client_'+name&&!t.isError),name);
   assert(completed.some(t=>t.name==='client_run_optimization'&&t.isError),'OPTIMIZATION_ERROR_NOT_PROPAGATED');
  }
 }});
 assert.equal(turn,6);assert(result);
 const item=await loadOptimization(request,result.optimization_id);
 assert.equal(item.sha256,result.record_sha256);
 assert.deepEqual(item.report.search,r.search);
 assert.notEqual(item.report.optimization_id,r.optimization_id);
 assert.deepEqual(await loadOptimization(request,r.optimization_id),reference);
 assert.equal((await other('/project/optimization/'+result.optimization_id)).status,404);
 const list=await invoke('remaining','list_optimization_analyses',{});
 assert.equal(list.isError,false);assert.equal(list.result.remainingSimulations,0);
 const exhausted=await invoke('budget','create_optimization',plan);
 assert(exhausted.isError);assert.match(exhausted.result,/OPTIMIZATION_SESSION_BUDGET/);
 assert.deepEqual((await openModelLab(request)).identity(),identity);
 const history=await recoverHistoricalMessages(request,journal.conversationId);assert(history.some(m=>m.type==='agent_text'));
 return {grant,item,result,journalId:journal.conversationId,history};
}
export async function reopenOptimizationTools(request,state){
 assert.deepEqual(await loadOptimization(request,state.item.report.optimization_id),state.item);
 assert.deepEqual(await recoverHistoricalMessages(request,state.journalId),state.history);
 const lab=await openModelLab(request),client=createOptimizationTools(request,lab,{...state.grant,optimization_ids:[state.item.report.optimization_id]});
 const value=await client.clientReply({type:'tool_call_request',callId:'reopen',toolName:'get_optimization_report',arguments:{optimization_id:state.item.report.optimization_id}},lab.model);
 assert.equal(value.isError,false);assert.deepEqual(value.result,state.result);
 console.log('BUFFALO_B1_MERLIN_DYNAMIC_OPTIMIZATION_REOPENED '+JSON.stringify({optimization_id:state.item.report.optimization_id,revision:state.item.report.base.revision,evaluations:state.result.evaluations,termination:state.result.termination,best:state.result.best_evaluated,provider:'controlled',model_updated:false,commercial_calls:0}));
}
