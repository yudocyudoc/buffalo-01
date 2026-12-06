// Actual original WebSocket + native Simlin service + project persistence.
// Scripted provider checks integration only, never autonomous reasoning.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {openModelLab} from './model-lab-client.mjs';
import {saveSensitivity,loadSensitivity} from './sensitivity-client.mjs';
import {randomUUID} from 'node:crypto';
import {session} from './test-session.mjs';
import {createConversationJournal,recoverHistoricalMessages} from './conversation-client.mjs';

const parameter='our desired safety margin';
const columns=['Our Weapons','Their Weapons'];
const fixture=()=>JSON.parse(readFileSync(new URL('../../evals/categories/feedbackExplanationData/armsRace.json',import.meta.url))).model;
const requireSeries=(run,margin)=>{
 let x=10,y=0;
 const xs=run.series.our_weapons,ys=run.series.their_weapons;
 assert.equal(xs.length,401);assert.equal(ys.length,401);
 for(let i=0;i<401;i++){
  assert.equal(run.series.time[i],i*0.125);
  assert(Math.abs(xs[i]-x)<1e-8*Math.max(1,Math.abs(x)));
  assert(Math.abs(ys[i]-y)<1e-8*Math.max(1,Math.abs(y)));
  [x,y]=[x+0.125*((1+margin)*y-x)/5,y+0.125*(1.2*x-y)/5];
 }
};
export async function exerciseModelLab(request,other,key,useProvider){
 const initial=fixture();initial.specs.integrationMethod='Euler';
 const lab=await openModelLab(request,{initialModel:initial});
 const base=lab.identity();
 const journal=await createConversationJournal(request,{mode:'sfd',agent:'merlin',provider:'cloudflare'},base);
 const runIds=[];let turn=0;
 const prompt='Simulate the current model, change our desired safety margin to 0.1, simulate again, then compare both observed weapons trajectories and obtain feedback for the revised model.';
 // IDs are supplied only by successful native run responses.
 const steps=[
  ()=>['run_model',{}],
  ()=>['get_run_info',{}],
  ()=>['edit_variables',{operation:'update',data:[{name:parameter,equation:'0.1'}]}],
  ()=>['run_model',{}],
  ()=>['get_run_info',{}],
  ()=>['get_variable_data',{variableNames:columns,runIds:[...runIds],detailed:true}],
  ()=>['get_feedback_information',{runIds:[runIds[1]]}]
 ];
 useProvider((model,wire)=>{
  assert(!wire.response_format,'LAB_UNEXPECTED_ENGINE_INFERENCE');
  if(turn>0)assert(wire.messages.some(m=>m.role==='tool'&&m.tool_call_id==='lab-'+turn),'LAB_MISSING_TOOL_RESULT');
  const message={role:'assistant'};
  if(turn<steps.length){
   const [name,args]=steps[turn++]();
   assert(wire.tools.some(t=>t.function.name===name),name);
   message.tool_calls=[{type:'function',id:'lab-'+turn,function:{name,arguments:JSON.stringify(args)}}];
  }else message.content='Controlled provider completed the requested model-lab operations.';
  return {model,usage:{prompt_tokens:50,completion_tokens:20},choices:[{index:0,finish_reason:message.tool_calls?'tool_calls':'stop',message}]};
 });
 const scenario={message:prompt,requireTerminal:true,async clientRequest(message,model){
  const result=await lab.clientRequest(message,model);
  if(message.type==='run_model')runIds.push(result.runId);
  if(message.type==='get_variable_data')assert.deepEqual(Object.keys(result),runIds);
  return result;
 },verify(model,tools){
  assert.equal(model.variables.find(v=>v.name===parameter).equation,'0.1');
  assert.equal(runIds.length,2);
  for(const name of ['run_model','get_run_info','edit_variables','get_variable_data','get_feedback_information'])
   assert(tools.some(t=>t.event==='tool_call_completed'&&t.name===name&&!t.isError),name);
 }};
 await session({mode:'sfd',key,agent:'merlin',edit:true,model:lab.model,save:lab.save,journal,scenario,
  deadline:Date.now()+120000});
 const revised=lab.identity();
 assert(revised.revision>base.revision);assert.notEqual(revised.model_sha256,base.model_sha256);
 const records=[];
 for(const id of runIds){
  const response=await request('/project/runs/'+id);assert.equal(response.status,200);records.push(await response.json());
 }
 assert.deepEqual(records.map(r=>r.revision),[base.revision,revised.revision]);
 assert.deepEqual(records.map(r=>r.model_sha256),[base.model_sha256,revised.model_sha256]);
 requireSeries(records[0],0.2);requireSeries(records[1],0.1);
 assert.notEqual(records[0].series.our_weapons.at(-1),records[1].series.our_weapons.at(-1));
 // Negative controls use the actual storage and the same client.
 await assert.rejects(lab.clientRequest({type:'feedback_request',runIds},lab.model),/LAB_COMPARATIVE_FEEDBACK_UNSUPPORTED/);
 await assert.rejects(lab.clientRequest({type:'feedback_request',runIds:[runIds[0]]},lab.model),/LAB_FEEDBACK_MODEL_MISMATCH/);
 await assert.rejects(lab.clientRequest({type:'get_variable_data',runIds:[runIds[0]],variableNames:['not_a_variable']},lab.model),/LAB_VARIABLE_UNAVAILABLE/);
 await assert.rejects(lab.clientRequest({type:'run_model'},initial),/LAB_SESSION_MODEL_MISMATCH/);
 const otherLab=await openModelLab(other,{initialModel:initial});
 await assert.rejects(otherLab.clientRequest({type:'get_variable_data',runIds:[runIds[0]],variableNames:columns},otherLab.model),/LAB_RUN_UNAVAILABLE_404/);
 const history=await recoverHistoricalMessages(request,journal.conversationId);
 assert(history.some(x=>x.type==='agent_text'));
 return {runIds,records,base,revised,conversationId:journal.conversationId,history};
}
export async function reopenModelLab(request,state,other){
 const lab=await openModelLab(request);
 assert.deepEqual(lab.identity(),state.revised);
 const {runs}=await lab.clientRequest({type:'get_run_info'},lab.model);
 assert.deepEqual(runs.map(r=>r.id),state.runIds);
 const recovered=await lab.clientRequest({type:'get_variable_data',runIds:state.runIds,variableNames:columns,detailed:true},lab.model);
 for(const [i,id] of state.runIds.entries()){
  const response=await request('/project/runs/'+id);assert.equal(response.status,200);
  assert.deepEqual(await response.json(),state.records[i]);
  assert.equal(recovered[id]['Our Weapons'].at(-1),state.records[i].series.our_weapons.at(-1));
 }
 assert.deepEqual(await recoverHistoricalMessages(request,state.conversationId),state.history);
 // B1.2: sensitivity of the recovered immutable revision, with independent
 // scenario copies and real PySD. No current-model mutation or new inference.
 const plan={name:'Safety margin grid',method:'grid',numRuns:3,variables:[{variableName:parameter,distribution:'incremental',min:0.05,max:0.15}]};
 const grid=await saveSensitivity(request,lab.model,lab.identity(),plan,columns);
 const path='/project/sensitivity/'+grid.analysis_id;
 const put=(value,target=path,caller=request)=>caller(target,{method:'PUT',body:JSON.stringify(value)});
 assert.deepEqual(await loadSensitivity(request,grid.analysis_id),grid);
 assert.equal((await put(grid)).status,204);
 const changed=structuredClone(grid);changed.runs[0].series['Our Weapons'][1]+=1;
 assert.equal((await put(changed)).status,409);
 const invalid=structuredClone(grid);invalid.runs[0].series.time[1]=0;
 assert.equal((await put(invalid)).status,422);
 const missing=structuredClone(grid);missing.analysis_id=randomUUID();missing.base.revision=999;
 assert.equal((await put(missing,'/project/sensitivity/'+missing.analysis_id)).status,404);
 const wrong=structuredClone(grid);wrong.analysis_id=randomUUID();wrong.base.revision=state.base.revision;
 assert.equal((await put(wrong,'/project/sensitivity/'+wrong.analysis_id)).status,409);
 assert.equal((await other(path)).status,404);
 assert.equal((await put(grid,path,other)).status,404);
 assert.deepEqual(await (await other('/project/sensitivity')).json(),{items:[],next_after:null});
 assert.equal((await request(path,{method:'DELETE'})).status,405);
 assert.equal((await request(path,{method:'PUT',body:' '.repeat(512*1024+1)})).status,413);
 assert.equal(grid.base.model_sha256,state.revised.model_sha256);
 assert.deepEqual(grid.runs.map(r=>r.parameter_value),[0.05,0.1,0.15]);
 for(const run of grid.runs){
  requireSeries({series:{time:run.series.time,our_weapons:run.series['Our Weapons'],their_weapons:run.series['Their Weapons']}},run.parameter_value);
 }
 assert.deepEqual(lab.identity(),state.revised);
 assert.deepEqual((await lab.clientRequest({type:'get_run_info'},lab.model)).runs.map(r=>r.id),state.runIds);
 const middle=grid.runs[1].series['Our Weapons'];
 assert(middle.every((x,i)=>Math.abs(x-state.records[1].series.our_weapons[i])<1e-8*Math.max(1,Math.abs(x))));
 console.log('BUFFALO_B1_PYSD_SENSITIVITY_GRID '+JSON.stringify({analysis_id:grid.analysis_id,base:grid.base.model_sha256,values:grid.runs.map(r=>r.parameter_value),final:grid.runs.map(r=>r.series['Our Weapons'].at(-1)),samples:401,cross_backend_middle:'agreement_with_saved_simlin',commercial_calls:0}));
 console.log('BUFFALO_B1_NATIVE_MODEL_LAB_REOPENED '+JSON.stringify({provider:'controlled',commercial_calls:0,run_ids:state.runIds,revisions:[state.base.revision,state.revised.revision],scientific_scope:'Euler recurrence control; not Schoenberg reproduction or agent efficacy'}));
 return grid;
}
export async function reopenSensitivityReport(request,other,grid){
 const recovered=await loadSensitivity(request,grid.analysis_id);
 assert.deepEqual(recovered,grid);
 const list=await (await request('/project/sensitivity')).json();
 assert.deepEqual(list,{items:[{seq:1,analysis_id:grid.analysis_id,revision:grid.base.revision,model_sha256:grid.base.model_sha256}],next_after:null});
 assert.equal((await other('/project/sensitivity/'+grid.analysis_id)).status,404);
 console.log('BUFFALO_B1_SENSITIVITY_REPORT_REOPENED '+JSON.stringify({analysis_id:grid.analysis_id,revision:grid.base.revision,scenarios:grid.runs.length,source:'client-reported PySD',commercial_calls:0}));
}

