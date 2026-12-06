// Durable one-attempt upload ledger. VERIFIED means bytes, not scientific
// validity or artifact publication. No route, scheduler, or automatic retry.
import {RUN_ID} from './project-runs.mjs';
import {planMultipartArtifact,putMultipartArtifact,verifyMultipartArtifact,multipartKey,validMultipartRef} from './artifact-multipart.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const uuid=x=>typeof x==='string'&&RUN_ID.test(x);
const active=new Set();
function init(sql){
 sql.exec("CREATE TABLE IF NOT EXISTS multipart_operations (operation_id TEXT PRIMARY KEY, scope TEXT NOT NULL, ref TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('creating','uploading','completing','verified','aborted')), upload_id TEXT)");
}
function row(sql,scope,id){
 require(uuid(id),'MULTIPART_OPERATION_ID');
 init(sql);
 const r=sql.exec('SELECT operation_id,scope,ref,state,upload_id FROM multipart_operations WHERE operation_id=?',id).toArray()[0];
 if(!r||r.scope!==scope)return null;
 const ref=JSON.parse(r.ref);require(validMultipartRef(ref),'MULTIPART_LEDGER_REF');multipartKey(scope,ref);
 require(['creating','uploading','completing','verified','aborted'].includes(r.state),'MULTIPART_LEDGER_STATE');
 if(['uploading','completing','verified'].includes(r.state))require(typeof r.upload_id==='string'&&r.upload_id.length>0,'MULTIPART_LEDGER_UPLOAD');
 return {operation_id:r.operation_id,ref,state:r.state,upload_id:r.upload_id};
}
export function readMultipartOperation(storage,scope,id){return row(storage.sql,scope,id);}
function transition(storage,scope,id,from,to,uploadId){
 return storage.transactionSync(()=>{
  const current=row(storage.sql,scope,id);require(current&&from.includes(current.state),'MULTIPART_LEDGER_TRANSITION');
  const nextId=uploadId??current.upload_id;
  storage.sql.exec('UPDATE multipart_operations SET state=?,upload_id=? WHERE operation_id=? AND scope=?',to,nextId,id,scope);
  return row(storage.sql,scope,id);
 });
}
async function exclusive(scope,id,fn){
 require(uuid(id),'MULTIPART_OPERATION_ID');
 const key=scope+':'+id;require(!active.has(key),'MULTIPART_OPERATION_ACTIVE');
 active.add(key);try{return await fn();}finally{active.delete(key);}
}
export async function executeMultipartOperation(storage,bucket,scope,id,stream,expected,{maxBytes,makeDigest}={}){
 return exclusive(scope,id,async()=>{
  const ref=planMultipartArtifact(expected,maxBytes);multipartKey(scope,ref);
  storage.transactionSync(()=>{
   init(storage.sql);
   require(!storage.sql.exec('SELECT 1 FROM multipart_operations WHERE operation_id=?',id).toArray().length,'MULTIPART_OPERATION_ALREADY_ATTEMPTED');
   storage.sql.exec("INSERT INTO multipart_operations(operation_id,scope,ref,state) VALUES (?,?,?,'creating')",id,scope,JSON.stringify(ref));
  });
  const options={maxBytes,plannedRef:ref,...(makeDigest?{makeDigest}:{}),lifecycle:{
   created(uploadId){
    require(typeof uploadId==='string'&&uploadId.length>0&&uploadId.length<=4096,'MULTIPART_UPLOAD_ID');
    transition(storage,scope,id,['creating'],'uploading',uploadId);
   },
   completing(){transition(storage,scope,id,['uploading'],'completing');},
   aborted(){transition(storage,scope,id,['creating','uploading'],'aborted');}
  }};
  await putMultipartArtifact(bucket,scope,stream,expected,options);
  return transition(storage,scope,id,['completing'],'verified');
 });
}
// Call only via the owning DO. In-memory exclusion prevents racing a live
// attempt in that DO; after eviction the durable state is the recovery basis.
export async function reconcileMultipartOperation(storage,bucket,scope,id,{makeDigest}={}){
 return exclusive(scope,id,async()=>{
  const current=row(storage.sql,scope,id);require(current,'MULTIPART_OPERATION_MISSING');
  const {state,ref,upload_id}=current,key=multipartKey(scope,ref);
  if(state==='creating')return {operation:current,outcome:'creation_unknown'};
  if(state==='aborted')return {operation:current,outcome:'aborted'};
  if(state==='completing'||state==='verified'){
   try{await verifyMultipartArtifact(bucket,scope,ref,makeDigest?{makeDigest}:{});}
   catch(e){return {operation:current,outcome:e.message==='MULTIPART_OBJECT_MISSING'?'object_missing':'verification_unconfirmed'};}
   const operation=state==='verified'?current:transition(storage,scope,id,['completing'],'verified');
   return {operation,outcome:'verified'};
  }
  // No completion intent was recorded. Never complete or publish here.
  // An unexpected completed object is retained, not deleted.
  try{
   if(await bucket.head(key))return {operation:current,outcome:'unexpected_object'};
   await bucket.resumeMultipartUpload(key,upload_id).abort();
   if(await bucket.head(key))return {operation:current,outcome:'unexpected_object'};
  }catch{return {operation:current,outcome:'abort_unconfirmed'};}
  return {operation:transition(storage,scope,id,['uploading'],'aborted'),outcome:'aborted'};
 });
}
