// Private project-scoped completed sensitivity reports. This validates
// identity, scenario construction and shape, NOT client-reported numerical truth.
import {modelRevision,readProjectBody} from './project.mjs';
import {RUN_ID} from './project-runs.mjs';
import {digest} from './provider-wire.mjs';
import {prepareGrid} from './sensitivity-grid-contract.mjs';
import {putArtifactText,readArtifactText} from './artifact-blob.mjs';
import {enqueueSensitivityCatalog} from './experiment-catalog.mjs';

const SHA=/^[a-f0-9]{64}$/;
const MAX_BODY=512*1024,PAGE=50;
export const SENSITIVITY_R2_PROCESS_MAX=4*1024*1024;
const blobStatus=e=>e?.message==='ARTIFACT_OBJECT_CORRUPT'?502:503;
const empty=status=>new Response(null,{status});
const json=value=>Response.json(value,{headers:{'cache-control':'no-store'}});
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,names)=>object(x)&&Object.keys(x).length===names.length&&names.every(k=>Object.hasOwn(x,k));
const revision=x=>Number.isSafeInteger(x)&&x>0;
const hash=x=>typeof x==='string'&&SHA.test(x);
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export async function validSensitivityReport(value){
 try{
  if(!keys(value,['status','analysis_id','kind','base','plan','outputs','simulator','execution','runs'])||
   value.status!=='completed'||value.kind!=='deterministic_incremental_grid'||typeof value.analysis_id!=='string'||!RUN_ID.test(value.analysis_id))return false;
  const {base,plan,outputs,simulator,execution,runs}=value;
  if(!keys(base,['model_sha256','revision','model'])||!revision(base.revision)||!hash(base.model_sha256)||
   await digest(JSON.stringify(base.model))!==base.model_sha256)return false;
  const {parameter,values,steps}=prepareGrid(base.model,plan,outputs);
  const spec=base.model.specs;
  if(!keys(simulator,['name','version','source','implementation_sha256'])||simulator.name!=='PySD'||simulator.version!=='3.14.0'||simulator.source!=='client'||!hash(simulator.implementation_sha256)||
   !keys(execution,['integrationMethod','dt'])||execution.integrationMethod!=='Euler'||execution.dt!==spec.dt||
   !Array.isArray(runs)||runs.length!==values.length)return false;
  const ids=new Set();
  for(let i=0;i<runs.length;i++){
   const r=runs[i],v=values[i];
   if(!keys(r,['run_id','parameter_value','model_sha256','model','series'])||typeof r.run_id!=='string'||!RUN_ID.test(r.run_id)||
    ids.has(r.run_id)||r.parameter_value!==v||!hash(r.model_sha256))return false;
   ids.add(r.run_id);
   const expected=structuredClone(base.model);
   expected.variables.find(x=>x.name===parameter).equation=String(v);
   if(!eq(expected,r.model)||await digest(JSON.stringify(r.model))!==r.model_sha256)return false;
   if(!keys(r.series,['time',...outputs]))return false;
   const time=r.series.time;
   if(!Array.isArray(time)||time.length!==steps+1||!time.every((t,j)=>Number.isFinite(t)&&
    Math.abs(t-(spec.startTime+j*spec.dt))<=1e-9*Math.max(1,Math.abs(t))&&(j===0||t>time[j-1])))return false;
   if(!outputs.every(name=>Array.isArray(r.series[name])&&r.series[name].length===time.length&&r.series[name].every(Number.isFinite)))return false;
  }
  return true;
 }catch{return false;}
}
function init(sql){
 sql.exec('CREATE TABLE IF NOT EXISTS sensitivity_reports (seq INTEGER PRIMARY KEY, analysis_id TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL, model_sha256 TEXT NOT NULL, body TEXT NOT NULL)');
}
function initRefs(sql){
 sql.exec('CREATE TABLE IF NOT EXISTS sensitivity_blob_refs (analysis_id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL)');
}
async function readBody(row,blobs){
 if(row.sha256==null){
  if(!row.body)throw Error('ARTIFACT_REF_MISSING');
  return row.body;
 }
 if(row.body!=='')throw Error('ARTIFACT_REF_CONFLICT');
 return readArtifactText(blobs?.bucket,blobs?.scope,{sha256:row.sha256,bytes:row.bytes});
}
export async function projectSensitivity(request,storage,id=null,blobs=null){
 const {sql}=storage;
 if(id===null){
  if(request.method!=='GET')return empty(405);
  const after=new URL(request.url).searchParams.get('after')??'0';
  if(!/^\d{1,16}$/.test(after)||!Number.isSafeInteger(Number(after)))return empty(400);
  init(sql);
  const rows=sql.exec('SELECT seq,analysis_id,revision,model_sha256 FROM sensitivity_reports WHERE seq>? ORDER BY seq LIMIT ?',Number(after),PAGE+1).toArray();
  const items=rows.slice(0,PAGE);
  return json({items,next_after:rows.length>PAGE?items.at(-1).seq:null});
 }
 if(!RUN_ID.test(id))return empty(404);
 if(!['GET','PUT'].includes(request.method))return empty(405);
 init(sql);
 initRefs(sql);
 const find=()=>sql.exec('SELECT s.body,b.sha256,b.bytes FROM sensitivity_reports s LEFT JOIN sensitivity_blob_refs b ON s.analysis_id=b.analysis_id WHERE s.analysis_id=?',id).toArray()[0];
 if(request.method==='GET'){
  const row=find();if(!row)return empty(404);
  let body;try{body=await readBody(row,blobs);}catch(e){return empty(blobStatus(e));}
  return new Response(body,{headers:{'content-type':'application/json','cache-control':'no-store','x-buffalo-record-sha256':await digest(body),'x-buffalo-artifact-storage':row.sha256?'r2':'sqlite'}});
 }
 if(blobs?.enabled&&!blobs.bucket)return empty(503);
 const parsed=await readProjectBody(request,blobs?.enabled?SENSITIVITY_R2_PROCESS_MAX:MAX_BODY);
 if(parsed.error)return empty(parsed.error);
 const {body,value}=parsed;
 if(value?.analysis_id!==id)return empty(409);
 if(!await validSensitivityReport(value))return empty(422);
 const parent=modelRevision(sql,value.base.revision);
 if(!parent)return empty(404);
 if(await digest(parent.body)!==value.base.model_sha256||parent.body!==JSON.stringify(value.base.model))return empty(409);
 // Preserve all scientific/identity validation before immutable conflict.
 const before=find();
 if(before){
  let original;try{original=await readBody(before,blobs);}catch(e){return empty(blobStatus(e));}
  if(original!==body)return empty(409);
  if(before.sha256){
   if(blobs?.enabled)storage.transactionSync(()=>enqueueSensitivityCatalog(sql,blobs.scope,value,{sha256:before.sha256,bytes:before.bytes}));
   return empty(204);
  }
  if(!blobs?.enabled)return empty(204);
 }
 if(!blobs?.enabled)return storage.transactionSync(()=>{
  const old=find();
  if(old)return empty(old.sha256?409:old.body===body?204:409);
  sql.exec('INSERT INTO sensitivity_reports(analysis_id,revision,model_sha256,body) VALUES (?,?,?,?)',id,value.base.revision,value.base.model_sha256,body);
  return empty(201);
 });
 let ref;try{ref=await putArtifactText(blobs.bucket,blobs.scope,body);}catch(e){return empty(blobStatus(e));}
 return storage.transactionSync(()=>{
  const old=find();
  if(old?.sha256){
   if(old.sha256!==ref.sha256||old.bytes!==ref.bytes)return empty(409);
   enqueueSensitivityCatalog(sql,blobs.scope,value,ref);return empty(204);
  }
  if(old&&old.body!==body)return empty(409);
  if(old)sql.exec("UPDATE sensitivity_reports SET body='' WHERE analysis_id=?",id);
  else sql.exec('INSERT INTO sensitivity_reports(analysis_id,revision,model_sha256,body) VALUES (?,?,?,?)',id,value.base.revision,value.base.model_sha256,'');
  sql.exec('INSERT INTO sensitivity_blob_refs(analysis_id,sha256,bytes) VALUES (?,?,?)',id,ref.sha256,ref.bytes);
  enqueueSensitivityCatalog(sql,blobs.scope,value,ref);
  return empty(old?204:201);
 });
}
