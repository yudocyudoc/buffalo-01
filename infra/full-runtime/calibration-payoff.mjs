// B1.2d1: explicit normalized least-squares payoff on a completed grid.
// No implicit Stella weighting, unit conversion, interpolation, optimization,
// generated observations, or mutation. Source labels are caller assertions.
import {digest} from './provider-wire.mjs';
import {validSensitivityReport} from './project-sensitivity.mjs';
const SHA=/^[a-f0-9]{64}$/;
const MAX_BYTES=256*1024;
const require=(ok,code)=>{if(!ok)throw Error(code);};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,names)=>obj(x)&&Object.keys(x).length===names.length&&names.every(k=>Object.hasOwn(x,k));
const str=x=>typeof x==='string'&&x.trim().length>0&&x.length<=256;
const finite=Number.isFinite;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hash=x=>typeof x==='string'&&SHA.test(x);

export async function loadCalibrationObservations(raw,model,identity){
 require(typeof raw==='string'&&new TextEncoder().encode(raw).byteLength<=MAX_BYTES,'CALIBRATION_DATA_SIZE');
 require(keys(identity,['revision','model_sha256'])&&Number.isSafeInteger(identity.revision)&&identity.revision>0&&hash(identity.model_sha256)&&
  await digest(JSON.stringify(model))===identity.model_sha256,'CALIBRATION_BASE_IDENTITY');
 let data;
 try{data=JSON.parse(raw);}catch{throw Error('CALIBRATION_INVALID_JSON');}
 require(keys(data,['source','timeUnits','time','observations'])&&keys(data.source,['kind','label'])&&
  ['external_supplied','synthetic_control'].includes(data.source.kind)&&str(data.source.label),'CALIBRATION_SOURCE_REQUIRED');
 require(str(data.timeUnits)&&data.timeUnits===model.specs?.timeUnits,'CALIBRATION_TIME_UNITS');
 const time=data.time;
 require(Array.isArray(time)&&time.length>=2&&time.length<=2001&&time.every((t,i)=>finite(t)&&(i===0||t>time[i-1])),'CALIBRATION_INVALID_TIMES');
 require(finite(model.specs.startTime)&&finite(model.specs.stopTime)&&time[0]>=model.specs.startTime&&time.at(-1)<=model.specs.stopTime,'CALIBRATION_TIME_RANGE');
 require(obj(data.observations)&&Array.isArray(model.variables),'CALIBRATION_INVALID_OBSERVATIONS');
 const names=Object.keys(data.observations);
 require(names.length>=1&&names.length<=8,'CALIBRATION_VARIABLE_LIMIT');
 for(const name of names){
  const item=data.observations[name],matches=model.variables.filter(v=>v.name===name);
  require(name!=='time'&&matches.length===1,'CALIBRATION_UNKNOWN_VARIABLE_'+name);
  require(keys(item,['units','values'])&&str(item.units)&&item.units===matches[0].units,'CALIBRATION_VARIABLE_UNITS_'+name);
  require(Array.isArray(item.values)&&item.values.length===time.length&&item.values.every(finite),'CALIBRATION_INVALID_VALUES_'+name);
 }
 return {kind:'calibration_observations_v1',source_sha256:await digest(raw),base:structuredClone(identity),data};
}
export function createCalibrationPayoff(dataset,definition){
 require(keys(definition,['name','method','elements'])&&str(definition.name)&&definition.method==='equal_variable_scaled_mse'&&
  Array.isArray(definition.elements),'PAYOFF_UNSUPPORTED_DEFINITION');
 const names=Object.keys(dataset.data.observations);
 require(definition.elements.length===names.length&&definition.elements.every(e=>keys(e,['variableName','scale'])&&
  names.includes(e.variableName)&&finite(e.scale)&&e.scale>0)&&new Set(definition.elements.map(e=>e.variableName)).size===names.length,'PAYOFF_EXACT_OBSERVED_VARIABLES_AND_SCALES');
 // Fixed scales supplied by caller, never estimated from simulation residuals.
 return {kind:'calibration_payoff_v1',dataset_sha256:dataset.source_sha256,base:structuredClone(dataset.base),definition:structuredClone(definition)};
}
export async function evaluateCalibrationGrid(report,raw,definition){
 require(await validSensitivityReport(report),'PAYOFF_INVALID_SENSITIVITY_REPORT');
 const identity={revision:report.base.revision,model_sha256:report.base.model_sha256};
 const dataset=await loadCalibrationObservations(raw,report.base.model,identity);
 const payoff=createCalibrationPayoff(dataset,definition);
 const {time,observations}=dataset.data;
 require(Object.keys(observations).every(n=>report.outputs.includes(n)),'PAYOFF_MISSING_OUTPUT');
 const evaluations=[];
 for(const run of report.runs){
  evaluations.push(scoreCalibrationCandidate(run,dataset,payoff));
 }
 const minimum=Math.min(...evaluations.map(r=>r.score));
 return {kind:'calibration_grid_evaluation_v1',source:'client-reported simulation / supplied observations',base:identity,
  analysis_id:report.analysis_id,report_sha256:await digest(JSON.stringify(report)),dataset_sha256:dataset.source_sha256,
  payoff_sha256:await digest(JSON.stringify(payoff)),dataset,payoff,action:'minimize',evaluations,
  best_evaluated:{score:minimum,run_ids:evaluations.filter(r=>r.score===minimum).map(r=>r.run_id)},
  limitation:'minimum among evaluated grid candidates only; not a global optimum or model validation'};
}

// Shared objective; caller validates the dataset, payoff and full trajectory.
export function scoreCalibrationCandidate(run,dataset,payoff){
 const {time,observations}=dataset.data,definition=payoff.definition;
  // Exact matching only. Do not silently use the closest simulation time.
  const index=new Map(run.series.time.map((t,i)=>[t,i]));
  require(time.every(t=>index.has(t)),'PAYOFF_OBSERVATION_OFF_GRID');
  const components=definition.elements.map(({variableName,scale})=>{
   const observed=observations[variableName].values;
   const predicted=time.map(t=>run.series[variableName][index.get(t)]);
   const residual=predicted.map((y,i)=>y-observed[i]);
   let mse=0,normalized_mse=0;
   for(const e of residual){mse+=e*e/residual.length;normalized_mse+=(e/scale)**2/residual.length;}
   require(finite(mse)&&finite(normalized_mse),'PAYOFF_NONFINITE_SCORE');
   return {variableName,units:observations[variableName].units,scale,n:time.length,mse,normalized_mse,predicted,residual};
  });
  const score=components.reduce((s,c)=>s+c.normalized_mse/components.length,0);
  require(finite(score),'PAYOFF_NONFINITE_SCORE');
  return {run_id:run.run_id,model_sha256:run.model_sha256,parameter_value:run.parameter_value,score,components};
}
