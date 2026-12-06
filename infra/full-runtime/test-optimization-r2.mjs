import assert from 'node:assert/strict';
import {digest} from './provider-wire.mjs';
import {saveOptimization,loadOptimization} from './optimization-client.mjs';
import {readCalibrationRecord} from './calibration-client.mjs';
import {runCalibrationOptimization} from './calibration-optimization.mjs';
import {openModelLab} from './model-lab-client.mjs';
const root='/project/optimization',put=value=>({method:'PUT',body:JSON.stringify(value)});
const list=async request=>(await (await request(root)).json()).items;
async function exact(request,item,r2){
 const id=item.report.optimization_id,res=await request(root+'/'+id);
 assert.equal(res.status,200);assert.equal(res.headers.get('x-buffalo-artifact-storage'),r2?'r2':'sqlite',id+' storage lane');
 const body=await res.text();assert.equal(body,JSON.stringify(item.report));assert.equal(await digest(body),item.sha256);assert.equal(res.headers.get('x-buffalo-record-sha256'),item.sha256);
}
export async function exerciseOptimizationR2(request,other,reference,dynamic){
 const original=await list(request),expected=[reference,dynamic],ids=expected.map(x=>x.report.optimization_id);
 assert.deepEqual(original.map(x=>x.optimization_id),ids);
 // Calibration rehearsal already replayed reference with R2 enabled.
 const initial=await (await request('/fixture/optimization-r2-probe')).json();
 assert.equal(initial.refs,1);assert(initial.inline_bytes>0);
 for(const [i,item] of expected.entries()){
  const {report}=item,path=root+'/'+report.optimization_id;
  await exact(request,item,i===0);
  assert.equal((await request(path,put(report))).status,204);
  await exact(request,item,true);
  assert.equal((await request(path,put(report))).status,204);
  assert.deepEqual(await loadOptimization(request,report.optimization_id),item);
  const malformed=structuredClone(report);malformed.search.best_evaluated.score+=1;
  assert.equal((await request(path,put(malformed))).status,422);
  const conflict=structuredClone(report);conflict.optimizer.implementation_sha256='0'.repeat(64);
  assert.notEqual(conflict.optimizer.implementation_sha256,report.optimizer.implementation_sha256);
  assert.equal((await request(path,put(conflict))).status,409);
  const wrong=structuredClone(report);wrong.dataset_record_sha256='0'.repeat(64);
  assert.equal((await request(path,put(wrong))).status,409);
  assert.equal((await other(path)).status,404);assert.equal((await other(path,put(report))).status,404);
  assert.equal((await request(path,{method:'DELETE'})).status,405);
 }
 assert.deepEqual(await list(request),original);
 assert.deepEqual(await (await request('/fixture/optimization-r2-probe')).json(),{refs:2,inline_bytes:0});
 const r=reference.report,identity={revision:r.base.revision,model_sha256:r.base.model_sha256};
 const sources={dataset:await readCalibrationRecord(request,'datasets',r.dataset_id),payoff:await readCalibrationRecord(request,'payoffs',r.payoff_id)};
 // New actual PySD search, intentionally budget-limited, not a renamed old report.
 const fresh=await runCalibrationOptimization(r.base.model,identity,sources,{...r.plan,name:'R2 bounded optimization control',numSims:6});
 assert.equal(fresh.search.termination,'evaluation_budget');assert.equal(fresh.runs.length,6);
 assert(!ids.includes(fresh.optimization_id));
 const previousRuns=new Set(expected.flatMap(x=>x.report.runs.map(y=>y.run.run_id)));
 assert(fresh.runs.every(x=>!previousRuns.has(x.run.run_id)));
 const item=await saveOptimization(request,fresh,{r2:true});
 await exact(request,item,true);assert.deepEqual(item.report,fresh);
 assert.equal((await request(root+'/'+fresh.optimization_id,{method:'PUT',body:' '.repeat(4*1024*1024+1)})).status,413);
 assert.deepEqual((await openModelLab(request)).identity(),identity);
 const saved=[...expected,item],items=await list(request);
 assert.deepEqual(items.slice(0,2),original);assert.deepEqual(items.map(x=>x.optimization_id),saved.map(x=>x.report.optimization_id));
 const probe=await (await request('/fixture/optimization-r2-probe')).json();assert.deepEqual(probe,{refs:3,inline_bytes:0});
 return {saved,items,probe,identity};
}
export async function reopenOptimizationR2(request,other,state){
 assert.deepEqual(await list(request),state.items);
 for(const item of state.saved){
  const id=item.report.optimization_id;
  await exact(request,item,true);assert.deepEqual(await loadOptimization(request,id),item);
  assert.equal((await request(root+'/'+id,put(item.report))).status,204);
  assert.equal((await other(root+'/'+id)).status,404);
 }
 assert.deepEqual(await (await request('/fixture/optimization-r2-probe')).json(),state.probe);
 assert.deepEqual((await openModelLab(request)).identity(),state.identity);
 console.log('BUFFALO_B1_OPTIMIZATION_R2_REOPENED '+JSON.stringify({reports:state.saved.map(x=>({optimization_id:x.report.optimization_id,sha256:x.sha256,bytes:Buffer.byteLength(JSON.stringify(x.report)),candidates:x.report.runs.length,termination:x.report.search.termination,best:x.report.search.best_evaluated})),already_r2:1,migrated:1,new_direct:1,new_solver_candidates:6,inline_bytes:0,objective_and_search_replayed:true,commercial_calls:0}));
}
