import assert from 'node:assert/strict';
import {digest} from './provider-wire.mjs';
import {loadOptimization} from './optimization-client.mjs';
const root='/project/artifact-catalog/experiments';
const read=async(request,q='')=>{const r=await request(root+q);assert.equal(r.status,200);return r.json();};
const reconcile=async(request,status=200)=>{const r=await request(root+'/reconcile',{method:'POST'});assert.equal(r.status,status);return r.json();};
async function exact(request,m,item,index){
 const r=item.report,path='/project/optimization/'+r.optimization_id;
 const res=await request(path);assert.equal(res.status,200);assert.equal(res.headers.get('x-buffalo-artifact-storage'),'r2');
 const body=await res.text();assert.equal(body,JSON.stringify(r));assert.equal(await digest(body),item.sha256);
 assert.equal(m.record_id,r.optimization_id);assert.equal(m.family,'optimization');assert.equal(m.kind,r.kind);assert.equal(m.revision,r.base.revision);assert.equal(m.model_sha256,r.base.model_sha256);
 assert.deepEqual(m.ref,{sha256:item.sha256,bytes:Buffer.byteLength(body)});
 assert.deepEqual(m.summary,{dataset_id:r.dataset_id,dataset_record_sha256:r.dataset_record_sha256,payoff_id:r.payoff_id,payoff_record_sha256:r.payoff_record_sha256,parameter:r.plan.parameters[0].variableName,bounds:[r.plan.parameters[0].min,r.plan.parameters[0].max],tolerance:r.plan.tolerance,budget:r.plan.numSims,outputs:r.outputs,simulator:r.simulator,optimizer:r.optimizer,evaluations:r.search.evaluations,termination:r.search.termination,final_interval:r.search.final_interval,best_evaluated:r.search.best_evaluated,limitation:r.limitation});
 for(const [family,id,sha] of [['calibration_dataset',r.dataset_id,r.dataset_record_sha256],['calibration_payoff',r.payoff_id,r.payoff_record_sha256]]){
  const source=index.items.find(x=>x.family===family&&x.record_id===id);
  assert(source,family+'/'+id);assert.equal(source.ref.sha256,sha);assert.equal(source.revision,m.revision);assert.equal(source.model_sha256,m.model_sha256);
 }
 for(const key of ['runs','trace','body','generated_at']){assert(!Object.hasOwn(m,key));assert(!Object.hasOwn(m.summary,key));}
 assert.deepEqual(await loadOptimization(request,r.optimization_id),item);
}
export async function exerciseOptimizationCatalog(request,other,state,calibration){
 // Calibration replay admitted and indexed the first optimization.
 const before=await read(request);
 assert.deepEqual(before.items,calibration.index.items);assert.equal(before.pending,2);
 const early=before.items.filter(x=>x.family==='optimization');
 assert.equal(early.length,1);assert.equal(early[0].record_id,state.saved[0].report.optimization_id);
 const delivered=await reconcile(request);assert.equal(delivered.pending,0);assert.equal(delivered.results.length,before.items.length+2);
 const index=await read(request);assert.equal(index.items.length,17);assert.deepEqual(index.items.slice(0,before.items.length),before.items);
 const filtered=await read(request,'?family=optimization');
 assert.deepEqual(filtered.items.map(x=>x.record_id),state.saved.map(x=>x.report.optimization_id));
 for(const [i,m] of filtered.items.entries())await exact(request,m,state.saved[i],index);
 assert.equal(filtered.items[0].summary.termination,'interval_tolerance');assert.equal(filtered.items[2].summary.termination,'evaluation_budget');
 assert.equal(filtered.items.reduce((n,x)=>n+x.summary.evaluations,0),54);
 assert.deepEqual(await read(other),calibration.otherIndex);assert.equal((await read(other,'?family=optimization')).items.length,0);
 for(const m of filtered.items)assert.equal((await other('/project/optimization/'+m.record_id)).status,404);
 const victim=filtered.items[2],damage=mode=>request('/fixture/experiment-catalog-damage',{method:'POST',body:JSON.stringify({family:'optimization',record_id:victim.record_id,mode})});
 assert.equal((await damage('conflict')).status,204);assert.equal((await request(root+'?family=optimization')).status,409);
 const conflict=await reconcile(request,503);assert.equal(conflict.pending,1);assert.equal(conflict.results.find(x=>x.record_id===victim.record_id).error,'EXPERIMENT_CATALOG_INDEX_CONFLICT');
 await exact(request,victim,state.saved[2],index);
 assert.equal((await damage('delete')).status,204);assert.equal((await read(request,'?family=optimization')).items.length,2);
 assert.deepEqual(await reconcile(request),delivered);assert.deepEqual(await read(request),index);
 assert.equal((await damage('delete')).status,204);assert.equal((await read(request)).pending,0);
 assert.deepEqual(await reconcile(request),delivered);
 assert.deepEqual(await read(request),index);assert.deepEqual(await read(other),calibration.otherIndex);
 return index;
}
export async function reopenOptimizationCatalog(request,other,index,state,calibration){
 assert.deepEqual(await read(request),index);assert.deepEqual(await read(other),calibration.otherIndex);
 assert.equal((await reconcile(request)).pending,0);
 const filtered=await read(request,'?family=optimization');assert.equal(filtered.items.length,3);
 for(const [i,m] of filtered.items.entries())await exact(request,m,state.saved[i],index);
 console.log('BUFFALO_B1_OPTIMIZATION_D1_CATALOG_REOPENED '+JSON.stringify({records:index.items.length,families:[...new Set(index.items.map(x=>x.family))],optimizations:filtered.items.map(x=>({record_id:x.record_id,ref:x.ref,evaluations:x.summary.evaluations,termination:x.summary.termination,best_evaluated:x.summary.best_evaluated})),source_links_verified:true,pending:0,conflict_rejected:true,deleted_index_rebuilt:true,commercial_calls:0}));
}
