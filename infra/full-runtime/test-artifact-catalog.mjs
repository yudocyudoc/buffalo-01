import assert from 'node:assert/strict';
import {loadVisualization} from './visualization-client.mjs';
const root='/project/artifact-catalog';
const read=async(request,query='')=>{const r=await request(root+query);assert.equal(r.status,200);return r.json();};
const reconcile=async(request,code=200)=>{const r=await request(root+'/reconcile',{method:'POST'});assert.equal(r.status,code);return r.json();};
export async function exerciseArtifactCatalog(request,other,state,schema){
 const items=state.items;
 // R2 was already committed and the outbox persisted before D1 existed.
 // A real absent table is the fault injection, not a mocked successful index.
 const denied=await reconcile(request,503);
 assert.equal(denied.pending,2);assert.equal(denied.results.length,2);
 assert(denied.results.every(x=>x.status==='pending'&&x.error==='CATALOG_INDEX_UNAVAILABLE'));
 for(const item of items)assert.deepEqual(await loadVisualization(request,item.record.artifact_id),item);
 assert.equal((await request('/fixture/catalog-schema',{method:'POST',body:schema})).status,204);
 assert.deepEqual(await read(request),{items:[],pending:2,next_after:null,source:'derived_index'});
 const success=await reconcile(request);assert.equal(success.pending,0);assert.equal(success.results.length,2);
 const index=await read(request);assert.equal(index.pending,0);assert.equal(index.items.length,2);
 for(const [i,row] of index.items.entries()){
  const item=items[i];assert.equal(row.artifact_id,item.record.artifact_id);assert.equal(row.sha256,item.sha256);assert.equal(row.seq,i+1);
  assert.equal(row.kind,item.record.kind);assert.equal(row.bytes,state.info.refs[i].bytes);
  assert.equal(row.conversation_id,item.record.conversation_id);assert.equal(row.turn_id,item.record.turn_id);
  assert(!Object.hasOwn(row,'body'));assert(!Object.hasOwn(row,'frame'));
 }
 const [comparison,single]=index.items;
 assert.deepEqual((await read(request,'?kind='+single.kind)).items,[single]);
 assert.deepEqual((await read(request,'?run_id='+comparison.runs[0].run_id)).items,[comparison]);
 assert.deepEqual((await read(request,'?run_id='+single.runs[0].run_id)).items,[comparison,single]);
 assert.deepEqual((await read(request,'?revision=1')).items,[comparison]);
 assert.deepEqual((await read(request,'?revision=2')).items,[comparison,single]);
 assert.deepEqual((await read(request,'?run_id='+comparison.runs[0].run_id+'&revision=2')).items,[]);
 assert.deepEqual((await read(request,'?after=1')).items,[single]);
 assert.deepEqual(await read(other),{items:[],pending:0,next_after:null,source:'derived_index'});
 assert.equal((await reconcile(other)).results.length,0);
 for(const q of ['?kind=bad','?run_id=x','?revision=0','?after=-1','?project_scope='+comparison.project_scope,'?revision=1&revision=2'])assert.equal((await request(root+q)).status,400);
 assert.equal((await request(root,{method:'POST'})).status,405);
 assert.equal((await request(root+'/reconcile')).status,405);
 assert.equal((await request(root+'/reconcile',{method:'POST',body:'{}'})).status,400);
 assert.deepEqual(await reconcile(request),success);
 const explicitEmpty=await request(root+'/reconcile',{method:'POST',body:''});assert.equal(explicitEmpty.status,200);assert.deepEqual(await explicitEmpty.json(),success);
 assert.equal((await request(root+'/reconcile',{method:'POST',body:' '})).status,400);
 const damage=mode=>request('/fixture/catalog-damage',{method:'POST',body:JSON.stringify({artifact_id:single.artifact_id,mode})});
 assert.equal((await damage('conflict')).status,204);
 assert.equal((await request(root)).status,409);
 const conflict=await reconcile(request,503);assert.equal(conflict.pending,1);assert.equal(conflict.results[1].error,'CATALOG_INDEX_CONFLICT');
 assert.deepEqual(await loadVisualization(request,single.artifact_id),items[1]);
 // Test-only deletion represents restoration/rebuild of the derived index.
 assert.equal((await damage('delete')).status,204);
 assert.equal((await read(request)).items.length,1);
 assert.deepEqual(await reconcile(request),success);
 assert.deepEqual(await read(request),index);
 // Rebuild of a previously delivered lost row must not require fresh R2 PUT.
 assert.equal((await damage('delete')).status,204);
 assert.equal((await read(request)).items.length,1);
 assert.deepEqual(await reconcile(request),success);
 assert.deepEqual(await read(request),index);
 return index;
}
export async function reopenArtifactCatalog(request,other,index,state){
 assert.deepEqual(await read(request),index);
 assert.equal((await reconcile(request)).pending,0);
 for(const item of state.items)assert.deepEqual(await loadVisualization(request,item.record.artifact_id),item);
 assert.equal((await read(other)).items.length,0);
 console.log('BUFFALO_B1_D1_ARTIFACT_CATALOG_REOPENED '+JSON.stringify({artifacts:index.items.map(x=>({artifact_id:x.artifact_id,kind:x.kind,sha256:x.sha256,bytes:x.bytes})),pending:0,unavailable_recovered:true,conflict_rejected:true,deleted_index_rebuilt:true,commercial_calls:0}));
}
