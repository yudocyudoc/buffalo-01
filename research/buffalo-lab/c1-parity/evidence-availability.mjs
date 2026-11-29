// G1.3: read-only audit of observed effective wires vs native saved-grid facts.
// No provider, solver, new model run, or annotation of fixture responses.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {PINS,verifyAcceptedCapture,makeLedger} from './semantic-live-plan.mjs';
import {verifyDisabledLedger,PLAN_HASH} from './semantic-dispatch-guard.mjs';
import {cycleKey} from './intervention-reference.mjs';
const here=dirname(fileURLToPath(import.meta.url));
const sha=x=>createHash('sha256').update(x).digest('hex'),hash=x=>sha(JSON.stringify(x));
const norm=x=>x.toLowerCase().replace(/\s+/g,'_');
const near=(x,y)=>Math.abs(x-y)<=1e-10*Math.max(1,Math.abs(x),Math.abs(y));
const indices=(n,cap)=>Array.from({length:Math.min(n,cap)},(_,i)=>n===1?0:Math.round(i*(n-1)/(Math.min(n,cap)-1)));
function extreme(values,time){
 const min=Math.min(...values),max=Math.max(...values);
 return {min:{value:min,times:time.filter((_,i)=>values[i]===min)},max:{value:max,times:time.filter((_,i)=>values[i]===max)}};
}
export function compareSample(values,time,positions){
 assert.equal(values.length,time.length);assert(positions.length>0&&new Set(positions).size===positions.length);
 const full=extreme(values,time),sample=extreme(positions.map(i=>values[i]),positions.map(i=>time[i]));
 const result={full,sample,coverage:positions.length===time.length?'FULL_SAVED_GRID':'SAMPLED_ONLY'};
 for(const k of ['min','max']){
  const f=full[k],s=sample[k];
  result[k+'_value_preserved_exact']=f.value===s.value;
  result[k+'_value_preserved_tolerance']=near(f.value,s.value);
  result[k+'_all_tied_times_preserved']=JSON.stringify(f.times)===JSON.stringify(s.times);
  result[k+'_absolute_error']=Math.abs(f.value-s.value);
 }
 return result;
}
const loopKey=f=>cycleKey(f.links.map(x=>x.from));
const groups=loops=>{
 const by=new Map();
 for(const l of loops){const id=l.partition??l.identifier;const rows=by.get(id)??[];rows.push(loopKey(l));by.set(id,rows);}
 return [...by.values()].map(x=>JSON.stringify(x.sort())).sort();
};
function setsFor(feedback,time,keys){
 const ids=new Map(feedback.feedbackLoops.map(l=>[l.identifier,loopKey(l)]));
 return time.map(t=>feedback.dominantLoopsByPeriod.filter(p=>p.startTime<=t&&t<=p.endTime&&p.dominantLoops.some(id=>keys.includes(ids.get(id)))).flatMap(p=>p.dominantLoops.map(id=>ids.get(id))).sort());
}
function surface(wire,c,label,status){
 const text=wire.messages.map(m=>typeof m.content==='string'?m.content:'').join('\n'),user=wire.messages.filter(m=>m.role==='user').map(m=>m.content).join('\n');
 // Exact serialized blocks, verified again against native data below. A
 // pointer is not a resolved file; hashes alone are not the underlying data.
 const manifest=user.includes(JSON.stringify(c.manifest)),behavior=user.includes(JSON.stringify(c.behavior)),feedback=user.includes(JSON.stringify(c.feedback,null,2));
 assert(!JSON.stringify(wire).includes('BUFFALO_INTERVENTION_REFERENCE_V1'));
 const pointer=wire.messages.some(m=>m.role==='tool'&&typeof m.content==='string'&&m.content.includes('Use the Read filesystem tool to load it into context.'));
 return {label,status,wire_sha256:hash(wire),wire_bytes:Buffer.byteLength(JSON.stringify(wire)),historical_models_manifest:manifest,trajectory_values:behavior,feedback_scores_and_periods:feedback,file_pointer_only:pointer&&!behavior,scope:feedback?'SAMPLED_TRAJECTORIES_AND_SCORES_FULL_PERIODS':behavior?'SAMPLED_TRAJECTORIES_NO_NATIVE_FEEDBACK':'NO_EXACT_NATIVE_DATA_BLOCKS',exact_block_hashes:{manifest:manifest?hash(c.manifest):null,behavior:behavior?hash(c.behavior):null,feedback:feedback?hash(c.feedback):null},controlled_nested_text:text.includes('CONTROLLED_NESTED_OUTPUT_NOT_SCIENTIFIC_EVIDENCE')};
}
export async function audit(input){
 const pins=JSON.parse(readFileSync(join(here,'../brg/artifacts.json'),'utf8')).filter(p=>p.file!=='guarded-ws.zip');
 for(const p of pins)assert.equal(sha(readFileSync(join(input,p.file))),p.sha256,'AUDIT_ARCHIVE_HASH:'+p.file);
 const read=(file,name)=>JSON.parse(execFileSync('unzip',['-p',join(input,file),name],{maxBuffer:32*1024*1024}));
 const families=read('families.zip','c1-parity-families-false-false-false-false-false-false-false-true.json'),ledger=read('plan.zip','ledger.json');
 verifyDisabledLedger(ledger);assert.equal(ledger.plan_sha256,PLAN_HASH);
 const prepared=[],cases=[];
 for(const p of PINS){
  const c=read(p.caseId+'.zip','semantic-capture-'+p.caseId+'.json'),native=families.cases.find(x=>x.id===p.caseId),ref=native.reference;
  const prep=await verifyAcceptedCapture(families,c,p);prepared.push(prep);
  const sources=native.runs.map(r=>({run:JSON.parse(r.originals.runBody),feedback:JSON.parse(r.originals.feedbackBody).content,ltm:JSON.parse(r.originals.evidenceBody),id:r.runId}));
  const time=sources[0].run.series.time;assert.deepEqual(sources[1].run.series.time,time);
  const tpos=indices(time.length,50),spos=indices(time.length,100);
  const trajectories=[];
  for(const n of c.manifest.variables){
   const values=sources.map(s=>s.run.series[norm(n)]),r=ref.trajectories.find(x=>x.variable===norm(n));assert(r);
   for(const [i,s] of sources.entries()){assert.deepEqual(c.behavior[s.id].time,tpos.map(i=>time[i]));assert.deepEqual(c.behavior[s.id][n],tpos.map(j=>values[i][j]));}
   const delta=values[1].map((x,i)=>x-values[0][i]);
   const results=Object.fromEntries([['baseline',values[0]],['comparison',values[1]],['delta',delta]].map(([k,v])=>[k,compareSample(v,time,tpos)]));
   for(const [k,v] of Object.entries(results)){assert.deepEqual(v.full,{min:r[k].min,max:r[k].max});}
   trajectories.push({variable:n,...results});
  }
  const cycleMaps=sources.map((s,i)=>{
   const f=c.feedback[i];assert.deepEqual(f,s.feedback);assert.deepEqual(f.scoreTimes,spos.map(j=>time[j]));assert.equal(f.activitySamples,time.length);
   return new Map(s.ltm.loops.map(l=>[cycleKey(l.cycle),l]));
  });
  const activity=[];
  for(const r of ref.activity){
   const k=cycleKey(r.cycle);
   const sides=sources.map((s,i)=>{
    const l=cycleMaps[i].get(k),f=c.feedback[i].feedbackLoops.find(l=>loopKey(l)===k);assert(l&&f);
    assert.deepEqual(f.signedRelativeScores,spos.map(j=>l.signed[j]));
    const full=l.signed.filter(v=>v!==0).length,sampled=f.signedRelativeScores.filter(v=>v!==0).length;
    assert.equal(full,r[i?'comparison':'baseline'].active_samples);
    return {native_active_samples:full,sampled_active_samples:sampled,observed_activity_label:f.activity,sampled_misses_all_activity:full>0&&sampled===0,exact_count_derivable:spos.length===time.length};
   });
   activity.push({cycle:r.cycle,baseline:sides[0],comparison:sides[1]});
  }
  const inv=cycleMaps.map(m=>[...m.keys()].sort()),fbInv=c.feedback.map(f=>f.feedbackLoops.map(loopKey).sort());assert.deepEqual(inv,fbInv);
  const structural={shared:inv[0].filter(k=>inv[1].includes(k)).map(JSON.parse),added:inv[1].filter(k=>!inv[0].includes(k)).map(JSON.parse),removed:inv[0].filter(k=>!inv[1].includes(k)).map(JSON.parse)};
  for(const key of Object.keys(structural))assert.deepEqual(structural[key],ref.structural_cycles[key]);
  const groupKeys=c.feedback.map(f=>groups(f.feedbackLoops)),matched=groupKeys[0].filter(k=>groupKeys[1].includes(k));
  assert.equal(matched.length,ref.comparableGroups.length);assert.equal(groupKeys[0].filter(k=>!matched.includes(k)).length+groupKeys[1].filter(k=>!matched.includes(k)).length,ref.unmatchedGroups.length);
  const scores=[],dominance=[];
  for(const r of ref.comparableGroups){
   const members=r.cycles.map(cycleKey).sort();assert(matched.includes(JSON.stringify(members)));
   for(const l of r.loopScores){
    const k=cycleKey(l.cycle),a=cycleMaps[0].get(k).signed,b=cycleMaps[1].get(k).signed,diff=b.map((v,i)=>v-a[i]);
    const full=Math.max(...diff.map(Math.abs)),sample=Math.max(...spos.map(i=>Math.abs(diff[i])));
    assert.equal(full,l.max_abs_signed_relative_delta);
    scores.push({cycle:l.cycle,full_max_abs_delta:full,sample_max_abs_delta:sample,exact_preserved:full===sample,tolerance_preserved:near(full,sample),full_grid_available:spos.length===time.length});
   }
   const a=setsFor(c.feedback[0],time,members),b=setsFor(c.feedback[1],time,members);
   const changed=time.filter((_,i)=>JSON.stringify(a[i])!==JSON.stringify(b[i]));
   assert.deepEqual(changed,r.dominance_changed_times);assert.equal(changed.length,r.dominance_changed_samples);
   dominance.push({cycles:r.cycles,changed_samples:changed.length,changed_times:changed,derivable_from_full_periods:true});
  }
  const surfaces=c.calls.map((x,i)=>{assert.equal(hash(x.wire),x.wire_sha256);return surface(x.wire,c,['planner_initial','planner_run_info','planner_file_pointer','ile_before_feedback','ile_after_feedback','planner_final'][i],'CONTROLLED_DISPATCH');});
  for(const [arm,v] of Object.entries(c.candidates)){
   const w=read('plan.zip',p.caseId+'-'+arm+'.json');assert.deepEqual(w.wire,v.wire);assert.equal(w.wire_sha256,v.wire_sha256);
   surfaces.push(surface(w.wire,c,arm,'NOT_DISPATCHED'));
  }
  assert.deepEqual(surfaces.map(s=>[s.historical_models_manifest,s.trajectory_values,s.feedback_scores_and_periods]),[[false,false,false],[false,false,false],[false,false,false],[true,true,false],[true,true,true],[false,false,false],[true,true,true],[true,true,true]]);
  assert(surfaces[2].file_pointer_only&&surfaces[5].file_pointer_only&&surfaces[5].controlled_nested_text);
  const entries=trajectories.flatMap(t=>[t.baseline,t.comparison,t.delta]),summary={saved_samples:time.length,trajectory_samples:tpos.length,score_samples:spos.length,extrema_value_losses:entries.reduce((n,t)=>n+Number(!t.min_value_preserved_exact)+Number(!t.max_value_preserved_exact),0),extrema_value_losses_beyond_tolerance:entries.reduce((n,t)=>n+Number(!t.min_value_preserved_tolerance)+Number(!t.max_value_preserved_tolerance),0),extrema_tie_time_losses:entries.reduce((n,t)=>n+Number(!t.min_all_tied_times_preserved)+Number(!t.max_all_tied_times_preserved),0),extrema_checks:entries.length*2,score_delta_losses:scores.filter(s=>!s.exact_preserved).length,score_delta_losses_beyond_tolerance:scores.filter(s=>!s.tolerance_preserved).length,score_checks:scores.length,missed_active_loop_sides:activity.flatMap(a=>[a.baseline,a.comparison]).filter(s=>s.sampled_misses_all_activity).length,comparable_groups:matched.length,unmatched_groups:ref.unmatchedGroups.length,dominance_changed_samples_by_group:dominance.map(x=>x.changed_samples)};
  cases.push({caseId:p.caseId,phase:p.caseId==='A'||p.caseId==='E'?'pilot':'remaining',summary,trajectories,structural,activity,scores,dominance,surfaces});
 }
 assert.deepEqual(makeLedger(prepared),ledger);
 return {contract:'BUFFALO_G1_EVIDENCE_AVAILABILITY_V1',status:'PASS',plan_sha256:PLAN_HASH,inputs:pins,scope:'A-F archived native saved grids and 36 controlled wires + 12 undispatched candidates; not actual G2 exposure',semantic_accuracy:'not_measured',live_provider_calls:0,simulation_runs:0,cases,limits:['Sampled extrema are exact only over the sample unless full grid supplied; accidental equality with full extrema is not demonstrated grounding.','Score extrema and exact active counts require full grid or an explicitly verified aggregate; per-loop activity labels are retained but not exact counts.','Full native dominance periods permit reconstruction on the saved grid, not off-grid timing or absolute causal effects.','Planner receives metadata, a file pointer and controlled nested text, not resolved numerical arrays; real nested text may relay evidence, not measured here.','B/C candidate inputs identical except system; no-demand guided route has no native feedback exposure.','No inference or scoring; no plan edits.']};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const report=await audit(process.argv[2]);writeFileSync(process.argv[3],JSON.stringify(report,null,2)+'\n');
 console.log('G1_EVIDENCE_AUDIT_PASS '+JSON.stringify(report.cases.map(c=>({caseId:c.caseId,...c.summary}))));
}
