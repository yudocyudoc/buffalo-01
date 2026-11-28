import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyPlannerHistory} from './dispatch-history.mjs';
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
 const data=[{...runInfo,count:0},{filePath:'/tmp/variable_data_id.json',message:'Saved'},{textContent:'<p>fresh-marker</p>',feedbackInformationRequired:false}];
 const wire={messages:actions.flatMap((a,i)=>[{role:'assistant',tool_calls:[a]},{role:'tool',tool_call_id:a.id,content:JSON.stringify(data[i])}])};
 assert.equal(verifyPlannerHistory(wire,prior,runInfo),3);
 const bad=structuredClone(wire);bad.messages.at(-1).content=JSON.stringify({...data[2],feedbackInformationRequired:true});assert.throws(()=>verifyPlannerHistory(bad,prior,runInfo));
 bad.messages.at(-1).content=JSON.stringify({...data[2],textContent:'old-marker'});assert.throws(()=>verifyPlannerHistory(bad,prior,runInfo));
});
