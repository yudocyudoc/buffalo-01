import assert from 'node:assert/strict';
import {openModelLab} from './model-lab-client.mjs';
import {readCalibrationRecord} from './calibration-client.mjs';
import {runCalibrationOptimization} from './calibration-optimization.mjs';
export async function exerciseCalibrationOptimization(request,state){
 const lab=await openModelLab(request),identity=lab.identity();
 const [d,p]=state.triples.map(t=>t[1]);
 const dataset=await readCalibrationRecord(request,'datasets',d.record.record_id);
 const payoff=await readCalibrationRecord(request,'payoffs',p.record.record_id);
 const plan={name:'Adaptive margin fit',method:'golden_section_scalar',parameters:[{variableName:'our desired safety margin',min:0.06,max:0.17}],
  payoff:{payoffName:payoff.record.payoff.definition.name,action:'minimize'},tolerance:1e-5,numSims:28};
 const sources={dataset,payoff};
 // Negative source/control inputs must fail before simulator invocation.
 await assert.rejects(runCalibrationOptimization(lab.model,identity,{...sources,payoff:{...payoff,sha256:'0'.repeat(64)}},plan),/OPTIMIZATION_SOURCE_IDENTITY/);
 await assert.rejects(runCalibrationOptimization(lab.model,identity,sources,{...plan,numSims:33}),/OPTIMIZATION_INVALID_BOUNDS_OR_BUDGET/);
 await assert.rejects(runCalibrationOptimization(lab.model,identity,sources,{...plan,payoff:{...plan.payoff,action:'maximize'}}),/OPTIMIZATION_UNSUPPORTED_PLAN/);
 const result=await runCalibrationOptimization(lab.model,identity,sources,plan);
 const data=dataset.record.dataset.data,observed=data.observations['Our Weapons'].values;
 const analytic=margin=>{
  let x=10,y=0;const sampled=[];
  for(let i=0;i<=400;i++){
   if(i%80===0)sampled.push(x);
   [x,y]=[x+0.125*((1+margin)*y-x)/5,y+0.125*(1.2*x-y)/5];
  }
  return sampled.reduce((s,x,i)=>s+((x-observed[i])/10)**2/observed.length,0);
 };
 for(const [i,r] of result.runs.entries()){
  const {parameter_value:x,score}=r.evaluation;
  assert.equal(r.run.parameter_value,x);
  assert.deepEqual(result.search.trace[i],{parameter_value:x,score});
  assert(Math.abs(score-analytic(x))<1e-10*Math.max(1,Math.abs(score)));
 }
 assert.equal(result.search.termination,'interval_tolerance');
 assert(result.search.evaluations<=plan.numSims);
 assert.equal(result.runs.length,result.search.evaluations);
 assert(Math.abs(result.search.best_evaluated.parameter_values[0]-0.1)<plan.tolerance);
 assert(result.search.best_evaluated.score<1e-8);
 assert.deepEqual((await openModelLab(request)).identity(),identity);
 assert.deepEqual(await readCalibrationRecord(request,'datasets',d.record.record_id),dataset);
 assert.deepEqual(await readCalibrationRecord(request,'payoffs',p.record.record_id),payoff);
 console.log('BUFFALO_B1_BOUNDED_OPTIMIZATION_CONTROL '+JSON.stringify({optimization_id:result.optimization_id,revision:identity.revision,method:result.optimizer.method,termination:result.search.termination,evaluations:result.search.evaluations,final_interval:result.search.final_interval,best:result.search.best_evaluated,source:'synthetic_control',commercial_calls:0}));
 return result;
}
