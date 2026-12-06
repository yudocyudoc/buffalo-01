import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {digest} from './provider-wire.mjs';
import {openNativeLtmRun} from './native-ltm-client.mjs';
import {acquireComparison} from './template-comparison.mjs';
import {loadVisualization} from './visualization-client.mjs';
const root=id=>'/project/runs/'+id;
const paths=id=>[root(id),root(id)+'/ltm',root(id)+'/feedback'];
async function readBundle(request,id,expectR2){
 const result=[];
 for(const p of paths(id)){
  const r=await request(p);assert.equal(r.status,200,p);
  assert.equal(r.headers.get('x-buffalo-artifact-storage'),expectR2?'r2':null);
  result.push(await r.text());
 }
 return result;
}
export async function exerciseNativeRunR2(request,other,state,visualizations){
 const before=await (await request('/project/runs')).json(),saved=[];
 for(const id of state.runIds){
  const bodies=await readBundle(request,id,false),path=root(id)+'/storage';
  const post=(caller=request,body)=>caller(path,{method:'POST',...(body===undefined?{}:{body})});
  assert.equal((await post(other)).status,404);
  assert.equal((await post(request,'{}')).status,400);
  assert.equal((await request(path)).status,405);
  assert.equal((await post()).status,204);
  assert.deepEqual(await readBundle(request,id,true),bodies);
  assert.equal((await post()).status,204);
  const run=JSON.parse(bodies[0]),identity={revision:run.revision,model_sha256:run.model_sha256};
  assert.equal((await request(root(id)+'/ltm',{method:'PUT',body:JSON.stringify(identity)})).status,204);
  for(const p of paths(id))assert.equal((await other(p)).status,404);
  assert.equal((await request(root(id),{method:'PUT',body:bodies[0]})).status,422);
  const selected=await openNativeLtmRun(request,id);
  assert.deepEqual(selected.run,run);
  assert.equal(selected.feedback.source.evidence_sha256,await digest(bodies[1]));
  saved.push({id,bodies});
 }
 assert.equal((await request(root(randomUUID())+'/storage',{method:'POST'})).status,404);
 assert.deepEqual(await (await request('/project/runs')).json(),before);
 for(const item of visualizations.items)assert.deepEqual(await loadVisualization(request,item.record.artifact_id),item);
 const info=await (await request('/fixture/native-r2-probe')).json();
 assert.equal(info.manifests,2);assert.equal(info.inline_parts,0);
 return {before,saved,info};
}
export async function reopenNativeRunR2(request,other,state,visualizations){
 assert.deepEqual(await (await request('/project/runs')).json(),state.before);
 for(const {id,bodies} of state.saved){
  assert.deepEqual(await readBundle(request,id,true),bodies);
  const selected=await openNativeLtmRun(request,id);
  assert.equal(selected.assessment.dominance.status,'supported_by_partition_scores');
  for(const p of paths(id))assert.equal((await other(p)).status,404);
 }
 const comparison=await acquireComparison(request,state.saved.map(x=>x.id),'Our Weapons');assert.equal(comparison.rows.length,2);
 for(const item of visualizations.items)assert.deepEqual(await loadVisualization(request,item.record.artifact_id),item);
 assert.deepEqual(await (await request('/fixture/native-r2-probe')).json(),state.info);
 console.log('BUFFALO_B1_NATIVE_RUN_R2_REOPENED '+JSON.stringify({runs:state.saved.map(x=>x.id),bodies:state.saved.length*3,inline_parts:state.info.inline_parts,legacy_visualizations_reopened:true,commercial_calls:0}));
}
