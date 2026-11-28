import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {verifyPlannerHistory,verifyFrozenPlannerWire,verifyThreeWayReceipt} from './dispatch-history.mjs';
test('binds actual prior tool actions and run info; rejects mutation or extra tool history',()=>{
 const action={id:'actual',type:'function',function:{name:'get_run_info',arguments:'{}'}},runInfo={runs:[{id:'a',name:'A'}]};
 const prior=[{kind:'planner',response:JSON.stringify({choices:[{message:{tool_calls:[action]}}]})}];
 const wire={messages:[{role:'assistant',tool_calls:[action]},{role:'tool',tool_call_id:'actual',content:JSON.stringify({...runInfo,count:1})}]};
 assert.equal(verifyPlannerHistory(wire,prior,runInfo),1);
 for(const mutate of [w=>w.messages[0].tool_calls[0].function.arguments='{"wrong":true}',w=>w.messages[1].content='{}',w=>w.messages.reverse(),w=>w.messages.push(w.messages[1])]){const w=structuredClone(wire);mutate(w);assert.throws(()=>verifyPlannerHistory(w,prior,runInfo));}
});
test('final tool message must contain latest actual nested response and flag',()=>{
 const action=(id,name)=>({id,type:'function',function:{name,arguments:'{}'}}),actions=[action('a','get_run_info'),action('b','get_variable_data'),action('c','discuss_model_across_runs')];
 const runInfo={runs:[]},prior=actions.map(a=>({kind:'planner',response:JSON.stringify({choices:[{message:{tool_calls:[a]}}]})}));
 prior.push({kind:'engine',response:JSON.stringify({choices:[{message:{content:JSON.stringify({response:'fresh-marker',feedbackInformationRequired:false})}}]})});
 const data=[{...runInfo,count:0},{filePath:'/tmp/variable_data_id.json',message:'Saved'},{textContent:'<p>fresh-marker</p>\n',feedbackInformationRequired:false}];
 const wire={messages:actions.flatMap((a,i)=>[{role:'assistant',tool_calls:[a]},{role:'tool',tool_call_id:a.id,content:JSON.stringify(data[i])}])};
 assert.equal(verifyPlannerHistory(wire,prior,runInfo),3);
 const bad=structuredClone(wire);bad.messages.at(-1).content=JSON.stringify({...data[2],feedbackInformationRequired:true});assert.throws(()=>verifyPlannerHistory(bad,prior,runInfo));
 bad.messages.at(-1).content=JSON.stringify({...data[2],textContent:'old-marker'});assert.throws(()=>verifyPlannerHistory(bad,prior,runInfo));
 bad.messages.at(-1).content=JSON.stringify({...data[2],textContent:data[2].textContent+'old-marker'});assert.throws(()=>verifyPlannerHistory(bad,prior,runInfo));
 for(const messages of [[...wire.messages.slice(2,4),...wire.messages.slice(0,2),...wire.messages.slice(4)],[...wire.messages.slice(4),...wire.messages.slice(0,4)],[wire.messages[0],{role:'user',content:'injected'},...wire.messages.slice(1)]])assert.throws(()=>verifyPlannerHistory({messages},prior,runInfo));
});

test('whole planner wire matches frozen template except exact observed tool event text',()=>{
 const template={messages:[{role:'system',content:'fixed'},{role:'assistant',tool_calls:[{id:'a'}]},{role:'tool',tool_call_id:'a',content:'old'}],max_completion_tokens:2048,tools:[]};
 const events=[{type:'tool_call_completed',callId:'a',isError:false,result:[{type:'text',text:'fresh'}]}];
 const wire=structuredClone(template);wire.messages[2].content='fresh';
 assert.equal(verifyFrozenPlannerWire(wire,template,events).linked_tools,1);
 for(const mutate of [w=>w.messages[0].content='altered',w=>w.messages[2].content='old',w=>w.max_completion_tokens=1,w=>w.tools.push({name:'extra'}),w=>w.messages.push({role:'user',content:'injected'})]){
  const w=structuredClone(wire);mutate(w);assert.throws(()=>verifyFrozenPlannerWire(w,template,events));
 }
 assert.throws(()=>verifyFrozenPlannerWire(wire,template,[]));
 const bad=structuredClone(events);bad[0].callId='wrong';assert.throws(()=>verifyFrozenPlannerWire(wire,template,bad));
});
test('host capture and engine receipt hash chain rejects absent or altered digests and schema',()=>{
 const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
 const wire={response_format:{json_schema:{type:'object'}},messages:[]},a={kind:'engine',request:JSON.stringify(wire),request_sha:hash(wire)},c={wire,wire_sha256:hash(wire)},r={channel:'original-engine',request_sha256:hash(wire),schema_sha256:hash(wire.response_format.json_schema),invocation_id:'id'};
 assert.equal(verifyThreeWayReceipt(a,c,r).status,'HOST_CAPTURE_ENGINE_RECEIPT_MATCH');
 for(const mutate of [x=>delete x.request_sha256,x=>x.request_sha256='bad',x=>x.schema_sha256='bad',x=>x.channel='planner',x=>delete x.invocation_id]){const bad=structuredClone(r);mutate(bad);assert.throws(()=>verifyThreeWayReceipt(a,c,bad));}
 assert.throws(()=>verifyThreeWayReceipt({...a,request:'{}'},c,r));assert.throws(()=>verifyThreeWayReceipt(a,{...c,wire_sha256:'bad'},r));
 assert.equal(verifyThreeWayReceipt({...a,kind:'planner'},c,{}).status,'HOST_CAPTURE_MATCH_PLANNER_RECEIPT_NO_HASH');
});
