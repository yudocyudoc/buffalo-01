// Client adapter: answers the agent's structure tool from the server-side
// analysis of the session's current saved revision. The caller must opt in
// and supply its authenticated project request function and model lab.
import {digest} from './provider-wire.mjs';
import {structureTools} from './structure-tool-contract.mjs';

const require=(ok,code)=>{if(!ok)throw Error(code);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// Keep the tool result well inside the gateway's request ceiling.
export const MAX_STOCKS=60,MAX_DELAYS=40,MAX_FINDINGS=40;

export async function loadStructure(request,identity){
 const response=await request('/project/model/revisions/'+identity.revision+'/structure');
 require(response.status===200,'STRUCTURE_UNAVAILABLE_'+response.status);
 const body=await response.text(),hash=response.headers.get('x-buffalo-analysis-sha256');
 require(hash===await digest(body),'STRUCTURE_ANALYSIS_IDENTITY');
 const record=JSON.parse(body);
 require(record.revision===identity.revision&&record.model_sha256===identity.model_sha256&&
  response.headers.get('x-buffalo-model-sha256')===identity.model_sha256,'STRUCTURE_REVISION_MISMATCH');
 return {record,analysis_sha256:hash};
}

// Compact view for the agent: classes, roles, reasons and formulation findings,
// no internal ASTs. Feedback through delay states stays in the API record only:
// agents discuss feedback loops after the feedback analysis, not from this tool.
export function structureSummary({record,analysis_sha256}){
 const stocks=record.stocks.slice(0,MAX_STOCKS).map(s=>({
  name:s.name,inflows:s.inflows,outflows:s.outflows,net_law:s.net_law,
  proportional_drains:s.flows.filter(f=>f.proportional_drain).map(f=>({flow:f.name,time_constant_nominal:f.proportional_drain.time_constant_nominal})),
  ...(s.mechanisms.length?{mechanisms:s.mechanisms.map(m=>({pattern:m.pattern,status:m.status,outflow:m.roles.outflow,delay_variable:m.roles.delay_variable,function:m.roles.function,delay_time:m.roles.delay_time}))}:{}),
  ...(s.assumptions.length?{assumptions:s.assumptions}:{}),
 }));
 return {source:'server deterministic structure analysis',analyzer_version:record.analyzer_version,revision:record.revision,
  model_sha256:record.model_sha256,analysis_sha256,summary:record.summary,stocks,
  native_delays:record.native_delays.slice(0,MAX_DELAYS).map(d=>({variable:d.variable,function:d.function,family:d.family,order:d.order,input:d.roles.input,delay_time:d.roles.delay_time,initial:d.roles.initial})),
  formulation_findings:(record.formulation_findings??[]).slice(0,MAX_FINDINGS),
  truncated:record.stocks.length>MAX_STOCKS||record.native_delays.length>MAX_DELAYS||(record.formulation_findings??[]).length>MAX_FINDINGS,limits:record.limits};
}

export function createStructureTools(request,lab){
 const receipts=new Set();
 const names=structureTools.map(t=>t.name);
 async function dispatch(message,model){
  require(message?.type==='tool_call_request'&&names.includes(message.toolName),'STRUCTURE_TOOL_UNSUPPORTED');
  require(typeof message.callId==='string'&&message.callId.length>0&&message.callId.length<=256&&!receipts.has(message.callId)&&receipts.size<64,'STRUCTURE_CALL_ID');
  receipts.add(message.callId);
  require(same(model,lab.model),'STRUCTURE_SESSION_MODEL_MISMATCH');
  const a=message.arguments;
  require(a!==null&&typeof a==='object'&&!Array.isArray(a)&&Object.keys(a).length===0,'STRUCTURE_INVALID_ARGUMENTS');
  return structureSummary(await loadStructure(request,lab.identity()));
 }
 return {definitions:structuredClone(structureTools),names,async clientReply(message,model){
  if(message.type!=='tool_call_request')return lab.clientReply(message,model);
  try{return {result:await dispatch(message,model),isError:false};}
  catch(error){return {result:String(error.message??error).slice(0,600),isError:true};}
 }};
}
