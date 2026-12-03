import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {digest} from './provider-wire.mjs';
import {saveSensitivity,loadSensitivity} from './sensitivity-client.mjs';
const root='/project/sensitivity';
const list=async request=>(await (await request(root)).json()).items;
const put=body=>({method:'PUT',body});
async function get(request,id,r2){
 const response=await request(root+'/'+id);assert.equal(response.status,200);
 assert.equal(response.headers.get('x-buffalo-artifact-storage'),r2?'r2':'sqlite');
 const body=await response.text();assert.equal(response.headers.get('x-buffalo-record-sha256'),await digest(body));return body;
}
export async function exerciseSensitivityR2(request,other,grid,dynamic){
 const original=await list(request),saved=[];
 assert.deepEqual(original.map(x=>x.analysis_id),[grid.analysis_id,dynamic.report.analysis_id]);
 for(const item of original){
  const id=item.analysis_id,body=await get(request,id,false),path=root+'/'+id;
  assert.equal((await request(path,put(body))).status,204);
  assert.equal(await get(request,id,true),body);
  assert.equal((await request(path,put(body))).status,204);
  const invalid=JSON.parse(body);invalid.runs[0].series.time[1]=invalid.runs[0].series.time[0];
  assert.equal((await request(path,put(JSON.stringify(invalid)))).status,422);
  const changed=JSON.parse(body);changed.runs[0].series[changed.outputs[0]][1]+=1;
  assert.equal((await request(path,put(JSON.stringify(changed)))).status,409);
  assert.equal((await other(path)).status,404);assert.equal((await other(path,put(body))).status,404);
  saved.push({id,body});
 }
 assert.deepEqual(await list(request),original);
 const {base,plan,outputs}=grid;
 const fresh=await saveSensitivity(request,base.model,{revision:base.revision,model_sha256:base.model_sha256},plan,outputs,{r2:true});
 assert.deepEqual(fresh.runs.map(r=>r.series),grid.runs.map(r=>r.series));
 const id=fresh.analysis_id,body=await get(request,id,true);assert.deepEqual(JSON.parse(body),fresh);
 saved.push({id,body});
 assert.deepEqual((await list(request)).map(x=>x.analysis_id),saved.map(x=>x.id));
 assert.equal((await request(root+'/'+id,put(' '.repeat(4*1024*1024+1)))).status,413);
 // Evaluate again from the migrated sensitivity body, using a real saved
 // dataset and payoff and the original server-side evaluation contract.
 const pays=await (await request('/project/calibration/payoffs')).json();
 const payId=pays.items[0].record_id;
 const payResponse=await request('/project/calibration/payoffs/'+payId);assert.equal(payResponse.status,200);
 const payBody=await payResponse.text();
 const reportBody=saved[1].body;
 const evaluationId=randomUUID();
 const evaluationPath='/project/calibration/evaluations/'+evaluationId;
 const cmd={analysis_id:saved[1].id,report_sha256:await digest(reportBody),payoff_id:payId,payoff_record_sha256:await digest(payBody)};
 const evaluated=await request(evaluationPath,put(JSON.stringify(cmd)));assert.equal(evaluated.status,201,await evaluated.text());
 const evaluation=await (await request(evaluationPath)).json();
 assert.equal(evaluation.evaluation.best_evaluated.score,0);
 const probe=await (await request('/fixture/sensitivity-r2-probe')).json();assert.equal(probe.refs,3);assert.equal(probe.inline_bytes,0);
 return {saved,items:await list(request),evaluation,evaluationPath,probe};
}
export async function reopenSensitivityR2(request,other,state){
 assert.deepEqual(await list(request),state.items);
 for(const {id,body} of state.saved){
  assert.equal(await get(request,id,true),body);
  assert.deepEqual(await loadSensitivity(request,id),JSON.parse(body));
  assert.equal((await other(root+'/'+id)).status,404);
 }
 assert.deepEqual(await (await request(state.evaluationPath)).json(),state.evaluation);
 assert.deepEqual(await (await request('/fixture/sensitivity-r2-probe')).json(),state.probe);
 console.log('BUFFALO_B1_SENSITIVITY_R2_REOPENED '+JSON.stringify({reports:state.saved.map(x=>({analysis_id:x.id,bytes:Buffer.byteLength(x.body)})),scenarios:state.saved.reduce((n,x)=>n+JSON.parse(x.body).runs.length,0),inline_bytes:0,calibration_from_r2:true,commercial_calls:0}));
}
