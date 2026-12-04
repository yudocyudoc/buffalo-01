import assert from 'node:assert/strict';
const root='/project/artifact-catalog/audit-multipart';
async function scan(request,mode){
 let cursor=null,pages=0,items=[],scope;
 do{
  const param=mode==='ledger'?'after':'cursor';
  const r=await request(root+'?mode='+mode+(cursor===null?'':'&'+param+'='+encodeURIComponent(cursor)));
  assert.equal(r.status,200,mode);
  const p=await r.json();assert.equal(p.mode,mode);assert.equal(p.read_only,true);assert.equal(p.snapshot,false);assert.equal(p.publication,'not_assessed');
  scope??=p.scope;assert.equal(p.scope,scope);items.push(...p.items);
  const next=mode==='ledger'?p.next_after:p.next_cursor;assert(next===null||next!==cursor);cursor=next;assert(++pages<100);
 }while(cursor!==null);
 return {scope,items,pages};
}
const collect=async request=>({ledger:await scan(request,'ledger'),inventory:await scan(request,'inventory')});
function check(state,operations,raw,after){
 assert.equal(state.ledger.items.length,4);
 const expected=after?{normal:['verified','verified','verified_bytes'],lost_complete:['verified','verified','verified_bytes'],lost_abort:['aborted','missing','aborted_no_completed_object'],lost_create:['creating','missing','creation_unknown']}:
 {normal:['verified','verified','verified_bytes'],lost_complete:['completing','verified','completion_ack_unconfirmed'],lost_abort:['uploading','missing','incomplete_or_unconfirmed_upload'],lost_create:['creating','missing','creation_unknown']};
 for(const [mode,values] of Object.entries(expected)){
  const op=operations[mode],found=state.ledger.items.find(x=>x.operation_id===op.operation_id);
  assert(found,mode);assert.deepEqual(found.ref,op.ref);
  assert.deepEqual([found.state,found.object,found.diagnosis],values,mode);
  assert(!Object.hasOwn(found,'upload_id'));
 }
 assert.equal(state.inventory.items.length,3);
 for(const mode of ['normal','lost_complete']){
  const op=operations[mode],item=state.inventory.items.find(x=>x.object_id===op.ref.object_id);
  assert(item);assert.equal(item.status,'ledger_referenced');assert.equal(item.sha256,op.ref.sha256);assert.equal(item.bytes,op.ref.bytes);assert.equal(item.operations[0].operation_id,op.operation_id);
 }
 const untracked=state.inventory.items.find(x=>x.object_id===raw.object_id);
 assert(untracked);assert.equal(untracked.status,'no_ledger_reference_candidate');assert.deepEqual(untracked.operations,[]);
}
export async function exerciseMultipartAuditBefore(request,other,operations,raw){
 const state=await collect(request);check(state,operations,raw,false);
 assert.deepEqual(await collect(request),state);
 for(const op of Object.values(operations))assert.deepEqual(await (await request('/fixture/multipart-operation/'+op.operation_id)).json(),op);
 const isolated=await collect(other);assert.notEqual(isolated.ledger.scope,state.ledger.scope);assert.equal(isolated.ledger.items.length,0);assert.equal(isolated.inventory.items.length,0);
 for(const q of ['','?mode=bad','?mode=ledger&after=-1','?mode=inventory&after=0','?mode=ledger&cursor=x','?mode=inventory&scope='+state.ledger.scope,'?mode=ledger&mode=inventory'])assert.equal((await request(root+q)).status,400);
 assert.equal((await request(root+'?mode=ledger',{method:'POST'})).status,405);
 return {state,isolated};
}
export async function exerciseMultipartAuditAfter(request,other,operations,raw,before){
 const state=await collect(request);check(state,operations,raw,true);
 assert.deepEqual(await collect(other),before.isolated);
 const op=operations.normal,find=s=>s.items.find(x=>x.operation_id===op.operation_id);
 const fault=async mode=>{const r=await request('/fixture/multipart-audit-fault',{method:'POST',body:JSON.stringify({operation_id:op.operation_id,mode})});assert.equal(r.status,204,mode);};
 await fault('delete');
 let item=find(await scan(request,'ledger'));assert.equal(item.diagnosis,'verified_object_missing');assert.equal(item.state,'verified');
 await fault('corrupt');
 item=find(await scan(request,'ledger'));assert.equal(item.object,'corrupt');assert.equal(item.diagnosis,'object_corrupt');assert.equal(item.state,'verified');
 await fault('restore');
 assert.deepEqual(await collect(request),state);
 assert.equal((await request('/fixture/multipart-artifact')).status,200);
 return {state,isolated:before.isolated,operations,raw};
}
export async function reopenMultipartAudit(request,other,s){
 const state=await collect(request);assert.deepEqual(state,s.state);assert.deepEqual(await collect(other),s.isolated);check(state,s.operations,s.raw,true);
 console.log('BUFFALO_B1_MULTIPART_AUDIT_REOPENED '+JSON.stringify({operations:4,verified:2,aborted:1,creation_unknown:1,completed_objects:3,untracked_candidate_preserved:true,completion_ack_detected:true,incomplete_upload_detected:true,verified_missing_detected:true,same_length_corruption_detected:true,read_only:true,publication_not_assessed:true,scope_isolation:true,commercial_calls:0}));
}
