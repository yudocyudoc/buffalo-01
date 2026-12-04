import assert from 'node:assert/strict';
import {loadVisualization} from './visualization-client.mjs';
export async function migrateVisualizationArtifacts(request,other,items){
 const before=await (await request('/project/visualizations')).json();
 for(const item of items){
  const {record,sha256}=item,path='/project/visualizations/'+record.artifact_id;
  const old=await request(path);assert.equal(old.status,200);assert.equal(old.headers.get('x-buffalo-artifact-storage'),'sqlite');
  const body=await old.text();
  // Exact replay is an explicit, idempotent migration, preserving original bytes
  // and sequence. No new inference, no regeneration, no automatic deletion.
  assert.equal((await request(path,{method:'PUT',body})).status,204);
  const migrated=await request(path);assert.equal(migrated.status,200);assert.equal(migrated.headers.get('x-buffalo-artifact-storage'),'r2');
  assert.equal(migrated.headers.get('x-buffalo-record-sha256'),sha256);assert.equal(await migrated.text(),body);
  assert.equal((await request(path,{method:'PUT',body})).status,204);
  assert.deepEqual(await loadVisualization(request,record.artifact_id),item);
  assert.equal((await other(path)).status,404);
  assert.equal((await request(path,{method:'PUT',body:body+' '})).status,409);
 }
 assert.deepEqual(await (await request('/project/visualizations')).json(),before);
 const probe=await request('/fixture/artifact-probe',{method:'POST'});assert.equal(probe.status,200);
 const info=await probe.json();
 assert.equal(info.refs.length,items.length);
 assert(info.refs.every(x=>x.inline_bytes===0&&x.sha256.length===64&&x.bytes>0));
 assert(info.large_bytes>2*1024*1024);
 assert(info.objects>=items.length+1);
 assert.equal((await other('/fixture/artifact-probe')).status,404);
 return {before,info,items};
}
export async function reopenR2Visualizations(request,other,state){
 assert.deepEqual(await (await request('/project/visualizations')).json(),state.before);
 for(const item of state.items){
  const id=item.record.artifact_id,path='/project/visualizations/'+id;
  const response=await request(path);assert.equal(response.headers.get('x-buffalo-artifact-storage'),'r2');
  assert.equal(response.headers.get('x-buffalo-record-sha256'),item.sha256);await response.body.cancel();
  assert.deepEqual(await loadVisualization(request,id),item);
  assert.equal((await other(path)).status,404);
 }
 const response=await request('/fixture/artifact-probe');assert.equal(response.status,200);
 const info=await response.json();assert.deepEqual(info,state.info);
 console.log('BUFFALO_B1_R2_VISUALIZATIONS_REOPENED '+JSON.stringify({artifacts:state.items.map(x=>({artifact_id:x.record.artifact_id,sha256:x.sha256})),inline_bytes:0,large_blob_bytes:info.large_bytes,r2_objects:info.objects,commercial_calls:0}));
}
