// Private scheduled operator for one structureConformance case. One immutable
// D1 claim per case, no retries, one engine reservation. Grading happens later,
// offline, with the eval category; this Worker only records what came back.
import {LIMIT,probeId,validGrant} from './remote-structure-cases.mjs';
import {acceptedGemmaModel} from '../private-merlin/gemma-response.mjs';
export const MODEL_RETURNED='FULL_REMOTE_STRUCTURE_MODEL_RETURNED';
export const NO_MODEL='FULL_REMOTE_STRUCTURE_NO_MODEL';
const table='buffalo_stage3b8r1_receipts';
const check=(ok,reason)=>{if(!ok)throw Error(reason)};
// A completed receipt: either an observed provider response, or a binding
// exception (a measured outcome without usage). An unclosed RESERVED step is not.
export function validReceipt(r){
 if(r?.channel!=='original-engine')return false;
 if(r.status==='FAILED')return r.stage==='BINDING_INVOKE'&&r.usage===null;
 return acceptedGemmaModel(r.response_model)&&Number.isSafeInteger(r.usage?.prompt_tokens)&&
  Number.isFinite(r.neurons)&&r.neurons>=0&&typeof r.status==='string';
}
export async function runStructure(env){
 let g;try{g=JSON.parse(env.FULL_STRUCTURE_GRANT??'null')}catch{return}
 if(!validGrant(g)||!env.APP_AUTH_KEY)return;
 const id=probeId(g.case_name),claim={probe_id:id,run_id:g.run_id,approval:g,status:'CLAIMED',claimed_at:new Date().toISOString()};
 const ins=await env.DB.prepare('INSERT INTO '+table+' (probe_id,run_id,status,receipt_json) VALUES (?,?,?,?) ON CONFLICT(probe_id) DO NOTHING')
  .bind(id,g.run_id,'CLAIMED',JSON.stringify(claim)).run();
 if(ins.meta?.changes!==1)return;
 const e={...claim,status:'RUNTIME_FAILURE',case_name:g.case_name,test_name:g.test_name,inferences:[],container_stopped:false};
 let stage='FRESH_PROJECT',started=false;
 const req=(path,init={})=>{
  const headers=new Headers(init.headers);headers.set('x-buffalo-project',g.project);headers.set('Authentication',env.APP_AUTH_KEY);
  return env.FULL.fetch(new Request('http://buffalo.internal'+path,{...init,headers}));
 };
 const receipts=async()=>{
  const rows=[];
  for(let i=1;i<=LIMIT+1;i++){
   const r=await req('/project/inference/'+i);if(r.status===404)break;
   check(r.ok&&i<=LIMIT,'INFERENCE_RECEIPT_LIMIT');rows.push({attempt:i,...await r.json()});
  }
  e.inferences=rows;
 };
 try{
  check(validGrant(g),'GRANT_EXPIRED');
  check((await req('/project/inference/1')).status===404,'PROJECT_ALREADY_USED');
  stage='REST';started=true;
  const health=await req('/status');check(health.ok,'APP_STATUS');await health.body?.cancel();
  check(validGrant(g),'GRANT_EXPIRED');
  stage='GENERATE';
  const response=await req('/api/v1/engines/quantitative/generate',{method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify(g.request),signal:AbortSignal.timeout(Math.max(1,Math.min(240000,g.expires-Date.now())))});
  e.rest_status=response.status;
  const text=await response.text();
  let result=null;try{result=JSON.parse(text)}catch{e.rest_body_bytes=text.length}
  e.rest_success=result?.success===true;
  if(result&&result.success!==true)e.engine_error=String(result.err??result.message??'').slice(0,600);
  stage='RECEIPT';await receipts();
  check(e.inferences.every(validReceipt),'INFERENCE_CONTRACT');
  // Private experiment ledger only: bounded text of rejected engine responses.
  e.rejected_captures=[];
  for(const r of e.inferences)if(r.status==='REJECTED'){
   const c=await req('/project/inference/'+r.attempt+'/rejected');
   e.rejected_captures.push(c.ok?{attempt:r.attempt,...await c.json()}:{attempt:r.attempt,unavailable:c.status});
  }
  if(e.rest_success&&Array.isArray(result.model?.variables)){
   e.model=result.model;e.status=MODEL_RETURNED;
   // Whether the deferred narrative reached the original API response.
   const info=result.supportingInfo;
   e.explanation_present=typeof info?.explanation==='string'&&info.explanation.trim().length>0;
   e.title_present=typeof info?.title==='string'&&info.title.trim().length>0;
  }
  else e.status=NO_MODEL;
 }catch(error){
  e.failure_stage=stage;e.failure_code=/^[A-Z_]{1,80}$/.test(error?.message??'')?error.message:'REMOTE_EXECUTION_FAILURE';
  if(!e.inferences.length)try{await receipts()}catch{}
 }finally{
  if(started){
   try{const stopped=await env.FULL.stop(g.project);check(stopped?.container_stopped===true,'STOP_UNCONFIRMED');e.container_stopped=true;}
   catch{e.status='RUNTIME_FAILURE';e.failure_stage='STOP';e.failure_code='STOP_UNCONFIRMED';}
  }
  e.finished_at=new Date().toISOString();
  const updated=await env.DB.prepare('UPDATE '+table+' SET status=?,receipt_json=? WHERE probe_id=? AND run_id=? AND status=?')
   .bind(e.status,JSON.stringify(e),id,g.run_id,'CLAIMED').run();
  check(updated.meta?.changes===1,'TERMINAL_RECEIPT_WRITE');
  console.log('FULL_REMOTE_STRUCTURE_OUTCOME '+g.case_name+' '+e.status);
 }
}
export default {fetch:()=>new Response(null,{status:404}),scheduled(_event,env){return runStructure(env)}};
