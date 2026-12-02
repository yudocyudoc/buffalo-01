import assert from 'node:assert/strict';
import test from 'node:test';
import {completion,MODEL_TOOLS} from './gateway.mjs';
import {GEMMA,GEMMA_OBSERVED_ALIAS} from '../private-merlin/gemma-response.mjs';
import {ENDPOINT} from '../private-merlin/protocol.mjs';

const tool=name=>({type:'function',function:{name,parameters:{type:'object'}}});
const req=()=>new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,
  messages:[{role:'user',content:'private prompt'}],tools:[tool('edit_variables'),tool('write_file')]})});
const textResponse=()=>({model:GEMMA_OBSERVED_ALIAS,usage:{prompt_tokens:9,completion_tokens:4,neurons:0.5},
  choices:[{finish_reason:'stop',message:{role:'assistant',content:'private reply'}}]});
async function invoke(run){
  let receipt;
  const response=await completion(req(),{run},initial=>{
    assert.equal(initial.status,'RESERVED');
    assert.equal(initial.usage,null);
    return 7;
  },(attempt,result)=>{
    assert.equal(attempt,7);
    receipt=result;
  });
  assert(receipt.request_bytes>0 && receipt.elapsed_ms>=0);
  assert(!JSON.stringify(receipt).includes('private'));
  return {response,receipt};
}
test('a denied reservation never reaches the binding or records a response',async()=>{
  assert.equal((await completion(req(),{run:()=>assert.fail()},()=>false,assert.fail)).status,403);
});
test('rejected tool calls preserve usage and identify the failed checks',async()=>{
  for(const [name,args,failed] of [['write_file','{}','tools_offered'],['edit_variables','[]','tool_arguments_valid'],
    ['edit_variables','private malformed arguments','tool_arguments_valid']]){
    const {response,receipt}=await invoke(async(model,wire)=>{
      assert.deepEqual(wire.tools.map(t=>t.function.name),['edit_variables']);
      return {...textResponse(),choices:[{finish_reason:'tool_calls',
        message:{role:'assistant',tool_calls:[{id:'private id',type:'function',function:{name,arguments:args}}]}}]};
    });
    assert.equal(response.status,422);
    assert.deepEqual(receipt.failed_predicates,[failed]);
    assert.equal(receipt.finish_reason,'tool_calls');
    assert.equal(receipt.response_model,GEMMA_OBSERVED_ALIAS);
    assert.deepEqual(receipt.usage,{prompt_tokens:9,completion_tokens:4});
    assert.equal(receipt.neurons,0.5);
  }
});
test('a truncated response retains independent observed counters, including over-budget output',async()=>{
  const result=textResponse();
  result.model='private model';
  result.choices[0].finish_reason='length';
  result.usage={completion_tokens:2051};
  const {response,receipt}=await invoke(()=>result);
  assert.equal(response.status,422);
  assert.equal(receipt.response_model,null);
  assert.equal(receipt.finish_reason,'length');
  assert.equal(receipt.status,'REJECTED');
  assert.deepEqual(receipt.usage,{prompt_tokens:null,completion_tokens:2051});
  assert.equal(receipt.neurons,null);
  assert.deepEqual(receipt.failed_predicates.sort(),
    ['completion_tokens_valid','finish_reason_valid','model_accepted','prompt_tokens_valid']);
});
test('a binding exception records only bounded provider metadata and consumes one attempt',async()=>{
  let calls=0;
  const {response,receipt}=await invoke(()=>{calls++;throw Object.assign(Error('private error'),{code:'123',status:503});});
  assert.equal(calls,1);
  assert.equal(response.status,422);
  assert.equal(receipt.reason,'AI_BINDING_EXCEPTION');
  assert.equal(receipt.provider_code,123);
  assert.equal(receipt.provider_http_status,503);
  assert.equal(receipt.usage,null);
});
test('accepted text and correlated tool responses pass through after recording',async()=>{
  for(const finish of ['stop','tool_calls']){
    const result=textResponse();
    if(finish==='tool_calls')result.choices=[{finish_reason:finish,message:{role:'assistant',content:null,
      tool_calls:[{id:'private id',type:'function',function:{name:'edit_variables',arguments:'{}'}}]}}];
    const {response,receipt}=await invoke(()=>result);
    assert.equal(response.status,200);
    assert.equal(receipt.status,'OK');
    assert.deepEqual(receipt.failed_predicates,[]);
    assert.deepEqual((await response.json()).choices[0].message,result.choices[0].message);
  }
});

test('editing, simulation and feedback tools preserve the original offered schemas',async()=>{
 const names=['get_current_model','read_model_section','edit_variables','edit_relationships','edit_specs','edit_modules','update_model','run_model','get_run_info','get_variable_data','read_file','get_feedback_information'];
 assert.deepEqual([...MODEL_TOOLS],names);
 const definitions=names.map(name=>({type:'function',function:{name,description:'original '+name,parameters:{type:'object',properties:{value:{type:'number'}}}}}));
 const request=new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,messages:[{role:'user',content:'test'}],tools:[...definitions,tool('write_file'),tool('generate_quantitative_model')]})});
 const response=await completion(request,{run:async(_model,wire)=>{
  assert.deepEqual(wire.tools,definitions);
  return {...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{type:'function',id:'simulation',function:{name:'run_model',arguments:'{}'}}]}}]};
 }},()=>1,()=>{});
 assert.equal(response.status,200);
});
test('a transport-supported tool not offered by the original session is still rejected',async()=>{
 const {response,receipt}=await invoke(()=>({...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{type:'function',id:'x',function:{name:'run_model',arguments:'{}'}}]}}]}));
 assert.equal(response.status,422);assert.deepEqual(receipt.failed_predicates,['tools_offered']);
});

test('generation requires engine permission and the specific original tool offered by the session',async()=>{
 for(const [offered,chosen,enabled,status] of [
   ['generate_quantitative_model','generate_quantitative_model',true,200],
   ['generate_qualitative_model','generate_qualitative_model',true,200],
   ['generate_qualitative_model','generate_qualitative_model',false,422],
   ['generate_quantitative_model','generate_quantitative_model',false,422],
   ['generate_quantitative_model','generate_qualitative_model',true,422],
   ['generate_ltm_narrative','generate_ltm_narrative',true,200],
   ['generate_ltm_narrative','generate_ltm_narrative',false,422]
 ]){
   const generation=tool(offered);
   const request=new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,messages:[{role:'user',content:'test'}],tools:[generation,tool('write_file')]})});
   const response=await completion(request,{run:async(_model,wire)=>{
     assert.deepEqual(wire.tools,enabled?[generation]:undefined);
     return {...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{type:'function',id:'g',function:{name:chosen,arguments:'{}'}}]}}]};
   }},()=>1,()=>{},{engineEnabled:enabled});
   assert.equal(response.status,status);
 }
});

test('comparison pilot grants only declared read-only tools and requires engine permission',async()=>{
 const names=['get_run_info','get_variable_data','discuss_model_across_runs','get_feedback_information','read_file','edit_variables','run_model','generate_ltm_narrative','discuss_model_with_seldon'];
 for(const [compare,engine,declare,chosen,status] of [
  [true,true,true,'discuss_model_across_runs',200],
  [true,false,true,'discuss_model_across_runs',422],
  [false,true,true,'discuss_model_across_runs',422],
  [true,true,false,'discuss_model_across_runs',422],
  [true,true,true,'get_feedback_information',422],
  [true,true,true,'read_file',422],
  [true,true,true,'edit_variables',422]
 ]){
  const offered=names.filter(n=>declare||n!=='discuss_model_across_runs').map(tool);
  const req=new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,messages:[{role:'user',content:'compare'}],tools:offered})});
  let observed;
  const res=await completion(req,{run:async(_,wire)=>{
   observed=wire.tools?.map(t=>t.function.name)??[];
   return {...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:'comparison',type:'function',function:{name:chosen,arguments:'{}'}}]}}]};
  }},()=>1,()=>{},{engineEnabled:engine,parityComparisonEnabled:compare,paritySeldonEnabled:true});
  assert.equal(res.status,status);
  assert(observed,'binding must be reached');
  if(compare)assert.deepEqual(observed,['get_run_info','get_variable_data',...(engine&&declare?['discuss_model_across_runs']:[])]);
  else assert(!observed.includes('discuss_model_across_runs'));
 }
});

import {SAVED_RUN_SELDON_TOOLS,SAVED_RUN_FACT_TOOLS,SAVED_RUN_TOOLS,SAVED_RUN_ENGINE_TOOLS} from './gateway.mjs';
test('Matched availability removes only Seldon tools and rejects an unavailable selection',async()=>{
 const definitions=[...SAVED_RUN_TOOLS,...SAVED_RUN_FACT_TOOLS,...SAVED_RUN_ENGINE_TOOLS].map(tool);
 const offered=[];
 for(const seldonAvailable of [true,false]){
  const response=await completion(new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,messages:[{role:'user',content:'compare'}],tools:definitions})}),{run:async(_,wire)=>{
   offered.push(wire.tools);
   return {...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:'s',type:'function',function:{name:'discuss_model_across_runs',arguments:'{}'}}]}}]};
  }},()=>1,()=>{},{engineEnabled:true,fullSavedRuns:true,fullFactsEnabled:true,seldonAvailable});
  assert.equal(response.status,seldonAvailable?200:422);
 }
 assert.deepEqual(offered[0],definitions);
 assert.deepEqual(offered[1],offered[0].filter(t=>!SAVED_RUN_SELDON_TOOLS.includes(t.function.name)));
});

import {SENSITIVITY_CLIENT_TOOLS} from './sensitivity-tool-contract.mjs';
test('sensitivity opt-in is scoped and cannot widen saved-run or comparison lanes',async()=>{
 for(const options of [{},{sensitivityEnabled:true},{sensitivityEnabled:true,fullSavedRuns:true},{sensitivityEnabled:true,parityComparisonEnabled:true}]){
  const names=[...SENSITIVITY_CLIENT_TOOLS,'client_unknown','get_run_info'];
  const request=new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,messages:[{role:'user',content:'grid'}],tools:names.map(tool)})});
  const allowed=options.sensitivityEnabled&&!options.fullSavedRuns&&!options.parityComparisonEnabled;
  const response=await completion(request,{run:async(_,wire)=>{
   assert.deepEqual(wire.tools.map(t=>t.function.name),[...(allowed?SENSITIVITY_CLIENT_TOOLS:[]),'get_run_info']);
   return {...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:'grid',type:'function',function:{name:'client_run_sensitivity',arguments:'{}'}}]}}]};
  }},()=>1,()=>{},options);
  assert.equal(response.status,allowed?200:422);
 }
});

import {CALIBRATION_CLIENT_TOOLS} from './calibration-tool-contract.mjs';
test('calibration tools are opt-in, session-offered and excluded from prior comparison lanes',async()=>{
 for(const [options,declare] of [[{},true],[{calibrationEnabled:true},true],[{calibrationEnabled:true},false],[{calibrationEnabled:true,fullSavedRuns:true},true],[{calibrationEnabled:true,parityComparisonEnabled:true},true]]){
  const names=[...(declare?CALIBRATION_CLIENT_TOOLS:[]),'client_upload_calibration_data','get_run_info'];
  const request=new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,messages:[{role:'user',content:'calibrate'}],tools:names.map(tool)})});
  const allowed=declare&&options.calibrationEnabled&&!options.fullSavedRuns&&!options.parityComparisonEnabled;
  const response=await completion(request,{run:async(_,wire)=>{
   assert.deepEqual(wire.tools.map(t=>t.function.name),[...(allowed?CALIBRATION_CLIENT_TOOLS:[]),'get_run_info']);
   return {...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:'calibrate',type:'function',function:{name:'client_evaluate_calibration_grid',arguments:'{}'}}]}}]};
  }},()=>1,()=>{},options);
  assert.equal(response.status,allowed?200:422);
 }
});

import {OPTIMIZATION_CLIENT_TOOLS} from './optimization-tool-contract.mjs';
test('optimization tools are separately opt-in, session-offered and excluded from comparison lanes',async()=>{
 for(const [options,declare] of [[{},true],[{optimizationEnabled:true},true],[{optimizationEnabled:true},false],[{optimizationEnabled:true,fullSavedRuns:true},true],[{optimizationEnabled:true,parityComparisonEnabled:true},true],[{calibrationEnabled:true,sensitivityEnabled:true},true]]){
  const names=[...(declare?OPTIMIZATION_CLIENT_TOOLS:[]),'client_apply_optimization','get_run_info'];
  const request=new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,messages:[{role:'user',content:'optimize'}],tools:names.map(tool)})});
  const allowed=declare&&options.optimizationEnabled&&!options.fullSavedRuns&&!options.parityComparisonEnabled;
  const response=await completion(request,{run:async(_,wire)=>{
   assert.deepEqual(wire.tools.map(t=>t.function.name),[...(allowed?OPTIMIZATION_CLIENT_TOOLS:[]),'get_run_info']);
   return {...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:'optimize',type:'function',function:{name:'client_run_optimization',arguments:'{}'}}]}}]};
  }},()=>1,()=>{},options);
  assert.equal(response.status,allowed?200:422);
 }
});

test('original template visualization opt-in does not expose CLD drawing, custom tools or comparison lanes',async()=>{
 for(const options of [{},{visualizationEnabled:true},{visualizationEnabled:true,fullSavedRuns:true},{visualizationEnabled:true,parityComparisonEnabled:true}]){
  const names=['create_visualization','draw_causal_loop_diagram','client_create_visualization','get_run_info'];
  const request=new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,messages:[{role:'user',content:'plot'}],tools:names.map(tool)})});
  const allowed=options.visualizationEnabled&&!options.fullSavedRuns&&!options.parityComparisonEnabled;
  const response=await completion(request,{run:async(_,wire)=>{
   assert.deepEqual(wire.tools.map(t=>t.function.name),[...(allowed?['create_visualization']:[]),'get_run_info']);
   return {...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:'viz',type:'function',function:{name:'create_visualization',arguments:'{}'}}]}}]};
  }},()=>1,()=>{},options);
  assert.equal(response.status,allowed?200:422);
 }
});
