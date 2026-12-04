// Compatible client persistence for the bounded sensitivity backend.
import {runSensitivityGrid} from './sensitivity-grid.mjs';
import {validSensitivityReport,SENSITIVITY_R2_PROCESS_MAX} from './project-sensitivity.mjs';
import {RUN_ID} from './project-runs.mjs';
import {digest} from './provider-wire.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
export async function saveSensitivity(request,model,identity,plan,outputs,{r2=false}={}){
 const report=await runSensitivityGrid(model,plan,outputs,{baseIdentity:identity});
 const body=JSON.stringify(report);
 require(new TextEncoder().encode(body).byteLength<=(r2?SENSITIVITY_R2_PROCESS_MAX:512*1024),'SENSITIVITY_REPORT_SIZE_LIMIT');
 const r=await request('/project/sensitivity/'+report.analysis_id,{method:'PUT',body});
 require(r.status===201,'SENSITIVITY_SAVE_FAILED_'+r.status+'_'+report.analysis_id);
 return report;
}
export async function loadSensitivity(request,id){
 require(typeof id==='string'&&RUN_ID.test(id),'SENSITIVITY_INVALID_ID');
 const response=await request('/project/sensitivity/'+id);
 require(response.status===200,'SENSITIVITY_UNAVAILABLE_'+response.status);
 const body=await response.text(),declared=response.headers.get('x-buffalo-record-sha256');
 if(declared!==null)require(declared===await digest(body),'SENSITIVITY_RECORD_HASH_MISMATCH');
 const report=JSON.parse(body);
 require(report.analysis_id===id&&await validSensitivityReport(report),'SENSITIVITY_INVALID_REPORT');
 const parent=await request('/project/model/revisions/'+report.base.revision);
 require(parent.status===200,'SENSITIVITY_PARENT_UNAVAILABLE');
 const text=await parent.text();
 require(parent.headers.get('etag')==='"'+report.base.revision+'"'&&parent.headers.get('x-buffalo-model-sha256')===report.base.model_sha256&&await digest(text)===report.base.model_sha256&&text===JSON.stringify(report.base.model),'SENSITIVITY_PARENT_MISMATCH');
 return report;
}
