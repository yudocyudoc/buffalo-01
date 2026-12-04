import test from 'node:test';
import assert from 'node:assert/strict';
import {artifactKey,putArtifactText,readArtifactText} from './artifact-blob.mjs';
const scope='a'.repeat(64),other='b'.repeat(64);
function fake(){
 const objects=new Map();let writes=0;
 return {objects,get writes(){return writes;},async put(key,body,options){
  assert.equal(options.onlyIf.get('if-none-match'),'*');
  if(objects.has(key))return null;
  objects.set(key,body);writes++;return {};
 },async get(key){
  if(!objects.has(key))return null;
  const body=objects.get(key);return {size:new TextEncoder().encode(body).length,text:async()=>body};
 }};
}
test('R2 adapter round-trips large UTF-8 evidence with a project-specific immutable address',async()=>{
 const bucket=fake(),body=JSON.stringify({samples:'é'.repeat(1500000)});
 const ref=await putArtifactText(bucket,scope,body);
 assert(ref.bytes>2*1024*1024);
 assert.equal(await readArtifactText(bucket,scope,ref),body);
 assert.deepEqual(await putArtifactText(bucket,scope,body),ref);assert.equal(bucket.writes,1);
 await assert.rejects(readArtifactText(bucket,other,ref),/ARTIFACT_OBJECT_MISSING/);
 assert.throws(()=>artifactKey('../escape',ref.sha256),/ARTIFACT_SCOPE/);
 const key=artifactKey(scope,ref.sha256);
 bucket.objects.set(key,body.replace('é','ñ'));
 await assert.rejects(readArtifactText(bucket,scope,ref),/ARTIFACT_OBJECT_CORRUPT/);
 await assert.rejects(putArtifactText(bucket,scope,body),/ARTIFACT_OBJECT_CORRUPT/);
 assert.equal(bucket.writes,1);
 bucket.objects.delete(key);
 await assert.rejects(readArtifactText(bucket,scope,ref),/ARTIFACT_OBJECT_MISSING/);
 await assert.rejects(readArtifactText(null,scope,ref),/ARTIFACT_BINDING_UNAVAILABLE/);
});
test('ambiguous upload acknowledgment can be reconciled by identical replay',async()=>{
 const bucket=fake(),put=bucket.put;
 bucket.put=async(...args)=>{await put(...args);throw Error('lost acknowledgment');};
 await assert.rejects(putArtifactText(bucket,scope,'{"test":true}'),/lost acknowledgment/);
 bucket.put=put;
 const ref=await putArtifactText(bucket,scope,'{"test":true}');
 assert.equal(await readArtifactText(bucket,scope,ref),'{"test":true}');assert.equal(bucket.writes,1);
});
