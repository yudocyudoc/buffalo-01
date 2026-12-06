// Independent read-only scans in both directions. No DDL, repair, publication,
// or object deletion; no cross-service snapshot/completeness assertion.
import {visualizationCatalogAuthority,visualizationCatalogMatches} from './artifact-catalog.mjs';
import {nativeCatalogMetadata,nativeCatalogMatches} from './native-run-catalog.mjs';
import {experimentCatalogAuthority,experimentCatalogMatches} from './experiment-catalog.mjs';
const PAGE=4;
const configs={
 visualization:{table:'artifact_catalog',outbox:'artifact_catalog_outbox',id:'artifact_id',authority:visualizationCatalogAuthority,matches:visualizationCatalogMatches},
 native:{table:'native_run_catalog',outbox:'native_catalog_outbox',id:'run_id',authority:nativeCatalogMetadata,matches:nativeCatalogMatches},
 experiments:{table:'experiment_catalog',outbox:'experiment_catalog_outbox',id:'record_id',typed:true,authority:experimentCatalogAuthority,matches:experimentCatalogMatches}
};
const manifests={
 visualization:{table:'visualization_blob_refs',id:'artifact_id'},
 native:{table:'native_ltm_blob_manifests',id:'run_id'},
 sensitivity:{table:'sensitivity_blob_refs',id:'analysis_id'},
 calibration_dataset:{table:'calibration_blob_refs',id:'record_id',kind:'datasets'},
 calibration_payoff:{table:'calibration_blob_refs',id:'record_id',kind:'payoffs'},
 calibration_evaluation:{table:'calibration_blob_refs',id:'record_id',kind:'evaluations'},
 optimization:{table:'optimization_blob_refs',id:'optimization_id'}
};
const empty=status=>new Response(null,{status});
const json=x=>Response.json(x,{headers:{'cache-control':'no-store'}});
function exists(sql,name){return sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name=?",name).toArray().length===1;}
function identity(c,row){return {record_id:row[c.id],...(c.typed?{family:row.family}:{})};}
function outbox(sql,c,id){
 if(!exists(sql,c.outbox))return null;
 return sql.exec('SELECT * FROM '+c.outbox+' WHERE '+c.id+'=?'+(c.typed?' AND family=?':''),id.record_id,...(c.typed?[id.family]:[])).toArray()[0]??null;
}
async function indexed(db,c,scope,id){
 return db.prepare('SELECT * FROM '+c.table+' WHERE project_scope=? AND '+c.id+'=?'+(c.typed?' AND family=?':'')).bind(scope,id.record_id,...(c.typed?[id.family]:[])).first();
}
function assess(sql,c,scope,id,row,index){
 const base={...id,outbox_state:row?.state??null,index_present:!!index};
 if(!row)return {...base,status:index?'index_without_outbox':'outbox_missing'};
 let metadata;
 try{metadata=c.authority(sql,scope,row);}
 catch{return {...base,status:'authority_mismatch'};}
 if(!index)return {...base,status:row.state==='pending'?'pending_not_indexed':'delivered_index_missing'};
 if(!c.matches(index,metadata))return {...base,status:'index_conflict'};
 return {...base,status:row.state==='pending'?'pending_index_matches':'consistent'};
}
function cursorPage(rows,key){return {rows:rows.slice(0,PAGE),next_after:rows.length>PAGE?rows[PAGE-1][key]:null};}
async function scanOutbox(sql,db,c,scope,after){
 if(!exists(sql,c.outbox))return {items:[],next_after:null};
 const page=cursorPage(sql.exec('SELECT * FROM '+c.outbox+' WHERE seq>? ORDER BY seq LIMIT ?',after,PAGE+1).toArray(),'seq'),items=[];
 for(const row of page.rows){
  const id=identity(c,row);
  items.push({seq:row.seq,...assess(sql,c,scope,id,row,await indexed(db,c,scope,id))});
 }
 return {items,next_after:page.next_after};
}
async function scanIndex(sql,db,c,scope,after){
 // Initial scan includes invalid nonpositive seq values; signed cursors allow
 // diagnosing a corrupt index instead of silently filtering it away.
 const {results}=await db.prepare('SELECT * FROM '+c.table+' WHERE project_scope=?'+(after===null?'':' AND seq>?')+' ORDER BY seq LIMIT ?').bind(scope,...(after===null?[]:[after]),PAGE+1).all();
 const page=cursorPage(results,'seq'),items=[];
 for(const index of page.rows){
  const id=identity(c,index);
  items.push({seq:index.seq,...assess(sql,c,scope,id,outbox(sql,c,id),index)});
 }
 return {items,next_after:page.next_after};
}
async function scanManifests(sql,db,c,scope,family,after){
 const m=manifests[family];
 if(!exists(sql,m.table))return {items:[],next_after:null};
 const page=cursorPage(sql.exec('SELECT rowid AS cursor,'+m.id+' AS record_id FROM '+m.table+' WHERE rowid>?'+(m.kind?' AND kind=?':'')+' ORDER BY rowid LIMIT ?',after,...(m.kind?[m.kind]:[]),PAGE+1).toArray(),'cursor'),items=[];
 for(const manifest of page.rows){
  const id={record_id:manifest.record_id,...(c.typed?{family}:{})};
  const row=outbox(sql,c,id),index=await indexed(db,c,scope,id);
  // Distinguish missing enqueue even if an unsupported D1 row also exists.
  const result=assess(sql,c,scope,id,row,index);
  items.push({cursor:manifest.cursor,...result,...(!row?{status:'outbox_missing'}:{})});
 }
 return {items,next_after:page.next_after};
}
export async function projectCatalogAudit(request,storage,{scope,db,enabled}){
 if(!enabled)return empty(404);
 if(request.method!=='GET')return empty(405);
 if(!db?.prepare)return empty(503);
 const url=new URL(request.url),catalog=url.searchParams.get('catalog'),direction=url.searchParams.get('direction'),family=url.searchParams.get('family'),raw=url.searchParams.get('after');
 if(!Object.hasOwn(configs,catalog)||!['outbox','index','manifest'].includes(direction))return empty(400);
 const typedManifest=catalog==='experiments'&&direction==='manifest';
 const allowed=typedManifest?['catalog','direction','family','after']:['catalog','direction','after'];
 if([...url.searchParams.keys()].some(k=>!allowed.includes(k)||url.searchParams.getAll(k).length!==1))return empty(400);
 if(typedManifest&&(!Object.hasOwn(manifests,family)||['visualization','native'].includes(family)))return empty(400);
 if(raw!==null&&(!/^-?\d{1,16}$/.test(raw)||!Number.isSafeInteger(Number(raw))||direction!=='index'&&Number(raw)<0))return empty(400);
 const after=raw===null?null:Number(raw),c=configs[catalog],sql=storage.sql;
 try{
  const result=direction==='outbox'?await scanOutbox(sql,db,c,scope,after??0):
   direction==='index'?await scanIndex(sql,db,c,scope,after):
   await scanManifests(sql,db,c,scope,typedManifest?family:catalog,after??0);
  return json({catalog,direction,...(typedManifest?{family}:{}),scope,...result,read_only:true,snapshot:false,coverage:'manifest_outbox_and_index_metadata_only'});
 }catch{return empty(503);}
}
