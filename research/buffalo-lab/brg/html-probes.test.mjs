import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyPlannerHistory} from '../c1-parity/dispatch-history.mjs';
function historyFixture({single=false,unresolved=false,response='fresh-marker',projection='<p>fresh-marker</p>\n'}={}){
 const actions=['get_run_info','get_variable_data','discuss_model_across_runs'].map((name,i)=>({id:'a'+i,type:'function',function:{name,arguments:'{}'}}));
 const runInfo={runs:[]};
 const prior=actions.map(x=>({kind:'planner',response:JSON.stringify({choices:[{message:{tool_calls:[x]}}]})}));
 const engine=(response,flag)=>({kind:'engine',response:JSON.stringify({choices:[{message:{content:JSON.stringify({response,feedbackInformationRequired:flag})}}]})});
 if(!single)prior.push(engine('historical-marker',true));
 prior.push(engine(response,unresolved));
 const prefix=single&&unresolved?'<b><i>Please re-run the model to compute the information we need to answer your question.</i></b><br/>':'';
 const data=[{...runInfo,count:0},{filePath:'/tmp/variable_data_a.json',message:'Saved'},{textContent:prefix+projection,feedbackInformationRequired:unresolved}];
 const wire={messages:actions.flatMap((x,i)=>[{role:'assistant',tool_calls:[x]},{role:'tool',tool_call_id:x.id,content:JSON.stringify(data[i])}]),max_completion_tokens:2048,tools:[]};
 const template=structuredClone(wire);for(const m of template.messages.filter(m=>m.role==='tool'))m.content='historical';
 const events=wire.messages.filter(m=>m.role==='tool').map(m=>({type:'tool_call_completed',callId:m.tool_call_id,isError:false,result:[{type:'text',text:m.content}]}));
 return {prior,runInfo,wire,template,events,data};
}

function alternative(f,text){
 const w=structuredClone(f.wire);w.messages.at(-1).content=JSON.stringify({...f.data[2],textContent:text});return w;
}
test('BRG-03 HTML is preserved exactly across one and two nested results',()=>{
 for(const single of [true,false])for(const unresolved of [true,false]){
  const f=historyFixture({single,unresolved,response:'<b>fresh</b>',projection:'<b>fresh</b>'});
  // Mutant must fail on the designated witness even before the positive control.
  const wrong=f.data[2].textContent.replace('<b>fresh</b>','<p><b>fresh</b></p>\n');
  assert.throws(()=>verifyPlannerHistory(alternative(f,wrong),f.prior,f.runInfo),{code:'ERR_ASSERTION',message:/^NESTED_OUTPUT_OR_FLAG_CHANGED(?:\n|$)/},'BRG_MUTATION_WITNESS_HTML');
  assert.equal(verifyPlannerHistory(f.wire,f.prior,f.runInfo),3);
 }
});
test('BRG-03 plain and Markdown project to exact HTML',()=>{
 for(const single of [true,false])for(const unresolved of [true,false])for(const [response,projection] of [['fresh','<p>fresh</p>\n'],['**fresh**','<p><strong>fresh</strong></p>\n']]){
  const f=historyFixture({single,unresolved,response,projection});assert.equal(verifyPlannerHistory(f.wire,f.prior,f.runInfo),3);
  const wrong=f.data[2].textContent.replace(projection,response);
  assert.throws(()=>verifyPlannerHistory(alternative(f,wrong),f.prior,f.runInfo),/NESTED_OUTPUT_OR_FLAG_CHANGED/);
 }
});
