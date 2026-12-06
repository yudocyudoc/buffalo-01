import assert from 'node:assert/strict';
import {saveOptimization,loadOptimization} from './optimization-client.mjs';
import {openModelLab} from './model-lab-client.mjs';
import {digest} from './provider-wire.mjs';
export async function exerciseOptimizationPersistence(request,other,report){
 const item=await saveOptimization(request,report),id=report.optimization_id,path='/project/optimization/'+id;
 assert.deepEqual(item.report,report);
 const put=(value,target=path,caller=request)=>caller(target,{method:'PUT',body:JSON.stringify(value)});
 assert.equal((await put(report)).status,204);
 assert.equal((await other(path)).status,404);assert.equal((await put(report,path,other)).status,404);
 assert.equal((await request(path,{method:'DELETE'})).status,405);
 assert.deepEqual(await (await other('/project/optimization')).json(),{items:[],next_after:null});
 // A syntactically valid change of claimed engine digest is still a conflict.
 const conflict=structuredClone(report);conflict.optimizer.implementation_sha256='a'.repeat(64);
 assert.notEqual(conflict.optimizer.implementation_sha256,report.optimizer.implementation_sha256);
 assert.equal((await put(conflict)).status,409);
 for(const mutate of [
  x=>{x.search.best_evaluated.score+=1;},
  x=>{x.search.termination='evaluation_budget';},
  x=>{x.runs[0].evaluation.score+=1;x.search.trace[0].score+=1;},
  x=>{x.runs[0].run.series[x.outputs[0]][80]+=1;},
  x=>{x.runs[1].run.run_id=x.runs[0].run.run_id;},
  x=>{x.runs[0].run.series.time[1]=0;},
  x=>{x.runs.reverse();},
  x=>{x.runs.pop();}
 ]){
  const bad=structuredClone(report);mutate(bad);
  assert.equal((await put(bad)).status,422);
 }
 const changed=structuredClone(report);changed.runs[0].run.model.variables[0].equation='999';changed.runs[0].run.model_sha256=await digest(JSON.stringify(changed.runs[0].run.model));
 assert.equal((await put(changed)).status,422);
 const missing=structuredClone(report);missing.dataset_id=crypto.randomUUID();assert.equal((await put(missing)).status,404);
 const wrong=structuredClone(report);wrong.payoff_record_sha256='0'.repeat(64);assert.equal((await put(wrong)).status,409);
 const older=structuredClone(report);older.base.revision=1;assert.equal((await put(older)).status,409);
 assert.equal((await request(path,{method:'PUT',body:' '.repeat(1024*1024+1)})).status,413);
 assert.deepEqual(await loadOptimization(request,id),item);
 return item;
}
export async function reopenOptimizationPersistence(request,other,item){
 const {report}=item;
 assert.deepEqual(await loadOptimization(request,report.optimization_id),item);
 const list=await (await request('/project/optimization')).json();
 assert.deepEqual(list,{items:[{seq:1,optimization_id:report.optimization_id,revision:report.base.revision,model_sha256:report.base.model_sha256}],next_after:null});
 assert.equal((await other('/project/optimization/'+report.optimization_id)).status,404);
 assert.deepEqual((await openModelLab(request)).identity(),{revision:report.base.revision,model_sha256:report.base.model_sha256});
 console.log('BUFFALO_B1_OPTIMIZATION_TRACE_REOPENED '+JSON.stringify({optimization_id:report.optimization_id,record_sha256:item.sha256,revision:report.base.revision,candidates:report.runs.length,termination:report.search.termination,best:report.search.best_evaluated,replay:'server-recomputed objective and adaptive search; no solver replay',commercial_calls:0}));
}
