import {ENGINE_ALIAS,ENGINE_ENDPOINT,ENGINE_MAX_TOKENS,validInvocationId,observedTokenCount as count,sdkTotalTokens} from './engine-protocol.mjs';
import {GEMMA,acceptedGemmaModel} from '../private-merlin/gemma-response.mjs';
import {boundedJSON,digest} from './provider-wire.mjs';
import {Validator} from '@cfworker/json-schema';

const reject=status=>new Response(null,{status});
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const finishReasons=new Set(['stop','length','content_filter','tool_calls','function_call']);

function engineWire(body){
  if(!object(body)||body.model!==ENGINE_ALIAS||!validInvocationId(body.invocation_id)||body.stream!==false||
     !Array.isArray(body.messages)||!body.messages.length||
     !body.messages.every(m=>['system','user','assistant'].includes(m?.role)&&typeof m.content==='string')||
     !Number.isInteger(body.max_completion_tokens)||body.max_completion_tokens<1||
     body.max_completion_tokens>ENGINE_MAX_TOKENS||
     Object.keys(body).some(k=>!['model','messages','stream','max_completion_tokens','response_format','chat_template_kwargs','invocation_id'].includes(k)))
    throw Error('INVALID_ENGINE_REQUEST');
  const format=body.response_format;
  if(format!==undefined&&(!object(format)||
      (format.type==='json_schema'&&(!object(format.json_schema)||Object.keys(format).length!==2))||
      (format.type==='json_object'&&Object.keys(format).length!==1)||
      !['json_schema','json_object'].includes(format.type)))throw Error('INVALID_ENGINE_FORMAT');
  return {messages:body.messages.map(({role,content})=>({role,content})),
    ...(format?{response_format:format}:{}),max_completion_tokens:body.max_completion_tokens,
    stream:false,chat_template_kwargs:{enable_thinking:false}};
}
function diagnostic(result,wire,schemaValidator){
  const choice=result?.choices?.[0],message=choice?.message,u=result?.usage;
  const prompt=count(u?.prompt_tokens),completion=count(u?.completion_tokens);
  const content=message?.content;
  const contentValid=typeof content==='string'&&!!content.trim()&&content.length<=131072;
  let jsonValid=true,jsonObjectValid=true,schemaValid=true;
  if(wire.response_format){
    let parsed;
    try{if(!contentValid)throw Error('INVALID_CONTENT');parsed=JSON.parse(content);}
    catch{jsonValid=false;}
    if(wire.response_format.type==='json_object')jsonObjectValid=jsonValid&&object(parsed);
    else{
      schemaValid=false;
      // A parseable object is not proof of conformance. Arrays, scalars and
      // null are permitted if the original schema permits them.
      if(jsonValid)try{schemaValid=schemaValidator.validate(parsed).valid===true;}catch{}
    }
  }
  const predicates={
    model_accepted:acceptedGemmaModel(result?.model),
    one_choice:Array.isArray(result?.choices)&&result.choices.length===1,
    assistant_role:message?.role==='assistant',
    usage_present:u!=null,
    prompt_tokens_valid:prompt!==null&&prompt>0,
    completion_tokens_valid:completion!==null&&completion>0&&completion<=wire.max_completion_tokens,
    total_tokens_valid:sdkTotalTokens(u)!==null,
    finish_reason_valid:choice?.finish_reason==='stop',
    no_tool_calls:message?.tool_calls==null||(Array.isArray(message.tool_calls)&&!message.tool_calls.length),
    no_function_call:message?.function_call==null,
    content_valid:contentValid,
    json_valid:jsonValid,
    json_object_valid:jsonObjectValid,
    schema_valid:schemaValid
  };
  const failed=Object.keys(predicates).filter(k=>!predicates[k]);
  return {stage:'RESPONSE',status:failed.length?'REJECTED':'OK',
    reason:failed.length?'INVALID_ENGINE_PROVIDER_RESPONSE':null,
    response_model:predicates.model_accepted?result.model:null,
    finish_reason:finishReasons.has(choice?.finish_reason)?choice.finish_reason:'unknown',
    usage:{prompt_tokens:prompt,completion_tokens:completion,total_tokens:count(u?.total_tokens)},
    neurons:Number.isFinite(u?.neurons)&&u.neurons>=0?u.neurons:null,
    predicates,failed_predicates:failed};
}
// Bounded copy of a rejected provider message for private experiments only.
// It is stored apart from the receipt and never returned to the engine.
export const CAPTURE_FIELD_LIMIT=60000;
export async function rejectedCapture(result){
  const message=result?.choices?.[0]?.message;
  if(!message||typeof message!=='object')return null;
  const fields={};
  for(const [k,v] of Object.entries(message))if(k!=='role'&&typeof v==='string')
    fields[k]={length:v.length,sha256:await digest(v),text:v.slice(0,CAPTURE_FIELD_LIMIT),truncated:v.length>CAPTURE_FIELD_LIMIT};
  return {finish_reason:result?.choices?.[0]?.finish_reason??null,fields};
}
// Two-step structured generation (opt-in). Under constrained decoding Gemma
// completes the model, then cannot close the object because the required
// explanation and title follow it: only whitespace remains allowed and the
// generation loops to the token cap. When enabled, the first call asks for the
// schema without those fields; a second call asks for them given the model.
export const NARRATIVE_FIELDS=Object.freeze(['explanation','title']);
export const NARRATIVE_MAX_TOKENS=2048;
export const NARRATIVE_PROMPT='Now write only the explanation and the title for the model in your previous message, following the descriptions of those two fields. Do not repeat or change the model.';
export function splitNarrative(schema){
  if(!object(schema)||schema.type!=='object'||!object(schema.properties))return null;
  const p=schema.properties;
  if(!NARRATIVE_FIELDS.every(f=>p[f]?.type==='string'))return null;
  const rest=Object.keys(p).filter(k=>!NARRATIVE_FIELDS.includes(k));
  if(!rest.length)return null;
  const model={...schema,properties:Object.fromEntries(rest.map(k=>[k,p[k]])),
    ...(Array.isArray(schema.required)?{required:schema.required.filter(k=>!NARRATIVE_FIELDS.includes(k))}:{})};
  const narrative={...(schema.$schema?{$schema:schema.$schema}:{}),type:'object',
    properties:Object.fromEntries(NARRATIVE_FIELDS.map(f=>[f,p[f]])),required:[...NARRATIVE_FIELDS],additionalProperties:false};
  return {model,narrative};
}
// One reservation per invocation, plus at most one narrative step for it.
export const reservationKey=receipt=>'engine-invocation:'+receipt.invocation_id+(receipt.step==='narrative'?':narrative':'');

function validatorFor(schema){
  // Zod's original toJSONSchema emits draft 2020-12. Do not silently
  // interpret an explicitly different dialect using this validator.
  if(schema.$schema!==undefined&&schema.$schema!=='https://json-schema.org/draft/2020-12/schema')throw Error('SCHEMA_DIALECT');
  return new Validator(structuredClone(schema),'2020-12');
}
async function metaFor(wire,invocationId,extra={}){
  const text=JSON.stringify(wire);
  return {channel:'original-engine',invocation_id:invocationId,request_sha256:await digest(text),
    request_bytes:new TextEncoder().encode(text).length,
    response_format:wire.response_format?.type??'text',max_completion_tokens:wire.max_completion_tokens,
    ...(wire.response_format?.type==='json_schema'?{schema_sha256:await digest(JSON.stringify(wire.response_format.json_schema))}:{}),...extra};
}
// Reserve, invoke once, record. Returns {attempt:null} when not reserved and
// {recorded:false} when the receipt could not be written durably.
async function invokeStep(ai,wire,validator,meta,reserve,record,options){
  const attempt=await reserve({...meta,stage:'BINDING_INVOKE',status:'RESERVED',usage:null});
  if(!attempt)return {attempt:null};
  const started=Date.now();
  let result,receipt;
  try{result=await ai.run(GEMMA,wire);}
  catch(error){
    const code=error?.code??error?.errors?.[0]?.code;
    const n=typeof code==='string'&&/^\d{1,7}$/.test(code)?Number(code):code;
    receipt={stage:'BINDING_INVOKE',status:'FAILED',reason:'AI_BINDING_EXCEPTION',usage:null,
      provider_code:Number.isSafeInteger(n)&&n>=0&&n<=9999999?n:null,
      provider_http_status:Number.isInteger(error?.status)&&error.status>=100&&error.status<=599?error.status:null};
  }
  receipt={...meta,...(receipt??diagnostic(result,wire,validator)),elapsed_ms:Math.max(0,Date.now()-started),gateway_attempt_id:attempt};
  if(receipt.status==='OK')receipt.response_sha256=await digest(JSON.stringify(result));
  try{await record(attempt,receipt);}catch{
    console.error(JSON.stringify({event:'FULL_ENGINE_RECEIPT_WRITE_FAILED',attempt,...receipt}));
    return {attempt,receipt,result,recorded:false};
  }
  if(receipt.status!=='OK'&&typeof options.captureRejected==='function'&&result){
    try{const capture=await rejectedCapture(result);if(capture)await options.captureRejected(attempt,capture);}
    catch{console.error(JSON.stringify({event:'FULL_ENGINE_REJECTED_CAPTURE_FAILED',attempt}));}
  }
  return {attempt,receipt,result,recorded:true};
}
function sumUsage(usages){
  const total={prompt_tokens:0,completion_tokens:0};
  for(const u of usages)for(const k of Object.keys(total))total[k]+=count(u?.[k])??0;
  const observed=usages.map(u=>count(u?.total_tokens));
  return observed.every(t=>t!==null)?{...total,total_tokens:observed.reduce((a,b)=>a+b,0)}:total;
}
const completionResponse=(content,usage)=>Response.json({model:GEMMA,choices:[{index:0,finish_reason:'stop',
  message:{role:'assistant',content}}],usage});

export async function engineCompletion(request,ai,reserve,record,options={}){
  if(request.url!==ENGINE_ENDPOINT||request.method!=='POST'||!ai?.run)return reject(403);
  let wire,invocationId;
  try{const body=await boundedJSON(request.body,512*1024);wire=engineWire(body);invocationId=body.invocation_id;}catch{return reject(400);}
  if(new TextEncoder().encode(JSON.stringify(wire)).length>131072)return reject(413);
  const schema=wire.response_format?.type==='json_schema'?wire.response_format.json_schema:null;
  let validator;
  try{if(schema)validator=validatorFor(schema);}catch{return reject(400);}
  const split=options.deferNarrative===true&&schema?splitNarrative(schema):null;
  if(!split){
    const one=await invokeStep(ai,wire,validator,await metaFor(wire,invocationId),reserve,record,options);
    if(!one.attempt)return reject(403);
    if(!one.recorded||one.receipt.status!=='OK')return reject(422);
    return completionResponse(one.result.choices[0].message.content,one.result.usage);
  }
  // Step 1: the model without the narrative fields.
  const modelWire={...wire,response_format:{type:'json_schema',json_schema:split.model}};
  let modelValidator;
  try{modelValidator=validatorFor(split.model);}catch{return reject(400);}
  const first=await invokeStep(ai,modelWire,modelValidator,
    await metaFor(modelWire,invocationId,{step:'model',narrative_deferred:true}),reserve,record,options);
  if(!first.attempt)return reject(403);
  if(!first.recorded||first.receipt.status!=='OK')return reject(422);
  const modelContent=first.result.choices[0].message.content;
  const usages=[first.result.usage];
  // Step 2: the narrative, given the model. Its failure never discards the
  // model: the response then has no explanation or title (sd-ai treats both
  // as optional), and the receipt of step 2 records why.
  let narrative=null;
  const narrativeWire={messages:[...wire.messages,{role:'assistant',content:modelContent},{role:'user',content:NARRATIVE_PROMPT}],
    response_format:{type:'json_schema',json_schema:split.narrative},
    max_completion_tokens:Math.min(NARRATIVE_MAX_TOKENS,wire.max_completion_tokens),stream:false,chat_template_kwargs:{enable_thinking:false}};
  if(new TextEncoder().encode(JSON.stringify(narrativeWire)).length<=131072){
    const second=await invokeStep(ai,narrativeWire,validatorFor(split.narrative),
      await metaFor(narrativeWire,invocationId,{step:'narrative',parent_attempt:first.attempt}),reserve,record,options);
    if(second.result?.usage)usages.push(second.result.usage);
    if(second.recorded&&second.receipt.status==='OK')narrative=JSON.parse(second.result.choices[0].message.content);
  }
  const model=JSON.parse(modelContent);
  const content=JSON.stringify(narrative?{...model,explanation:narrative.explanation,title:narrative.title}:model);
  return completionResponse(content,sumUsage(usages));
}
