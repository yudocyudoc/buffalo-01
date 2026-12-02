// Host-scoped optimization with immutable calibration inputs and conservative
// session-local reservation. Not a general project-wide compute quota.
import {optimizationTools} from './optimization-tool-contract.mjs';
import {readCalibrationRecord} from './calibration-client.mjs';
import {prepareCalibrationOptimization} from './calibration-optimization-contract.mjs';
import {runCalibrationOptimization} from './calibration-optimization.mjs';
import {saveOptimization,loadOptimization} from './optimization-client.mjs';
import {RUN_ID} from './project-runs.mjs';
import {digest} from './provider-wire.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,n)=>obj(x)&&Object.keys(x).length===n.length&&n.every(k=>Object.hasOwn(x,k));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const id=x=>typeof x==='string'&&RUN_ID.test(x);
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const finite=Number.isFinite;
function summarize({report:r,sha256}){
 return {status:'completed',optimization_id:r.optimization_id,record_sha256:sha256,
  base:{revision:r.base.revision,model_sha256:r.base.model_sha256},dataset_id:r.dataset_id,dataset_record_sha256:r.dataset_record_sha256,
  payoff_id:r.payoff_id,payoff_record_sha256:r.payoff_record_sha256,plan:r.plan,simulator:r.simulator,optimizer:r.optimizer,
  termination:r.search.termination,evaluations:r.search.evaluations,final_interval:r.search.final_interval,best_evaluated:r.search.best_evaluated,
  candidates:r.runs.map(({run,evaluation})=>({run_id:run.run_id,model_sha256:run.model_sha256,parameter_value:run.parameter_value,score:evaluation.score})),
  limitation:r.limitation,model_updated:false};
}
export function createOptimizationTools(request,lab,hostGrant){
 const grant=structuredClone(hostGrant);
 require(obj(grant),'OPTIMIZATION_HOST_GRANT');
 const {dataset_id,dataset_record_sha256,payoff_id,payoff_record_sha256,parameter,min,max,minTolerance,maxSimulations,optimization_ids=[]}=grant;
 require(id(dataset_id)&&id(payoff_id)&&sha(dataset_record_sha256)&&sha(payoff_record_sha256)&&typeof parameter==='string'&&parameter.trim()&&finite(min)&&finite(max)&&min<max&&finite(max-min)&&finite(minTolerance)&&minTolerance>0&&minTolerance<max-min&&Number.isInteger(maxSimulations)&&maxSimulations>=4&&maxSimulations<=32&&Array.isArray(optimization_ids)&&optimization_ids.length<=8&&optimization_ids.every(id)&&new Set(optimization_ids).size===optimization_ids.length,'OPTIMIZATION_HOST_GRANT');
 const identity=lab.identity(),plans=[],calls=new Set(),reports=new Set(optimization_ids),names=optimizationTools.map(t=>t.name);
 let remaining=maxSimulations,activeIndex=-1,busy=false;
 async function checkCurrent(model){
  require(same(model,lab.model)&&same(lab.identity(),identity),'OPTIMIZATION_SESSION_MODEL_MISMATCH');
  const latest=await request('/project/model');
  require(latest.status===200,'OPTIMIZATION_CURRENT_MODEL_UNAVAILABLE');
  const body=await latest.text();
  require(latest.headers.get('etag')==='"'+identity.revision+'"'&&latest.headers.get('x-buffalo-model-sha256')===identity.model_sha256&&await digest(body)===identity.model_sha256&&body===JSON.stringify(model),'OPTIMIZATION_CURRENT_REVISION_CHANGED');
 }
 async function sources(){
  const dataset=await readCalibrationRecord(request,'datasets',dataset_id),payoff=await readCalibrationRecord(request,'payoffs',payoff_id);
  require(dataset.sha256===dataset_record_sha256&&payoff.sha256===payoff_record_sha256&&same(dataset.record.base,identity)&&same(payoff.record.base,identity)&&payoff.record.dataset_id===dataset_id&&payoff.record.dataset_record_sha256===dataset.sha256,'OPTIMIZATION_HOST_SOURCE_MISMATCH');
  return {dataset,payoff};
 }
 function withinGrant(plan){
  const p=plan?.parameters?.[0];
  require(p?.variableName===parameter&&finite(p.min)&&finite(p.max)&&p.min>=min&&p.max<=max&&finite(plan.tolerance)&&plan.tolerance>=minTolerance&&Number.isInteger(plan.numSims)&&plan.numSims<=maxSimulations,'OPTIMIZATION_PLAN_OUTSIDE_GRANT');
 }
 async function dispatch(message,model){
  require(message?.type==='tool_call_request'&&names.includes(message.toolName),'OPTIMIZATION_TOOL_UNSUPPORTED');
  require(typeof message.callId==='string'&&message.callId.length>0&&message.callId.length<=256&&!calls.has(message.callId)&&calls.size<64,'OPTIMIZATION_CALL_ID');
  require(!busy,'OPTIMIZATION_BUSY');busy=true;calls.add(message.callId);
  try{
   await checkCurrent(model);
   const a=message.arguments;
   switch(message.toolName){
    case 'get_optimization_scope':{
     require(keys(a,[]),'OPTIMIZATION_SCOPE_ARGUMENTS');
     const {dataset,payoff}=await sources();
     return {base:identity,dataset_id,dataset_record_sha256,payoff_id,payoff_record_sha256,
      source:dataset.record.dataset.data.source,payoffName:payoff.record.payoff.definition.name,method:'golden_section_scalar',action:'minimize',parameter,min,max,minTolerance,remainingSimulations:remaining};
    }
    case 'create_optimization':{
     require(plans.length<4,'OPTIMIZATION_PLAN_LIMIT');
     const plan=structuredClone(a);withinGrant(plan);
     require(plan.numSims<=remaining,'OPTIMIZATION_SESSION_BUDGET');
     await prepareCalibrationOptimization(model,identity,await sources(),plan);
     activeIndex=plans.length;plans.push({plan,status:'defined'});
     return {status:'created',optimizationIndex:activeIndex,base:identity};
    }
    case 'list_optimization_analyses':
     require(keys(a,[]),'OPTIMIZATION_LIST_ARGUMENTS');
     return {optimizations:plans.map(({plan,status,optimization_id},optimizationIndex)=>({optimizationIndex,...structuredClone(plan),status,...(optimization_id?{optimization_id}:{})})),activeIndex,remainingSimulations:remaining};
    case 'run_optimization':{
     require(keys(a,['optimizationIndex'])&&Number.isInteger(a.optimizationIndex)&&a.optimizationIndex>=0&&a.optimizationIndex<plans.length,'OPTIMIZATION_INVALID_INDEX');
     const selected=plans[a.optimizationIndex];
     require(selected.status==='defined','OPTIMIZATION_PLAN_ALREADY_ATTEMPTED');
     withinGrant(selected.plan);
     require(selected.plan.numSims<=remaining,'OPTIMIZATION_SESSION_BUDGET');
     const input=await sources();
     await prepareCalibrationOptimization(model,identity,input,selected.plan);
     // Reserve the maximum cost, not the eventual actual count. Never refund
     // or retry an ambiguous or failed execution automatically.
     remaining-=selected.plan.numSims;selected.status='attempted';
     const report=await runCalibrationOptimization(model,identity,input,selected.plan);
     const item=await saveOptimization(request,report);
     selected.status='completed';selected.optimization_id=report.optimization_id;activeIndex=a.optimizationIndex;reports.add(report.optimization_id);
     return summarize(item);
    }
    case 'get_optimization_report':{
     require(keys(a,['optimization_id'])&&reports.has(a.optimization_id),'OPTIMIZATION_REPORT_NOT_AUTHORIZED');
     const item=await loadOptimization(request,a.optimization_id),r=item.report;
     require(r.base.revision===identity.revision&&r.base.model_sha256===identity.model_sha256&&r.dataset_id===dataset_id&&r.dataset_record_sha256===dataset_record_sha256&&r.payoff_id===payoff_id&&r.payoff_record_sha256===payoff_record_sha256,'OPTIMIZATION_REPORT_SCOPE');
     withinGrant(r.plan);
     return summarize(item);
    }
   }
  }finally{busy=false;}
 }
 return {definitions:structuredClone(optimizationTools),names,async clientReply(message,model){
  if(message.type!=='tool_call_request')return lab.clientReply(message,model);
  try{return {result:await dispatch(message,model),isError:false};}
  catch(error){return {result:String(error.message??error).slice(0,600),isError:true};}
 }};
}
