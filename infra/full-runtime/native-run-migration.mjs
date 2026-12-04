// Explicit one-run migration. Preserve exact bytes and cross-hashes, no solver.
import {RUN_ID,validRun,loadStoredRun} from './project-runs.mjs';
import {modelRevision} from './project.mjs';
import {digest} from './provider-wire.mjs';
import {putArtifactText} from './artifact-blob.mjs';
import {nativeBlobManifest,readNativeText,loadNativeText,commitNativeBlobManifest,nativeStorageStatus,enqueueNativeCatalog} from './native-ltm-storage.mjs';
const kinds=['run','ltm','feedback'];
const empty=status=>new Response(null,{status});
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export async function migrateNativeRun(request,storage,id,blobs){
 if(!RUN_ID.test(id)||!blobs?.enabled)return empty(404);
 if(request.method!=='POST')return empty(405);
 if(!blobs.bucket)return empty(503);
 if(request.body){
  const reader=request.body.getReader();
  try{for(;;){const {done,value}=await reader.read();if(done)break;if(value?.byteLength)return empty(400);}}
  catch{return empty(400);}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 }
 const sql=storage.sql;
 let runRow,bodies;
 try{
  runRow=await loadStoredRun(sql,id,blobs);
  if(!runRow)return empty(404);
  if(JSON.parse(runRow.body).simulator?.source!=='server')return empty(422);
  bodies=await Promise.all(kinds.map(k=>loadNativeText(sql,id,k,blobs)));
 }catch(e){return empty(nativeStorageStatus(e));}
 if(bodies.some(x=>typeof x!=='string'||!x.length)||bodies[0]!==runRow.body)return empty(409);
 const [run,ltm,feedback]=bodies.map(JSON.parse),runHash=await digest(bodies[0]),ltmHash=await digest(bodies[1]);
 const model=modelRevision(sql,run.revision);
 if(!validRun(run,'server')||!model||await digest(model.body)!==run.model_sha256||
    ltm.run_id!==id||ltm.run_sha256!==runHash||ltm.revision!==run.revision||ltm.model_sha256!==run.model_sha256||
    feedback.run_id!==id||feedback.run_sha256!==runHash||feedback.source?.evidence_sha256!==ltmHash)return empty(409);
 if(nativeBlobManifest(sql,id))return storage.transactionSync(()=>{enqueueNativeCatalog(sql,id);return empty(204);}); // Verified explicit replay backfills pre-catalog manifests.
 const refs={};
 try{for(const [i,k] of kinds.entries())refs[k]=await putArtifactText(blobs.bucket,blobs.scope,bodies[i]);}
 catch(e){return empty(nativeStorageStatus(e));}
 return storage.transactionSync(()=>{
  const old=nativeBlobManifest(sql,id);
  if(old){if(!same(old,refs))return empty(409);enqueueNativeCatalog(sql,id);return empty(204);}
  // Source chunks are immutable, but verify they still match before removal.
  if(!kinds.every((k,i)=>readNativeText(sql,id,k)===bodies[i]))return empty(409);
  commitNativeBlobManifest(sql,id,refs);
  enqueueNativeCatalog(sql,id);
  return empty(204);
 });
}
