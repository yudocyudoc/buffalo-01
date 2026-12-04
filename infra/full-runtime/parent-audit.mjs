// Reverse storage audit: authoritative parent rows and admission attempts.
// Legacy inline and chunked storage are legitimate; absence of a manifest
// alone is not damage. Never repair or infer a reference from a D1 row.
import {artifactPrefix} from './artifact-blob.mjs';
const PAGE=4,kinds=['run','ltm','feedback'];
const lanes={
 visualization:{parent:'visualization_records',refs:'visualization_blob_refs',id:'artifact_id'},
 sensitivity:{parent:'sensitivity_reports',refs:'sensitivity_blob_refs',id:'analysis_id'},
 calibration:{parent:'calibration_records',refs:'calibration_blob_refs',id:'record_id',typed:true},
 optimization:{parent:'optimization_reports',refs:'optimization_blob_refs',id:'optimization_id'}
};
const empty=status=>new Response(null,{status});
const json=x=>Response.json(x,{headers:{'cache-control':'no-store'}});
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const validRef=r=>r&&Object.keys(r).length===2&&hash(r.sha256)&&Number.isSafeInteger(r.bytes)&&r.bytes>0;
function exists(sql,name){return sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name=?",name).toArray().length===1;}
function one(sql,table,query,...args){return exists(sql,table)?sql.exec(query,...args).toArray()[0]??null:null;}
function bundle(text){
 try{
  const r=JSON.parse(text);
  return r&&Object.keys(r).length===3&&kinds.every(k=>validRef(r[k]))?r:null;
 }catch{return null;}
}
function equalBundle(a,b){return a&&b&&kinds.every(k=>a[k].sha256===b[k].sha256&&a[k].bytes===b[k].bytes);}
function simple(sql,mode,after){
 const {parent,refs,id,typed}=lanes[mode];
 if(!exists(sql,parent))return {items:[],next_after:null};
 const hasRefs=exists(sql,refs);
 const rows=sql.exec('SELECT p.seq,p.'+id+' AS record_id,'+(typed?'p.kind AS kind,':'')+'p.body!=\'\' AS inline_present'+(hasRefs?',b.'+id+' AS ref_id,b.sha256,b.bytes':',NULL AS ref_id,NULL AS sha256,NULL AS bytes')+' FROM '+parent+' p'+(hasRefs?' LEFT JOIN '+refs+' b ON p.'+id+'=b.'+id+(typed?' AND p.kind=b.kind':''):'')+' WHERE p.seq>? ORDER BY p.seq LIMIT ?',after,PAGE+1).toArray();
 const page=rows.slice(0,PAGE),items=page.map(r=>{
  const ref=r.ref_id===null?null:{sha256:r.sha256,bytes:r.bytes};
  const status=ref?(r.inline_present?'inline_conflict':validRef(ref)?'r2_manifest_present':'invalid_reference'):r.inline_present?'legacy_inline':'reference_missing';
  return {seq:r.seq,record_id:r.record_id,...(typed?{kind:r.kind}:{}),ref,status};
 });
 return {items,next_after:rows.length>PAGE?page.at(-1).seq:null};
}
function nativeParts(sql,id){
 if(!exists(sql,'native_ltm_parts'))return {complete:false,count:0};
 const rows=sql.exec('SELECT kind,COUNT(*) AS n,MIN(part) AS lo,MAX(part) AS hi,SUM(CASE WHEN length(body)=0 THEN 1 ELSE 0 END) AS empty FROM native_ltm_parts WHERE run_id=? GROUP BY kind',id).toArray();
 return {count:rows.reduce((n,x)=>n+x.n,0),complete:rows.length===3&&kinds.every(k=>rows.some(x=>x.kind===k&&x.n>0&&x.lo===0&&x.hi===x.n-1&&x.empty===0))};
}
function nativeRows(sql,after){
 if(!exists(sql,'simulation_runs'))return {items:[],next_after:null};
 const rows=sql.exec("SELECT seq,run_id,revision,model_sha256,body!='' AS inline_present FROM simulation_runs WHERE seq>? ORDER BY seq LIMIT ?",after,PAGE+1).toArray(),page=rows.slice(0,PAGE),items=[];
 for(const r of page){
  const id=r.run_id,m=one(sql,'native_ltm_blob_manifests','SELECT refs FROM native_ltm_blob_manifests WHERE run_id=?',id);
  const f=one(sql,'run_artifacts',"SELECT body!='' AS inline_present FROM run_artifacts WHERE run_id=? AND artifact_id='feedback'",id);
  const a=one(sql,'native_r2_attempts','SELECT state,revision,model_sha256,refs FROM native_r2_attempts WHERE run_id=?',id);
  const o=one(sql,'native_catalog_outbox','SELECT seq FROM native_catalog_outbox WHERE run_id=?',id),parts=nativeParts(sql,id);
  let status;
  if(a&&a.state!=='committed')status='uncommitted_attempt_published';
  else if(a&&(a.revision!==r.revision||a.model_sha256!==r.model_sha256))status='attempt_identity_conflict';
  else if(m){
   const refs=bundle(m.refs);
   if(!refs)status='invalid_reference';
   else if(r.inline_present||f?.inline_present||parts.count)status='inline_conflict';
   else if(!f)status='feedback_parent_missing';
   else if(a&&!equalBundle(refs,bundle(a.refs)))status='attempt_reference_conflict';
   else status='r2_manifest_present';
  }else if(a||o)status='reference_missing';
  else if(r.inline_present)status=parts.count?'inline_conflict':'legacy_inline';
  else if(f&&!f.inline_present&&parts.complete)status='legacy_chunks_present';
  else status='reference_missing';
  items.push({seq:r.seq,record_id:id,status,attempt_state:a?.state??null,legacy_parts:parts.count,feedback_parent:!!f});
 }
 return {items,next_after:rows.length>PAGE?page.at(-1).seq:null};
}
function attempts(sql,after){
 if(!exists(sql,'native_r2_attempts'))return {items:[],next_after:null};
 const rows=sql.exec('SELECT rowid AS cursor,run_id,state,revision,model_sha256,refs FROM native_r2_attempts WHERE rowid>? ORDER BY rowid LIMIT ?',after,PAGE+1).toArray(),page=rows.slice(0,PAGE),items=[];
 for(const a of page){
  const id=a.run_id,p=one(sql,'simulation_runs','SELECT revision,model_sha256 FROM simulation_runs WHERE run_id=?',id);
  const m=one(sql,'native_ltm_blob_manifests','SELECT refs FROM native_ltm_blob_manifests WHERE run_id=?',id);
  const f=one(sql,'run_artifacts',"SELECT 1 AS present FROM run_artifacts WHERE run_id=? AND artifact_id='feedback'",id);
  const o=one(sql,'native_catalog_outbox','SELECT seq FROM native_catalog_outbox WHERE run_id=?',id);
  const refs=bundle(a.refs);
  let status;
  if(a.state==='committed'){
   if(!p||!m||!f)status='committed_bundle_incomplete';
   else if(p.revision!==a.revision||p.model_sha256!==a.model_sha256)status='attempt_identity_conflict';
   else if(!equalBundle(refs,bundle(m.refs)))status='attempt_reference_conflict';
   else status='committed_identity_matches';
  }else if(p||m||f||o)status='uncommitted_attempt_published';
  else if(a.state==='reserved'&&a.refs===null)status='reserved_unpublished';
  else if(a.state==='prepared'&&refs)status='prepared_unpublished';
  else status='invalid_attempt';
  items.push({cursor:a.cursor,record_id:id,state:a.state,status});
 }
 return {items,next_after:rows.length>PAGE?page.at(-1).cursor:null};
}
export async function projectParentAudit(request,storage,{enabled,scope}){
 if(!enabled)return empty(404);
 if(request.method!=='GET')return empty(405);
 const url=new URL(request.url),mode=url.searchParams.get('mode'),after=url.searchParams.get('after')??'0';
 if(!Object.hasOwn(lanes,mode)&&!['native','native_attempts'].includes(mode))return empty(400);
 if([...url.searchParams.keys()].some(k=>!['mode','after'].includes(k)||url.searchParams.getAll(k).length!==1)||!/^\d{1,16}$/.test(after)||!Number.isSafeInteger(Number(after)))return empty(400);
 try{
  artifactPrefix(scope);
  const sql=storage.sql,n=Number(after),result=mode==='native'?nativeRows(sql,n):mode==='native_attempts'?attempts(sql,n):simple(sql,mode,n);
  return json({mode,scope,...result,read_only:true,snapshot:false,coverage:'parent_and_admission_metadata_only'});
 }catch{return empty(503);}
}
