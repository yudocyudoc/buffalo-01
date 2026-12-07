// Private scheduled operator for one seeded-error session. One immutable D1
// claim per case, no retries, LIMIT reservations. It saves the seeded model as
// revision 1, runs one original Merlin session in edit mode, and records what
// the agent did and the final saved model. Grading happens later, offline.
import {LIMIT,SESSION_MS,MIN_SESSION_MS,probeId,validGrant,caseFor} from './remote-seeded-cases.mjs';
import {readSession} from './session-client.mjs';
import {openModelLab} from './model-lab-client.mjs';
import {createStructureTools,loadStructure,structureSummary} from './structure-tools.mjs';
import {acceptedGemmaModel} from '../private-merlin/gemma-response.mjs';
export const COMPLETED='FULL_REMOTE_SEEDED_SESSION_COMPLETED';
// The agent did not finish (agent error, rejected response, call ceiling or
// timeout): a measured outcome, still graded on the last saved model.
export const AGENT_FAILED='FULL_REMOTE_SEEDED_SESSION_NOT_COMPLETED';
const table='buffalo_stage3b8r1_receipts';
const check=(ok,reason)=>{if(!ok)throw Error(reason)};
const code=error=>/^[A-Z0-9_]{1,80}$/.test(error?.message??'')?error.message:'REMOTE_EXECUTION_FAILURE';
// A closed receipt: an observed provider response (accepted or rejected) or a
// binding exception without usage. An unclosed RESERVED step is not.
export function validReceipt(r,i){
 if(r?.attempt!==i+1)return false;
 if(r.status==='FAILED')return r.stage==='BINDING_INVOKE'&&r.usage===null;
 return ['OK','REJECTED'].includes(r.status)&&(r.response_model===null||acceptedGemmaModel(r.response_model))&&
  Number.isSafeInteger(r.usage?.prompt_tokens)&&Number.isFinite(r.neurons)&&r.neurons>=0;
}
const link=r=>String(r?.from)+' > '+String(r?.to);
export function linkChange(before,after){
 const a=(before?.relationships??[]).map(link),b=(after?.relationships??[]).map(link);
 const count=list=>list.reduce((m,k)=>m.set(k,(m.get(k)??0)+1),new Map());
 const ca=count(a),cb=count(b),added=[],removed=[];
 for(const [k,n] of cb)for(let i=ca.get(k)??0;i<n;i++)added.push(k);
 for(const [k,n] of ca)for(let i=cb.get(k)??0;i<n;i++)removed.push(k);
 return {variables:(after?.variables??[]).length,relationships:b.length,duplicates:b.length-cb.size,links_added:added.slice(0,20),links_removed:removed.slice(0,20)};
}
// Compact text of the structure analysis pushed to the agent (pilot structure arm).
const round=x=>Number.isFinite(x)?Number(x.toPrecision(6)):x;
export function analysisText(summary){
 const stock=s=>{
  const l=s.net_law??{},parts=[s.name+': '+(l.class??'unclassified')];
  if(l.time_constant_nominal!==undefined)parts.push('time constant '+round(l.time_constant_nominal));
  if(l.goal_nominal!==undefined)parts.push('goal '+round(l.goal_nominal));
  if(l.growth_rate_nominal!==undefined)parts.push('net growth rate '+round(l.growth_rate_nominal)+' per time unit');
  if(l.reason)parts.push('reason: '+l.reason);
  return parts.join(', ');
 };
 const lines=[...summary.stocks.map(stock),...summary.native_delays.map(d=>d.variable+': '+d.function+' (order '+d.order+'), input '+d.input+', delay time '+d.delay_time),
  ...summary.formulation_findings.map(f=>'finding: '+JSON.stringify(f))];
 return 'revision '+summary.revision+'. Net law of each stock (dS/dt = b - k*S at nominal values): '+lines.join('; ')+(summary.truncated?'; (truncated)':'');
}
// The session options for one case, shared with the offline controlled lane:
// the same message in both arms; only the structure arm offers the tool. Saves
// and client replies are stamped into the timeline in arrival order.
export function seededSessionOptions(c,lab,req,{key,deadline,timeline,t0=Date.now()}){
 const stamp=()=>Date.now()-t0;
 // Each save records how the causal links changed, to diagnose edit loops.
 const save=async model=>{
  const before=lab.model,saved=await lab.save(model);
  timeline.push({event:'model_saved',revision:saved.revision,ms:stamp(),...linkChange(before,model)});
  return saved;
 };
 const structure=c.arm==='structure'?createStructureTools(req,lab):null;
 const reply=structure?structure.clientReply:lab.clientReply;
 const clientReply=async(message,model)=>{
  const r=await reply(message,model);
  timeline.push({event:'client_reply',type:message.type,tool:message.toolName??null,isError:r.isError,ms:stamp()});
  return r;
 };
 // Pilot structure arm: every model the client returns carries the analysis of
 // the saved revision it equals. The agent strips it from the stored model.
 const modelResponse=c.push?async(model,kind)=>{
  try{
   const id=lab.identity(),summary=structureSummary(await loadStructure(req,id));
   timeline.push({event:'analysis_sent',kind,revision:id.revision,ms:stamp()});
   return {...model,structureAnalysis:analysisText(summary)};
  }catch(error){timeline.push({event:'analysis_failed',kind,code:String(error?.message??error).slice(0,80),ms:stamp()});return model;}
 }:undefined;
 return {mode:'sfd',key,agent:c.agent,edit:true,model:lab.model,save,tools:timeline,deadline,scenario:{optionalUpdate:true,traceArguments:true,message:c.message,clientReply,
  ...(modelResponse?{modelResponse}:{}),
  ...(structure?{capabilities:{tools:structure.definitions},clientToolNames:structure.names}:{}),verify(){}}};
}
export async function runSeeded(env,{session=readSession}={}){
 let g;try{g=JSON.parse(env.FULL_SEEDED_GRANT??'null')}catch{return}
 if(!validGrant(g)||!env.APP_AUTH_KEY)return;
 const id=probeId(g.case_name),claim={probe_id:id,run_id:g.run_id,approval:g,status:'CLAIMED',claimed_at:new Date().toISOString()};
 const ins=await env.DB.prepare('INSERT INTO '+table+' (probe_id,run_id,status,receipt_json) VALUES (?,?,?,?) ON CONFLICT(probe_id) DO NOTHING')
  .bind(id,g.run_id,'CLAIMED',JSON.stringify(claim)).run();
 if(ins.meta?.changes!==1)return;
 const c=caseFor(g.case_name);
 const e={...claim,status:'RUNTIME_FAILURE',case_name:g.case_name,arm:c.arm,inferences:[],timeline:[],container_stopped:false};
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
  stage='SEED';started=true;
  const lab=await openModelLab(req,{initialModel:c.model});
  check(lab.identity().revision===1,'PROJECT_NOT_FRESH');
  e.initial=lab.identity();
  check(validGrant(g),'GRANT_EXPIRED');
  // Too little time left is an infrastructure failure, not an agent outcome.
  check(g.expires-120000-Date.now()>=MIN_SESSION_MS,'GRANT_TIME_EXHAUSTED');
  stage='MERLIN';const t0=Date.now();
  const ws=await req('/api/v1',{headers:{Upgrade:'websocket'}});
  check(ws.status===101&&ws.webSocket,'WS_UPGRADE');
  try{
   const result=await session(ws.webSocket,seededSessionOptions(c,lab,req,{key:env.APP_AUTH_KEY,timeline:e.timeline,t0,
    deadline:Math.min(g.expires-120000,Date.now()+SESSION_MS)}));
   e.session={completed:true,updated:result.updated,output:typeof result.output==='string'?result.output.slice(0,8000):null};
  }catch(error){e.session={completed:false,code:code(error)};}
  e.session.elapsed_ms=Date.now()-t0;
  stage='FINAL';
  const final=await req('/project/model');check(final.status===200,'FINAL_MODEL_UNAVAILABLE');
  e.final={revision:Number(JSON.parse(final.headers.get('etag'))),model_sha256:final.headers.get('x-buffalo-model-sha256'),model:JSON.parse(await final.text())};
  stage='RECEIPT';await receipts();
  check(e.inferences.every(validReceipt),'INFERENCE_CONTRACT');
  e.status=e.session.completed?COMPLETED:AGENT_FAILED;
 }catch(error){
  e.failure_stage=stage;e.failure_code=code(error);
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
  console.log('FULL_REMOTE_SEEDED_OUTCOME '+g.case_name+' '+e.status);
 }
}
export default {fetch:()=>new Response(null,{status:404}),scheduled(_event,env){return runSeeded(env)}};
