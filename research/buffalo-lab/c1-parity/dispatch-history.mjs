import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {marked} from 'marked';
export function verifyPlannerHistory(wire,prior,runInfo){
 const actions=prior.filter(a=>a.kind==='planner').flatMap(a=>JSON.parse(a.response).choices[0].message.tool_calls??[]);
 const messages=wire.messages;let previous=-1;
 for(const [i,action] of actions.entries()){
  const matching=messages.flatMap((m,index)=>m.role==='assistant'&&Array.isArray(m.tool_calls)&&m.tool_calls.some(t=>t.id===action.id)?[{m,index}]:[]);
  assert.equal(matching.length,1,'PRIOR_ASSISTANT_ACTION_MISSING');
  assert.deepEqual(matching[0].m.tool_calls,[action],'PRIOR_ASSISTANT_ACTION_CHANGED');
  const tools=messages.flatMap((m,index)=>m.role==='tool'&&m.tool_call_id===action.id?[{m,index}]:[]);
  assert.equal(tools.length,1,'PRIOR_TOOL_RESULT_MISSING');assert.equal(tools[0].index,matching[0].index+1,'PRIOR_TOOL_ADJACENCY');assert(matching[0].index>previous,'PRIOR_ACTION_ORDER');previous=tools[0].index;
  const data=JSON.parse(tools[0].m.content);
  if(i===0)assert.deepEqual(data,{...runInfo,count:runInfo.runs.length},'RUN_INFO_RESULT_CHANGED');
  if(i===1){assert(typeof data.filePath==='string'&&/variable_data_[^/\\]+\.json$/.test(data.filePath),'CACHE_RESULT_MISSING');assert(typeof data.message==='string');}
  if(i===2){
   const nested=prior.filter(a=>a.kind==='engine');assert(nested.length===1||nested.length===2);
   const parsed=JSON.parse(JSON.parse(nested.at(-1).response).choices[0].message.content);
   // Match the original ILE's documented text-to-HTML projection, not a substring.
   let text=/<[a-z/][^>]*>/i.test(parsed.response)?parsed.response:marked.parse(parsed.response,{async:false});
   if(nested.length===1&&parsed.feedbackInformationRequired)text='<b><i>Please re-run the model to compute the information we need to answer your question.</i></b><br/>'+text;
   assert.deepEqual(data,{textContent:text,feedbackInformationRequired:parsed.feedbackInformationRequired},'NESTED_OUTPUT_OR_FLAG_CHANGED');
  }
 }
 assert.equal(messages.filter(m=>m.role==='tool').length,actions.length,'UNEXPECTED_TOOL_HISTORY');
 return actions.length;
}

// The original planner fixture uses stable action IDs. Historical request
// templates are pinned, but dynamic tool results MUST come from this WS session,
// never from the historical capture. Compare every other wire field exactly.
export function verifyFrozenPlannerWire(wire,template,events){
 const expected=structuredClone(template);
 const toolMessages=expected.messages.filter(m=>m.role==='tool');
 assert.equal(events.length,toolMessages.length,'WS_TOOL_EVENT_COUNT');
 const ids=new Set();
 for(const [i,m] of toolMessages.entries()){
  const event=events[i];
  assert.equal(event.type,'tool_call_completed');
  assert.equal(event.callId,m.tool_call_id,'WS_TOOL_ID_MISMATCH');
  assert(!ids.has(event.callId));ids.add(event.callId);
  assert.equal(event.isError,false);
  assert(Array.isArray(event.result)&&event.result.length===1&&event.result[0].type==='text'&&typeof event.result[0].text==='string','WS_TOOL_RESULT_SHAPE');
  // Original manual loop converts single text block to its text unchanged.
  m.content=event.result[0].text;
 }
 assert.deepEqual(wire,expected,'FROZEN_PLANNER_WIRE_MISMATCH');
 return {wire_sha256:hash(wire),tool_event_sha256:events.map(hash),linked_tools:toolMessages.length};
}
// Dynamic IDs and actual event text only. Static wire fields remain pinned.
export function verifyDynamicPlannerWire(wire,template,prior,events){
 const expected=structuredClone(template);
 const actions=prior.filter(a=>a.kind==='planner').flatMap(a=>JSON.parse(a.response).choices[0].message.tool_calls??[]);
 const pairs=expected.messages.flatMap((m,i)=>m.role==='assistant'&&m.tool_calls?.length?[i]:[]);
 assert.equal(pairs.length,actions.length,'DYNAMIC_ACTION_COUNT');
 assert.equal(events.length,actions.length,'WS_TOOL_EVENT_COUNT');
 assert.equal(new Set(actions.map(a=>a.id)).size,actions.length,'DYNAMIC_ACTION_DUPLICATE');
 if(events.length){
  const session=events[0].sessionId;
  assert(typeof session==='string'&&/^sess_[a-f0-9]{32}$/.test(session),'WS_EVENT_SESSION');
  assert(events.every(e=>e.sessionId===session),'WS_EVENT_SESSION_MISMATCH');
 }
 for(const [j,i] of pairs.entries()){
  const a=actions[j],m=expected.messages[i],t=expected.messages[i+1],event=events[j];
  assert.equal(m.tool_calls.length,1);assert.equal(t.role,'tool');assert.equal(t.tool_call_id,m.tool_calls[0].id);
  assert.equal(a.function.name,m.tool_calls[0].function.name,'DYNAMIC_ACTION_NAME');
  assert.deepEqual(JSON.parse(a.function.arguments),JSON.parse(m.tool_calls[0].function.arguments),'DYNAMIC_ACTION_ARGUMENTS');
  assert.equal(event.toolName,a.function.name,'WS_TOOL_NAME_MISMATCH');
  m.tool_calls=[structuredClone(a)];t.tool_call_id=a.id;
 }
 return verifyFrozenPlannerWire(wire,expected,events);
}
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function verifyThreeWayReceipt(attempt,call,receipt){
 const rawHash=createHash('sha256').update(attempt.request).digest('hex');
 assert.equal(attempt.request_sha,rawHash,'HOST_REQUEST_HASH_MISMATCH');
 assert.equal(call.wire_sha256,rawHash,'CAPTURE_REQUEST_HASH_MISMATCH');
 assert.equal(JSON.stringify(call.wire),attempt.request,'HOST_CAPTURE_BYTES_MISMATCH');
 if(attempt.kind==='engine'){
  assert.equal(receipt.channel,'original-engine');
  assert.equal(receipt.request_sha256,rawHash,'ENGINE_RECEIPT_HASH_MISMATCH');
  assert.equal(receipt.schema_sha256,hash(call.wire.response_format.json_schema),'ENGINE_RECEIPT_SCHEMA_MISMATCH');
  assert(typeof receipt.invocation_id==='string'&&receipt.invocation_id.length>0);
  return {status:'HOST_CAPTURE_ENGINE_RECEIPT_MATCH',request_sha256:rawHash,schema_sha256:receipt.schema_sha256,invocation_id:receipt.invocation_id};
 }
 assert.notEqual(receipt.channel,'original-engine');
 if(Object.hasOwn(receipt,'request_sha256'))assert.equal(receipt.request_sha256,rawHash);
 return {status:Object.hasOwn(receipt,'request_sha256')?'HOST_CAPTURE_PLANNER_RECEIPT_MATCH':'HOST_CAPTURE_MATCH_PLANNER_RECEIPT_NO_HASH',request_sha256:rawHash};
}
