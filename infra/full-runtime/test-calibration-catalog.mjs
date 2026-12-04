import assert from 'node:assert/strict';
import {digest} from './provider-wire.mjs';
const root='/project/artifact-catalog/experiments';
const families={datasets:'calibration_dataset',payoffs:'calibration_payoff',evaluations:'calibration_evaluation'};
const read=async(request,q='')=>{const r=await request(root+q);assert.equal(r.status,200);return r.json();};
const reconcile=async(request,status=200)=>{const r=await request(root+'/reconcile',{method:'POST'});assert.equal(r.status,status);return r.json();};
function summary(kind,r){
 if(kind==='datasets')return {source_kind:r.dataset.data.source.kind,source_sha256:r.dataset.source_sha256,variables:Object.keys(r.dataset.data.observations),samples:r.dataset.data.time.length,time_units:r.dataset.data.timeUnits};
 if(kind==='payoffs')return {dataset_id:r.dataset_id,dataset_record_sha256:r.dataset_record_sha256,method:r.payoff.definition.method,elements:r.payoff.definition.elements};
 return {dataset_id:r.dataset_id,dataset_record_sha256:r.dataset_record_sha256,payoff_id:r.payoff_id,payoff_record_sha256:r.payoff_record_sha256,analysis_id:r.analysis_id,report_sha256:r.report_sha256,candidates:r.evaluation.evaluations.length,best_evaluated:r.evaluation.best_evaluated};
}
async function exact(request,m,saved){
 const r=JSON.parse(saved.body),response=await request('/project/calibration/'+saved.kind+'/'+saved.id);
 assert.equal(response.status,200);assert.equal(response.headers.get('x-buffalo-artifact-storage'),'r2');
 assert.equal(await response.text(),saved.body);
 assert.equal(m.record_id,saved.id);assert.equal(m.family,families[saved.kind]);assert.equal(m.kind,r.kind);assert.equal(m.revision,r.base.revision);assert.equal(m.model_sha256,r.base.model_sha256);
 assert.deepEqual(m.ref,{sha256:await digest(saved.body),bytes:Buffer.byteLength(saved.body)});
 assert.deepEqual(m.summary,summary(saved.kind,r));
 for(const k of ['raw','body','dataset','evaluation','generated_at'])assert(!Object.hasOwn(m,k));
}
async function links(index){
 const items=index.items;
 const find=(family,id)=>{const m=items.find(x=>x.family===family&&x.record_id===id);assert(m,family+'/'+id);return m;};
 for(const m of items){
  const s=m.summary;
  if(m.family==='calibration_payoff'||m.family==='calibration_evaluation'){
   const d=find('calibration_dataset',s.dataset_id);assert.equal(d.ref.sha256,s.dataset_record_sha256);assert.equal(d.model_sha256,m.model_sha256);assert.equal(d.revision,m.revision);
  }
  if(m.family==='calibration_evaluation'){
   const p=find('calibration_payoff',s.payoff_id),a=find('sensitivity',s.analysis_id);
   assert.equal(p.ref.sha256,s.payoff_record_sha256);assert.equal(a.ref.sha256,s.report_sha256);
   for(const source of [p,a]){assert.equal(source.revision,m.revision);assert.equal(source.model_sha256,m.model_sha256);}
  }
 }
}
export async function exerciseCalibrationCatalog(request,other,state,sensitivityIndex,earlyId,earlyOptimization){
 // Early evaluation was already delivered by the sensitivity index rehearsal.
 const before=await read(request);
 assert.equal(before.items.length,4);assert.equal(before.pending,state.saved.length);
 assert.deepEqual(before.items.slice(0,3),sensitivityIndex.items);
 assert.equal(before.items[3].record_id,earlyId);
 const delivered=await reconcile(request);assert.equal(delivered.pending,0);assert.equal(delivered.results.length,state.saved.length+4);
 const index=await read(request);assert.equal(index.items.length,state.saved.length+4);
 assert.deepEqual(index.items.slice(0,4),before.items);
 assert.equal(new Set(index.items.map(x=>x.seq)).size,index.items.length);
 for(const kind of Object.keys(families)){
  const filtered=await read(request,'?family='+families[kind]),saved=state.saved.filter(x=>x.kind===kind);
  assert.equal(filtered.items.length,saved.length);
  for(const m of filtered.items)await exact(request,m,saved.find(x=>x.id===m.record_id));
 }
 const early=(await read(request,'?family=optimization')).items;
 assert.equal(early.length,1);assert.equal(early[0].record_id,earlyOptimization.report.optimization_id);assert.equal(early[0].ref.sha256,earlyOptimization.sha256);
 await links(index);
 assert.deepEqual((await read(request,'?family=sensitivity')).items,sensitivityIndex.items);
 const shared=state.otherDataset;
 assert.equal((await read(other)).items.length,0);assert.equal((await read(other)).pending,1);
 assert.equal((await reconcile(other)).pending,0);
 const otherIndex=await read(other);assert.equal(otherIndex.items.length,1);
 await exact(other,otherIndex.items[0],{kind:'datasets',...shared});
 const original=index.items.find(x=>x.family==='calibration_dataset'&&x.record_id===shared.id);
 assert.notEqual(original.project_scope,otherIndex.items[0].project_scope);assert.notEqual(original.ref.sha256,otherIndex.items[0].ref.sha256);
 assert.deepEqual(await read(request),index);
 const victim=index.items.find(x=>x.family==='calibration_evaluation'&&x.record_id!==earlyId);
 const damage=mode=>request('/fixture/experiment-catalog-damage',{method:'POST',body:JSON.stringify({family:victim.family,record_id:victim.record_id,mode})});
 assert.equal((await damage('conflict')).status,204);assert.equal((await request(root)).status,409);
 const conflict=await reconcile(request,503);assert.equal(conflict.pending,1);assert.equal(conflict.results.find(x=>x.record_id===victim.record_id).error,'EXPERIMENT_CATALOG_INDEX_CONFLICT');
 await exact(request,victim,state.saved.find(x=>x.id===victim.record_id));
 assert.equal((await damage('delete')).status,204);assert.equal((await read(request)).items.length,index.items.length-1);
 assert.deepEqual(await reconcile(request),delivered);assert.deepEqual(await read(request),index);
 assert.equal((await damage('delete')).status,204);assert.equal((await read(request)).pending,0);
 assert.deepEqual(await reconcile(request),delivered);assert.deepEqual(await read(request),index);
 assert.deepEqual(await read(other),otherIndex);
 return {index,otherIndex};
}
export async function reopenCalibrationCatalog(request,other,state,saved,{additionalOptimization=0}={}){
 const now=await read(request);
 assert.deepEqual(now.items.slice(0,state.index.items.length),state.index.items);
 assert.equal(now.items.length,state.index.items.length+additionalOptimization);
 assert(now.items.slice(state.index.items.length).every(x=>x.family==='optimization'));
 assert.deepEqual(await read(other),state.otherIndex);
 assert.equal((await reconcile(request)).pending,0);assert.equal((await reconcile(other)).pending,0);
 for(const x of saved.saved)await exact(request,state.index.items.find(m=>m.family===families[x.kind]&&m.record_id===x.id),x);
 await exact(other,state.otherIndex.items[0],{kind:'datasets',...saved.otherDataset});
 await links(now);
 console.log('BUFFALO_B1_CALIBRATION_D1_CATALOG_REOPENED '+JSON.stringify({families:Object.fromEntries(Object.entries(families).map(([k,f])=>[k,state.index.items.filter(x=>x.family===f).length])),sensitivity:state.index.items.filter(x=>x.family==='sensitivity').length,source_links_verified:true,independent_same_id_dataset:true,pending:0,conflict_rejected:true,deleted_index_rebuilt:true,commercial_calls:0}));
}
