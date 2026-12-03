import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {digest} from './provider-wire.mjs';
import {readCalibrationRecord} from './calibration-client.mjs';
import {loadOptimization} from './optimization-client.mjs';
const root='/project/calibration/',kinds=['datasets','payoffs','evaluations'];
const put=value=>({method:'PUT',body:JSON.stringify(value)});
const list=async(request,kind)=>(await (await request(root+kind)).json()).items;
async function bodyOf(request,kind,id,r2){
 const res=await request(root+kind+'/'+id);assert.equal(res.status,200);assert.equal(res.headers.get('x-buffalo-artifact-storage'),r2?'r2':'sqlite',kind+'/'+id+' storage lane');
 const body=await res.text();assert.equal(res.headers.get('x-buffalo-record-sha256'),await digest(body));return body;
}
function command(kind,r){
 if(kind==='datasets')return {...r.base,raw:r.raw};
 if(kind==='payoffs')return {dataset_id:r.dataset_id,dataset_record_sha256:r.dataset_record_sha256,definition:r.payoff.definition};
 return {analysis_id:r.analysis_id,report_sha256:r.report_sha256,payoff_id:r.payoff_id,payoff_record_sha256:r.payoff_record_sha256};
}
export async function exerciseCalibrationR2(request,other,optimization,priorEvaluation){
 const saved=[],before={};
 // The preceding sensitivity R2 rehearsal creates exactly one evaluation
 // while R2 is enabled. Everything else must still be in the legacy lane.
 const existingId=priorEvaluation.record_id;
 assert.equal(priorEvaluation.kind,'calibration_evaluation_record_v1');
 const initialProbe=await (await request('/fixture/calibration-r2-probe')).json();
 assert.equal(initialProbe.refs,1);
 assert(initialProbe.inline_bytes>0);
 let migrated=0,alreadyR2=0;
 // Dependency order is deliberate: payoff and evaluation admission read
 // earlier migrated R2 records, not duplicate caller-supplied parents.
 for(const kind of kinds){
  before[kind]=await list(request,kind);assert(before[kind].length>0);
  for(const item of before[kind]){
   const id=item.record_id,path=root+kind+'/'+id;
   const preexistingR2=kind==='evaluations'&&id===existingId;
   const body=await bodyOf(request,kind,id,preexistingR2),record=JSON.parse(body),cmd=command(kind,record);
   if(preexistingR2){assert.deepEqual(record,priorEvaluation);alreadyR2++;}
   else migrated++;
   assert.equal((await request(path,put(cmd))).status,204);
   assert.equal(await bodyOf(request,kind,id,true),body);
   assert.equal((await request(path,put(cmd))).status,204);
   assert.equal((await other(path)).status,404);
   // Dataset intake is a creation command, not a reference to another
   // project's saved dataset. Another project may share a model revision.
   // Test missing local model for dataset intake, missing local source for
   // payoff/evaluation; test independent same-ID creation separately below.
   const foreign=kind==='datasets'?{...cmd,revision:999}:cmd;
   assert.equal((await other(path,put(foreign))).status,404);
   assert.equal((await other(path)).status,404);
   assert.equal((await request(path,put({...cmd,unauthorized:true}))).status,422);
   assert.equal((await request(path,{method:'DELETE'})).status,405);
   saved.push({kind,id,body});
  }
  assert.deepEqual(await list(request,kind),before[kind]);
 }
 assert.equal(alreadyR2,1);
 assert(migrated>=kinds.length);
 assert.equal(migrated+alreadyR2,saved.length);
 const migratedProbe=await (await request('/fixture/calibration-r2-probe')).json();
 assert.equal(migratedProbe.refs,migrated+alreadyR2);
 assert.equal(migratedProbe.inline_bytes,0);
 // Direct creation in each family using the same historic scientific control.
 const source=saved.find(x=>x.kind==='evaluations'),e=JSON.parse(source.body);
 const d=JSON.parse(saved.find(x=>x.kind==='datasets'&&x.id===e.dataset_id).body);
 const p=JSON.parse(saved.find(x=>x.kind==='payoffs'&&x.id===e.payoff_id).body);
 let datasetId,payoffId,datasetHash,payoffHash;
 for(const kind of kinds){
  const id=randomUUID();
  const cmd=kind==='datasets'?command(kind,d):kind==='payoffs'?{...command(kind,p),dataset_id:datasetId,dataset_record_sha256:datasetHash}:{...command(kind,e),payoff_id:payoffId,payoff_record_sha256:payoffHash};
  const path=root+kind+'/'+id;
  assert.equal((await request(path,put(cmd))).status,201);
  const body=await bodyOf(request,kind,id,true),record=JSON.parse(body);
  if(kind==='datasets'){datasetId=id;datasetHash=await digest(body);assert.deepEqual(record.dataset,d.dataset);}
  if(kind==='payoffs'){payoffId=id;payoffHash=await digest(body);assert.deepEqual(record.payoff,p.payoff);}
  if(kind==='evaluations')assert.deepEqual(record.evaluation,e.evaluation);
  assert.equal((await request(path,put(cmd))).status,204);
  saved.push({kind,id,body});
 }
 const dataset=JSON.parse(saved.find(x=>x.id===datasetId).body);
 assert.equal((await request(root+'datasets/'+datasetId,put({...command('datasets',dataset),raw:dataset.raw+'\n'}))).status,409);
 assert.equal((await request(root+'payoffs/'+randomUUID(),put({dataset_id:datasetId,dataset_record_sha256:'0'.repeat(64),definition:p.payoff.definition}))).status,409);
 // Existing optimization uses saved calibration records. Its replay checks
 // objective and search trace without invoking PySD.
 const optPath='/project/optimization/'+optimization.report.optimization_id;
 assert.equal((await request(optPath,put(optimization.report))).status,204);
 assert.deepEqual(await loadOptimization(request,optimization.report.optimization_id),optimization);
 const items=Object.fromEntries(await Promise.all(kinds.map(async k=>[k,await list(request,k)])));
 for(const k of kinds)assert.deepEqual(items[k].slice(0,-1),before[k]);
 // The model lab intentionally creates the same revision 1 in both projects.
 // A legitimate dataset command using that local model must not be denied
 // just because another project already owns the same UUID.
 const shared=saved.find(x=>x.kind==='datasets'&&JSON.parse(x.body).base.revision===1);
 assert(shared,'MISSING_SHARED_REVISION_CONTROL');
 const localParent=await other('/project/model/revisions/1');assert.equal(localParent.status,200);
 const original=JSON.parse(shared.body),sharedPath=root+'datasets/'+shared.id;
 assert.equal(localParent.headers.get('x-buffalo-model-sha256'),original.base.model_sha256);
 assert.equal((await other(sharedPath)).status,404);
 const ownCommand={...command('datasets',original),raw:original.raw+'\n'};
 assert.equal((await other(sharedPath,put(ownCommand))).status,201);
 const independentBody=await bodyOf(other,'datasets',shared.id,true);
 assert.notEqual(independentBody,shared.body);
 const independent=JSON.parse(independentBody);
 assert.equal(independent.record_id,shared.id);assert.equal(independent.raw,ownCommand.raw);
 assert.equal(independent.dataset.source_sha256,await digest(ownCommand.raw));
 assert.equal(await bodyOf(request,'datasets',shared.id,true),shared.body);
 assert.equal((await other(sharedPath,put(ownCommand))).status,204);
 assert.equal((await other(sharedPath,put(command('datasets',original)))).status,409);
 const otherDataset={id:shared.id,body:independentBody};
 const probe=await (await request('/fixture/calibration-r2-probe')).json();
 assert.equal(probe.refs,saved.length);assert.equal(probe.inline_bytes,0);
 assert.equal(saved.length,migrated+alreadyR2+3);
 return {saved,items,probe,optimization,otherDataset,migrated,alreadyR2};
}
export async function reopenCalibrationR2(request,other,state){
 for(const k of kinds)assert.deepEqual(await list(request,k),state.items[k]);
 for(const {kind,id,body} of state.saved){
  assert.equal(await bodyOf(request,kind,id,true),body);
  assert.deepEqual(await readCalibrationRecord(request,kind,id),{record:JSON.parse(body),sha256:await digest(body)});
  if(kind==='datasets'&&id===state.otherDataset.id)assert.equal(await bodyOf(other,kind,id,true),state.otherDataset.body);
  else assert.equal((await other(root+kind+'/'+id)).status,404);
 }
 assert.deepEqual(await loadOptimization(request,state.optimization.report.optimization_id),state.optimization);
 assert.equal((await request('/project/optimization/'+state.optimization.report.optimization_id,put(state.optimization.report))).status,204);
 assert.deepEqual(await (await request('/fixture/calibration-r2-probe')).json(),state.probe);
 console.log('BUFFALO_B1_CALIBRATION_R2_REOPENED '+JSON.stringify({records:state.saved.map(x=>({kind:x.kind,record_id:x.id,bytes:Buffer.byteLength(x.body)})),migrated:state.migrated,already_r2:state.alreadyR2,new_direct:3,inline_bytes:0,optimization_replay_from_r2:true,independent_same_id_dataset:true,commercial_calls:0}));
}
