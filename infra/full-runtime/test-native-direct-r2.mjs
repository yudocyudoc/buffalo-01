import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {digest} from './provider-wire.mjs';
import {openNativeLtmRun} from './native-ltm-client.mjs';
import {loadVisualization} from './visualization-client.mjs';
const root=id=>'/project/runs/'+id;
const paths=id=>[root(id),root(id)+'/ltm',root(id)+'/feedback'];
const put=identity=>({method:'PUT',body:JSON.stringify(identity)});
const probe=async(request,id)=>{const r=await request('/fixture/native-admission/'+id);assert.equal(r.status,200);return r.json();};
async function readBundle(request,id){
 const bodies=[];
 for(const path of paths(id)){
  const r=await request(path);assert.equal(r.status,200);assert.equal(r.headers.get('x-buffalo-artifact-storage'),'r2');bodies.push(await r.text());
 }
 const run=JSON.parse(bodies[0]),evidence=JSON.parse(bodies[1]),feedback=JSON.parse(bodies[2]);
 assert.equal(evidence.run_sha256,await digest(bodies[0]));assert.equal(feedback.run_sha256,evidence.run_sha256);
 assert.equal(feedback.source.evidence_sha256,await digest(bodies[1]));
 assert.equal(run.series.time.length,401);
 const selected=await openNativeLtmRun(request,id);
 assert.equal(selected.assessment.dominance.status,'supported_by_partition_scores');
 return bodies;
}
export async function exerciseNativeDirectR2(request,other,labState){
 const before=await (await request('/project/runs')).json(),identity=labState.revised;
 const normal=randomUUID(),lost=randomUUID(),partial=randomUUID();
 const initial=await request(root(normal)+'/ltm',put(identity));
 assert.equal(initial.status,201,initial.status===201?'direct native R2 admission':(await initial.text()).slice(0,1200));
 const normalBodies=await readBundle(request,normal);
 assert.equal((await request(root(normal)+'/ltm',put(identity))).status,204);
 assert.equal((await probe(request,normal)).total_solver_calls,1);
 assert.equal((await request('/fixture/native-admission/'+lost+'?fault=lost_ack',put(identity))).status,503);
 assert.equal((await request('/fixture/native-admission/'+partial+'?fault=partial',put(identity))).status,503);
 const attempts={};
 for(const id of [lost,partial]){
  for(const p of paths(id))assert.equal((await request(p)).status,404);
  attempts[id]=await probe(request,id);
  assert.equal(attempts[id].attempt.state,'prepared');assert.equal(attempts[id].solver_calls,1);assert.equal(attempts[id].total_solver_calls,3);
  const client=JSON.parse(normalBodies[0]);client.simulator.source='client';
  assert.equal((await request(root(id),put(client))).status,409);
  assert.equal((await other(root(id)+'/ltm',put(identity))).status,404);
 }
 const after=await (await request('/project/runs')).json();
 assert.deepEqual(after.runs.slice(0,-1),before.runs);
 assert.equal(after.runs.at(-1).run_id,normal);
 return {before,identity,normal,lost,partial,normalBodies,attempts};
}
export async function reopenNativeDirectR2(request,other,s,visualizations){
 assert.deepEqual(await readBundle(request,s.normal),s.normalBodies);
 assert.deepEqual(await probe(request,s.lost),s.attempts[s.lost]);
 assert.deepEqual(await probe(request,s.partial),s.attempts[s.partial]);
 // Real committed objects with lost final ack become an admitted run, with
 // no second solver call. Incomplete objects are not published or rerun.
 assert.equal((await request(root(s.lost)+'/ltm',put(s.identity))).status,201);
 const recovered=await readBundle(request,s.lost);
 assert.deepEqual(JSON.parse(recovered[0]),JSON.parse(s.normalBodies[0]));
 const committed=await probe(request,s.lost);assert.equal(committed.attempt.state,'committed');assert.equal(committed.solver_calls,1);assert.equal(committed.total_solver_calls,3);
 assert.equal((await request(root(s.lost)+'/ltm',put(s.identity))).status,204);
 assert.equal((await request(root(s.partial)+'/ltm',put(s.identity))).status,503);
 assert.deepEqual(await probe(request,s.partial),s.attempts[s.partial]);
 for(const p of paths(s.partial))assert.equal((await request(p)).status,404);
 for(const id of [s.normal,s.lost])for(const p of paths(id))assert.equal((await other(p)).status,404);
 const list=await (await request('/project/runs')).json();
 assert.deepEqual(list.runs.slice(0,-2),s.before.runs);
 assert.deepEqual(list.runs.slice(-2).map(x=>x.run_id),[s.normal,s.lost]);
 const info=await (await request('/fixture/native-r2-probe')).json();assert.equal(info.manifests,4);assert.equal(info.inline_parts,0);
 for(const item of visualizations.items)assert.deepEqual(await loadVisualization(request,item.record.artifact_id),item);
 assert.equal((await probe(request,s.normal)).total_solver_calls,3);
 console.log('BUFFALO_B1_NATIVE_DIRECT_R2_RECONCILED '+JSON.stringify({direct:s.normal,recovered:s.lost,unpublished:s.partial,recovered_solver_calls:1,partial_solver_calls:1,total_solver_calls:3,inline_parts:0,commercial_calls:0}));
 return recovered;
}
