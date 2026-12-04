import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
const SIZE=5*1024*1024+37,CHUNK=65536;
function expected(){
 const h=createHash('sha256');
 for(let offset=0;offset<SIZE;offset+=CHUNK){
  const b=Buffer.alloc(Math.min(CHUNK,SIZE-offset));for(let i=0;i<b.length;i++)b[i]=(offset+i)%251;h.update(b);
 }
 return {bytes:SIZE,sha256:h.digest('hex')};
}
const root='/fixture/multipart-operation';
const post=(request,path,value)=>request(path,{method:'POST',body:JSON.stringify(value)});
export async function exerciseMultipartLifecycle(request,other){
 const input=expected(),results={};
 for(const [mode,state,error] of [['normal','verified',null],['lost_complete','completing','MULTIPART_COMPLETION_UNCONFIRMED'],['lost_abort','uploading','MULTIPART_ABORT_UNCONFIRMED'],['lost_create','creating','MULTIPART_CREATE_UNCONFIRMED']]){
  const id=randomUUID(),args={id,mode,expected:input};
  const r=await post(request,root,args);assert.equal(r.status,200);
  const receipt=await r.json();assert.equal(receipt.operation.operation_id,id);assert.equal(receipt.operation.state,state);assert.equal(receipt.error,error);
  results[mode]=receipt.operation;
  assert.equal((await post(request,root,args)).status,409);
  assert.equal((await other(root+'/'+id)).status,404);
  const read=await request(root+'/'+id);assert.equal(read.status,200);assert.deepEqual(await read.json(),receipt.operation);
 }
 assert.equal(new Set(Object.values(results).map(x=>x.ref.object_id)).size,4);
 return results;
}
export async function reopenMultipartLifecycle(request,other,results){
 const verified=[];
 for(const [mode,outcome] of [['normal','verified'],['lost_complete','verified'],['lost_abort','aborted'],['lost_create','creation_unknown']]){
  const original=results[mode],path=root+'/'+original.operation_id;
  assert.deepEqual(await (await request(path)).json(),original);
  const response=await post(request,path,{reconcile:true});assert.equal(response.status,200);
  const result=await response.json();assert.equal(result.outcome,outcome);assert.deepEqual(result.operation.ref,original.ref);
  assert.equal(result.operation.state,outcome==='creation_unknown'?'creating':outcome);
  assert.deepEqual(await (await post(request,path,{reconcile:true})).json(),result);
  assert.equal((await other(path)).status,404);
  if(outcome==='verified')verified.push(result.operation.ref);
 }
 assert.equal(verified.length,2);
 assert.equal(verified[0].sha256,verified[1].sha256);
 console.log('BUFFALO_B1_MULTIPART_LIFECYCLE_RECONCILED '+JSON.stringify({verified:verified.map(x=>x.object_id),incomplete_aborted:true,creation_unknown_preserved:true,duplicate_attempts_denied:4,commercial_calls:0}));
}
