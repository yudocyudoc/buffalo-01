import assert from 'node:assert/strict';
import {digest} from './provider-wire.mjs';
const root='/project/artifact-catalog/audit';
async function scan(request,mode){
 let cursor=null,items=[],pages=0,scope;
 do{
  const q=mode==='inventory'?'cursor':'after';
  const response=await request(root+'?mode='+mode+(cursor===null?'':'&'+q+'='+encodeURIComponent(cursor)));
  assert.equal(response.status,200,mode+' page '+pages);
  const page=await response.json();assert.equal(page.mode,mode);assert.equal(page.read_only,true);assert.equal(page.snapshot,false);
  scope??=page.scope;assert.equal(page.scope,scope);
  items.push(...page.items);const next=mode==='inventory'?page.next_cursor:page.next_after;
  assert(next===null||next!==cursor);cursor=next;assert(++pages<100);
 }while(cursor!==null);
 return {scope,items,pages};
}
async function collect(request){
 const modes=['visualization','native','native_attempts','sensitivity','calibration','optimization','inventory'];
 return Object.fromEntries(await Promise.all(modes.map(async m=>[m,await scan(request,m)])));
}
function check(state,partial){
 const expected={visualization:2,native:4,sensitivity:3,calibration:11,optimization:3};
 for(const [mode,n] of Object.entries(expected)){
  const rows=state[mode].items;assert.equal(rows.length,n,mode);
  assert(rows.every(x=>x.manifest==='committed'&&(mode==='native'?x.refs.length===3&&x.refs.every(r=>r.object==='verified'):x.object==='verified')),mode);
 }
 const attempt=state.native_attempts.items.find(x=>x.record_id===partial);
 assert(attempt);assert.equal(attempt.manifest,'prepared');assert.equal(attempt.publication,'not_committed');
 assert(attempt.refs.some(x=>x.object==='missing'));
 const shared=state.inventory.items.filter(x=>x.committed_refs>1);assert(shared.length>0);
 assert(state.inventory.items.some(x=>x.committed_refs>0&&x.prepared_refs>0));
 const total=state.inventory.items.reduce((n,x)=>n+(x.committed_refs??0),0);
 assert.equal(total,31); // 2 visualization + 12 native + 17 experimental
 assert(state.calibration.pages>1);assert(state.inventory.pages>1);
 return {total,unique:state.inventory.items.filter(x=>x.committed_refs>0).length};
}
export async function exerciseArtifactAudit(request,other,direct){
 const state=await collect(request),counts=check(state,direct.partial);
 const isolated=await collect(other);
 assert.notEqual(isolated.inventory.scope,state.inventory.scope);
 assert.equal(isolated.calibration.items.length,1);assert.equal(isolated.inventory.items.length,1);
 for(const mode of ['visualization','native','native_attempts','sensitivity','optimization'])assert.equal(isolated[mode].items.length,0);
 for(const q of ['','?mode=unknown','?mode=native&after=-1','?mode=inventory&after=0','?mode=native&cursor=x','?mode=inventory&scope='+state.inventory.scope,'?mode=native&mode=native'])assert.equal((await request(root+q)).status,400);
 assert.equal((await request(root+'?mode=inventory',{method:'POST'})).status,405);
 const victim=state.optimization.items[0],sha=victim.ref.sha256;
 const response=await request('/project/optimization/'+victim.record_id),original=await response.text();
 assert.equal(await digest(original),sha);
 const fault=async(mode,body)=>{const r=await request('/fixture/artifact-audit-fault',{method:'POST',body:JSON.stringify({mode,sha,body})});assert.equal(r.status,204,mode);};
 await fault('delete');
 assert.equal((await request('/project/optimization/'+victim.record_id)).status,503);
 assert.equal((await scan(request,'optimization')).items.find(x=>x.record_id===victim.record_id).object,'missing');
 await fault('corrupt',original.replace(/./,'[')); // same byte count, wrong digest
 assert.equal((await request('/project/optimization/'+victim.record_id)).status,502);
 assert.equal((await scan(request,'optimization')).items.find(x=>x.record_id===victim.record_id).object,'corrupt');
 await fault('restore',original);
 assert.equal(await (await request('/project/optimization/'+victim.record_id)).text(),original);
 const orphan=await request('/fixture/artifact-audit-orphan',{method:'POST'});assert.equal(orphan.status,200);const ref=await orphan.json();
 const after=await collect(request);check(after,direct.partial);
 const found=after.inventory.items.find(x=>x.sha256===ref.sha256);assert(found);assert.equal(found.status,'unreferenced_candidate');assert.equal(found.committed_refs,0);assert.equal(found.prepared_refs,0);
 assert.equal((await request('/fixture/artifact-audit-orphan')).status,200);
 return {after,isolated,counts,partial:direct.partial,orphan:ref};
}
export async function reopenArtifactAudit(request,other,state){
 const after=await collect(request);assert.deepEqual(after,state.after);assert.deepEqual(await collect(other),state.isolated);
 const counts=check(after,state.partial);assert.deepEqual(counts,state.counts);
 assert.equal((await request('/fixture/artifact-audit-orphan')).status,200);
 console.log('BUFFALO_B1_JSON_STORAGE_AUDIT_REOPENED '+JSON.stringify({logical_committed_refs:counts.total,unique_committed_objects:counts.unique,prepared_incomplete_detected:true,missing_detected:true,same_length_corruption_detected:true,unreferenced_candidate_preserved:true,scope_isolation:true,read_only:true,commercial_calls:0}));
}
