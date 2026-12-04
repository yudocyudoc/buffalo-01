// Integrated rehearsal with simultaneous failures. The only backup is an
// exact body captured before fault injection; this is not a backup service.
import assert from 'node:assert/strict';
import {digest} from './provider-wire.mjs';
const root='/project/artifact-catalog';
const catalogs={visualization:root,native:root+'/native-runs',experiments:root+'/experiments'};
async function read(request,path,status=200){
 const r=await request(path);assert.equal(r.status,status,path);
 return status===200?r.json():null;
}
async function post(request,path,body,status=204){
 const r=await request(path,{method:'POST',...(body===undefined?{}:{body:JSON.stringify(body)})});
 assert.equal(r.status,status,path);return status===200?r.json():null;
}
async function scan(request,path,query,cursorKey='after'){
 let cursor=null,items=[],scope,pages=0;
 do{
  const p=await read(request,path+'?'+query+(cursor===null?'':'&'+cursorKey+'='+encodeURIComponent(cursor)));
  assert.equal(p.read_only,true);assert.equal(p.snapshot,false);scope??=p.scope;assert.equal(p.scope,scope);
  items.push(...p.items);const next=cursorKey==='cursor'?p.next_cursor:p.next_after;
  assert(next===null||next!==cursor);cursor=next;assert(++pages<100);
 }while(cursor!==null);
 return items;
}
const find=(rows,id,family)=>rows.find(x=>x.record_id===id&&(family===undefined||x.family===family));
const outbox=(request,c)=>scan(request,root+'/audit-index','catalog='+c+'&direction=outbox');
const blobs=(request,mode)=>scan(request,root+'/audit','mode='+mode,mode==='inventory'?'cursor':'after');
const parents=(request,mode)=>scan(request,root+'/audit-parents','mode='+mode);
const multipart=(request,mode)=>scan(request,root+'/audit-multipart','mode='+mode,mode==='inventory'?'cursor':'after');
async function snapshot(request){
 const result={indexes:{},outboxes:{},objects:{},parents:{},multipart:{}};
 for(const [c,path] of Object.entries(catalogs)){
  result.indexes[c]=await read(request,path);
  result.outboxes[c]=await outbox(request,c);
 }
 for(const mode of ['visualization','native','native_attempts','sensitivity','calibration','optimization','inventory'])result.objects[mode]=await blobs(request,mode);
 for(const mode of ['visualization','native','native_attempts','sensitivity','calibration','optimization'])result.parents[mode]=await parents(request,mode);
 for(const mode of ['ledger','inventory'])result.multipart[mode]=await multipart(request,mode);
 return result;
}
function validate(state,direct){
 for(const [c,n] of Object.entries({visualization:2,native:4,experiments:17})){
  assert.equal(state.indexes[c].items.length,n);assert.equal(state.indexes[c].pending,0);
  assert.equal(state.outboxes[c].length,n);assert(state.outboxes[c].every(x=>x.status==='consistent'));
 }
 const attempt=find(state.objects.native_attempts,direct.partial);
 assert.equal(attempt.manifest,'prepared');assert(attempt.refs.some(x=>x.object==='missing'));
 assert.equal(find(state.parents.native_attempts,direct.partial).status,'prepared_unpublished');
 assert(!find(state.parents.native,direct.partial));
 assert.equal(state.objects.inventory.reduce((n,x)=>n+(x.committed_refs??0),0),31);
 assert.equal(state.objects.inventory.filter(x=>x.committed_refs>0).length,29);
 assert(state.objects.inventory.some(x=>x.status==='unreferenced_candidate'));
 assert(state.multipart.ledger.some(x=>x.diagnosis==='creation_unknown'));
 assert(state.multipart.inventory.some(x=>x.status==='no_ledger_reference_candidate'));
}
async function solver(request,direct){
 const p=await read(request,'/fixture/native-admission/'+direct.normal);
 assert.equal(p.total_solver_calls,3);return p.total_solver_calls;
}
export async function exerciseIntegratedRecovery(request,other,direct){
 const before=await snapshot(request),isolated=await snapshot(other);validate(before,direct);
 const total=await solver(request,direct);
 const visual=before.indexes.visualization.items[0],native=before.indexes.native.items[0],opt=before.indexes.experiments.items.find(x=>x.family==='optimization');
 const path='/project/optimization/'+opt.record_id,backupResponse=await request(path);assert.equal(backupResponse.status,200);
 const backup=await backupResponse.text();assert.equal(await digest(backup),opt.ref.sha256);assert.equal(Buffer.byteLength(backup),opt.ref.bytes);
 // Simultaneous faults, across all three projections plus evidence storage.
 await post(request,'/fixture/catalog-damage',{artifact_id:visual.artifact_id,mode:'delete'});
 await post(request,'/fixture/native-catalog-damage',{run_id:native.run_id,mode:'delete'});
 await post(request,'/fixture/experiment-catalog-damage',{family:opt.family,record_id:opt.record_id,mode:'delete'});
 await post(request,'/fixture/artifact-audit-fault',{mode:'delete',sha:opt.ref.sha256});
 for(const [c,id,family] of [['visualization',visual.artifact_id],['native',native.run_id],['experiments',opt.record_id,opt.family]]){
  assert.equal(find(await outbox(request,c),id,family).status,'delivered_index_missing');
  assert.equal((await read(request,catalogs[c])).pending,0); // not a completeness guarantee
 }
 assert.equal(find(await blobs(request,'optimization'),opt.record_id).object,'missing');
 assert.equal(find(await parents(request,'optimization'),opt.record_id).status,'r2_manifest_present');
 assert.equal((await request(path)).status,503);
 assert.deepEqual(await snapshot(other),isolated);
 assert.equal(await solver(request,direct),total);
 return {before,isolated,direct,total,backup,opt,visual,native};
}
export async function recoverIntegratedStorage(request,other,s){
 const {before,isolated,direct,total,backup,opt,visual,native}=s,path='/project/optimization/'+opt.record_id;
 // Faults must survive eviction. Metadata can be repaired before bytes, but
 // it is not evidence of body availability.
 assert.equal(find(await blobs(request,'optimization'),opt.record_id).object,'missing');
 for(const [c,id,family] of [['visualization',visual.artifact_id],['native',native.run_id],['experiments',opt.record_id,opt.family]]){
  assert.equal(find(await outbox(request,c),id,family).status,'delivered_index_missing');
  const result=await post(request,catalogs[c]+'/reconcile',undefined,200);
  assert.equal(result.pending,0);assert.equal(result.next_after,null);
  assert.deepEqual(await read(request,catalogs[c]),before.indexes[c]);
 }
 assert.equal(find(await outbox(request,'experiments'),opt.record_id,opt.family).status,'consistent');
 assert.equal(find(await blobs(request,'optimization'),opt.record_id).object,'missing');
 assert.equal((await request(path)).status,503);
 // Restore from the independently captured exact bytes only, using the
 // conditional R2 adapter, not a digest reconstructed from D1.
 const restore=body=>({mode:'restore_missing_optimization',record_id:opt.record_id,sha:opt.ref.sha256,body});
 await post(request,'/fixture/artifact-audit-fault',restore(backup.replace(/./,'[')),409);
 assert.equal((await request(path)).status,503);
 await post(request,'/fixture/artifact-audit-fault',restore(backup));
 await post(request,'/fixture/artifact-audit-fault',restore(backup)); // exact idempotent retry
 const restored=await request(path);assert.equal(restored.status,200);assert.equal(await restored.text(),backup);
 const replay=await request(path,{method:'PUT',body:backup});assert.equal(replay.status,204);
 // Incomplete native attempt remains blocked even after all index repairs.
 assert.equal((await request('/project/runs/'+direct.partial+'/ltm',{method:'PUT',body:JSON.stringify(direct.identity)})).status,503);
 assert.equal(await solver(request,direct),total);
 assert.deepEqual(await snapshot(request),before);
 assert.deepEqual(await snapshot(other),isolated);
}
export async function reopenIntegratedRecovery(request,other,s){
 const now=await snapshot(request);validate(now,s.direct);assert.deepEqual(now,s.before);assert.deepEqual(await snapshot(other),s.isolated);
 assert.equal(await solver(request,s.direct),s.total);
 assert.equal(await (await request('/project/optimization/'+s.opt.record_id)).text(),s.backup);
 console.log('BUFFALO_B1_INTEGRATED_STORAGE_RECOVERY_REOPENED '+JSON.stringify({catalogs_restored:3,main_catalog_records:23,logical_committed_refs:31,unique_committed_objects:29,simultaneous_faults:4,metadata_not_body_proof:true,wrong_backup_rejected:true,exact_backup_restored:true,idempotent_restore:true,incomplete_native_unpublished:true,uncertain_multipart_preserved:true,legacy_inline_preserved:true,scope_isolation:true,extra_native_solver_calls:0,commercial_calls:0,backup_source:'pre_fault_test_capture',production_restore_api:false,snapshot_claim:false}));
}
