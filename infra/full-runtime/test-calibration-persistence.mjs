import assert from 'node:assert/strict';
import {digest} from './provider-wire.mjs';
import {saveCalibrationRecord,readCalibrationRecord} from './calibration-client.mjs';
import {loadSensitivity} from './sensitivity-client.mjs';
import {openModelLab} from './model-lab-client.mjs';

export async function exerciseCalibrationPersistence(request,other,{report,raw,definition,evaluated}){
 const identity={revision:report.base.revision,model_sha256:report.base.model_sha256};
 const datasetCommand={...identity,raw};
 const dataset=await saveCalibrationRecord(request,'datasets',datasetCommand);
 assert.equal(dataset.record.dataset.source_sha256,await digest(raw));
 assert.equal(dataset.record.raw,raw);
 const payoffCommand={dataset_id:dataset.record.record_id,dataset_record_sha256:dataset.sha256,definition};
 const payoff=await saveCalibrationRecord(request,'payoffs',payoffCommand);
 const evaluationCommand={analysis_id:report.analysis_id,report_sha256:await digest(JSON.stringify(report)),payoff_id:payoff.record.record_id,payoff_record_sha256:payoff.sha256};
 const result=await saveCalibrationRecord(request,'evaluations',evaluationCommand);
 assert.deepEqual(result.record.evaluation,evaluated);
 const put=(kind,id,command,caller=request)=>caller('/project/calibration/'+kind+'/'+id,{method:'PUT',body:JSON.stringify(command)});
 const triples=[['datasets',dataset,datasetCommand],['payoffs',payoff,payoffCommand],['evaluations',result,evaluationCommand]];
 for(const [kind,item,command] of triples){
  const id=item.record.record_id,path='/project/calibration/'+kind+'/'+id;
  assert.equal((await put(kind,id,command)).status,204);
  assert.equal((await other(path)).status,404);
  assert.equal((await request(path,{method:'DELETE'})).status,405);
  assert.deepEqual(await (await other('/project/calibration/'+kind)).json(),{items:[],next_after:null});
 }
 assert.equal((await put('datasets',dataset.record.record_id,{...datasetCommand,raw:raw+'\n'})).status,409);
 const modified=structuredClone(definition);modified.elements[0].scale*=2;
 assert.equal((await put('payoffs',payoff.record.record_id,{...payoffCommand,definition:modified})).status,409);
 assert.equal((await put('payoffs',crypto.randomUUID(),{...payoffCommand,dataset_record_sha256:'0'.repeat(64)})).status,409);
 assert.equal((await put('payoffs',crypto.randomUUID(),{...payoffCommand,dataset_id:crypto.randomUUID()})).status,404);
 assert.equal((await put('evaluations',crypto.randomUUID(),{...evaluationCommand,report_sha256:'0'.repeat(64)})).status,409);
 assert.equal((await put('evaluations',crypto.randomUUID(),{...evaluationCommand,analysis_id:crypto.randomUUID()})).status,404);
 assert.equal((await put('evaluations',crypto.randomUUID(),{...evaluationCommand,evaluation:evaluated})).status,422);
 assert.equal((await put('evaluations',crypto.randomUUID(),{...evaluationCommand,payoff_record_sha256:'0'.repeat(64)})).status,409);
 assert.equal((await put('evaluations',result.record.record_id,evaluationCommand,other)).status,404);
 assert.equal((await put('datasets',crypto.randomUUID(),{...datasetCommand,revision:999})).status,404);
 assert.equal((await put('datasets',crypto.randomUUID(),{...datasetCommand,model_sha256:'0'.repeat(64)})).status,409);
 // A genuine older model revision is not a compatible evaluation parent.
 const parent=await request('/project/model/revisions/1');assert.equal(parent.status,200);
 const older={revision:1,model_sha256:parent.headers.get('x-buffalo-model-sha256'),raw};
 const ds=await saveCalibrationRecord(request,'datasets',older);
 const pay=await saveCalibrationRecord(request,'payoffs',{dataset_id:ds.record.record_id,dataset_record_sha256:ds.sha256,definition});
 assert.equal((await put('evaluations',crypto.randomUUID(),{...evaluationCommand,payoff_id:pay.record.record_id,payoff_record_sha256:pay.sha256})).status,409);
 assert.deepEqual((await openModelLab(request)).identity(),identity);
 return {triples,identity,report};
}
export async function reopenCalibrationPersistence(request,other,state){
 for(const [kind,item] of state.triples){
  assert.deepEqual(await readCalibrationRecord(request,kind,item.record.record_id),item);
  const list=await (await request('/project/calibration/'+kind)).json();
  assert(list.items.some(x=>x.record_id===item.record.record_id&&x.revision===state.identity.revision&&x.model_sha256===state.identity.model_sha256));
  assert.equal(list.next_after,null);
  assert.equal((await other('/project/calibration/'+kind+'/'+item.record.record_id)).status,404);
 }
 assert.deepEqual(await loadSensitivity(request,state.report.analysis_id),state.report);
 assert.deepEqual((await openModelLab(request)).identity(),state.identity);
 const [dataset,payoff,evaluation]=state.triples.map(t=>t[1]);
 console.log('BUFFALO_B1_CALIBRATION_RECORDS_REOPENED '+JSON.stringify({dataset_id:dataset.record.record_id,payoff_id:payoff.record.record_id,evaluation_id:evaluation.record.record_id,analysis_id:state.report.analysis_id,revision:state.identity.revision,source:dataset.record.dataset.data.source.kind,score:evaluation.record.evaluation.best_evaluated.score,commercial_calls:0}));
}
