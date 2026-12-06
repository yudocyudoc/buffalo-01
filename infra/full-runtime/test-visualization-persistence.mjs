import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {saveVisualization,loadVisualization} from './visualization-client.mjs';
import {digest} from './provider-wire.mjs';
import {openModelLab} from './model-lab-client.mjs';
export async function exerciseVisualizationPersistence(request,other,receipt){
 const {source,frame}=receipt,identity=(await openModelLab(request)).identity();
 const record={kind:'template_comparison_svg_v1',artifact_id:randomUUID(),conversation_id:receipt.journal_id,turn_id:receipt.turn_id,variable:source.variable,
  runs:source.rows,series_sha256:source.series_sha256,frame:{sessionId:frame.sessionId,visualizationId:frame.visualizationId,title:frame.title,timestamp:frame.timestamp,format:frame.format,data:frame.data},svg_sha256:receipt.svg_sha256};
 const saved=await saveVisualization(request,record),path='/project/visualizations/'+record.artifact_id;
 assert.deepEqual(saved.record,record);assert.equal(saved.vertices,802);
 const put=(r,target=path,caller=request)=>caller(target,{method:'PUT',body:JSON.stringify(r)});
 assert.equal((await put(record)).status,204);
 assert.equal((await other(path)).status,404);assert.equal((await put(record,path,other)).status,404);
 assert.deepEqual(await (await other('/project/visualizations')).json(),{items:[],next_after:null});
 assert.equal((await request(path,{method:'DELETE'})).status,405);
 const conflict=structuredClone(record);conflict.frame.timestamp=new Date(Date.parse(record.frame.timestamp)+1000).toISOString();
 assert.equal((await put(conflict)).status,409);
 const duplicate=structuredClone(record);duplicate.artifact_id=randomUUID();assert.equal((await put(duplicate,'/project/visualizations/'+duplicate.artifact_id)).status,409);
 const wrong=structuredClone(record);wrong.runs[0].run_sha256='0'.repeat(64);assert.equal((await put(wrong)).status,409);
 const missing=structuredClone(record);missing.runs[0].run_id=randomUUID();assert.equal((await put(missing)).status,404);
 const badTurn=structuredClone(record);badTurn.turn_id=randomUUID();assert.equal((await put(badTurn)).status,404);
 const badSession=structuredClone(record);badSession.frame.sessionId='sess_'+'0'.repeat(32);assert.equal((await put(badSession)).status,409);
 const badDigest=structuredClone(record);badDigest.svg_sha256='0'.repeat(64);assert.equal((await put(badDigest)).status,422);
 const active=structuredClone(record);active.frame.data=active.frame.data.replace('</svg>','<script>1</script></svg>');active.svg_sha256=await digest(active.frame.data);assert.equal((await put(active)).status,422);
 // Rehash a changed valid polyline: digest verification alone must not pass.
 const corrupt=structuredClone(record);
 let changed=false;
 corrupt.frame.data=corrupt.frame.data.replace(/<path\b[^>]*>/g,p=>{
  if(changed||!/#1f77b4\b/.test(p)||[...p.matchAll(/[ML]\s*-?\d/g)].length<401)return p;
  changed=true;return p.replace(/(L\s*-?\d+(?:\.\d+)?\s+)(-?\d+(?:\.\d+)?)/,(_,prefix,y)=>prefix+String(Number(y)+1));
 });
 assert(changed);corrupt.svg_sha256=await digest(corrupt.frame.data);assert.equal((await put(corrupt)).status,422);
 assert.equal((await request(path,{method:'PUT',body:' '.repeat(512*1024+1)})).status,413);
 assert.deepEqual(await loadVisualization(request,record.artifact_id),saved);
 assert.deepEqual((await openModelLab(request)).identity(),identity);
 return {saved,identity};
}
export async function reopenVisualizationPersistence(request,other,{saved,identity}){
 const {record}=saved;
 assert.deepEqual(await loadVisualization(request,record.artifact_id),saved);
 assert.deepEqual(await (await request('/project/visualizations')).json(),{items:[{seq:1,artifact_id:record.artifact_id,conversation_id:record.conversation_id,turn_id:record.turn_id}],next_after:null});
 assert.equal((await other('/project/visualizations/'+record.artifact_id)).status,404);
 assert.deepEqual((await openModelLab(request)).identity(),identity);
 console.log('BUFFALO_B1_VISUALIZATION_RECORD_REOPENED '+JSON.stringify({artifact_id:record.artifact_id,record_sha256:saved.sha256,svg_sha256:record.svg_sha256,series_sha256:record.series_sha256,verified_vertices:saved.vertices,commercial_calls:0}));
}
