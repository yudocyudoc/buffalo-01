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


import {SENSITIVITY_CLIENT_TOOLS} from './sensitivity-tool-contract.mjs';
test('sensitivity opt-in is scoped and is scoped to its own opt-in',async()=>{
 for(const options of [{},{sensitivityEnabled:true}]){
  const names=[...SENSITIVITY_CLIENT_TOOLS,'client_unknown','get_run_info'];
  const request=new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,messages:[{role:'user',content:'grid'}],tools:names.map(tool)})});
  const allowed=options.sensitivityEnabled;
  const response=await completion(request,{run:async(_,wire)=>{
   assert.deepEqual(wire.tools.map(t=>t.function.name),[...(allowed?SENSITIVITY_CLIENT_TOOLS:[]),'get_run_info']);
   return {...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:'grid',type:'function',function:{name:'client_run_sensitivity',arguments:'{}'}}]}}]};
  }},()=>1,()=>{},options);
  assert.equal(response.status,allowed?200:422);
 }
});

import {CALIBRATION_CLIENT_TOOLS} from './calibration-tool-contract.mjs';
test('calibration tools are opt-in, session-offered',async()=>{
 for(const [options,declare] of [[{},true],[{calibrationEnabled:true},true],[{calibrationEnabled:true},false]]){
  const names=[...(declare?CALIBRATION_CLIENT_TOOLS:[]),'client_upload_calibration_data','get_run_info'];
  const request=new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,messages:[{role:'user',content:'calibrate'}],tools:names.map(tool)})});
  const allowed=declare&&options.calibrationEnabled;
  const response=await completion(request,{run:async(_,wire)=>{
   assert.deepEqual(wire.tools.map(t=>t.function.name),[...(allowed?CALIBRATION_CLIENT_TOOLS:[]),'get_run_info']);
   return {...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:'calibrate',type:'function',function:{name:'client_evaluate_calibration_grid',arguments:'{}'}}]}}]};
  }},()=>1,()=>{},options);
  assert.equal(response.status,allowed?200:422);
 }
});

import {OPTIMIZATION_CLIENT_TOOLS} from './optimization-tool-contract.mjs';
test('optimization tools are separately opt-in, session-offered',async()=>{
 for(const [options,declare] of [[{},true],[{optimizationEnabled:true},true],[{optimizationEnabled:true},false],[{calibrationEnabled:true,sensitivityEnabled:true},true]]){
  const names=[...(declare?OPTIMIZATION_CLIENT_TOOLS:[]),'client_apply_optimization','get_run_info'];
  const request=new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,messages:[{role:'user',content:'optimize'}],tools:names.map(tool)})});
  const allowed=declare&&options.optimizationEnabled;
  const response=await completion(request,{run:async(_,wire)=>{
   assert.deepEqual(wire.tools.map(t=>t.function.name),[...(allowed?OPTIMIZATION_CLIENT_TOOLS:[]),'get_run_info']);
   return {...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:'optimize',type:'function',function:{name:'client_run_optimization',arguments:'{}'}}]}}]};
  }},()=>1,()=>{},options);
  assert.equal(response.status,allowed?200:422);
 }
});

test('original template visualization opt-in does not expose CLD drawing or custom tools',async()=>{
 for(const options of [{},{visualizationEnabled:true}]){
  const names=['create_visualization','draw_causal_loop_diagram','client_create_visualization','get_run_info'];
  const request=new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,messages:[{role:'user',content:'plot'}],tools:names.map(tool)})});
  const allowed=options.visualizationEnabled;
  const response=await completion(request,{run:async(_,wire)=>{
   assert.deepEqual(wire.tools.map(t=>t.function.name),[...(allowed?['create_visualization']:[]),'get_run_info']);
   return {...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:'viz',type:'function',function:{name:'create_visualization',arguments:'{}'}}]}}]};
  }},()=>1,()=>{},options);
  assert.equal(response.status,allowed?200:422);
 }
});

import {STRUCTURE_CLIENT_TOOLS} from './structure-tool-contract.mjs';
test('structure analysis tool is offered only when explicitly enabled',async()=>{
 for(const options of [{},{structureEnabled:true},{sensitivityEnabled:true}]){
  const names=[...STRUCTURE_CLIENT_TOOLS,'client_unknown','get_run_info'];
  const request=new Request(ENDPOINT,{method:'POST',body:JSON.stringify({model:GEMMA,messages:[{role:'user',content:'structure'}],tools:names.map(tool)})});
  const allowed=options.structureEnabled===true;
  const response=await completion(request,{run:async(_,wire)=>{
   assert.deepEqual(wire.tools.map(t=>t.function.name),[...(allowed?STRUCTURE_CLIENT_TOOLS:[]),'get_run_info']);
   return {...textResponse(),choices:[{finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:'structure',type:'function',function:{name:'client_get_structure_analysis',arguments:'{}'}}]}}]};
  }},()=>1,()=>{},options);
  assert.equal(response.status,allowed?200:422);
 }
});
