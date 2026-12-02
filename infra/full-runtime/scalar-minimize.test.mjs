import test from 'node:test';
import assert from 'node:assert/strict';
import {minimizeScalar} from './scalar-minimize.mjs';
const bounds={min:0,max:1,tolerance:1e-5,numSims:32};
test('off-grid quadratic minimum uses adaptive unique candidates and meets interval tolerance',async()=>{
 const observed=[];
 const r=await minimizeScalar(bounds,async x=>{observed.push(x);return (x-0.371)**2;});
 assert.equal(r.termination,'interval_tolerance');
 assert(r.final_interval[1]-r.final_interval[0]<=bounds.tolerance);
 assert(Math.abs(r.best_evaluated.parameter_values[0]-0.371)<bounds.tolerance);
 assert.equal(r.evaluations,observed.length);
 assert.equal(new Set(observed).size,observed.length);
 assert.deepEqual(r.trace.map(x=>x.parameter_value),observed);
 assert.deepEqual(observed.slice(0,2),[0,1]);
});
test('budget exhaustion is not convergence and endpoints can win',async()=>{
 const r=await minimizeScalar({...bounds,numSims:4},x=>x*x);
 assert.equal(r.termination,'evaluation_budget');assert.equal(r.evaluations,4);assert.deepEqual(r.best_evaluated,{score:0,parameter_values:[0]});
 const b=await minimizeScalar(bounds,x=>(x-2)**2);
 assert.deepEqual(b.best_evaluated,{score:1,parameter_values:[1]});
});
test('ties keep all observed minimizers; no unique solution inferred',async()=>{
 const r=await minimizeScalar({...bounds,numSims:6},()=>1);
 assert.equal(r.best_evaluated.parameter_values.length,r.evaluations);
});
test('reject invalid bounds or budget before objective and abort on failed/nonfinite evaluation',async()=>{
 for(const invalid of [{min:1},{max:Infinity},{tolerance:0},{tolerance:2},{numSims:3},{numSims:33}]){
  await assert.rejects(minimizeScalar({...bounds,...invalid},()=>assert.fail()),/OPTIMIZATION_INVALID/);
 }
 for(const score of [NaN,Infinity,-1])await assert.rejects(minimizeScalar(bounds,()=>score),/OPTIMIZATION_INVALID_OBJECTIVE/);
 let calls=0;
 await assert.rejects(minimizeScalar(bounds,()=>{calls++;if(calls===2)throw Error('solver failure');return 1;}),/solver failure/);
 assert.equal(calls,2);
});
