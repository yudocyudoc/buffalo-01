// Raw multipart ledger/inventory diagnostics. Never mutate lifecycle,
// expose upload IDs, or assert scientific admission. Listing excludes
// incomplete R2 uploads; their durable intent is reported independently.
import {artifactPrefix} from './artifact-blob.mjs';
import {multipartKey,validMultipartRef,verifyMultipartArtifact} from './artifact-multipart.mjs';
import {RUN_ID} from './project-runs.mjs';
const PAGE=4,MAX_VERIFY_BYTES=64*1024*1024;
const states=['creating','uploading','completing','verified','aborted'];
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&RUN_ID.test(x);
const empty=status=>new Response(null,{status});
const json=x=>Response.json(x,{headers:{'cache-control':'no-store'}});
const exists=sql=>sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='multipart_operations'").toArray().length===1;
function parse(row,scope){
 if(row.scope!==scope||!uuid(row.operation_id)||!states.includes(row.state))return null;
 let ref;try{ref=JSON.parse(row.ref);}catch{return null;}
 if(!validMultipartRef(ref)||Object.keys(ref).length!==6)return null;
 if(['uploading','completing','verified'].includes(row.state)&&(typeof row.upload_id!=='string'||!row.upload_id.length))return null;
 return {ref,key:multipartKey(scope,ref)};
}
async function inspect(bucket,scope,row,ref,key){
 let head;try{head=await bucket.head(key);}catch{return {object:'verification_unavailable',diagnosis:'object_unconfirmed'};}
 if(!head){
  const diagnosis={creating:'creation_unknown',uploading:'incomplete_or_unconfirmed_upload',completing:'completion_unconfirmed',verified:'verified_object_missing',aborted:'aborted_no_completed_object'}[row.state];
  return {object:'missing',diagnosis};
 }
 let object;
 if(head.size!==ref.bytes)object='corrupt';
 else if(ref.bytes>MAX_VERIFY_BYTES)object='verification_deferred_size';
 else try{await verifyMultipartArtifact(bucket,scope,ref);object='verified';}
 catch(e){object=['MULTIPART_LENGTH','MULTIPART_DIGEST'].includes(e?.message)?'corrupt':e?.message==='MULTIPART_OBJECT_MISSING'?'missing':'verification_unavailable';}
 const diagnosis=['creating','uploading','aborted'].includes(row.state)?'unexpected_completed_object':
  object==='verified'?(row.state==='completing'?'completion_ack_unconfirmed':'verified_bytes'):
  object==='corrupt'?'object_corrupt':object==='missing'?'object_disappeared':'object_unconfirmed';
 return {object,diagnosis};
}
async function ledger(sql,bucket,scope,after){
 if(!exists(sql))return {items:[],next_after:null};
 const rows=sql.exec('SELECT rowid AS cursor,operation_id,scope,ref,state,upload_id FROM multipart_operations WHERE rowid>? ORDER BY rowid LIMIT ?',after,PAGE+1).toArray();
 const page=rows.slice(0,PAGE),items=[];
 for(const row of page){
  const p=parse(row,scope);
  if(!p){items.push({operation_id:row.operation_id,state:row.state,diagnosis:'invalid_ledger',object:'unconfirmed'});continue;}
  items.push({operation_id:row.operation_id,state:row.state,ref:p.ref,...await inspect(bucket,scope,row,p.ref,p.key)});
 }
 return {items,next_after:rows.length>PAGE?page.at(-1).cursor:null};
}
async function inventory(sql,bucket,scope,cursor){
 const prefix=artifactPrefix(scope).replace(/sha256\/$/,'multipart/');
 const page=await bucket.list({prefix,limit:PAGE,...(cursor?{cursor}:{})}),items=[];
 for(const o of page.objects){
  if(!o.key.startsWith(prefix))throw Error('MULTIPART_AUDIT_SCOPE');
  const rest=o.key.slice(prefix.length),[sha,file,...extra]=rest.split('/'),id=file?.slice(0,-4);
  if(extra.length||!hash(sha)||!uuid(id)||file!==id+'.bin'){items.push({key:o.key,bytes:o.size,status:'unexpected_key'});continue;}
  let matches=[];
  if(exists(sql)){
   // Guard invalid JSON; compare full parsed reference after candidate query.
   const rows=sql.exec("SELECT operation_id,scope,ref,state,upload_id FROM multipart_operations WHERE scope=? AND CASE WHEN json_valid(ref) THEN json_extract(ref,'$.object_id') END=?",scope,id).toArray();
   matches=rows.map(row=>({row,parsed:parse(row,scope)})).filter(x=>x.parsed?.key===o.key);
  }
  items.push({sha256:sha,object_id:id,bytes:o.size,operations:matches.map(x=>({operation_id:x.row.operation_id,state:x.row.state})),status:matches.length>1?'ledger_conflict':matches.length===1?'ledger_referenced':'no_ledger_reference_candidate'});
 }
 if(page.truncated&&!page.cursor)throw Error('MULTIPART_AUDIT_CURSOR');
 return {items,next_cursor:page.truncated?page.cursor:null};
}
export async function projectMultipartAudit(request,storage,{enabled,bucket,scope}){
 if(!enabled)return empty(404);
 if(request.method!=='GET')return empty(405);
 if(!bucket?.get||!bucket?.head||!bucket?.list)return empty(503);
 const url=new URL(request.url),mode=url.searchParams.get('mode'),after=url.searchParams.get('after')??'0',cursor=url.searchParams.get('cursor');
 if(!['ledger','inventory'].includes(mode))return empty(400);
 const allowed=mode==='ledger'?['mode','after']:['mode','cursor'];
 if([...url.searchParams.keys()].some(k=>!allowed.includes(k)||url.searchParams.getAll(k).length!==1))return empty(400);
 if(!/^\d{1,16}$/.test(after)||!Number.isSafeInteger(Number(after))||cursor!==null&&(!cursor.length||cursor.length>4096))return empty(400);
 try{
  artifactPrefix(scope);
  const result=mode==='ledger'?await ledger(storage.sql,bucket,scope,Number(after)):await inventory(storage.sql,bucket,scope,cursor);
  return json({scope,mode,...result,read_only:true,snapshot:false,coverage:'multipart_ledger_and_completed_object_prefix_only',publication:'not_assessed'});
 }catch{return empty(503);}
}
