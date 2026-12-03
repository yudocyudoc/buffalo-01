// Immutable completed optimization reports with deterministic server replay.
import {modelRevision,readProjectBody} from './project.mjs';
import {projectCalibration} from './project-calibration.mjs';
import {replayOptimization} from './optimization-replay.mjs';
import {RUN_ID} from './project-runs.mjs';
import {digest} from './provider-wire.mjs';
const MAX=1024*1024,PAGE=50;
const empty=status=>new Response(null,{status});
const json=x=>Response.json(x,{headers:{'cache-control':'no-store'}});
const id=x=>typeof x==='string'&&RUN_ID.test(x);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const init=sql=>sql.exec('CREATE TABLE IF NOT EXISTS optimization_reports (seq INTEGER PRIMARY KEY, optimization_id TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL, model_sha256 TEXT NOT NULL, body TEXT NOT NULL)');
async function source(storage,kind,id,blobs){
 const r=await projectCalibration(new Request('https://internal/project/calibration/'+kind+'/'+id),storage,kind,id,blobs);
 if(r.status!==200)return {error:r.status};
 const body=await r.text();
 return {record:JSON.parse(body),sha256:await digest(body)};
}
export async function projectOptimization(request,storage,reportId=null,blobs=null){
 const {sql}=storage;
 if(reportId===null){
  if(request.method!=='GET')return empty(405);
  const after=new URL(request.url).searchParams.get('after')??'0';
  if(!/^\d{1,16}$/.test(after)||!Number.isSafeInteger(Number(after)))return empty(400);
  init(sql);
  const rows=sql.exec('SELECT seq,optimization_id,revision,model_sha256 FROM optimization_reports WHERE seq>? ORDER BY seq LIMIT ?',Number(after),PAGE+1).toArray();
  const items=rows.slice(0,PAGE);return json({items,next_after:rows.length>PAGE?items.at(-1).seq:null});
 }
 if(!id(reportId))return empty(404);
 if(!['GET','PUT'].includes(request.method))return empty(405);
 init(sql);
 const find=()=>sql.exec('SELECT body FROM optimization_reports WHERE optimization_id=?',reportId).toArray()[0];
 if(request.method==='GET'){
  const row=find();return row?new Response(row.body,{headers:{'content-type':'application/json','cache-control':'no-store','x-buffalo-record-sha256':await digest(row.body)}}):empty(404);
 }
 const parsed=await readProjectBody(request,MAX);
 if(parsed.error)return empty(parsed.error);
 const {body,value}=parsed;
 if(value?.optimization_id!==reportId)return empty(409);
 const base=value.base;
 if(!Number.isSafeInteger(base?.revision)||base.revision<=0||!hash(base.model_sha256)||!id(value.dataset_id)||!id(value.payoff_id)||!hash(value.dataset_record_sha256)||!hash(value.payoff_record_sha256))return empty(422);
 const parent=modelRevision(sql,base.revision);
 if(!parent)return empty(404);
 if(await digest(parent.body)!==base.model_sha256||parent.body!==JSON.stringify(base.model))return empty(409);
 const dataset=await source(storage,'datasets',value.dataset_id,blobs);if(dataset.error)return empty(dataset.error);
 const payoff=await source(storage,'payoffs',value.payoff_id,blobs);if(payoff.error)return empty(payoff.error);
 if(dataset.sha256!==value.dataset_record_sha256||payoff.sha256!==value.payoff_record_sha256)return empty(409);
 const identity={revision:base.revision,model_sha256:base.model_sha256};
 if(JSON.stringify(dataset.record.base)!==JSON.stringify(identity)||JSON.stringify(payoff.record.base)!==JSON.stringify(identity))return empty(409);
 try{await replayOptimization(value,JSON.parse(parent.body),identity,{dataset,payoff});}
 catch(e){
  if(/^(OPTIMIZATION_|PAYOFF_|CALIBRATION_|GRID_)/.test(String(e?.message)))return empty(422);
  throw e;
 }
 return storage.transactionSync(()=>{
  const old=find();if(old)return empty(old.body===body?204:409);
  sql.exec('INSERT INTO optimization_reports(optimization_id,revision,model_sha256,body) VALUES (?,?,?,?)',reportId,base.revision,base.model_sha256,body);
  return empty(201);
 });
}
