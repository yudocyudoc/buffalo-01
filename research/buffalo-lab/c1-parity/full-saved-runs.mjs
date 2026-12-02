import assert from 'node:assert/strict';
import {marked} from 'marked';
import {sha} from './semantic-live-plan.mjs';
import {SAVED_RUN_TOOLS,SAVED_RUN_ENGINE_TOOLS,SAVED_RUN_FACT_TOOLS,SAVED_RUN_SELDON_TOOLS,responseDiagnostic} from '../../../infra/full-runtime/gateway.mjs';
import {toolResultToText} from '../../../agent/utilities/ToolResultFormatter.js';
import {FULL_ALIAS_ERROR,FULL_RUN_ALIASES,FULL_SAVED_RUN_ALIASES} from '../../../agent/tools/builtin/fullSavedRunAliases.js';

const toolNames=new Set([...SAVED_RUN_TOOLS,...SAVED_RUN_ENGINE_TOOLS]);
const normalize=name=>name.toLowerCase().replace(/\s+/g,'_');
const response=attempt=>JSON.parse(attempt.response).choices[0];
const plannerTurns=attempts=>attempts.filter(a=>a.kind==='planner').map(response);
const actions=attempts=>plannerTurns(attempts).flatMap(turn=>turn.message.tool_calls??[]);

export class SavedRunRequestError extends Error{}

export function savedRunClient(selected,identity){
 assert(identity===undefined||identity===FULL_SAVED_RUN_ALIASES,'FULL_RUN_IDENTITY_CONTRACT');
 const aliases=identity===FULL_SAVED_RUN_ALIASES;
 if(aliases)assert(selected.length===2&&new Set(selected.map(run=>run.id)).size===2,'FULL_ALIAS_PAIR');
 const saved=new Map(selected.map((run,index)=>[aliases?FULL_RUN_ALIASES[index]:run.id,{...run,name:index===0?'Baseline':'Intervention',
  variables:run.model.variables.map(v=>v.name).filter(name=>Array.isArray(run.run.series[normalize(name)]))
 }]));
 function select(ids,bindings){
  if(bindings&&Array.isArray(ids))for(const id of ids)bindings.push({requested_id:id,native_run_id:saved.get(id)?.id??null});
  if(!Array.isArray(ids)||new Set(ids).size!==ids.length||ids.some(id=>!saved.has(id)))throw new SavedRunRequestError(aliases?FULL_ALIAS_ERROR:'FULL_UNKNOWN_SAVED_RUN');
  return ids.map(id=>[id,saved.get(id)]);
 }
 return (message,bindings)=>{
  switch(message.type){
   case 'get_run_info':
    return {runs:select([...saved.keys()],bindings).map(([id,{name,variables}])=>({id,name,variables}))};
   case 'feedback_request':{
    const runs=select(Array.isArray(message.runIds)&&message.runIds.length===0?[...saved.keys()]:message.runIds,bindings);
    const feedback=runs.map(([id,run])=>aliases?{...run.feedback.content,run_alias:id}:run.feedback.content);
    return {runIds:runs.map(([id])=>id),feedbackContent:structuredClone(feedback.length===1?feedback[0]:feedback)};
   }
   case 'get_variable_data':
    if(!Array.isArray(message.variableNames)||message.variableNames.some(n=>typeof n!=='string'))throw new SavedRunRequestError('FULL_VARIABLES');
    if(message.detailed!==undefined&&typeof message.detailed!=='boolean')throw new SavedRunRequestError('FULL_DETAIL_MODE');
    return Object.fromEntries(select(message.runIds,bindings).map(([id,{run}])=>{
     const times=run.series.time, count=Math.min(times.length,message.detailed?200:50);
     const indices=Array.from({length:count},(_,i)=>count===1?0:Math.round(i*(times.length-1)/(count-1)));
     const columns={time:indices.map(i=>times[i])};
     for(const name of message.variableNames){
      const key=normalize(name), values=Object.hasOwn(run.series,key)?run.series[key]:null;
      if(key!=='time'&&Array.isArray(values))Object.defineProperty(columns,name,{value:indices.map(i=>values[i]),enumerable:true});
     }
     return [id,columns];
    }));
   default:throw Error('FULL_SAVED_RUNS_READ_ONLY');
  }
 };
}

export function fullOfferedTools(wire,{facts=false,comparisonArm=null,analysisLab=false}={}){
 const offered=new Set((wire.tools??[]).map(tool=>tool.function.name));
 assert([...offered].every(name=>(toolNames.has(name)||(facts&&SAVED_RUN_FACT_TOOLS.includes(name))||(analysisLab&&name==='discuss_with_mentor'))),'FULL_TOOL_SCOPE');
 if(comparisonArm){
  assert(SAVED_RUN_FACT_TOOLS.every(n=>offered.has(n)),'FULL_COMPARISON_FACTS_REQUIRED');
  assert(SAVED_RUN_SELDON_TOOLS.every(n=>offered.has(n)===(comparisonArm==='full')),'FULL_COMPARISON_SELDON_SCOPE');
 }
 return offered;
}

export function validateFullPlanner(result,wire,prior,options){
 const diagnostic=responseDiagnostic(result,fullOfferedTools(wire,options));
 assert.equal(diagnostic.status,'OK','FULL_PLANNER_RESPONSE: '+diagnostic.failed_predicates.join(', '));
 const ids=new Set(actions(prior).map(call=>call.id));
 assert((result.choices[0].message.tool_calls??[]).every(call=>!ids.has(call.id)),'FULL_TOOL_ID_REPLAY');
}

export function verifyFullPlannerHistory(wire,prior,{sessionId,events,requests},question){
 const turns=plannerTurns(prior);
 const calls=actions(prior);
 assert(wire.messages.some(m=>m.role==='user'&&typeof m.content==='string'&&m.content.startsWith(question)),'FULL_PILOT_QUESTION');
 assert.equal(events.length,calls.length,'FULL_WS_TOOL_COUNT');
 for(const [i,call] of calls.entries()){
  const event=events[i];
  assert(event.sessionId===sessionId&&event.type==='tool_call_completed'&&event.callId===call.id&&event.toolName===call.function.name,'FULL_WS_TOOL_IDENTITY');
 }
 const results=new Map(events.map(e=>[e.callId,toolResultToText(e.result)]));
 const observed=wire.messages.filter(m=>m.role==='tool'||(m.role==='assistant'&&m.tool_calls?.length))
  .map(m=>m.role==='tool'?['tool',m.tool_call_id,m.content]:['assistant',m.content??'',m.tool_calls]);
 const expected=turns.filter(t=>t.message.tool_calls?.length).flatMap(({message:m})=>[
  ['assistant',m.content??'',m.tool_calls],...m.tool_calls.map(call=>['tool',call.id,results.get(call.id)])
 ]);
 assert.deepEqual(observed,expected,'FULL_ASSISTANT_AND_TOOL_HISTORY');
 return {status:'FULL_SESSION_HISTORY_MATCH',wire_sha256:sha(wire),tool_event_sha256:events.map(sha),client_request_sha256:requests.map(sha)};
}

export function verifyFullEngineTurn(prior,comparisonArm=null,analysisLab=false){
 const last=plannerTurns(prior).at(-1);
 assert(last?.message.tool_calls?.some(call=>(SAVED_RUN_ENGINE_TOOLS.includes(call.function.name)||(analysisLab&&call.function.name==='discuss_with_mentor'))&&(comparisonArm!=='direct'||!SAVED_RUN_SELDON_TOOLS.includes(call.function.name))),'FULL_ENGINE_TOOL_REQUIRED');
}

export function verifyFullTrace(attempts,tools){
 const expected=actions(attempts).flatMap(call=>[
  ['tool_call_notification',call.id,call.function.name],
  ['tool_call_completed',call.id,call.function.name]
 ]);
 assert.deepEqual(tools.map(t=>[t.event,t.callId,t.name]),expected,'FULL_TRACE_IDENTITY');
}

export function verifyFullTerminal(attempts,result,sessionId){
 assert.equal(result.session_id,sessionId,'FULL_SESSION_IDENTITY');
 assert.equal(result.terminal_verified,true,'FULL_TERMINAL_UNVERIFIED');
 assert.equal(result.updated,0,'FULL_RUN_MUTATED');
 verifyFullTrace(attempts,result.tools);
 assert.equal(attempts.at(-1).kind,'planner');
 const last=response(attempts.at(-1));
 assert.equal(last.finish_reason,'stop');
 assert.equal(result.output,marked.parse(last.message.content,{async:false}),'FULL_TERMINAL_IDENTITY');
 return {output:result.output,semantic_accuracy:'not_measured'};
}
