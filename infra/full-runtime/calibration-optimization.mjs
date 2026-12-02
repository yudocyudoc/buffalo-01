// B1.2e1: bounded scalar calibration, using real PySD and the same
// objective as grid evaluation. No edit of the current model or Powell claim.
import {readFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {digest} from './provider-wire.mjs';
import {runScalarScenario,scalarSimulatorIdentity} from './sensitivity-grid.mjs';
import {scoreCalibrationCandidate} from './calibration-payoff.mjs';
import {minimizeScalar} from './scalar-minimize.mjs';
import {prepareCalibrationOptimization} from './calibration-optimization-contract.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const impl=()=>createHash('sha256').update(Buffer.concat(['./calibration-optimization.mjs','./calibration-optimization-contract.mjs','./scalar-minimize.mjs','./calibration-payoff.mjs'].map(p=>readFileSync(new URL(p,import.meta.url))))).digest('hex');
export async function runCalibrationOptimization(baseModel,baseIdentity,source,plan){
 const model=structuredClone(baseModel),identity=structuredClone(baseIdentity),inputs=structuredClone(source),definition=structuredClone(plan);
 const {dataset,payoff,parameter,steps,outputs,min,max,tolerance,numSims,dat,pay}=await prepareCalibrationOptimization(model,identity,inputs,definition);
 const runs=[];
 const search=await minimizeScalar({min,max,tolerance,numSims},async value=>{
  const run=await runScalarScenario(model,parameter,value,outputs,steps);
  const evaluation=scoreCalibrationCandidate(run,dataset,payoff);
  runs.push({run,evaluation});
  return evaluation.score;
 });
 require(await digest(JSON.stringify(model))===identity.model_sha256,'OPTIMIZATION_BASE_MUTATED');
 return {status:'completed',kind:'bounded_scalar_calibration_v1',optimization_id:randomUUID(),base:{...identity,model},
  dataset_id:dat.record_id,dataset_record_sha256:inputs.dataset.sha256,dataset_sha256:dataset.source_sha256,
  payoff_id:pay.record_id,payoff_record_sha256:inputs.payoff.sha256,payoff_sha256:await digest(JSON.stringify(payoff)),
  plan:definition,outputs,simulator:scalarSimulatorIdentity(),execution:{integrationMethod:'Euler',dt:model.specs.dt},
  optimizer:{method:'golden_section_scalar',implementation_sha256:impl()},search,runs,
  limitation:'best evaluated candidate only; interval tolerance is not a global optimality or identifiability certificate'};
}
