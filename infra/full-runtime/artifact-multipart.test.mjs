import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {MULTIPART_PART_BYTES as PART,putMultipartArtifact,verifyMultipartArtifact,multipartKey} from './artifact-multipart.mjs';
const scope='a'.repeat(64),other='b'.repeat(64);
const digest=b=>createHash('sha256').update(b).digest('hex');
function makeDigest(){
 const h=createHash('sha256');let resolve,reject;
 const digest=new Promise((a,b)=>{resolve=a;reject=b;});
 const stream=new WritableStream({write(b){h.update(b);},close(){resolve(h.digest());},abort(e){reject(e??Error('aborted'));}});
 return {writer:stream.getWriter(),digest};
}
function stream(b,step=131071){
 let pos=0;
 return new ReadableStream({pull(c){if(pos===b.length){c.close();return;}const end=Math.min(pos+step,b.length);c.enqueue(b.subarray(pos,end));pos=end;}});
}
function fake(){
 const objects=new Map(),stats={creates:0,aborts:0,completes:0,parts:[]};
 const bucket={objects,stats,async createMultipartUpload(key){
  stats.creates++;const chunks=[];
  return {uploadId:'test-id',async uploadPart(partNumber,bytes){stats.parts.push(bytes.length);chunks.push(Buffer.from(bytes));return {partNumber,etag:'part-'+partNumber};},async complete(parts){
   stats.completes++;assert.equal(parts.length,chunks.length);const body=Buffer.concat(chunks);objects.set(key,body);return {key,size:body.length};
  },async abort(){stats.aborts++;}};
 },async get(key){const body=objects.get(key);return body?{size:body.length,body:stream(body)}:null;}};
 return bucket;
}
const options={maxBytes:3*PART,makeDigest};
test('multipart uses fixed part sizes and full binary SHA-256 including short final part',async()=>{
 const b=Buffer.alloc(PART*2+37);for(let i=0;i<b.length;i++)b[i]=i%251;
 const bucket=fake(),expected={bytes:b.length,sha256:digest(b)};
 const ref=await putMultipartArtifact(bucket,scope,stream(b),expected,options);
 assert.deepEqual(bucket.stats.parts,[PART,PART,37]);assert.equal(bucket.stats.completes,1);assert.equal(bucket.stats.aborts,0);
 assert.deepEqual(await verifyMultipartArtifact(bucket,scope,ref,{makeDigest}),{...expected,parts:3});
 await assert.rejects(verifyMultipartArtifact(bucket,other,ref,{makeDigest}),/OBJECT_MISSING/);
 const key=multipartKey(scope,ref);bucket.objects.get(key)[7]^=1;
 await assert.rejects(verifyMultipartArtifact(bucket,scope,ref,{makeDigest}),/MULTIPART_DIGEST/);
});
test('multipart rejects wrong digest, excess, truncation and unapproved size',async()=>{
 const b=Buffer.alloc(PART+1,19),expected={bytes:b.length,sha256:digest(b)},bucket=fake();
 await assert.rejects(putMultipartArtifact(bucket,scope,stream(b),expected,{...options,maxBytes:1}),/BUDGET/);
 assert.equal(bucket.stats.creates,0);
 await assert.rejects(putMultipartArtifact(bucket,scope,stream(b),{...expected,sha256:'0'.repeat(64)},options),/MULTIPART_DIGEST/);
 await assert.rejects(putMultipartArtifact(bucket,scope,stream(b.subarray(0,b.length-1)),expected,options),/MULTIPART_LENGTH/);
 await assert.rejects(putMultipartArtifact(bucket,scope,stream(b),{...expected,bytes:b.length-1},options),/MULTIPART_LENGTH/);
 assert.equal(bucket.stats.aborts,3);assert.equal(bucket.stats.completes,0);assert.equal(bucket.objects.size,0);
});
test('exact part multiple does not upload empty trailing part; ambiguous completion never deletes evidence',async()=>{
 const b=Buffer.alloc(PART,37),expected={bytes:b.length,sha256:digest(b)},bucket=fake(),create=bucket.createMultipartUpload;
 const ref=await putMultipartArtifact(bucket,scope,stream(b),expected,options);assert.equal(ref.parts,1);assert.deepEqual(bucket.stats.parts,[PART]);
 bucket.createMultipartUpload=async key=>{const upload=await create(key),complete=upload.complete;upload.complete=async parts=>{await complete(parts);throw Error('lost acknowledgment');};return upload;};
 let uncertain;
 await assert.rejects(putMultipartArtifact(bucket,scope,stream(b),expected,options),e=>{uncertain=e.ref;return e.message==='MULTIPART_COMPLETION_UNCONFIRMED';});
 assert.notEqual(uncertain.object_id,ref.object_id);assert.equal(bucket.stats.aborts,0);
 assert.deepEqual(await verifyMultipartArtifact(bucket,scope,uncertain,{makeDigest}),{...expected,parts:1});
});
