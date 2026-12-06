// D1 is a derived index; the per-project DO outbox and manifest are authority.
// No network calls inside the authoritative SQLite transaction.
import {RUN_ID} from './project-runs.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&RUN_ID.test(x);
const kinds=['template_comparison_svg_v1','single_run_templates_svg_v1'];
const columns=['project_scope','artifact_id','seq','kind','conversation_id','turn_id','run1','revision1','run2','revision2','generated_at','sha256','bytes','metadata'];
const selected=columns.join(',');
export function initArtifactOutbox(sql){
 sql.exec("CREATE TABLE IF NOT EXISTS artifact_catalog_outbox (seq INTEGER PRIMARY KEY, artifact_id TEXT NOT NULL UNIQUE, metadata TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','delivered')), last_error TEXT)");
}
export function visualizationMetadata(scope,seq,r,ref){
 require(hash(scope)&&Number.isSafeInteger(seq)&&seq>0&&kinds.includes(r.kind)&&hash(ref.sha256)&&Number.isSafeInteger(ref.bytes)&&ref.bytes>0,'CATALOG_METADATA');
 const runs=(r.kind==='template_comparison_svg_v1'?r.runs:[r.source]).map(x=>({run_id:x.run_id,revision:x.revision,model_sha256:x.model_sha256,run_sha256:x.run_sha256}));
 require(runs.length===(r.kind===kinds[0]?2:1)&&runs.every(x=>uuid(x.run_id)&&Number.isSafeInteger(x.revision)&&x.revision>0&&hash(x.model_sha256)&&hash(x.run_sha256)),'CATALOG_RUNS');
 return {project_scope:scope,artifact_id:r.artifact_id,seq,kind:r.kind,conversation_id:r.conversation_id,turn_id:r.turn_id,runs,
  generated_at:r.kind===kinds[0]?r.frame.timestamp:r.records[0].frame.timestamp,sha256:ref.sha256,bytes:ref.bytes};
}
export function enqueueVisualization(sql,scope,r,ref){
 initArtifactOutbox(sql);
 const row=sql.exec('SELECT seq FROM visualization_records WHERE artifact_id=?',r.artifact_id).toArray()[0];
 require(row,'CATALOG_MANIFEST_MISSING');
 const meta=visualizationMetadata(scope,row.seq,r,ref),body=JSON.stringify(meta);
 const old=sql.exec('SELECT metadata FROM artifact_catalog_outbox WHERE artifact_id=?',r.artifact_id).toArray()[0];
 if(old){require(old.metadata===body,'CATALOG_MANIFEST_CONFLICT');return;}
 sql.exec("INSERT INTO artifact_catalog_outbox(seq,artifact_id,metadata,state) VALUES (?,?,?,'pending')",row.seq,r.artifact_id,body);
}
function authoritative(sql,scope,row){
 const m=JSON.parse(row.metadata);
 require(m.project_scope===scope&&m.seq===row.seq&&m.artifact_id===row.artifact_id,'CATALOG_SCOPE_MISMATCH');
 const v=sql.exec('SELECT v.seq,v.conversation_id,v.turn_id,v.body,b.sha256,b.bytes FROM visualization_records v JOIN visualization_blob_refs b ON v.artifact_id=b.artifact_id WHERE v.artifact_id=?',m.artifact_id).toArray()[0];
 require(v&&v.body===''&&v.seq===m.seq&&v.conversation_id===m.conversation_id&&v.turn_id===m.turn_id&&v.sha256===m.sha256&&v.bytes===m.bytes,'CATALOG_MANIFEST_MISMATCH');
 return m;
}
function values(m){
 return [m.project_scope,m.artifact_id,m.seq,m.kind,m.conversation_id,m.turn_id,m.runs[0].run_id,m.runs[0].revision,m.runs[1]?.run_id??null,m.runs[1]?.revision??null,m.generated_at,m.sha256,m.bytes,JSON.stringify(m)];
}
function matches(row,m){
 return row&&same(columns.map(k=>row[k]),values(m));
}
export async function deliverMetadata(db,m){
 require(db?.prepare,'CATALOG_BINDING_UNAVAILABLE');
 await db.prepare('INSERT INTO artifact_catalog ('+selected+') VALUES ('+columns.map(()=>'?').join(',')+') ON CONFLICT DO NOTHING').bind(...values(m)).run();
 const row=await db.prepare('SELECT '+selected+' FROM artifact_catalog WHERE project_scope=? AND artifact_id=?').bind(m.project_scope,m.artifact_id).first();
 require(matches(row,m),'CATALOG_INDEX_CONFLICT');
}
const empty=status=>new Response(null,{status});
const json=(x,status=200)=>Response.json(x,{status,headers:{'cache-control':'no-store'}});
function pending(sql){
 return sql.exec("SELECT COUNT(*) AS n FROM artifact_catalog_outbox WHERE state='pending'").toArray()[0].n;
}
function afterValue(url){
 const s=url.searchParams.get('after')??'0';
 return /^\d{1,16}$/.test(s)&&Number.isSafeInteger(Number(s))?Number(s):null;
}
// Service binding forwarding may materialize an empty ReadableStream even
// when the original POST has no payload. Check bytes, not stream presence.
// Reject the first nonempty chunk without buffering an arbitrary body.
export async function emptyReconcileBody(request){
 if(!request.body)return true;
 const reader=request.body.getReader();
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)return true;
   if(value?.byteLength>0)return false;
  }
 }catch{return false;}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function projectArtifactCatalog(request,storage,{scope,db,enabled}){
 if(!enabled)return empty(404);
 if(!db?.prepare)return empty(503);
 const url=new URL(request.url),reconcile=url.pathname==='/project/artifact-catalog/reconcile';
 const after=afterValue(url);if(after===null)return empty(400);
 const allowed=reconcile?['after']:['after','kind','run_id','revision'];
 if([...url.searchParams.keys()].some(k=>!allowed.includes(k)||url.searchParams.getAll(k).length!==1))return empty(400);
 const {sql}=storage;
 initArtifactOutbox(sql);
 if(reconcile){
  if(request.method!=='POST')return empty(405);
  if(!await emptyReconcileBody(request))return empty(400);
  // Explicit bounded scan of all known manifests, including delivered rows:
  // reconstruct a lost D1 index and detect conflicting immutable metadata.
  const rows=sql.exec('SELECT seq,artifact_id,metadata FROM artifact_catalog_outbox WHERE seq>? ORDER BY seq LIMIT 21',after).toArray();
  const page=rows.slice(0,20),results=[];
  for(const row of page){
   let error=null;
   try{await deliverMetadata(db,authoritative(sql,scope,row));}
   catch(e){error=['CATALOG_INDEX_CONFLICT','CATALOG_MANIFEST_MISMATCH','CATALOG_SCOPE_MISMATCH'].includes(e?.message)?e.message:'CATALOG_INDEX_UNAVAILABLE';}
   storage.transactionSync(()=>sql.exec('UPDATE artifact_catalog_outbox SET state=?,last_error=? WHERE artifact_id=? AND metadata=?',error?'pending':'delivered',error,row.artifact_id,row.metadata));
   results.push({artifact_id:row.artifact_id,status:error?'pending':'delivered',...(error?{error}:{})});
  }
  return json({results,pending:pending(sql),next_after:rows.length>20?page.at(-1).seq:null},results.some(x=>x.status==='pending')?503:200);
 }
 if(request.method!=='GET')return empty(405);
 const kind=url.searchParams.get('kind'),run=url.searchParams.get('run_id'),rev=url.searchParams.get('revision');
 if(kind!==null&&!kinds.includes(kind)||run!==null&&!uuid(run)||rev!==null&&(!/^[1-9]\d{0,15}$/.test(rev)||!Number.isSafeInteger(Number(rev))))return empty(400);
 const clauses=['project_scope=?','seq>?'],args=[scope,after];
 if(kind!==null){clauses.push('kind=?');args.push(kind);}
 if(run!==null&&rev!==null){clauses.push('((run1=? AND revision1=?) OR (run2=? AND revision2=?))');args.push(run,Number(rev),run,Number(rev));}
 else if(run!==null){clauses.push('(run1=? OR run2=?)');args.push(run,run);}
 else if(rev!==null){clauses.push('(revision1=? OR revision2=?)');args.push(Number(rev),Number(rev));}
 try{
  const {results}=await db.prepare('SELECT '+selected+' FROM artifact_catalog WHERE '+clauses.join(' AND ')+' ORDER BY seq LIMIT 51').bind(...args).all();
  const page=results.slice(0,50),items=[];
  for(const indexRow of page){
   const row=sql.exec('SELECT seq,artifact_id,metadata FROM artifact_catalog_outbox WHERE artifact_id=?',indexRow.artifact_id).toArray()[0];
   require(row,'CATALOG_UNCOMMITTED_INDEX');
   const m=authoritative(sql,scope,row);require(matches(indexRow,m),'CATALOG_INDEX_CONFLICT');items.push(m);
  }
  // A derived index may be incomplete (even after a previously delivered row
  // was lost). Do not claim completeness or use it as an authorization source.
  return json({items,pending:pending(sql),next_after:results.length>50?page.at(-1).seq:null,source:'derived_index'});
 }catch(e){return empty(String(e?.message).startsWith('CATALOG_')?409:503);}
}

// Shared read-only authority comparison for the cross-catalog auditor.
export {authoritative as visualizationCatalogAuthority,matches as visualizationCatalogMatches};
