import assert from 'node:assert/strict';
export function verifyPlannerHistory(wire,prior,runInfo){
 const actions=prior.filter(a=>a.kind==='planner').flatMap(a=>JSON.parse(a.response).choices[0].message.tool_calls??[]);
 const messages=wire.messages;
 for(const [i,action] of actions.entries()){
  const matching=messages.flatMap((m,index)=>m.role==='assistant'&&Array.isArray(m.tool_calls)&&m.tool_calls.some(t=>t.id===action.id)?[{m,index}]:[]);
  assert.equal(matching.length,1,'PRIOR_ASSISTANT_ACTION_MISSING');
  assert.deepEqual(matching[0].m.tool_calls,[action],'PRIOR_ASSISTANT_ACTION_CHANGED');
  const tools=messages.flatMap((m,index)=>m.role==='tool'&&m.tool_call_id===action.id?[{m,index}]:[]);
  assert.equal(tools.length,1,'PRIOR_TOOL_RESULT_MISSING');assert(tools[0].index>matching[0].index,'PRIOR_TOOL_ORDER');
  const data=JSON.parse(tools[0].m.content);
  if(i===0)assert.deepEqual(data,{...runInfo,count:runInfo.runs.length},'RUN_INFO_RESULT_CHANGED');
  if(i===1){assert(typeof data.filePath==='string'&&/variable_data_[^/\\]+\.json$/.test(data.filePath),'CACHE_RESULT_MISSING');assert(typeof data.message==='string');}
  if(i===2){
   const nested=prior.filter(a=>a.kind==='engine');assert(nested.length===1||nested.length===2);
   const parsed=JSON.parse(JSON.parse(nested.at(-1).response).choices[0].message.content);
   assert(typeof data.textContent==='string'&&data.textContent.includes(parsed.response),'NESTED_OUTPUT_MISSING');
   assert.equal(data.feedbackInformationRequired,parsed.feedbackInformationRequired,'NESTED_FLAG_CHANGED');
  }
 }
 assert.equal(messages.filter(m=>m.role==='tool').length,actions.length,'UNEXPECTED_TOOL_HISTORY');
 return actions.length;
}
