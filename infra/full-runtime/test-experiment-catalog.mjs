import assert from 'node:assert/strict';
import {digest} from './provider-wire.mjs';
import {loadSensitivity} from './sensitivity-client.mjs';
const root='/project/artifact-catalog/experiments';
const read=async(request,query='')=>{const r=await request(root+query);assert.equal(r.status,200);return r.json();};
const reconcile=async(request,status=200,query='')=>{const r=await request(root+'/reconcile'+query,{method:'POST'});assert.equal(r.status,status);return r.json();};
async function exact(request,index,saved){
 assert.deepEqual(index.items.map(x=>x.record_id),saved.map(x=>x.id));
 for(const [i,m] of index.items.entries()){
  const source=JSON.parse(saved[i].body),path='/project/sensitivity/'+m.record_id;
  const r=await request(path);assert.equal(r.status,200);assert.equal(r.headers.get('x-buffalo-artifact-storage'),'r2');
  const body=await r.text();assert.equal(body,saved[i].body);
  assert.equal(m.family,'sensitivity');assert.equal(m.kind,source.kind);assert.equal(m.revision,source.base.revision);assert.equal(m.model_sha256,source.base.model_sha256);
  assert.deepEqual(m.ref,{sha256:await digest(body),bytes:Buffer.byteLength(body)});
  assert.deepEqual(m.summary,{parameter:source.plan.variables[0].variableName,scenarios:source.runs.length,outputs:source.outputs,samples_per_scenario:source.runs[0].series.time.length,simulator:source.simulator});
  for(const k of ['body','runs','generated_at','conversation_id'])assert(!Object.hasOwn(m,k));
 }
}
export async function exerciseExperimentCatalog(request,other,state,schema){
 const ids=state.saved.map(x=>x.id),failed=await reconcile(request,503);
 const early=state.evaluation.record_id;
 assert.equal(failed.pending,4);assert.deepEqual(failed.results.map(x=>x.record_id),[...ids,early]);
 assert(failed.results.every(x=>x.error==='EXPERIMENT_CATALOG_INDEX_UNAVAILABLE'));
 for(const id of ids)await loadSensitivity(request,id);
 const install=await request('/fixture/catalog-schema',{method:'POST',body:schema});assert.equal(install.status,204,await install.text());
 assert.deepEqual(await read(request),{items:[],pending:4,next_after:null,source:'derived_index'});
 const delivered=await reconcile(request);assert.equal(delivered.pending,0);assert.equal(delivered.results.length,4);
 const all=await read(request),index=await read(request,'?family=sensitivity');await exact(request,index,state.saved);
 assert.equal(all.items.length,4);assert.equal(all.items[3].family,'calibration_evaluation');assert.equal(all.items[3].record_id,early);
 const earlyBody=await (await request(state.evaluationPath)).text();
 assert.deepEqual(JSON.parse(earlyBody),state.evaluation);assert.equal(all.items[3].ref.sha256,await digest(earlyBody));
 assert.deepEqual(await read(request,'?family=sensitivity'),index);
 assert.deepEqual((await read(request,'?family=optimization')).items,[]);
 assert.deepEqual((await read(request,'?record_id='+ids[0])).items,[index.items[0]]);
 const {revision,model_sha256,seq}=index.items[0];
 assert.deepEqual((await read(request,'?revision='+revision+'&model_sha256='+model_sha256)).items,all.items.filter(x=>x.revision===revision&&x.model_sha256===model_sha256));
 assert.deepEqual((await read(request,'?after='+seq)).items,all.items.slice(1));
 assert.deepEqual((await reconcile(request,200,'?after='+seq)).results,delivered.results.slice(1));
 assert.equal((await read(other)).items.length,0);assert.equal((await reconcile(other)).results.length,0);
 for(const q of ['?family=unknown','?record_id=bad','?revision=0','?model_sha256=bad','?after=-1','?project_scope='+index.items[0].project_scope,'?family=sensitivity&family=sensitivity'])assert.equal((await request(root+q)).status,400);
 assert.equal((await request(root+'/reconcile',{method:'POST',body:'{}'})).status,400);
 const damage=mode=>request('/fixture/experiment-catalog-damage',{method:'POST',body:JSON.stringify({record_id:ids[2],mode})});
 assert.equal((await damage('conflict')).status,204);
 assert.equal((await request(root)).status,409);
 const conflict=await reconcile(request,503);assert.equal(conflict.pending,1);assert.equal(conflict.results.find(x=>x.record_id===ids[2]).error,'EXPERIMENT_CATALOG_INDEX_CONFLICT');
 await loadSensitivity(request,ids[2]);
 assert.equal((await damage('delete')).status,204);
 assert.equal((await read(request)).items.length,3);
 assert.deepEqual(await reconcile(request),delivered);assert.deepEqual(await read(request,'?family=sensitivity'),index);
 assert.equal((await damage('delete')).status,204);assert.equal((await read(request)).pending,0);
 assert.deepEqual(await reconcile(request),delivered);
 assert.equal((await request('/project/sensitivity/'+ids[0],{method:'PUT',body:state.saved[0].body})).status,204);
 assert.deepEqual(await reconcile(request),delivered);assert.deepEqual(await read(request,'?family=sensitivity'),index);
 return index;
}
export async function reopenExperimentCatalog(request,other,index,state){
 assert.deepEqual(await read(request,'?family=sensitivity'),index);assert.equal((await reconcile(request)).pending,0);
 await exact(request,index,state.saved);assert.equal((await read(other)).items.length,0);
 console.log('BUFFALO_B1_EXPERIMENT_D1_CATALOG_REOPENED '+JSON.stringify({families:['sensitivity'],reports:index.items.map(x=>({record_id:x.record_id,ref:x.ref,scenarios:x.summary.scenarios})),pending:0,unavailable_recovered:true,conflict_rejected:true,deleted_index_rebuilt:true,commercial_calls:0}));
}
