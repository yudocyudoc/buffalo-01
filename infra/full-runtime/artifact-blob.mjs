// Content-addressed project-scoped R2 objects. No mutable key or public URL.
// Caller controls processing limits; this adapter has no SQLite row-size limit.
import {digest} from './provider-wire.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export const byteLength=text=>new TextEncoder().encode(text).byteLength;
export function artifactPrefix(scope){
 require(typeof scope==='string'&&/^[a-f0-9]{64}$/.test(scope),'ARTIFACT_SCOPE');
 return 'projects/'+scope+'/sha256/';
}
export function artifactKey(scope,sha256){
 require(hash(sha256),'ARTIFACT_DIGEST');
 return artifactPrefix(scope)+sha256+'.json';
}
export async function readArtifactText(bucket,scope,ref){
 require(bucket?.get,'ARTIFACT_BINDING_UNAVAILABLE');
 require(hash(ref?.sha256)&&Number.isSafeInteger(ref.bytes)&&ref.bytes>0,'ARTIFACT_REF');
 const item=await bucket.get(artifactKey(scope,ref.sha256));
 require(item&&typeof item.text==='function','ARTIFACT_OBJECT_MISSING');
 require(item.size===ref.bytes,'ARTIFACT_OBJECT_CORRUPT');
 const body=await item.text();
 require(byteLength(body)===ref.bytes&&await digest(body)===ref.sha256,'ARTIFACT_OBJECT_CORRUPT');
 return body;
}
export async function putArtifactText(bucket,scope,body){
 require(bucket?.put&&bucket?.get,'ARTIFACT_BINDING_UNAVAILABLE');
 require(typeof body==='string'&&body.length>0,'ARTIFACT_BODY');
 const ref={sha256:await digest(body),bytes:byteLength(body)};
 const key=artifactKey(scope,ref.sha256);
 // Conditional create. A duplicate content address is accepted only after
 // readback of the exact original bytes. Never overwrite a corrupted object.
 await bucket.put(key,body,{onlyIf:new Headers({'If-None-Match':'*'}),sha256:ref.sha256,httpMetadata:{contentType:'application/json'}});
 require(await readArtifactText(bucket,scope,ref)===body,'ARTIFACT_OBJECT_CORRUPT');
 return ref;
}
