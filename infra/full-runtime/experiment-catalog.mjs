// Shared experiment index, with explicitly admitted family adapters.
import {RUN_ID} from './project-runs.mjs';
import {emptyReconcileBody} from './artifact-catalog.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&RUN_ID.test(x);
const pos=x=>Number.isSafeInteger(x)&&x>0;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const calibrationKinds={calibration_dataset:'datasets',calibration_payoff:'payoffs',calibration_evaluation:'evaluations'};
const families=['sensitivity',...Object.keys(calibrationKinds),'optimization'];
const columns=['project_scope','family','record_id','seq','revision','model_sha256','sha256','bytes','metadata'];
const selected=columns.join(',');
const empty=status=>new Response(null,{status});
const json=(x,status=200)=>Response.json(x,{status,headers:{'cache-control':'no-store'}});
function init(sql){
 sql.exec("CREATE TABLE IF NOT EXISTS experiment_catalog_outbox (seq INTEGER PRIMARY KEY, family TEXT NOT NULL, record_id TEXT NOT NULL, metadata TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','delivered')), last_error TEXT, UNIQUE(family,record_id))");
}
// Fixed family dispatch only. Never interpolate caller-supplied table names.
function manifest(sql,family,id){
 if(family==='sensitivity')return sql.exec('SELECT s.revision,s.model_sha256,s.body,b.sha256,b.bytes FROM sensitivity_reports s JOIN sensitivity_blob_refs b ON s.analysis_id=b.analysis_id WHERE s.analysis_id=?',id).toArray()[0];
 if(Object.hasOwn(calibrationKinds,family))return sql.exec('SELECT c.revision,c.model_sha256,c.body,b.sha256,b.bytes FROM calibration_records c JOIN calibration_blob_refs b ON c.kind=b.kind AND c.record_id=b.record_id WHERE c.kind=? AND c.record_id=?',calibrationKinds[family],id).toArray()[0];
 if(family==='optimization')return sql.exec('SELECT o.revision,o.model_sha256,o.body,b.sha256,b.bytes FROM optimization_reports o JOIN optimization_blob_refs b ON o.optimization_id=b.optimization_id WHERE o.optimization_id=?',id).toArray()[0];
 throw Error('EXPERIMENT_CATALOG_FAMILY');
}
function checkManifest(sql,m){
 const row=manifest(sql,m.family,m.record_id);
 require(row&&row.body===''&&row.revision===m.revision&&row.model_sha256===m.model_sha256&&row.sha256===m.ref.sha256&&row.bytes===m.ref.bytes,'EXPERIMENT_CATALOG_MANIFEST_MISMATCH');
}
export function enqueueSensitivityCatalog(sql,scope,report,ref){
 const m={project_scope:scope,family:'sensitivity',record_id:report.analysis_id,kind:report.kind,revision:report.base.revision,model_sha256:report.base.model_sha256,ref:{sha256:ref.sha256,bytes:ref.bytes},summary:{parameter:report.plan.variables[0].variableName,scenarios:report.runs.length,outputs:report.outputs,samples_per_scenario:report.runs[0].series.time.length,simulator:report.simulator}};
 enqueue(sql,m);
}
export function enqueueCalibrationCatalog(sql,scope,record,ref){
 let family,summary;
 if(record.kind==='calibration_dataset_record_v1'){
  family='calibration_dataset';
  const {data,source_sha256}=record.dataset;
  summary={source_kind:data.source.kind,source_sha256,variables:Object.keys(data.observations),samples:data.time.length,time_units:data.timeUnits};
 }else if(record.kind==='calibration_payoff_record_v1'){
  family='calibration_payoff';
  summary={dataset_id:record.dataset_id,dataset_record_sha256:record.dataset_record_sha256,method:record.payoff.definition.method,elements:record.payoff.definition.elements};
 }else if(record.kind==='calibration_evaluation_record_v1'){
  family='calibration_evaluation';
  summary={dataset_id:record.dataset_id,dataset_record_sha256:record.dataset_record_sha256,payoff_id:record.payoff_id,payoff_record_sha256:record.payoff_record_sha256,analysis_id:record.analysis_id,report_sha256:record.report_sha256,candidates:record.evaluation.evaluations.length,best_evaluated:record.evaluation.best_evaluated};
 }else throw Error('EXPERIMENT_CATALOG_FAMILY');
 enqueue(sql,{project_scope:scope,family,record_id:record.record_id,kind:record.kind,revision:record.base.revision,model_sha256:record.base.model_sha256,ref:{sha256:ref.sha256,bytes:ref.bytes},summary});
}
export function enqueueOptimizationCatalog(sql,scope,report,ref){
 const summary={dataset_id:report.dataset_id,dataset_record_sha256:report.dataset_record_sha256,payoff_id:report.payoff_id,payoff_record_sha256:report.payoff_record_sha256,parameter:report.plan.parameters[0].variableName,bounds:[report.plan.parameters[0].min,report.plan.parameters[0].max],tolerance:report.plan.tolerance,budget:report.plan.numSims,outputs:report.outputs,simulator:report.simulator,optimizer:report.optimizer,evaluations:report.search.evaluations,termination:report.search.termination,final_interval:report.search.final_interval,best_evaluated:report.search.best_evaluated,limitation:report.limitation};
 enqueue(sql,{project_scope:scope,family:'optimization',record_id:report.optimization_id,kind:report.kind,revision:report.base.revision,model_sha256:report.base.model_sha256,ref:{sha256:ref.sha256,bytes:ref.bytes},summary});
}
function enqueue(sql,m){
 init(sql);
 checkManifest(sql,m);
 const body=JSON.stringify(m);
 const old=sql.exec('SELECT metadata FROM experiment_catalog_outbox WHERE family=? AND record_id=?',m.family,m.record_id).toArray()[0];
 if(old){require(old.metadata===body,'EXPERIMENT_CATALOG_MANIFEST_CONFLICT');return;}
 sql.exec("INSERT INTO experiment_catalog_outbox(family,record_id,metadata,state) VALUES (?,?,?,'pending')",m.family,m.record_id,body);
}
function authoritative(sql,scope,row){
 const m=JSON.parse(row.metadata);
 require(hash(scope)&&m.project_scope===scope&&families.includes(m.family)&&m.family===row.family&&uuid(m.record_id)&&m.record_id===row.record_id&&pos(row.seq)&&pos(m.revision)&&hash(m.model_sha256)&&hash(m.ref?.sha256)&&pos(m.ref?.bytes),'EXPERIMENT_CATALOG_IDENTITY');
 checkManifest(sql,m);
 return {...m,seq:row.seq};
}
function values(m){return [m.project_scope,m.family,m.record_id,m.seq,m.revision,m.model_sha256,m.ref.sha256,m.ref.bytes,JSON.stringify(m)];}
function matches(row,m){return row&&same(columns.map(k=>row[k]),values(m));}
async function deliver(db,m){
 await db.prepare('INSERT INTO experiment_catalog ('+selected+') VALUES ('+columns.map(()=>'?').join(',')+') ON CONFLICT DO NOTHING').bind(...values(m)).run();
 const row=await db.prepare('SELECT '+selected+' FROM experiment_catalog WHERE project_scope=? AND family=? AND record_id=?').bind(m.project_scope,m.family,m.record_id).first();
 require(matches(row,m),'EXPERIMENT_CATALOG_INDEX_CONFLICT');
}
function pending(sql){return sql.exec("SELECT COUNT(*) AS n FROM experiment_catalog_outbox WHERE state='pending'").toArray()[0].n;}
export async function projectExperimentCatalog(request,storage,{scope,db,enabled}){
 if(!enabled)return empty(404);
 if(!db?.prepare)return empty(503);
 const url=new URL(request.url),reconcile=url.pathname.endsWith('/reconcile'),after=url.searchParams.get('after')??'0';
 if(!/^\d{1,16}$/.test(after)||!Number.isSafeInteger(Number(after)))return empty(400);
 const allowed=reconcile?['after']:['after','family','record_id','revision','model_sha256'];
 if([...url.searchParams.keys()].some(k=>!allowed.includes(k)||url.searchParams.getAll(k).length!==1))return empty(400);
 const {sql}=storage;init(sql);
 if(reconcile){
  if(request.method!=='POST')return empty(405);
  if(!await emptyReconcileBody(request))return empty(400);
  const rows=sql.exec('SELECT seq,family,record_id,metadata FROM experiment_catalog_outbox WHERE seq>? ORDER BY seq LIMIT 21',Number(after)).toArray(),page=rows.slice(0,20),results=[];
  for(const row of page){
   let error=null;
   try{await deliver(db,authoritative(sql,scope,row));}
   catch(e){error=['EXPERIMENT_CATALOG_IDENTITY','EXPERIMENT_CATALOG_MANIFEST_MISMATCH','EXPERIMENT_CATALOG_INDEX_CONFLICT','EXPERIMENT_CATALOG_FAMILY'].includes(e?.message)?e.message:'EXPERIMENT_CATALOG_INDEX_UNAVAILABLE';}
   storage.transactionSync(()=>sql.exec('UPDATE experiment_catalog_outbox SET state=?,last_error=? WHERE family=? AND record_id=? AND metadata=?',error?'pending':'delivered',error,row.family,row.record_id,row.metadata));
   results.push({family:row.family,record_id:row.record_id,status:error?'pending':'delivered',...(error?{error}:{})});
  }
  return json({results,pending:pending(sql),next_after:rows.length>20?page.at(-1).seq:null},results.some(x=>x.status==='pending')?503:200);
 }
 if(request.method!=='GET')return empty(405);
 const family=url.searchParams.get('family'),id=url.searchParams.get('record_id'),rev=url.searchParams.get('revision'),model=url.searchParams.get('model_sha256');
 if(family!==null&&!families.includes(family)||id!==null&&!uuid(id)||rev!==null&&(!/^[1-9]\d{0,15}$/.test(rev)||!pos(Number(rev)))||model!==null&&!hash(model))return empty(400);
 const clauses=['project_scope=?','seq>?'],args=[scope,Number(after)];
 for(const [column,value] of [['family',family],['record_id',id],['revision',rev===null?null:Number(rev)],['model_sha256',model]])if(value!==null){clauses.push(column+'=?');args.push(value);}
 try{
  const {results}=await db.prepare('SELECT '+selected+' FROM experiment_catalog WHERE '+clauses.join(' AND ')+' ORDER BY seq LIMIT 51').bind(...args).all(),page=results.slice(0,50),items=[];
  for(const item of page){
   const row=sql.exec('SELECT seq,family,record_id,metadata FROM experiment_catalog_outbox WHERE family=? AND record_id=?',item.family,item.record_id).toArray()[0];
   require(row,'EXPERIMENT_CATALOG_UNCOMMITTED_INDEX');
   const m=authoritative(sql,scope,row);require(matches(item,m),'EXPERIMENT_CATALOG_INDEX_CONFLICT');items.push(m);
  }
  return json({items,pending:pending(sql),next_after:results.length>50?page.at(-1).seq:null,source:'derived_index'});
 }catch(e){return empty(String(e?.message).startsWith('EXPERIMENT_CATALOG_')?409:503);}
}

export {authoritative as experimentCatalogAuthority,matches as experimentCatalogMatches};
