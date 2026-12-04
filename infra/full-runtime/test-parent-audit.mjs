import assert from 'node:assert/strict';
const root='/project/artifact-catalog/audit-parents';
const modes=['visualization','native','native_attempts','sensitivity','calibration','optimization'];
async function scan(request,mode){
 let after=null,pages=0,items=[],scope;
 do{
  const r=await request(root+'?mode='+mode+(after===null?'':'&after='+after));assert.equal(r.status,200,mode);
  const p=await r.json();assert.equal(p.read_only,true);assert.equal(p.snapshot,false);assert.equal(p.mode,mode);
  scope??=p.scope;assert.equal(p.scope,scope);items.push(...p.items);assert(p.next_after===null||p.next_after!==after);after=p.next_after;assert(++pages<100);
 }while(after!==null);
 return {scope,items,pages};
}
async function collect(request){return Object.fromEntries(await Promise.all(modes.map(async m=>[m,await scan(request,m)])));}
const find=(s,id)=>s.items.find(x=>x.record_id===id);
function check(state,direct){
 for(const [mode,n] of Object.entries({visualization:2,sensitivity:3,calibration:11,optimization:3})){
  assert.equal(state[mode].items.length,n);assert(state[mode].items.every(x=>x.status==='r2_manifest_present'));
 }
 const native=state.native.items;
 assert.equal(native.filter(x=>x.status==='r2_manifest_present').length,4);
 assert(native.every(x=>['r2_manifest_present','legacy_inline'].includes(x.status)));
 assert(native.some(x=>x.status==='legacy_inline'));
 const attempt=state.native_attempts.items;
 assert.equal(attempt.length,3);
 assert.equal(attempt.filter(x=>x.status==='committed_identity_matches').length,2);
 assert.equal(find(state.native_attempts,direct.partial).status,'prepared_unpublished');
 assert(!find(state.native,direct.partial));
 assert(state.calibration.pages>1);
}
export async function exerciseParentAudit(request,other,direct){
 const state=await collect(request),isolated=await collect(other);check(state,direct);
 assert.notEqual(state.native.scope,isolated.native.scope);
 assert.equal(isolated.calibration.items.length,1);assert.equal(isolated.calibration.items[0].status,'r2_manifest_present');
 for(const mode of ['visualization','sensitivity','optimization','native_attempts'])assert.equal(isolated[mode].items.length,0);
 for(const q of ['','?mode=bad','?mode=native&after=-1','?mode=native&cursor=x','?mode=native&mode=native','?mode=native&scope='+state.native.scope])assert.equal((await request(root+q)).status,400);
 assert.equal((await request(root+'?mode=native',{method:'POST'})).status,405);
 const fault=async(mode,id,action)=>{const r=await request('/fixture/parent-audit-fault',{method:'POST',body:JSON.stringify({mode,id,action})});assert.equal(r.status,204,mode+'/'+action);};
 const opt=state.optimization.items[0],optPath='/project/optimization/'+opt.record_id;
 const optBody=await (await request(optPath)).text();
 await fault('optimization',opt.record_id,'remove_ref');
 assert.equal(find(await scan(request,'optimization'),opt.record_id).status,'reference_missing');
 assert.equal((await request(optPath)).status,503);
 assert.equal((await request('/project/artifact-catalog/experiments?family=optimization')).status,409);
 await fault('optimization',opt.record_id,'restore_ref');
 assert.equal(await (await request(optPath)).text(),optBody);
 const nativeId=direct.normal,paths=['','/ltm','/feedback'].map(s=>'/project/runs/'+nativeId+s);
 const bodies=[];for(const p of paths)bodies.push(await (await request(p)).text());
 await fault('native',nativeId,'remove_ref');
 assert.equal(find(await scan(request,'native'),nativeId).status,'reference_missing');
 assert.equal(find(await scan(request,'native_attempts'),nativeId).status,'committed_bundle_incomplete');
 for(const p of paths)assert.equal((await request(p)).status,503);
 assert.equal((await request('/project/artifact-catalog/native-runs')).status,409);
 await fault('native',nativeId,'restore_ref');
 for(const [i,p] of paths.entries())assert.equal(await (await request(p)).text(),bodies[i]);
 await fault('native',nativeId,'alter_attempt');
 assert.equal(find(await scan(request,'native'),nativeId).status,'attempt_reference_conflict');
 assert.equal(find(await scan(request,'native_attempts'),nativeId).status,'attempt_reference_conflict');
 await fault('native',nativeId,'restore_attempt');
 assert.deepEqual(await collect(request),state);assert.deepEqual(await collect(other),isolated);
 return {state,isolated,direct};
}
export async function reopenParentAudit(request,other,s){
 const now=await collect(request);assert.deepEqual(now,s.state);assert.deepEqual(await collect(other),s.isolated);check(now,s.direct);
 console.log('BUFFALO_B1_PARENT_AUDIT_REOPENED '+JSON.stringify({r2_parent_records:23,legacy_inline_preserved:true,missing_ref_detected:true,committed_incomplete_detected:true,attempt_reference_conflict_detected:true,native_missing_manifest_fail_closed:true,prepared_unpublished:true,read_only:true,scope_isolation:true,commercial_calls:0}));
}
