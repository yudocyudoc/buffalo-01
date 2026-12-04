// Host-selected input, fixed scales and report grants. No raw ingestion tool.
// This adapter is not a project-wide authorization or computation quota.
import {calibrationTools} from './calibration-tool-contract.mjs';
import {readCalibrationRecord,saveCalibrationRecord} from './calibration-client.mjs';
import {loadSensitivity} from './sensitivity-client.mjs';
import {createCalibrationPayoff} from './calibration-payoff.mjs';
import {digest} from './provider-wire.mjs';
import {RUN_ID} from './project-runs.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,required)=>obj(x)&&Object.keys(x).length===required.length&&required.every(k=>Object.hasOwn(x,k));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const id=x=>typeof x==='string'&&RUN_ID.test(x);
const validIds=x=>Array.isArray(x)&&x.length<=8&&x.every(id)&&new Set(x).size===x.length;
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const maxPayoffs=4,maxEvaluations=8;
function summarize({record,sha256}){
 const e=record.evaluation;
 return {status:'completed',evaluation_id:record.record_id,evaluation_record_sha256:sha256,analysis_id:record.analysis_id,report_sha256:record.report_sha256,
  payoff_id:record.payoff_id,payoff_record_sha256:record.payoff_record_sha256,dataset_id:record.dataset_id,dataset_record_sha256:record.dataset_record_sha256,
  base:record.base,source:e.dataset.data.source,source_sha256:e.dataset_sha256,method:e.payoff.definition.method,action:e.action,
  candidates:e.evaluations.map(r=>({run_id:r.run_id,model_sha256:r.model_sha256,parameter_value:r.parameter_value,score:r.score,
   components:r.components.map(({variableName,units,scale,n,mse,normalized_mse})=>({variableName,units,scale,n,mse,normalized_mse}))})),
  best_evaluated:e.best_evaluated,limitation:e.limitation};
}
export function createCalibrationTools(request,lab,grant){
 const {dataset_id,scales,analysis_ids,evaluation_ids=[]}=structuredClone(grant);
 require(id(dataset_id)&&obj(scales)&&Object.keys(scales).length>0&&Object.keys(scales).length<=8&&Object.values(scales).every(v=>Number.isFinite(v)&&v>0)&&validIds(analysis_ids)&&validIds(evaluation_ids),'CALIBRATION_HOST_GRANT');
 const names=calibrationTools.map(t=>t.name),calls=new Set(),payoffs=[],evaluations=new Set(evaluation_ids),attempts=new Set();
 const identity=lab.identity();
 let busy=false,loaded=null,payoffAttempts=0;
 async function currentDataset(){
  const item=await readCalibrationRecord(request,'datasets',dataset_id);
  require(same(item.record.base,identity),'CALIBRATION_DATASET_REVISION');
  const {dataset}=item.record,variables=Object.keys(dataset.data.observations);
  require(keys(scales,variables),'CALIBRATION_HOST_SCALE_COVERAGE');
  require(await digest(item.record.raw)===dataset.source_sha256,'CALIBRATION_DATASET_SOURCE_IDENTITY');
  return item;
 }
 async function dispatch(message,model){
  require(message?.type==='tool_call_request'&&names.includes(message.toolName),'CALIBRATION_TOOL_UNSUPPORTED');
  require(typeof message.callId==='string'&&message.callId.length>0&&message.callId.length<=256&&!calls.has(message.callId)&&calls.size<64,'CALIBRATION_CALL_ID');
  require(!busy,'CALIBRATION_BUSY');busy=true;calls.add(message.callId);
  try{
   require(same(model,lab.model)&&same(lab.identity(),identity),'CALIBRATION_SESSION_MODEL_MISMATCH');
   const a=message.arguments;
   switch(message.toolName){
    case 'load_calibration_data':{
     require(keys(a,[])||keys(a,['requestedVariables']),'CALIBRATION_LOAD_ARGUMENTS');
     const item=await currentDataset(),data=item.record.dataset.data,variables=Object.keys(data.observations);
     if(Object.hasOwn(a,'requestedVariables'))require(Array.isArray(a.requestedVariables)&&new Set(a.requestedVariables).size===a.requestedVariables.length&&a.requestedVariables.every(n=>variables.includes(n)),'CALIBRATION_REQUESTED_VARIABLES');
     loaded=item;
     return {runId:dataset_id,runName:data.source.label,variables,source:data.source,source_sha256:item.record.dataset.source_sha256,
      dataset_record_sha256:item.sha256,base:identity,samples:data.time.length,timeUnits:data.timeUnits,
      elements:variables.map(variableName=>({variableName,units:data.observations[variableName].units,scale:scales[variableName]}))};
    }
    case 'create_payoff':{
     require(loaded,'CALIBRATION_DATASET_NOT_LOADED');
     require(keys(a,['name','isCalibration','calibrationRunId','elements'])&&a.isCalibration===true&&a.calibrationRunId===dataset_id,'CALIBRATION_PAYOFF_ARGUMENTS');
     require(Array.isArray(a.elements)&&a.elements.every(e=>keys(e,['variableName','scale'])&&Object.hasOwn(scales,e.variableName)&&e.scale===scales[e.variableName]),'CALIBRATION_HOST_SCALE_MISMATCH');
     const definition={name:a.name,method:'equal_variable_scaled_mse',elements:a.elements};
     createCalibrationPayoff(loaded.record.dataset,definition);
     require(payoffAttempts<maxPayoffs,'CALIBRATION_PAYOFF_LIMIT');
     payoffAttempts++;
     const item=await saveCalibrationRecord(request,'payoffs',{dataset_id,dataset_record_sha256:loaded.sha256,definition});
     const payoffIndex=payoffs.length;payoffs.push(item);
     return {status:'created',payoffIndex,payoff_id:item.record.record_id,payoff_record_sha256:item.sha256,definition:item.record.payoff.definition};
    }
    case 'list_payoffs':
     require(keys(a,[]),'CALIBRATION_LIST_ARGUMENTS');
     return {payoffs:payoffs.map((p,payoffIndex)=>({payoffIndex,payoff_id:p.record.record_id,payoff_record_sha256:p.sha256,definition:p.record.payoff.definition}))};
    case 'evaluate_calibration_grid':{
     require(keys(a,['analysis_id','payoffIndex'])&&Number.isInteger(a.payoffIndex)&&a.payoffIndex>=0&&a.payoffIndex<payoffs.length,'CALIBRATION_EVALUATION_ARGUMENTS');
     require(analysis_ids.includes(a.analysis_id),'CALIBRATION_ANALYSIS_NOT_AUTHORIZED');
     const p=payoffs[a.payoffIndex],key=p.record.record_id+'/'+a.analysis_id;
     require(!attempts.has(key)&&attempts.size<maxEvaluations,'CALIBRATION_EVALUATION_ATTEMPT_LIMIT');
     const report=await loadSensitivity(request,a.analysis_id);
     require(same({revision:report.base.revision,model_sha256:report.base.model_sha256},identity),'CALIBRATION_ANALYSIS_REVISION');
     attempts.add(key);
     const item=await saveCalibrationRecord(request,'evaluations',{analysis_id:a.analysis_id,report_sha256:await digest(JSON.stringify(report)),payoff_id:p.record.record_id,payoff_record_sha256:p.sha256});
     evaluations.add(item.record.record_id);
     return summarize(item);
    }
    case 'get_calibration_evaluation':{
     require(keys(a,['evaluation_id'])&&evaluations.has(a.evaluation_id),'CALIBRATION_EVALUATION_NOT_AUTHORIZED');
     const item=await readCalibrationRecord(request,'evaluations',a.evaluation_id);
     require(same(item.record.base,identity)&&item.record.dataset_id===dataset_id&&analysis_ids.includes(item.record.analysis_id)&&sha(item.record.dataset_record_sha256),'CALIBRATION_EVALUATION_SCOPE');
     const dataset=await currentDataset();
     require(dataset.sha256===item.record.dataset_record_sha256,'CALIBRATION_EVALUATION_DATASET_MISMATCH');
     require(item.record.evaluation.payoff.definition.elements.every(e=>Object.hasOwn(scales,e.variableName)&&e.scale===scales[e.variableName]),'CALIBRATION_EVALUATION_SCALE_MISMATCH');
     return summarize(item);
    }
   }
  }finally{busy=false;}
 }
 return {definitions:structuredClone(calibrationTools),names,async clientReply(message,model){
  if(message.type!=='tool_call_request')return lab.clientReply(message,model);
  try{return {result:await dispatch(message,model),isError:false};}
  catch(error){return {result:String(error.message??error).slice(0,600),isError:true};}
 }};
}
