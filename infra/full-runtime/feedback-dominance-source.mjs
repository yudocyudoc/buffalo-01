// Exact projection from a stored native run into the original SD-AI chart contract.
// Relative contribution is unsigned magnitude within ONE partition, not causal
// validation or absolute system change. Never interpolate, zero-fill or renormalize.
import {digest} from './provider-wire.mjs';
import {openNativeLtmRun} from './native-ltm-client.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const scoreKey='Percent of Model Behavior Explained By Loop';
export const dominanceTitle='Relative loop influence (one partition)';
export function projectDominanceFeedback(content,evidence,time,timeUnits,evidenceHash){
 require(content?.valid===true&&Array.isArray(content.feedbackLoops)&&content.feedbackLoops.length>=2&&content.feedbackLoops.length<=10&&
   Array.isArray(evidence.loops)&&evidence.loops.length===content.feedbackLoops.length,'VIZ_DOMINANCE_LOOPS');
 require(Array.isArray(time)&&time.length>=2&&time.length<=401&&time.every((t,i)=>Number.isFinite(t)&&(i===0||t>time[i-1]))&&
   equal(time,evidence.time)&&typeof timeUnits==='string'&&timeUnits.trim()&&timeUnits.length<=64,'VIZ_DOMINANCE_GRID');
 require(typeof evidenceHash==='string'&&/^[a-f0-9]{64}$/.test(evidenceHash),'VIZ_DOMINANCE_HASH');
 const partition=evidence.loops[0].partition;
 require(partition!==null&&partition!==undefined&&evidence.loops.every(l=>l.partition===partition),'VIZ_DOMINANCE_PARTITION');
 const native=new Map(evidence.loops.map(l=>['P'+l.partition+'/'+l.id.toUpperCase(),l]));
 require(native.size===evidence.loops.length,'VIZ_DOMINANCE_LOOP_ID');
 const ids=content.feedbackLoops.map(l=>l.identifier);
 require(new Set(ids).size===ids.length&&ids.every(id=>typeof id==='string'&&/^[A-Za-z0-9_/-]{1,80}$/.test(id)&&native.has(id)),'VIZ_DOMINANCE_LOOP_ID');
 const sampleIndices=content.scoreTimes?.map(t=>time.indexOf(t));
 require(Array.isArray(sampleIndices)&&sampleIndices.length>0&&sampleIndices.every((i,j)=>i>=0&&(j===0||i>sampleIndices[j-1])),'VIZ_DOMINANCE_SAMPLE_GRID');
 const feedbackLoops=content.feedbackLoops.map(loop=>{
  const l=native.get(loop.identifier),signed=l.signed;
  require(loop.partition===partition&&Array.isArray(signed)&&signed.length===time.length&&signed.every(x=>Number.isFinite(x)&&Math.abs(x)<=1+1e-12),'VIZ_DOMINANCE_INCOMPLETE');
  require(equal(loop.signedRelativeScores,sampleIndices.map(i=>signed[i])),'VIZ_DOMINANCE_SAMPLE_MISMATCH');
  return {...loop,[scoreKey]:time.map((t,i)=>({time:t,value:100*Math.abs(signed[i])}))};
 });
 for(let i=0;i<time.length;i++){
  const total=feedbackLoops.reduce((s,l)=>s+l[scoreKey][i].value,0);
  require(Math.abs(total-100)<1e-7||total===0,'VIZ_DOMINANCE_NORMALIZATION');
 }
 return {...content,feedbackLoops,buffaloVisualization:{kind:'native_full_grid_absolute_percent_v1',partition,timeUnits,evidence_sha256:evidenceHash}};
}
export async function acquireDominanceFeedback(request,runId){
 const selected=await openNativeLtmRun(request,runId);
 require(selected.assessment.dominance.status==='supported_by_partition_scores','VIZ_DOMINANCE_UNSUPPORTED');
 const res=await request('/project/runs/'+runId+'/ltm');
 require(res.status===200,'VIZ_DOMINANCE_UNAVAILABLE');
 const body=await res.text(),hash=await digest(body);
 require(hash===selected.feedback.source.evidence_sha256,'VIZ_DOMINANCE_HASH');
 const evidence=JSON.parse(body),run=selected.run;
 const content=projectDominanceFeedback(selected.feedback.content,evidence,run.series.time,run.settings.timeUnits,hash);
 const names=content.feedbackLoops.map(l=>l.identifier);
 const scores=Object.fromEntries(content.feedbackLoops.map(l=>[l.identifier,l[scoreKey].map(p=>p.value)]));
 return {model:selected.model,identity:{revision:run.revision,model_sha256:run.model_sha256},runId,
  run_sha256:selected.feedback.run_sha256,evidence_sha256:hash,time:run.series.time,names,scores,
  timeUnits:run.settings.timeUnits,partition:content.buffaloVisualization.partition,content};
}
