// Read-only, project-scoped JSON evidence audit. Not a deletion plan.
// Bounded pages; observations may race writes, no global snapshot claim.
import {artifactPrefix,artifactKey,readArtifactText} from './artifact-blob.mjs';
import {RUN_ID} from './project-runs.mjs';
const PAGE=4,MAX_VERIFY_BYTES=16*1024*1024;
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const validRef=r=>r&&Object.keys(r).length===2&&hash(r.sha256)&&pos(r.bytes);
const kinds=['run','ltm','feedback'];
const lanes={
 visualization:{refs:'visualization_blob_refs',parent:'visualization_records',id:'artifact_id'},
 sensitivity:{refs:'sensitivity_blob_refs',parent:'sensitivity_reports',id:'analysis_id'},
 calibration:{refs:'calibration_blob_refs',parent:'calibration_records',id:'record_id',typed:true},
 optimization:{refs:'optimization_blob_refs',parent:'optimization_reports',id:'optimization_id'}
};
const modes=[...Object.keys(lanes),'native','native_attempts','inventory'];
const empty=status=>new Response(null,{status});
const json=x=>Response.json(x,{headers:{'cache-control':'no-store'}});
function exists(sql,name){return sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name=?",name).toArray().length===1;}
function bundle(raw){
 const refs=JSON.parse(raw);
 if(!refs||Object.keys(refs).length!==3||!kinds.every(k=>validRef(refs[k])))throw Error('AUDIT_INVALID_BUNDLE');
 return refs;
}
async function verify(bucket,scope,ref){
 if(!validRef(ref))return 'invalid_reference';
 if(ref.bytes>MAX_VERIFY_BYTES)return 'verification_deferred_size';
 try{await readArtifactText(bucket,scope,ref);return 'verified';}
 catch(e){return e?.message==='ARTIFACT_OBJECT_MISSING'?'missing':e?.message==='ARTIFACT_OBJECT_CORRUPT'?'corrupt':'verification_unavailable';}
}
async function simple(sql,bucket,scope,mode,after){
 const {refs,parent,id,typed}=lanes[mode];
 if(!exists(sql,refs))return {items:[],next_after:null};
 if(!exists(sql,parent))throw Error('AUDIT_PARENT_TABLE_MISSING');
 const join='p.'+id+'=b.'+id+(typed?' AND p.kind=b.kind':'');
 const rows=sql.exec('SELECT b.rowid AS cursor,b.'+id+' AS record_id,'+(typed?'b.kind AS kind,':'')+'b.sha256,b.bytes,p.body IS NULL AS parent_missing,p.body IS NOT NULL AND p.body!=\'\' AS inline_present FROM '+refs+' b LEFT JOIN '+parent+' p ON '+join+' WHERE b.rowid>? ORDER BY b.rowid LIMIT ?',after,PAGE+1).toArray();
 const page=rows.slice(0,PAGE),items=[];
 for(const r of page){
  const ref={sha256:r.sha256,bytes:r.bytes};
  items.push({record_id:r.record_id,...(typed?{kind:r.kind}:{}),ref,manifest:r.parent_missing?'parent_missing':r.inline_present?'inline_conflict':'committed',object:await verify(bucket,scope,ref)});
 }
 return {items,next_after:rows.length>PAGE?page.at(-1).cursor:null};
}
async function native(sql,bucket,scope,after,attempts){
 const table=attempts?'native_r2_attempts':'native_ltm_blob_manifests';
 if(!exists(sql,table))return {items:[],next_after:null};
 const rows=sql.exec('SELECT rowid AS cursor,run_id,refs'+(attempts?',state':'')+' FROM '+table+' WHERE rowid>? ORDER BY rowid LIMIT ?',after,PAGE+1).toArray();
 const page=rows.slice(0,PAGE),items=[];
 for(const row of page){
  let manifest=attempts?row.state:'committed';
  if(!attempts){
   const parent=sql.exec('SELECT body FROM simulation_runs WHERE run_id=?',row.run_id).toArray()[0];
   const feedback=sql.exec("SELECT body FROM run_artifacts WHERE run_id=? AND artifact_id='feedback'",row.run_id).toArray()[0];
   if(!parent||!feedback)manifest='parent_missing';
   else if(parent.body!==''||feedback.body!=='')manifest='inline_conflict';
  }
  if(attempts&&row.state==='reserved'&&row.refs===null){items.push({record_id:row.run_id,manifest,refs:[],publication:'not_committed'});continue;}
  let refs;
  try{refs=bundle(row.refs);}catch{items.push({record_id:row.run_id,manifest,refs:[],issue:'invalid_bundle'});continue;}
  const results=[];
  for(const kind of kinds)results.push({kind,ref:refs[kind],object:await verify(bucket,scope,refs[kind])});
  items.push({record_id:row.run_id,manifest,refs:results,...(attempts?{publication:row.state==='committed'?'committed':'not_committed'}:{})});
 }
 return {items,next_after:rows.length>PAGE?page.at(-1).cursor:null};
}
// Count references including unpublished prepared attempts. A shared blob
// may be referenced by several committed bundles and one prepared bundle.
function counts(sql,sha){
 let committed=0,protectedAttempts=0;
 for(const {refs} of Object.values(lanes))if(exists(sql,refs))committed+=sql.exec('SELECT COUNT(*) AS n FROM '+refs+' WHERE sha256=?',sha).toArray()[0].n;
 for(const [table,where] of [['native_ltm_blob_manifests',''],['native_r2_attempts'," AND state!='committed'"]]){
  if(!exists(sql,table))continue;
  for(const kind of kinds){
   const n=sql.exec('SELECT COUNT(*) AS n FROM '+table+" WHERE json_extract(refs,?)=?"+where,'$.'+kind+'.sha256',sha).toArray()[0].n;
   if(where)protectedAttempts+=n;else committed+=n;
  }
 }
 return {committed_refs:committed,prepared_refs:protectedAttempts};
}
async function inventory(sql,bucket,scope,cursor){
 const prefix=artifactPrefix(scope),page=await bucket.list({prefix,limit:PAGE,...(cursor?{cursor}:{})});
 const items=[];
 for(const object of page.objects){
  if(!object.key.startsWith(prefix))throw Error('AUDIT_SCOPE_MISMATCH');
  const sha=object.key.slice(prefix.length,-5);
  if(!hash(sha)||object.key!==artifactKey(scope,sha)){items.push({key:object.key,bytes:object.size,status:'unexpected_key'});continue;}
  const refs=counts(sql,sha);
  items.push({sha256:sha,bytes:object.size,...refs,status:refs.committed_refs?'referenced':refs.prepared_refs?'protected_attempt':'unreferenced_candidate'});
 }
 if(page.truncated&&!page.cursor)throw Error('AUDIT_CURSOR_MISSING');
 return {items,next_cursor:page.truncated?page.cursor:null};
}
export async function projectArtifactAudit(request,storage,{enabled,bucket,scope}){
 if(!enabled)return empty(404);
 if(request.method!=='GET')return empty(405);
 if(!bucket?.get||!bucket?.list)return empty(503);
 const url=new URL(request.url),mode=url.searchParams.get('mode'),after=url.searchParams.get('after')??'0',cursor=url.searchParams.get('cursor');
 if(!modes.includes(mode))return empty(400);
 const allowed=mode==='inventory'?['mode','cursor']:['mode','after'];
 if([...url.searchParams.keys()].some(k=>!allowed.includes(k)||url.searchParams.getAll(k).length!==1))return empty(400);
 if(!/^\d{1,16}$/.test(after)||!Number.isSafeInteger(Number(after))||cursor!==null&&(!cursor.length||cursor.length>4096))return empty(400);
 try{
  artifactPrefix(scope);
  const result=mode==='inventory'?await inventory(storage.sql,bucket,scope,cursor):
   mode==='native'||mode==='native_attempts'?await native(storage.sql,bucket,scope,Number(after),mode==='native_attempts'):
   await simple(storage.sql,bucket,scope,mode,Number(after));
  return json({mode,scope,...result,read_only:true,snapshot:false,coverage:'json_manifest_refs_and_json_prefix_only'});
 }catch{return empty(503);}
}
