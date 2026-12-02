// Shared scalar-calibration input contract; runtime-neutral for replay.
import {digest} from './provider-wire.mjs';
import {prepareGrid} from './sensitivity-grid-contract.mjs';
import {loadCalibrationObservations,createCalibrationPayoff} from './calibration-payoff.mjs';
import {validateSearchBounds} from './scalar-minimize.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const keys=(x,n)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===n.length&&n.every(k=>Object.hasOwn(x,k));
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);

export async function prepareCalibrationOptimization(model,identity,inputs,definition){
 require(keys(definition,['name','method','parameters','payoff','tolerance','numSims'])&&typeof definition.name==='string'&&definition.name.trim()&&definition.name.length<=128&&definition.method==='golden_section_scalar'&&Array.isArray(definition.parameters)&&definition.parameters.length===1&&keys(definition.parameters[0],['variableName','min','max'])&&keys(definition.payoff,['payoffName','action'])&&definition.payoff.action==='minimize','OPTIMIZATION_UNSUPPORTED_PLAN');
 require(keys(inputs,['dataset','payoff'])&&keys(inputs.dataset,['record','sha256'])&&keys(inputs.payoff,['record','sha256'])&&sha(inputs.dataset.sha256)&&sha(inputs.payoff.sha256)&&await digest(JSON.stringify(inputs.dataset.record))===inputs.dataset.sha256&&await digest(JSON.stringify(inputs.payoff.record))===inputs.payoff.sha256,'OPTIMIZATION_SOURCE_IDENTITY');
 const dat=inputs.dataset.record,pay=inputs.payoff.record;
 require(dat.kind==='calibration_dataset_record_v1'&&pay.kind==='calibration_payoff_record_v1'&&pay.dataset_id===dat.record_id&&pay.dataset_record_sha256===inputs.dataset.sha256&&same(dat.base,identity)&&same(pay.base,identity),'OPTIMIZATION_SOURCE_SCOPE');
 const dataset=await loadCalibrationObservations(dat.raw,model,identity),payoff=createCalibrationPayoff(dataset,pay.payoff.definition);
 require(same(dataset,dat.dataset)&&same(payoff,pay.payoff)&&definition.payoff.payoffName===payoff.definition.name,'OPTIMIZATION_PAYOFF_MISMATCH');
 const {variableName,min,max}=definition.parameters[0],{tolerance,numSims}=definition;
 validateSearchBounds({min,max,tolerance,numSims});
 const outputs=Object.keys(dataset.data.observations);
 const {parameter,steps}=prepareGrid(model,{name:definition.name,method:'grid',numRuns:2,variables:[{variableName,distribution:'incremental',min,max}]},outputs);
 require(numSims*(steps+1)*(outputs.length+1)<=50000,'OPTIMIZATION_OUTPUT_LIMIT');
 // Reject incompatible observations before the first solver invocation.
 const time=Array.from({length:steps+1},(_,i)=>model.specs.startTime+i*model.specs.dt);
 const timeSet=new Set(time);
 require(dataset.data.time.every(t=>timeSet.has(t)),'PAYOFF_OBSERVATION_OFF_GRID');

 return {dataset,payoff,parameter,steps,outputs,min,max,tolerance,numSims,dat,pay};
}
