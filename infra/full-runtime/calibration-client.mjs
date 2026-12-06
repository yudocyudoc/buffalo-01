// Trusted host intake and verified reads. Never expose raw observation entry
// to an inference tool; dynamic tools will select existing host-supplied IDs.
import {RUN_ID} from './project-runs.mjs';
import {digest} from './provider-wire.mjs';
const kinds=['datasets','payoffs','evaluations'];
const require=(ok,code)=>{if(!ok)throw Error(code);};
const path=(kind,id)=>{
 require(kinds.includes(kind)&&typeof id==='string'&&RUN_ID.test(id),'CALIBRATION_RECORD_ID');
 return '/project/calibration/'+kind+'/'+id;
};
export async function readCalibrationRecord(request,kind,id){
 const r=await request(path(kind,id));
 require(r.status===200,'CALIBRATION_READ_'+r.status);
 const body=await r.text(),sha256=await digest(body),record=JSON.parse(body);
 const expected={datasets:'calibration_dataset_record_v1',payoffs:'calibration_payoff_record_v1',evaluations:'calibration_evaluation_record_v1'};
 require(r.headers.get('x-buffalo-record-sha256')===sha256&&record.record_id===id&&record.kind===expected[kind],'CALIBRATION_RECORD_IDENTITY');
 return {record,sha256};
}
export async function saveCalibrationRecord(request,kind,command,id=crypto.randomUUID()){
 const r=await request(path(kind,id),{method:'PUT',body:JSON.stringify(command)});
 require(r.status===201||r.status===204,'CALIBRATION_WRITE_'+r.status+'_'+id);
 return readCalibrationRecord(request,kind,id);
}
