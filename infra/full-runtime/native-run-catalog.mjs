// Typed native-run projection in the existing private artifact catalog DB.
// No R2 bodies in D1, no solver call, no publication of prepared attempts.
import {RUN_ID} from './project-runs.mjs';
import {initNativeCatalogOutbox} from './native-ltm-storage.mjs';
import {emptyReconcileBody} from './artifact-catalog.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&RUN_ID.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const kinds=['run','ltm','feedback'];
const columns=['project_scope','run_id','seq','revision','model_sha256','run_sha256','run_bytes','ltm_sha256','ltm_bytes','feedback_sha256','feedback_bytes','metadata'];
const selected=columns.join(',');
const empty=status=>new Response(null,{status});
const json=(x,status=200)=>Response.json(x,{status,headers:{'cache-control':'no-store'}});
function canonicalRefs(refs){
 require(refs&&Object.keys(refs).length===3,'NATIVE_CATALOG_MANIFEST_MISMATCH');
 return Object.fromEntries(kinds.map(k=>{
  const r=refs[k];require(r&&Object.keys(r).length===2&&hash(r.sha256)&&positive(r.bytes),'NATIVE_CATALOG_MANIFEST_MISMATCH');
  return [k,{sha256:r.sha256,bytes:r.bytes}];
 }));
}
export function nativeCatalogMetadata(sql,scope,row){
 require(hash(scope)&&uuid(row.run_id)&&positive(row.seq),'NATIVE_CATALOG_IDENTITY');
 const parent=sql.exec('SELECT seq,revision,model_sha256,body FROM simulation_runs WHERE run_id=?',row.run_id).toArray()[0];
 require(parent&&parent.body===''&&parent.seq===row.seq&&positive(parent.revision)&&hash(parent.model_sha256),'NATIVE_CATALOG_MANIFEST_MISMATCH');
 const feedback=sql.exec("SELECT body FROM run_artifacts WHERE run_id=? AND artifact_id='feedback'",row.run_id).toArray()[0];
 require(feedback&&feedback.body==='','NATIVE_CATALOG_MANIFEST_MISMATCH');
 const manifest=sql.exec('SELECT refs FROM native_ltm_blob_manifests WHERE run_id=?',row.run_id).toArray()[0];
 const refs=canonicalRefs(manifest?JSON.parse(manifest.refs):null);
 return {project_scope:scope,run_id:row.run_id,seq:row.seq,kind:'native_run_bundle_v1',revision:parent.revision,model_sha256:parent.model_sha256,refs};
}
function values(m){
 return [m.project_scope,m.run_id,m.seq,m.revision,m.model_sha256,...kinds.flatMap(k=>[m.refs[k].sha256,m.refs[k].bytes]),JSON.stringify(m)];
}
function matches(row,m){return row&&same(columns.map(k=>row[k]),values(m));}
async function deliver(db,m){
 await db.prepare('INSERT INTO native_run_catalog ('+selected+') VALUES ('+columns.map(()=>'?').join(',')+') ON CONFLICT DO NOTHING').bind(...values(m)).run();
 const found=await db.prepare('SELECT '+selected+' FROM native_run_catalog WHERE project_scope=? AND run_id=?').bind(m.project_scope,m.run_id).first();
 require(matches(found,m),'NATIVE_CATALOG_INDEX_CONFLICT');
}
function pending(sql){return sql.exec("SELECT COUNT(*) AS n FROM native_catalog_outbox WHERE state='pending'").toArray()[0].n;}
export async function projectNativeCatalog(request,storage,{scope,db,enabled}){
 if(!enabled)return empty(404);
 if(!db?.prepare)return empty(503);
 const url=new URL(request.url),reconcile=url.pathname.endsWith('/reconcile');
 const after=url.searchParams.get('after')??'0';
 if(!/^\d{1,16}$/.test(after)||!Number.isSafeInteger(Number(after)))return empty(400);
 const allowed=reconcile?['after']:['after','run_id','revision','model_sha256'];
 if([...url.searchParams.keys()].some(k=>!allowed.includes(k)||url.searchParams.getAll(k).length!==1))return empty(400);
 const {sql}=storage;initNativeCatalogOutbox(sql);
 if(reconcile){
  if(request.method!=='POST')return empty(405);
  if(!await emptyReconcileBody(request))return empty(400);
  const rows=sql.exec('SELECT seq,run_id FROM native_catalog_outbox WHERE seq>? ORDER BY seq LIMIT 21',Number(after)).toArray();
  const page=rows.slice(0,20),results=[];
  for(const row of page){
   let error=null;
   try{await deliver(db,nativeCatalogMetadata(sql,scope,row));}
   catch(e){error=['NATIVE_CATALOG_IDENTITY','NATIVE_CATALOG_MANIFEST_MISMATCH','NATIVE_CATALOG_INDEX_CONFLICT'].includes(e?.message)?e.message:'NATIVE_CATALOG_INDEX_UNAVAILABLE';}
   storage.transactionSync(()=>sql.exec('UPDATE native_catalog_outbox SET state=?,last_error=? WHERE run_id=?',error?'pending':'delivered',error,row.run_id));
   results.push({run_id:row.run_id,status:error?'pending':'delivered',...(error?{error}:{})});
  }
  return json({results,pending:pending(sql),next_after:rows.length>20?page.at(-1).seq:null},results.some(x=>x.status==='pending')?503:200);
 }
 if(request.method!=='GET')return empty(405);
 const run=url.searchParams.get('run_id'),rev=url.searchParams.get('revision'),model=url.searchParams.get('model_sha256');
 if(run!==null&&!uuid(run)||rev!==null&&(!/^[1-9]\d{0,15}$/.test(rev)||!positive(Number(rev)))||model!==null&&!hash(model))return empty(400);
 const clauses=['project_scope=?','seq>?'],args=[scope,Number(after)];
 if(run!==null){clauses.push('run_id=?');args.push(run);}
 if(rev!==null){clauses.push('revision=?');args.push(Number(rev));}
 if(model!==null){clauses.push('model_sha256=?');args.push(model);}
 try{
  const {results}=await db.prepare('SELECT '+selected+' FROM native_run_catalog WHERE '+clauses.join(' AND ')+' ORDER BY seq LIMIT 51').bind(...args).all();
  const page=results.slice(0,50),items=[];
  for(const item of page){
   const row=sql.exec('SELECT seq,run_id FROM native_catalog_outbox WHERE run_id=?',item.run_id).toArray()[0];
   require(row,'NATIVE_CATALOG_UNCOMMITTED_INDEX');
   const m=nativeCatalogMetadata(sql,scope,row);require(matches(item,m),'NATIVE_CATALOG_INDEX_CONFLICT');items.push(m);
  }
  return json({items,pending:pending(sql),next_after:results.length>50?page.at(-1).seq:null,source:'derived_index'});
 }catch(e){return empty(String(e?.message).startsWith('NATIVE_CATALOG_')?409:503);}
}

export {matches as nativeCatalogMatches};
