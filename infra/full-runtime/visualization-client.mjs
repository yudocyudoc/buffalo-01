import {digest} from './provider-wire.mjs';
import {RUN_ID} from './project-runs.mjs';
import {verifyVisualizationRecord} from './visualization-record.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const path=id=>{require(typeof id==='string'&&RUN_ID.test(id),'VIZ_ARTIFACT_ID');return '/project/visualizations/'+id;};
export async function loadVisualization(request,id){
 const response=await request(path(id));require(response.status===200,'VIZ_READ_'+response.status);
 const body=await response.text(),sha256=await digest(body),record=JSON.parse(body);
 require(record.artifact_id===id&&response.headers.get('x-buffalo-record-sha256')===sha256,'VIZ_RECORD_IDENTITY');
 const {vertices,markers}=await verifyVisualizationRecord(request,record);
 return {record,sha256,vertices,...(markers===undefined?{}:{markers})};
}
export async function saveVisualization(request,record){
 const body=JSON.stringify(record);
 const r=await request(path(record.artifact_id),{method:'PUT',body});
 require(r.status===201||r.status===204,'VIZ_WRITE_'+r.status);
 const result=await loadVisualization(request,record.artifact_id);
 require(result.sha256===await digest(body),'VIZ_WRITE_IDENTITY');
 return result;
}
