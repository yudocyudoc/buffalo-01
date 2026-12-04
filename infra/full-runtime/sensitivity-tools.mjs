// Session-local definitions; completed immutable reports live in project storage.
// The caller must opt in and supply its authenticated project request function.
import {sensitivityTools} from './sensitivity-tool-contract.mjs';
import {prepareGrid} from './sensitivity-grid-contract.mjs';
import {saveSensitivity,loadSensitivity} from './sensitivity-client.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const keys=(x,required)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===required.length&&required.every(k=>Object.hasOwn(x,k));
const maxPlans=4,maxScenarios=16;
function summary(report){
 return {status:'completed',analysis_id:report.analysis_id,kind:report.kind,revision:report.base.revision,model_sha256:report.base.model_sha256,
  source:'client-reported PySD',simulator:report.simulator,parameter:report.plan.variables[0].variableName,outputs:report.outputs,
  scenarios:report.runs.map(r=>({run_id:r.run_id,parameter_value:r.parameter_value,model_sha256:r.model_sha256,samples:r.series.time.length,
   startTime:r.series.time[0],stopTime:r.series.time.at(-1),
   statistics:Object.fromEntries(report.outputs.map(n=>{const s=r.series[n];return [n,{initial:s[0],final:s.at(-1),min:Math.min(...s),max:Math.max(...s)}]}))}))};
}
export function createSensitivityTools(request,lab){
 const plans=[];let activeIndex=-1,remaining=maxScenarios,busy=false;
 const receipts=new Set();
 const names=sensitivityTools.map(t=>t.name);
 async function dispatch(message,model){
  require(message?.type==='tool_call_request'&&names.includes(message.toolName),'SENSITIVITY_TOOL_UNSUPPORTED');
  require(typeof message.callId==='string'&&message.callId.length>0&&message.callId.length<=256&&!receipts.has(message.callId)&&receipts.size<64,'SENSITIVITY_CALL_ID');
  require(!busy,'SENSITIVITY_BUSY');busy=true;receipts.add(message.callId);
  try{
   require(same(model,lab.model),'SENSITIVITY_SESSION_MODEL_MISMATCH');
   const a=message.arguments;
   switch(message.toolName){
    case 'create_sensitivity_analysis':{
     require(plans.length<maxPlans,'SENSITIVITY_PLAN_LIMIT');
     const plan=structuredClone(a);
     prepareGrid(model,plan,[plan?.variables?.[0]?.variableName]);
     const identity=lab.identity();
     activeIndex=plans.length;plans.push({plan,identity,status:'defined'});
     return {status:'created',sensitivityIndex:activeIndex,revision:identity.revision};
    }
    case 'list_sensitivity_analyses':
     require(keys(a,[]),'SENSITIVITY_INVALID_LIST_ARGUMENTS');
     return {sensitivityAnalyses:plans.map(({plan,identity,status,analysis_id},sensitivityIndex)=>({sensitivityIndex,...structuredClone(plan),revision:identity.revision,status,...(analysis_id?{analysis_id}:{})})),activeIndex,remainingScenarios:remaining};
    case 'run_sensitivity':{
     require(keys(a,['sensitivityIndex','variablesToPlot'])&&Number.isInteger(a.sensitivityIndex)&&a.sensitivityIndex>=0&&a.sensitivityIndex<plans.length,'SENSITIVITY_INVALID_INDEX');
     const selected=plans[a.sensitivityIndex],identity=lab.identity();
     require(selected.status==='defined','SENSITIVITY_PLAN_ALREADY_ATTEMPTED');
     require(same(selected.identity,identity),'SENSITIVITY_PLAN_REVISION_CHANGED');
     prepareGrid(model,selected.plan,a.variablesToPlot);
     require(selected.plan.numRuns<=remaining,'SENSITIVITY_SCENARIO_BUDGET');
     remaining-=selected.plan.numRuns;selected.status='attempted';
     // Failed or ambiguous writes stay attempted; no automatic replay.
     const report=await saveSensitivity(request,model,identity,selected.plan,a.variablesToPlot);
     selected.status='completed';selected.analysis_id=report.analysis_id;activeIndex=a.sensitivityIndex;
     return summary(report);
    }
    case 'get_sensitivity_report':
     require(keys(a,['analysis_id']),'SENSITIVITY_INVALID_REPORT_ARGUMENTS');
     return summary(await loadSensitivity(request,a.analysis_id));
   }
  }finally{busy=false;}
 }
 return {definitions:structuredClone(sensitivityTools),names,async clientReply(message,model){
  if(message.type!=='tool_call_request')return lab.clientReply(message,model);
  try{return {result:await dispatch(message,model),isError:false};}
  catch(error){return {result:String(error.message??error).slice(0,600),isError:true};}
 }};
}
