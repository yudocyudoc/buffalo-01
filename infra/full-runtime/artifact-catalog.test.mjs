import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyReconcileBody,projectArtifactCatalog} from './artifact-catalog.mjs';
const url='https://internal/project/artifact-catalog/reconcile';
test('catalog reconcile distinguishes absent, empty and nonempty HTTP body',async()=>{
 assert.equal(await emptyReconcileBody(new Request(url,{method:'POST'})),true);
 const empty=new Request(url,{method:'POST',body:''});assert(empty.body);
 assert.equal(await emptyReconcileBody(empty),true);
 for(const body of ['{}',' ','\n','0','é']){
  assert.equal(await emptyReconcileBody(new Request(url,{method:'POST',body})),false);
 }
});
test('catalog reconciliation does not buffer trailing request data',async()=>{
 let canceled=false,reads=0;
 const stream=new ReadableStream({pull(controller){reads++;controller.enqueue(new Uint8Array([1]));},cancel(){canceled=true;}},{highWaterMark:0});
 assert.equal(await emptyReconcileBody(new Request(url,{method:'POST',body:stream,duplex:'half'})),false);
 assert.equal(reads,1);assert(canceled);
 const empty=new ReadableStream({start(c){c.enqueue(new Uint8Array(0));c.close();}});
 assert.equal(await emptyReconcileBody(new Request(url,{method:'POST',body:empty,duplex:'half'})),true);
 const broken=new ReadableStream({start(c){c.error(Error('stream failure'));}});
 assert.equal(await emptyReconcileBody(new Request(url,{method:'POST',body:broken,duplex:'half'})),false);
});
test('body-less forwarded POST reaches reconciliation, nonempty POST cannot query outbox',async()=>{
 let scans=0;
 const sql={exec(q){if(q.startsWith('SELECT seq,artifact_id')){scans++;return {toArray:()=>[]};}if(q.startsWith('SELECT COUNT'))return {toArray:()=>[{n:0}]};if(q.startsWith('CREATE TABLE'))return {};throw Error('UNEXPECTED_SQL');}};
 const options={scope:'a'.repeat(64),db:{prepare(){throw Error('UNEXPECTED_D1');}},enabled:true};
 for(const init of [{method:'POST'},{method:'POST',body:''}]){
  const res=await projectArtifactCatalog(new Request(url,init),{sql},options);
  assert.equal(res.status,200);assert.deepEqual(await res.json(),{results:[],pending:0,next_after:null});
 }
 assert.equal(scans,2);
 assert.equal((await projectArtifactCatalog(new Request(url,{method:'POST',body:'{}'}),{sql},options)).status,400);
 assert.equal(scans,2);
});
