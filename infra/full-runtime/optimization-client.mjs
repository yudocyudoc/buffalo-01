import {digest} from './provider-wire.mjs';
import {RUN_ID} from './project-runs.mjs';
import {readCalibrationRecord} from './calibration-client.mjs';
import {replayOptimization} from './optimization-replay.mjs';
import {OPTIMIZATION_R2_PROCESS_MAX} from './project-optimization.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const path=id=>{require(typeof id==='string'&&RUN_ID.test(id),'OPTIMIZATION_ID');return '/project/optimization/'+id;};
export async function loadOptimization(request,id){
 const r=await request(path(id));require(r.status===200,'OPTIMIZATION_READ_'+r.status);
 const body=await r.text(),sha256=await digest(body),report=JSON.parse(body);
 require(r.headers.get('x-buffalo-record-sha256')===sha256&&report.optimization_id===id,'OPTIMIZATION_RECORD_IDENTITY');
 const identity={revision:report.base.revision,model_sha256:report.base.model_sha256};
 const parent=await request('/project/model/revisions/'+identity.revision);
 require(parent.status===200,'OPTIMIZATION_PARENT_UNAVAILABLE');
 const modelBody=await parent.text();
 require(await digest(modelBody)===identity.model_sha256&&parent.headers.get('x-buffalo-model-sha256')===identity.model_sha256&&parent.headers.get('etag')==='"'+identity.revision+'"','OPTIMIZATION_PARENT_IDENTITY');
 const dataset=await readCalibrationRecord(request,'datasets',report.dataset_id),payoff=await readCalibrationRecord(request,'payoffs',report.payoff_id);
 await replayOptimization(report,JSON.parse(modelBody),identity,{dataset,payoff});
 return {report,sha256};
}
export async function saveOptimization(request,report,{r2=false}={}){
 const body=JSON.stringify(report);
 require(new TextEncoder().encode(body).byteLength<=(r2?OPTIMIZATION_R2_PROCESS_MAX:1024*1024),'OPTIMIZATION_RECORD_LIMIT');
 const r=await request(path(report.optimization_id),{method:'PUT',body});
 require(r.status===201||r.status===204,'OPTIMIZATION_WRITE_'+r.status+'_'+report.optimization_id);
 const item=await loadOptimization(request,report.optimization_id);
 require(item.sha256===await digest(body),'OPTIMIZATION_WRITE_IDENTITY');
 return item;
}
