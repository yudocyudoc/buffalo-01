import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {verifyThreeWayReceipt,verifyPlannerHistory,verifyFrozenPlannerWire} from '../c1-parity/dispatch-history.mjs';

// Synthetic differential controls from Terra's review (c7f774e5), not WS evidence.
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function receiptFixture(){
 const wire={response_format:{json_schema:{type:'object'}},messages:[]};
 return {a:{kind:'engine',request:JSON.stringify(wire),request_sha:sha(wire)},c:{wire,wire_sha256:sha(wire)},r:{channel:'original-engine',request_sha256:sha(wire),schema_sha256:sha(wire.response_format.json_schema),invocation_id:'fixture'}};
}
test('BRG-01 valid receipt controls',()=>{
 const {a,c,r}=receiptFixture();
 assert.equal(verifyThreeWayReceipt(a,c,r).status,'HOST_CAPTURE_ENGINE_RECEIPT_MATCH');
 assert.equal(verifyThreeWayReceipt({...a,kind:'planner'},c,{}).status,'HOST_CAPTURE_MATCH_PLANNER_RECEIPT_NO_HASH');
 assert.equal(verifyThreeWayReceipt({...a,kind:'planner'},c,{request_sha256:sha(c.wire)}).status,'HOST_CAPTURE_PLANNER_RECEIPT_MATCH');
});
test('BRG-01 engine digest required',()=>{
 const {a,c,r}=receiptFixture();
 for(const digest of [undefined,'wrong']){
  const bad={...r};if(digest===undefined)delete bad.request_sha256;else bad.request_sha256=digest;
  assert.throws(()=>verifyThreeWayReceipt(a,c,bad),{code:'ERR_ASSERTION',message:/^ENGINE_RECEIPT_HASH_MISMATCH(?:\n|$)/},'BRG_MUTATION_WITNESS_DIGEST');
 }
});
test('BRG-01 planner optional digest and invocation boundary',()=>{
 const {a,c,r}=receiptFixture();
 assert.throws(()=>verifyThreeWayReceipt(a,c,{...r,invocation_id:''}));
 assert.throws(()=>verifyThreeWayReceipt({...a,kind:'planner'},c,r));
 assert.throws(()=>verifyThreeWayReceipt({...a,kind:'planner'},c,{request_sha256:'wrong'}));
});
function historyFixture({single=false,unresolved=false}={}){
 const actions=['get_run_info','get_variable_data','discuss_model_across_runs'].map((name,i)=>({id:'a'+i,type:'function',function:{name,arguments:'{}'}}));
 const runInfo={runs:[]};
 const prior=actions.map(x=>({kind:'planner',response:JSON.stringify({choices:[{message:{tool_calls:[x]}}]})}));
 const engine=(response,flag)=>({kind:'engine',response:JSON.stringify({choices:[{message:{content:JSON.stringify({response,feedbackInformationRequired:flag})}}]})});
 if(!single)prior.push(engine('historical-marker',true));
 prior.push(engine('fresh-marker',unresolved));
 const prefix=single&&unresolved?'<b><i>Please re-run the model to compute the information we need to answer your question.</i></b><br/>':'';
 const data=[{...runInfo,count:0},{filePath:'/tmp/variable_data_a.json',message:'Saved'},{textContent:prefix+'<p>fresh-marker</p>\n',feedbackInformationRequired:unresolved}];
 const wire={messages:actions.flatMap((x,i)=>[{role:'assistant',tool_calls:[x]},{role:'tool',tool_call_id:x.id,content:JSON.stringify(data[i])}]),max_completion_tokens:2048,tools:[]};
 const template=structuredClone(wire);for(const m of template.messages.filter(m=>m.role==='tool'))m.content='historical';
 const events=wire.messages.filter(m=>m.role==='tool').map(m=>({type:'tool_call_completed',callId:m.tool_call_id,isError:false,result:[{type:'text',text:m.content}]}));
 return {prior,runInfo,wire,template,events,data};
}
test('BRG-02 valid ordered history and wire',()=>{
 const f=historyFixture();
 assert.equal(verifyPlannerHistory(f.wire,f.prior,f.runInfo),3);
 assert.equal(verifyFrozenPlannerWire(f.wire,f.template,f.events).linked_tools,3);
});
test('BRG-02 ordered pairs required',()=>{
 const f=historyFixture(),m=f.wire.messages;
 const reordered={...f.wire,messages:[...m.slice(2,4),...m.slice(0,2),...m.slice(4)]};
 assert.throws(()=>verifyPlannerHistory(reordered,f.prior,f.runInfo),{code:'ERR_ASSERTION',message:/^PRIOR_ACTION_ORDER(?:\n|$)/},'BRG_MUTATION_WITNESS_ORDER');
});
test('BRG-02 event identity count and shape',()=>{
 const f=historyFixture();
 const changes=[
  e=>e.reverse(), e=>e.pop(), e=>e.push(e[0]), e=>e[1]=structuredClone(e[0]),
  e=>e[0].callId='wrong', e=>e[0].isError=true, e=>e[0].result[0].text='historical',
  e=>e[0].result.push({type:'text',text:'extra'})
 ];
 for(const change of changes){const e=structuredClone(f.events);change(e);assert.throws(()=>verifyFrozenPlannerWire(f.wire,f.template,e));}
});
test('BRG-03 valid latest response and flag',()=>{
 for(const unresolved of [false,true]){
  const f=historyFixture({unresolved});
  assert.equal(verifyPlannerHistory(f.wire,f.prior,f.runInfo),3);
 }
});
test('BRG-03 exact latest text required',()=>{
 const f=historyFixture();
 for(const text of ['historical-marker','<p>historical-marker</p>\n'+f.data[2].textContent,'prefix '+f.data[2].textContent,f.data[2].textContent+' suffix']){
  const w=structuredClone(f.wire);w.messages.at(-1).content=JSON.stringify({...f.data[2],textContent:text});
  assert.throws(()=>verifyPlannerHistory(w,f.prior,f.runInfo),{code:'ERR_ASSERTION',message:/^NESTED_OUTPUT_OR_FLAG_CHANGED(?:\n|$)/},'BRG_MUTATION_WITNESS_TEXT');
 }
});
test('BRG-03 unresolved single response flag',()=>{
 const f=historyFixture({single:true,unresolved:true});
 assert.equal(verifyPlannerHistory(f.wire,f.prior,f.runInfo),3);
 const w=structuredClone(f.wire);w.messages.at(-1).content=JSON.stringify({...f.data[2],feedbackInformationRequired:false});
 assert.throws(()=>verifyPlannerHistory(w,f.prior,f.runInfo),{code:'ERR_ASSERTION',message:/^NESTED_OUTPUT_OR_FLAG_CHANGED(?:\n|$)/});
});
