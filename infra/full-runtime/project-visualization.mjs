// Private immutable comparison artifacts; recompute source/geometry from
// project storage, not from a duplicated client series or a declared winner.
import {readProjectBody,projectModel} from './project.mjs';
import {RUN_ID,projectRuns} from './project-runs.mjs';
import {projectConversations} from './project-conversations.mjs';
import {validVisualizationRecord,verifyVisualizationRecord} from './visualization-record.mjs';
import {digest} from './provider-wire.mjs';
import {putArtifactText,readArtifactText} from './artifact-blob.mjs';
import {enqueueVisualization} from './artifact-catalog.mjs';
const LEGACY_MAX=512*1024,PROCESS_MAX=4*1024*1024,PAGE=50;
const empty=status=>new Response(null,{status});
const json=x=>Response.json(x,{headers:{'cache-control':'no-store'}});
const init=sql=>{
 sql.exec('CREATE TABLE IF NOT EXISTS visualization_records (seq INTEGER PRIMARY KEY, artifact_id TEXT NOT NULL UNIQUE, conversation_id TEXT NOT NULL, turn_id TEXT NOT NULL, body TEXT NOT NULL, UNIQUE(conversation_id,turn_id))');
 sql.exec('CREATE TABLE IF NOT EXISTS visualization_blob_refs (artifact_id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL)');
};
const blobStatus=e=>String(e?.message)==='ARTIFACT_OBJECT_CORRUPT'?502:503;
async function rowBody(row,blobs){
 if(row.sha256===null||row.sha256===undefined){
  if(!row.body)throw Error('ARTIFACT_REF_MISSING');
  return row.body;
 }
 if(row.body!=='')throw Error('ARTIFACT_REF_CONFLICT');
 return readArtifactText(blobs?.bucket,blobs?.scope,{sha256:row.sha256,bytes:row.bytes});
}
function sourceRequest(storage,blobs){
 return async path=>{
  const req=new Request('https://internal'+path);
  const run=/^\/project\/runs\/([^/]+)$/.exec(path),model=/^\/project\/model\/revisions\/(\d+)$/.exec(path);
  if(run)return projectRuns(req,storage,run[1],blobs);
  if(model)return projectModel(req,storage,Number(model[1]));
  if(path.startsWith('/project/conversations/'))return projectConversations(req,storage);
  return empty(404);
 };
}
export async function projectVisualization(request,storage,id=null,blobs=null){
 const {sql}=storage;
 if(id===null){
  if(request.method!=='GET')return empty(405);
  const after=new URL(request.url).searchParams.get('after')??'0';
  if(!/^\d{1,16}$/.test(after)||!Number.isSafeInteger(Number(after)))return empty(400);
  init(sql);
  const rows=sql.exec('SELECT seq,artifact_id,conversation_id,turn_id FROM visualization_records WHERE seq>? ORDER BY seq LIMIT ?',Number(after),PAGE+1).toArray();
  const items=rows.slice(0,PAGE);return json({items,next_after:rows.length>PAGE?items.at(-1).seq:null});
 }
 if(!RUN_ID.test(id))return empty(404);
 if(!['GET','PUT'].includes(request.method))return empty(405);
 init(sql);
 const find=()=>sql.exec('SELECT v.body,b.sha256,b.bytes FROM visualization_records v LEFT JOIN visualization_blob_refs b ON v.artifact_id=b.artifact_id WHERE v.artifact_id=?',id).toArray()[0];
 const turnExists=(value)=>sql.exec('SELECT 1 FROM visualization_records WHERE conversation_id=? AND turn_id=?',value.conversation_id,value.turn_id).toArray().length>0;
 if(request.method==='GET'){
  const row=find();if(!row)return empty(404);
  let body;try{body=await rowBody(row,blobs);}catch(e){return empty(blobStatus(e));}
  return new Response(body,{headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff','x-buffalo-record-sha256':await digest(body),'x-buffalo-artifact-storage':row.sha256?'r2':'sqlite'}});
 }
 if(blobs?.enabled&&!blobs.bucket)return empty(503);
 const parsed=await readProjectBody(request,blobs?.enabled?PROCESS_MAX:LEGACY_MAX);
 if(parsed.error)return empty(parsed.error);
 const {body,value}=parsed;
 if(value?.artifact_id!==id)return empty(409);
 if(!validVisualizationRecord(value))return empty(422);
 try{await verifyVisualizationRecord(sourceRequest(storage,blobs),value);}
 catch(e){
  const code=String(e?.message);
  if(/^VIZ_(RUN|TURN)_UNAVAILABLE_404$/.test(code)||code==='VIZ_PARENT_UNAVAILABLE')return empty(404);
  if(/^VIZ_(SOURCE|PARENT|TURN)_IDENTITY$/.test(code))return empty(409);
  if(code.startsWith('VIZ_'))return empty(422);
  throw e;
 }
 // Check conflicts before sending any bytes to R2. The transaction below
 // rechecks after the asynchronous upload; racing writes may leave an orphan,
 // but cannot replace a committed manifest or expose an uncommitted object.
 const before=find();
 if(before){
  let oldBody;try{oldBody=await rowBody(before,blobs);}catch(e){return empty(blobStatus(e));}
  if(oldBody!==body)return empty(409);
  if(before.sha256){
   // Explicit replay also backfills pre-catalog R2 manifests. No D1 write
   // required for the committed object to remain available.
   if(blobs?.enabled)storage.transactionSync(()=>enqueueVisualization(sql,blobs.scope,value,{sha256:before.sha256,bytes:before.bytes}));
   return empty(204);
  }
  if(!blobs?.enabled)return empty(204);
 }else if(turnExists(value))return empty(409);
 if(!blobs?.enabled)return storage.transactionSync(()=>{
  const old=find();if(old)return empty(old.sha256?409:old.body===body?204:409);
  if(turnExists(value))return empty(409);
  sql.exec('INSERT INTO visualization_records(artifact_id,conversation_id,turn_id,body) VALUES (?,?,?,?)',id,value.conversation_id,value.turn_id,body);
  return empty(201);
 });
 let ref;try{ref=await putArtifactText(blobs.bucket,blobs.scope,body);}catch(e){return empty(blobStatus(e));}
 return storage.transactionSync(()=>{
  const old=find();
  if(old?.sha256){
   if(old.sha256!==ref.sha256||old.bytes!==ref.bytes)return empty(409);
   enqueueVisualization(sql,blobs.scope,value,ref);return empty(204);
  }
  if(old&&old.body!==body)return empty(409);
  if(!old&&turnExists(value))return empty(409);
  if(old)sql.exec("UPDATE visualization_records SET body='' WHERE artifact_id=?",id);
  else sql.exec('INSERT INTO visualization_records(artifact_id,conversation_id,turn_id,body) VALUES (?,?,?,?)',id,value.conversation_id,value.turn_id,'');
  sql.exec('INSERT INTO visualization_blob_refs(artifact_id,sha256,bytes) VALUES (?,?,?)',id,ref.sha256,ref.bytes);
  enqueueVisualization(sql,blobs.scope,value,ref);
  return empty(old?204:201);
 });
}
