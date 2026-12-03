import assert from 'node:assert/strict';
import {digest} from './provider-wire.mjs';
import {openNativeLtmRun} from './native-ltm-client.mjs';
const root='/project/artifact-catalog/native-runs';
const read=async(request,query='')=>{const r=await request(root+query);assert.equal(r.status,200);return r.json();};
const reconcile=async(request,code=200)=>{const r=await request(root+'/reconcile',{method:'POST'});assert.equal(r.status,code);return r.json();};
async function exactRefs(request,item){
 const path='/project/runs/'+item.run_id,refs={};
 for(const [k,suffix] of [['run',''],['ltm','/ltm'],['feedback','/feedback']]){
  const r=await request(path+suffix);assert.equal(r.status,200);assert.equal(r.headers.get('x-buffalo-artifact-storage'),'r2');
  const b=await r.text();refs[k]={sha256:await digest(b),bytes:Buffer.byteLength(b)};
  if(k==='run'){const run=JSON.parse(b);assert.equal(run.revision,item.revision);assert.equal(run.model_sha256,item.model_sha256);}
 }
 assert.deepEqual(item.refs,refs);
 assert.equal(item.kind,'native_run_bundle_v1');
 for(const k of ['body','conversation_id','turn_id','generated_at'])assert(!Object.hasOwn(item,k));
}
export async function exerciseNativeCatalog(request,other,historical,direct,schema){
 const ids=[...historical.saved.map(x=>x.id),direct.normal,direct.lost];
 const failed=await reconcile(request,503);
 assert.equal(failed.pending,4);assert.deepEqual(failed.results.map(x=>x.run_id),ids);
 assert(failed.results.every(x=>x.error==='NATIVE_CATALOG_INDEX_UNAVAILABLE'));
 for(const id of ids)await openNativeLtmRun(request,id);
 // Regression: a semicolon inside a standalone SQL comment is not DDL.
 const installed=await request('/fixture/catalog-schema',{method:'POST',body:'-- fixture comment; not a statement\n'+schema});
 assert.equal(installed.status,204,installed.status===204?'native catalog schema installed':(await installed.text()).slice(0,1200));
 assert.deepEqual(await read(request),{items:[],pending:4,next_after:null,source:'derived_index'});
 const delivered=await reconcile(request);assert.equal(delivered.pending,0);assert.equal(delivered.results.length,4);
 const index=await read(request);assert.deepEqual(index.items.map(x=>x.run_id),ids);
 assert.equal(index.pending,0);
 for(const item of index.items)await exactRefs(request,item);
 assert.deepEqual((await read(request,'?run_id='+direct.partial)).items,[]);
 assert.deepEqual((await read(request,'?revision=1')).items,index.items.filter(x=>x.revision===1));
 assert.deepEqual((await read(request,'?revision=2&model_sha256='+direct.identity.model_sha256)).items,index.items.filter(x=>x.revision===2&&x.model_sha256===direct.identity.model_sha256));
 assert.deepEqual((await read(request,'?after='+index.items[0].seq)).items,index.items.slice(1));
 assert.deepEqual((await read(request,'?run_id='+ids[0])).items,[index.items[0]]);
 assert.equal((await read(other)).items.length,0);
 assert.equal((await reconcile(other)).results.length,0);
 for(const q of ['?project_scope='+index.items[0].project_scope,'?run_id=bad','?revision=0','?model_sha256=bad','?after=-1','?revision=1&revision=2'])assert.equal((await request(root+q)).status,400);
 assert.equal((await request(root+'/reconcile',{method:'POST',body:'{}'})).status,400);
 assert.deepEqual(await reconcile(request),delivered);
 const damage=mode=>request('/fixture/native-catalog-damage',{method:'POST',body:JSON.stringify({run_id:direct.lost,mode})});
 assert.equal((await damage('conflict')).status,204);
 assert.equal((await request(root)).status,409);
 const conflict=await reconcile(request,503);assert.equal(conflict.pending,1);
 assert.equal(conflict.results.at(-1).error,'NATIVE_CATALOG_INDEX_CONFLICT');
 await openNativeLtmRun(request,direct.lost);
 assert.equal((await damage('delete')).status,204);
 assert.equal((await read(request)).items.length,3);
 assert.deepEqual(await reconcile(request),delivered);
 assert.deepEqual(await read(request),index);
 // A delivered row can disappear; explicit reconciliation must rebuild it.
 assert.equal((await damage('delete')).status,204);
 assert.equal((await read(request)).pending,0);
 assert.deepEqual(await reconcile(request),delivered);
 assert.deepEqual(await read(request),index);
 // Historical exact migration replay may backfill but never duplicates.
 assert.equal((await request('/project/runs/'+ids[0]+'/storage',{method:'POST'})).status,204);
 assert.deepEqual(await reconcile(request),delivered);
 return index;
}
export async function reopenNativeCatalog(request,other,index,direct){
 assert.deepEqual(await read(request),index);
 assert.equal((await reconcile(request)).pending,0);
 for(const item of index.items)await exactRefs(request,item);
 assert.equal((await read(other)).items.length,0);
 assert.deepEqual((await read(request,'?run_id='+direct.partial)).items,[]);
 const probe=await (await request('/fixture/native-admission/'+direct.lost)).json();assert.equal(probe.total_solver_calls,3);
 console.log('BUFFALO_B1_NATIVE_D1_CATALOG_REOPENED '+JSON.stringify({runs:index.items.map(x=>({run_id:x.run_id,revision:x.revision,refs:x.refs})),logical_blob_refs:12,pending:0,unpublished_excluded:true,unavailable_recovered:true,conflict_rejected:true,deleted_index_rebuilt:true,total_solver_calls:3,commercial_calls:0}));
}
