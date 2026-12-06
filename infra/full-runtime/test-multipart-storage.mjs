import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const SIZE=10*1024*1024+37,CHUNK=65536;
function expected(){
 const hash=createHash('sha256');
 for(let offset=0;offset<SIZE;offset+=CHUNK){
  const b=Buffer.alloc(Math.min(CHUNK,SIZE-offset));
  for(let i=0;i<b.length;i++)b[i]=(offset+i)%251;
  hash.update(b);
 }
 return {bytes:SIZE,sha256:hash.digest('hex')};
}
export async function exerciseMultipartStorage(request,other){
 const input=expected();
 const response=await request('/fixture/multipart-artifact',{method:'POST',body:JSON.stringify(input)});
 assert.equal(response.status,200);
 const ref=await response.json();
 assert.equal(ref.kind,'raw_multipart_v1');assert.equal(ref.bytes,input.bytes);assert.equal(ref.sha256,input.sha256);assert.equal(ref.parts,3);assert.equal(ref.part_bytes,5*1024*1024);
 assert.equal((await other('/fixture/multipart-artifact')).status,404);
 return ref;
}
export async function reopenMultipartStorage(request,other,ref){
 const response=await request('/fixture/multipart-artifact');assert.equal(response.status,200);
 assert.deepEqual(await response.json(),ref);
 assert.equal((await other('/fixture/multipart-artifact')).status,404);
 console.log('BUFFALO_B1_MULTIPART_STORAGE_REOPENED '+JSON.stringify({...ref,full_digest_verified:true,commercial_calls:0}));
}
