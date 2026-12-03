// Private project-scoped immutable calibration records. Evaluation scores
// are recomputed here from stored inputs, never accepted as client assertions.
// This does not authenticate observations or certify the simulator's physics.
import {modelRevision,readProjectBody} from './project.mjs';
import {RUN_ID} from './project-runs.mjs';
import {digest} from './provider-wire.mjs';
import {projectSensitivity} from './project-sensitivity.mjs';
import {loadCalibrationObservations,createCalibrationPayoff,evaluateCalibrationGrid} from './calibration-payoff.mjs';
const KINDS=['datasets','payoffs','evaluations'];
const SHA=/^[a-f0-9]{64}$/;
const MAX_INPUT=512*1024,MAX_RECORD=1024*1024,PAGE=50;
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,names)=>obj(x)&&Object.keys(x).length===names.length&&names.every(k=>Object.hasOwn(x,k));
const id=x=>typeof x==='string'&&RUN_ID.test(x);
const hash=x=>typeof x==='string'&&SHA.test(x);
const rev=x=>Number.isSafeInteger(x)&&x>0;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const empty=status=>new Response(null,{status});
const json=value=>Response.json(value,{headers:{'cache-control':'no-store'}});
const init=sql=>sql.exec('CREATE TABLE IF NOT EXISTS calibration_records (seq INTEGER PRIMARY KEY, kind TEXT NOT NULL, record_id TEXT NOT NULL, revision INTEGER NOT NULL, model_sha256 TEXT NOT NULL, body TEXT NOT NULL, UNIQUE(kind,record_id))');
const read=(sql,kind,recordId)=>sql.exec('SELECT body FROM calibration_records WHERE kind=? AND record_id=?',kind,recordId).toArray()[0];
export async function projectCalibration(request,storage,kind,recordId=null,blobs=null){
 if(!KINDS.includes(kind))return empty(404);
 const {sql}=storage;
 if(recordId===null){
  if(request.method!=='GET')return empty(405);
  const after=new URL(request.url).searchParams.get('after')??'0';
  if(!/^\d{1,16}$/.test(after)||!Number.isSafeInteger(Number(after)))return empty(400);
  init(sql);
  const rows=sql.exec('SELECT seq,record_id,revision,model_sha256 FROM calibration_records WHERE kind=? AND seq>? ORDER BY seq LIMIT ?',kind,Number(after),PAGE+1).toArray();
  const items=rows.slice(0,PAGE);
  return json({items,next_after:rows.length>PAGE?items.at(-1).seq:null});
 }
 if(!id(recordId))return empty(404);
 if(!['GET','PUT'].includes(request.method))return empty(405);
 init(sql);
 const find=()=>read(sql,kind,recordId);
 if(request.method==='GET'){
  const row=find();
  return row?new Response(row.body,{headers:{'content-type':'application/json','cache-control':'no-store','x-buffalo-record-sha256':await digest(row.body)}}):empty(404);
 }
 const parsed=await readProjectBody(request,MAX_INPUT);
 if(parsed.error)return empty(parsed.error);
 const {value}=parsed;
 // Commands, not user-provided result envelopes. Every derived field is built here.
 let record;
 try{
  if(kind==='datasets'){
   if(!keys(value,['revision','model_sha256','raw'])||!rev(value.revision)||!hash(value.model_sha256)||typeof value.raw!=='string')return empty(422);
   const parent=modelRevision(sql,value.revision);
   if(!parent)return empty(404);
   if(await digest(parent.body)!==value.model_sha256)return empty(409);
   const dataset=await loadCalibrationObservations(value.raw,JSON.parse(parent.body),{revision:value.revision,model_sha256:value.model_sha256});
   record={record_id:recordId,kind:'calibration_dataset_record_v1',base:dataset.base,raw:value.raw,dataset};
  }else if(kind==='payoffs'){
   if(!keys(value,['dataset_id','dataset_record_sha256','definition'])||!id(value.dataset_id)||!hash(value.dataset_record_sha256))return empty(422);
   const parent=read(sql,'datasets',value.dataset_id);
   if(!parent)return empty(404);
   if(await digest(parent.body)!==value.dataset_record_sha256)return empty(409);
   const {dataset}=JSON.parse(parent.body);
   const payoff=createCalibrationPayoff(dataset,value.definition);
   record={record_id:recordId,kind:'calibration_payoff_record_v1',base:dataset.base,dataset_id:value.dataset_id,dataset_record_sha256:value.dataset_record_sha256,payoff};
  }else{
   if(!keys(value,['analysis_id','report_sha256','payoff_id','payoff_record_sha256'])||
    !id(value.analysis_id)||!hash(value.report_sha256)||!id(value.payoff_id)||!hash(value.payoff_record_sha256))return empty(422);
   const pay=read(sql,'payoffs',value.payoff_id);
   if(!pay)return empty(404);
   if(await digest(pay.body)!==value.payoff_record_sha256)return empty(409);
   const payoffRecord=JSON.parse(pay.body);
   const dat=read(sql,'datasets',payoffRecord.dataset_id);
   if(!dat)return empty(404);
   if(await digest(dat.body)!==payoffRecord.dataset_record_sha256)return empty(409);
   const datasetRecord=JSON.parse(dat.body);
   // The existing project sensitivity store is the sole simulation source.
   const response=await projectSensitivity(new Request('https://internal/project/sensitivity/'+value.analysis_id),storage,value.analysis_id,blobs);
   if(response.status!==200)return empty(response.status);
   const body=await response.text(),report=JSON.parse(body);
   if(await digest(body)!==value.report_sha256)return empty(409);
   const base={revision:report.base.revision,model_sha256:report.base.model_sha256};
   if(!same(base,payoffRecord.base)||!same(base,datasetRecord.base))return empty(409);
   const evaluation=await evaluateCalibrationGrid(report,datasetRecord.raw,payoffRecord.payoff.definition);
   if(!same(evaluation.dataset,datasetRecord.dataset)||!same(evaluation.payoff,payoffRecord.payoff))return empty(409);
   record={record_id:recordId,kind:'calibration_evaluation_record_v1',base,
    analysis_id:value.analysis_id,report_sha256:value.report_sha256,payoff_id:value.payoff_id,payoff_record_sha256:value.payoff_record_sha256,
    dataset_id:payoffRecord.dataset_id,dataset_record_sha256:payoffRecord.dataset_record_sha256,evaluation};
  }
 }catch(error){
  // Known validation failures are client errors. Unexpected runtime faults
  // must not be mislabeled as rejected scientific inputs.
  if(/^(CALIBRATION_|PAYOFF_)/.test(String(error?.message)))return empty(422);
  throw error;
 }
 const body=JSON.stringify(record);
 if(new TextEncoder().encode(body).byteLength>MAX_RECORD)return empty(413);
 return storage.transactionSync(()=>{
  const old=find();
  if(old)return empty(old.body===body?204:409);
  sql.exec('INSERT INTO calibration_records(kind,record_id,revision,model_sha256,body) VALUES (?,?,?,?,?)',kind,recordId,record.base.revision,record.base.model_sha256,body);
  return empty(201);
 });
}
