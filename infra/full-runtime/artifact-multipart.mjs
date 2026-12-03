// Raw binary multipart transport. No published record until the caller has
// a verified ref and commits its own authoritative manifest. No public route.
// One fixed-size upload buffer, incremental full-byte SHA-256, no stream tee.
import {artifactPrefix} from './artifact-blob.mjs';
import {RUN_ID} from './project-runs.mjs';
export const MULTIPART_PART_BYTES=5*1024*1024;
const MAX_PARTS=10000;
const require=(ok,code)=>{if(!ok)throw Error(code);};
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&RUN_ID.test(x);
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const expectedValid=x=>x&&hash(x.sha256)&&Number.isSafeInteger(x.bytes)&&x.bytes>0&&x.bytes<=MAX_PARTS*MULTIPART_PART_BYTES;
export function multipartKey(scope,ref){
 require(expectedValid(ref)&&uuid(ref.object_id),'MULTIPART_REF');
 return artifactPrefix(scope).replace(/sha256\/$/,'multipart/')+ref.sha256+'/'+ref.object_id+'.bin';
}
function nativeDigest(){
 require(typeof crypto.DigestStream==='function','MULTIPART_DIGEST_UNAVAILABLE');
 const stream=new crypto.DigestStream('SHA-256');
 return {writer:stream.getWriter(),digest:stream.digest};
}
// Factory injectable only by trusted local test caller, not request data.
async function consume(stream,expected,onChunk,makeDigest){
 require(stream&&typeof stream.getReader==='function'&&expectedValid(expected),'MULTIPART_INPUT');
 const {writer,digest}=makeDigest();
 // Aborting the writer may reject the digest promise before we await it.
 const result=Promise.resolve(digest);result.catch(()=>{});
 let reader,bytes=0,done=false;
 try{
  reader=stream.getReader();
  for(;;){
   const item=await reader.read();if(item.done)break;
   const chunk=item.value;
   require(chunk instanceof Uint8Array,'MULTIPART_CHUNK');
   if(!chunk.byteLength)continue;
   require(chunk.byteLength<=expected.bytes-bytes,'MULTIPART_LENGTH');
   bytes+=chunk.byteLength;
   await writer.write(chunk);
   await onChunk(chunk);
  }
  require(bytes===expected.bytes,'MULTIPART_LENGTH');
  await writer.close();
  require(hex(await result)===expected.sha256,'MULTIPART_DIGEST');
  done=true;
 }finally{
  if(!done){
   if(reader)await reader.cancel().catch(()=>{});
   await writer.abort().catch(()=>{});
  }
  if(reader)reader.releaseLock();
  writer.releaseLock();
 }
}
export function validMultipartRef(ref){
 return expectedValid(ref)&&ref.kind==='raw_multipart_v1'&&uuid(ref.object_id)&&ref.part_bytes===MULTIPART_PART_BYTES&&ref.parts===Math.ceil(ref.bytes/MULTIPART_PART_BYTES);
}
export async function verifyMultipartArtifact(bucket,scope,ref,{makeDigest=nativeDigest}={}){
 require(bucket?.get&&validMultipartRef(ref),'MULTIPART_REF');
 const object=await bucket.get(multipartKey(scope,ref));
 require(object?.body,'MULTIPART_OBJECT_MISSING');
 if(object.size!==ref.bytes){await object.body.cancel().catch(()=>{});throw Error('MULTIPART_LENGTH');}
 await consume(object.body,ref,async()=>{},makeDigest);
 return {bytes:ref.bytes,sha256:ref.sha256,parts:ref.parts};
}
export function planMultipartArtifact(expected,maxBytes){
 require(expectedValid(expected)&&Number.isSafeInteger(maxBytes)&&maxBytes>0&&expected.bytes<=maxBytes,'MULTIPART_BUDGET');
 return {kind:'raw_multipart_v1',object_id:crypto.randomUUID(),sha256:expected.sha256,bytes:expected.bytes,part_bytes:MULTIPART_PART_BYTES,parts:Math.ceil(expected.bytes/MULTIPART_PART_BYTES)};
}
export async function putMultipartArtifact(bucket,scope,stream,expected,{maxBytes,makeDigest=nativeDigest,plannedRef,lifecycle}={}){
 require(bucket?.createMultipartUpload&&bucket?.get,'MULTIPART_BINDING');
 require(expectedValid(expected)&&Number.isSafeInteger(maxBytes)&&maxBytes>0&&expected.bytes<=maxBytes,'MULTIPART_BUDGET');
 // Trusted lifecycle caller may durably reserve this unique key before create.
 const ref=plannedRef??planMultipartArtifact(expected,maxBytes);
 require(validMultipartRef(ref)&&ref.bytes===expected.bytes&&ref.sha256===expected.sha256,'MULTIPART_REF');
 const key=multipartKey(scope,ref);
 let upload,completionAttempted=false;
 try{
  upload=await bucket.createMultipartUpload(key,{httpMetadata:{contentType:'application/octet-stream'}});
  if(lifecycle)await lifecycle.created(upload.uploadId);
  const buffer=new Uint8Array(MULTIPART_PART_BYTES),parts=[];
  let filled=0;
  const flush=async()=>{
   const number=parts.length+1;
   const part=await upload.uploadPart(number,buffer.subarray(0,filled));
   require(part?.partNumber===number&&typeof part.etag==='string'&&part.etag.length>0,'MULTIPART_PART_RECEIPT');
   parts.push(part);filled=0;
  };
  await consume(stream,expected,async chunk=>{
   for(let offset=0;offset<chunk.byteLength;){
    const n=Math.min(buffer.byteLength-filled,chunk.byteLength-offset);
    buffer.set(chunk.subarray(offset,offset+n),filled);filled+=n;offset+=n;
    if(filled===buffer.byteLength)await flush();
   }
  },makeDigest);
  if(filled)await flush();
  require(parts.length===ref.parts,'MULTIPART_PART_COUNT');
  if(lifecycle)await lifecycle.completing();
  completionAttempted=true;
  const object=await upload.complete(parts);
  require(object?.key===key&&object.size===ref.bytes,'MULTIPART_COMPLETION_RECEIPT');
  await verifyMultipartArtifact(bucket,scope,ref,{makeDigest});
  return ref;
 }catch(cause){
  // No deletion of a possibly completed object; preserve the uncertain
  // reference for operator reconciliation. Incomplete uploads are aborted.
  if(upload&&!completionAttempted){
   try{await upload.abort();if(lifecycle)await lifecycle.aborted();}catch(abortCause){
    throw Object.assign(Error('MULTIPART_ABORT_UNCONFIRMED',{cause:abortCause}),{ref,upload_id:upload.uploadId});
   }
  }
  if(completionAttempted)throw Object.assign(Error('MULTIPART_COMPLETION_UNCONFIRMED',{cause}),{ref});
  if(!upload)throw Object.assign(Error('MULTIPART_CREATE_UNCONFIRMED',{cause}),{ref});
  throw cause;
 }
}
