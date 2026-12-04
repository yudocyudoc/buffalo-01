import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {saveVisualization,loadVisualization} from './visualization-client.mjs';
import {digest} from './provider-wire.mjs';
import {openModelLab} from './model-lab-client.mjs';

export async function exerciseSingleRunPersistence(request,other,receipt){
 const {series,...source}=receipt.source,identity=(await openModelLab(request)).identity();
 const records=receipt.records.map(({type,frame:f,svg_sha256})=>({type,frame:{sessionId:f.sessionId,visualizationId:f.visualizationId,title:f.title,timestamp:f.timestamp,format:f.format,data:f.data},svg_sha256}));
 const record={kind:'single_run_templates_svg_v1',artifact_id:randomUUID(),conversation_id:receipt.journal_id,turn_id:receipt.turn_id,source,records};
 const saved=await saveVisualization(request,record),path='/project/visualizations/'+record.artifact_id;
 assert.deepEqual(saved.record,record);assert.equal(saved.vertices,1203);assert.equal(saved.markers,401);
 const put=(r,target=path,caller=request)=>caller(target,{method:'PUT',body:JSON.stringify(r)});
 assert.equal((await put(record)).status,204);
 assert.equal((await other(path)).status,404);assert.equal((await put(record,path,other)).status,404);
 assert.deepEqual(await (await other('/project/visualizations')).json(),{items:[],next_after:null});
 assert.equal((await request(path,{method:'DELETE'})).status,405);
 const mutate=async(fn,expected)=>{const bad=structuredClone(record);await fn(bad);assert.equal((await put(bad)).status,expected);};
 await mutate(r=>{r.source.run_sha256='0'.repeat(64);},409);
 await mutate(r=>{r.source.run_id=randomUUID();},404);
 await mutate(r=>{r.source.variables.reverse();},409);
 await mutate(r=>{r.records.pop();},422);
 await mutate(r=>{r.records.reverse();},422);
 await mutate(r=>{r.records[1].frame.visualizationId=r.records[0].frame.visualizationId;},422);
 await mutate(r=>{for(const item of r.records)item.frame.sessionId='sess_'+'0'.repeat(32);},409);
 await mutate(r=>{r.turn_id=randomUUID();},404);
 await mutate(r=>{r.records[0].svg_sha256='0'.repeat(64);},422);
 await mutate(r=>{r.records[1].frame.title='Not the correct phase axes';},422);
 // Valid hashes cannot authorize false geometry. Alter one temporal vertex.
 await mutate(async r=>{
  let changed=false;const item=r.records[0];
  item.frame.data=item.frame.data.replace(/<path\b[^>]*>/g,p=>{
   if(changed||!p.includes('stroke: #1f77b4;')||[...p.matchAll(/[ML]\s*-?\d/g)].length<401)return p;
   changed=true;return p.replace(/(L\s*-?\d+(?:\.\d+)?\s+)(-?\d+(?:\.\d+)?)/,(_,prefix,y)=>prefix+String(Number(y)+1));
  });
  assert(changed);item.svg_sha256=await digest(item.frame.data);
 },422);
 // Alter one phase scatter marker without changing its connecting path.
 await mutate(async r=>{
  const item=r.records[1];let changed=false;
  item.frame.data=item.frame.data.replace(/(<g id="PathCollection_1">)([\s\S]*?)(<g id="[^"]+">)/,(_,start,body,end)=>{
   const next=body.replace(/(<use\b[^>]*?\bx=")(-?\d+(?:\.\d+)?)(")/,(_,a,x,b)=>{changed=true;return a+String(Number(x)+1)+b;});
   return start+next+end;
  });
  assert(changed);item.svg_sha256=await digest(item.frame.data);
 },422);
 await mutate(async r=>{const x=r.records[1];x.frame.data=x.frame.data.replace('</svg>','<script>1</script></svg>');x.svg_sha256=await digest(x.frame.data);},422);
 const duplicate=structuredClone(record);duplicate.artifact_id=randomUUID();assert.equal((await put(duplicate,'/project/visualizations/'+duplicate.artifact_id)).status,409);
 await mutate(r=>{r.records[1].frame.timestamp=new Date(Date.parse(r.records[1].frame.timestamp)+1000).toISOString();},409);
 assert.equal((await request(path,{method:'PUT',body:' '.repeat(512*1024+1)})).status,413);
 assert.deepEqual(await loadVisualization(request,record.artifact_id),saved);
 assert.deepEqual((await openModelLab(request)).identity(),identity);
 return {saved,identity};
}
export async function reopenSingleRunPersistence(request,other,{saved,identity},comparison){
 const {record:r}=saved,old=comparison.saved.record;
 assert.deepEqual(await loadVisualization(request,r.artifact_id),saved);
 assert.deepEqual(await loadVisualization(request,old.artifact_id),comparison.saved);
 assert.deepEqual(await (await request('/project/visualizations')).json(),{items:[old,r].map((x,i)=>({seq:i+1,artifact_id:x.artifact_id,conversation_id:x.conversation_id,turn_id:x.turn_id})),next_after:null});
 assert.equal((await other('/project/visualizations/'+r.artifact_id)).status,404);
 assert.deepEqual((await openModelLab(request)).identity(),identity);
 console.log('BUFFALO_B1_SINGLE_RUN_VISUALIZATIONS_REOPENED '+JSON.stringify({artifact_id:r.artifact_id,record_sha256:saved.sha256,run_id:r.source.run_id,svg_sha256:r.records.map(x=>x.svg_sha256),vertices:saved.vertices,markers:saved.markers,legacy_comparison_reopened:true,commercial_calls:0}));
}
