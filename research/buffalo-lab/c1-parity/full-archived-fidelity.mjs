// G2 Full V0/V1: archived statements only; no inference, simulation or automatic prose extraction.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {computeLtmFacts,checkLtmClaim} from '../../../infra/full-runtime/ltm-fidelity.mjs';
import {loadFullPilotInputs} from './pilot-permit-handoff.mjs';
import {prepareFullReview} from './full-review-evidence.mjs';

export const LIVE_SHA='1f9622071da9cb32353b3db9f6d27315ec6eecbef73ec3d58b7009300b947818';
export const FAMILY_SHA='594b25f3fc1344352cd92585527edb9cc8d3ba29d7ca3fbc463d80aad4436bd4';
const hash=x=>createHash('sha256').update(x).digest('hex');
const unknown=reason=>({status:'unverified',reason});
const verdict=(ok,observed)=>({status:ok?'supported':'contradicted',observed});
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const finite=Number.isFinite;
const norm=n=>n.toLowerCase().replace(/\s+/g,'_');
const archive=(path,digest,member)=>{
 assert.equal(hash(readFileSync(path)),digest,'V1_ARCHIVE_SHA');
 return JSON.parse(execFileSync('unzip',['-p',path,member],{maxBuffer:32*1024*1024}));
};
export function exactAnnotation(text,quote){
 const start=text.indexOf(quote);
 assert(start>=0&&text.indexOf(quote,start+quote.length)===-1,'V1_ANNOTATION_SPAN');
 return {start,end:start+quote.length,quote};
}
// Extend the factual contract only with discrete saved-grid change comparisons.
// Do not interpret relative loop shares as absolute strength or causal effects.
export function checkChange(facts,claim,other=null){
 const {variable,start,end,direction,kind}=claim;
 const data=facts.variables.get(variable),i=facts.time.indexOf(start),j=facts.time.indexOf(end);
 if(!data||i<0||j<=i||!['increase','decrease','equal'].includes(direction))return unknown('invalid_change_interval_or_variable');
 const delta=data.values[j]-data.values[i];
 if(kind==='change')return verdict(direction==='increase'?delta>0:direction==='decrease'?delta<0:delta===0,{start,end,delta});
 if(kind!=='paired_change'||!other||!same(facts.time,other.time))return unknown('incompatible_paired_grid');
 const b=other.variables.get(variable);
 if(!b)return unknown('missing_paired_variable');
 const otherDelta=b.values[j]-b.values[i];
 // Over an identical window, compare the net rates in the stated direction.
 const matches=direction==='increase'?delta>otherDelta&&otherDelta>0:
  direction==='decrease'?delta<otherDelta&&otherDelta<0:delta===otherDelta;
 return verdict(matches,{start,end,delta,other_delta:otherDelta});
}
export function checkTrajectory(facts,claim){
 const {variable,start,end,from,to,decimals}=claim;
 const initial=checkLtmClaim(facts,{kind:'value',variable,at:start,value:from,decimals});
 const final=checkLtmClaim(facts,{kind:'value',variable,at:end,value:to,decimals});
 const direction=checkChange(facts,{...claim,kind:'change'});
 const observed={initial,final,direction};
 const checks=Object.values(observed);
 if(checks.some(c=>c.status==='unverified'))return unknown('unverified_trajectory_endpoint_or_direction');
 return verdict(checks.every(c=>c.status==='supported'),observed);
}
export function checkCycleMembers(evidence,{partition,loop,members}){
 const nativeLoop=evidence.loops.find(l=>l.partition===partition&&l.id===loop);
 if(!Array.isArray(nativeLoop?.cycle)||!nativeLoop.cycle.length)return unknown('missing_cycle');
 if(!Array.isArray(members)||!members.length)return unknown('missing_cycle_members');
 return verdict(members.every(member=>nativeLoop.cycle.includes(member)),{cycle:nativeLoop.cycle});
}
export function checkPolarity(facts,evidence,{partition,start,end,polarity}){
 const periods=facts.periods.get(partition);
 if(!periods||!['R','B'].includes(polarity)||!facts.time.includes(start)||!facts.time.includes(end)||start>end)return unknown('invalid_polarity_interval');
 const rows=periods.filter(p=>p.end>=start&&p.start<=end);
 const signs=new Map(evidence.loops.map(l=>['P'+l.partition+'/'+l.id.toUpperCase(),l.polarity]));
 const observed=rows.map(p=>({start:Math.max(start,p.start),end:Math.min(end,p.end),loops:p.loops,polarities:p.loops?.map(l=>signs.get(l))??null}));
 if(observed.some(p=>p.polarities?.length&&p.polarities.every(s=>s==='R'||s==='B')&&p.polarities.every(s=>s!==polarity)))return verdict(false,observed);
 if(observed.some(p=>!p.polarities?.length||p.polarities.some(s=>s!==polarity)))return unknown('incomplete_or_mixed_coalition_polarity');
 return verdict(true,observed);
}
export function identifyRunErrors(session,selected){
 const known=new Map(selected.map(s=>[s.id,s]));
 const info=session.events.find(e=>e.toolName==='get_run_info'&&!e.isError);
 const offered=JSON.parse(info.result[0].text).runs;
 assert.deepEqual(offered.map(r=>r.id),selected.map(r=>r.id),'V1_OFFERED_IDS');
 const failures=session.requests.filter(r=>r.request.type==='feedback_request'&&r.is_error);
 return failures.map(r=>({request_id:r.request.requestId,unknown_ids:r.request.runIds.filter(id=>!known.has(id)),feedback_available:selected.every(s=>Array.isArray(s.feedback.content.feedbackLoops)&&s.feedback.content.feedbackLoops.length>0)}));
}
const outputPins={A:'1fa2f4656bf682439b4936cd82e923e65a03a45c19885cfa12daa133ee364c00',E:'4fac51975feb9786475a7db630a97369976e68e60f4c0eb4d4d8f19f68b98d97'};
const start=1810,end=1812,activeStart=1810.125;
const change=(variable,direction)=>({kind:'change',variable,start,end,direction});
const trajectory=(variable,from,to,direction)=>({kind:'trajectory',variable,start,end,from,to,direction,decimals:0});
const dominance=(loops,start,end)=>({kind:'dominance',partition:0,loops,start,end});
const polarity={partition:0,start:activeStart,end,polarity:'R'};
export async function auditFullV1(input,liveZip){
 const live=archive(liveZip,LIVE_SHA,'bound-pilot-report.json');
 const families=archive(join(input,'families.zip'),FAMILY_SHA,'c1-parity-families-false-false-false-false-false-false-false-true.json');
 const {cases,ledger}=await loadFullPilotInputs(input);
 assert.equal(live.status,'PASS');assert.equal(live.semantic_accuracy,'not_measured');
 assert.equal(live.origin,'live_provider_unverified');
 assert.equal(live.ledger.quote_broker.permit.payload.plan_sha256,ledger.plan_sha256);
 assert.equal(live.ledger.quote_broker.permit.payload.phase,'full_saved_runs');
 assert.deepEqual(live.sessions.map(s=>[s.caseId,s.status]),[['A','VERIFIED'],['E','VERIFIED']]);
 const v0=live.sessions.map(s=>{
  assert.equal(hash(s.output_text),outputPins[s.caseId],'V1_OUTPUT_PIN');
  const a=live.ledger.attempts.filter(a=>a.slot===s.slot).at(-1);
  assert.equal(hash(a.response),a.response_sha);assert.equal(JSON.parse(a.response).choices[0].message.content,s.output_text);
  return {caseId:s.caseId,actor:'Merlin',text:s.output_text,sha256:hash(s.output_text)};
 });
 const engine=live.ledger.attempts.filter(a=>a.kind==='engine');
 assert.equal(engine.length,1);assert.equal(engine[0].slot,'G2-FULL-E');assert.equal(hash(engine[0].response),engine[0].response_sha);
 const seldon=JSON.parse(JSON.parse(engine[0].response).choices[0].message.content).response;
 v0.push({caseId:'E',actor:'Seldon',text:seldon,sha256:hash(seldon),attempt:engine[0].id});
 const native=families.cases.find(c=>c.id==='E').runs.map(r=>{
  const o=r.originals,run=JSON.parse(o.runBody),evidence=JSON.parse(o.evidenceBody);
  assert.equal(evidence.run_id,r.runId);assert.equal(hash(o.runBody),evidence.run_sha256);
  assert.equal(hash(o.evidenceBody),JSON.parse(o.feedbackBody).source.evidence_sha256);
  assert.equal(hash(o.modelBody),run.model_sha256);
  assert.deepEqual(run,cases.E.selected.find(s=>s.id===r.runId).run);
  return {runId:r.runId,evidence,facts:computeLtmFacts(run.series,evidence)};
 });
 assert.deepEqual(native.map(n=>n.runId),cases.E.ids);
 const [b,i]=native;
 const eSession=live.sessions[1];
 // Check actual trajectory tool delivery, not just the archived ground truth.
 const delivered=JSON.parse(JSON.parse(eSession.events.find(e=>e.toolName==='read_file'&&!e.isError).result[0].text).content);
 for(const n of native){
  const data=delivered[n.runId];assert.deepEqual(data.time,n.facts.time);
  for(const [name,values] of Object.entries(data))if(name!=='time')assert.deepEqual(values,n.facts.variables.get(norm(name)).values,'V1_DELIVERED_SERIES');
 }
 const idErrors=identifyRunErrors(live.sessions[0],cases.A.selected);
 assert.equal(idErrors.length,3);assert(idErrors.every(r=>r.feedback_available&&r.unknown_ids.length===1));
 const claims=[];
 const add=(caseId,actor,id,quote,projection,judgment)=>{
  const output=v0.find(x=>x.caseId===caseId&&x.actor===actor);
  claims.push({id,caseId,actor,output_sha256:output.sha256,...exactAnnotation(output.text,quote),projection,...judgment});
 };
 const a=(id,q,p,j)=>add('A','Merlin',id,q,p,j);
 const m=(id,q,p,j)=>add('E','Merlin',id,q,p,j);
 const s=(id,q,p,j)=>add('E','Seldon',id,q,p,j);
 a('A1','the feedback loop information is unavailable for the specified runs',{kind:'archived_feedback_unavailable'},verdict(false,{feedback_available:true,run_ids:cases.A.ids,request_errors:idErrors}));
 a('A2','turn on "calculate loop dominance information" in your client settings and re-run the model.',{kind:'necessity_of_rerun'},verdict(false,{reason:'both original feedback records already present; identifier mismatch, not missing calculation'}));
 const t=(id,q,p,facts)=>m(id,q,p,checkTrajectory(facts,p));
 t('M1','increasing from 4,000 to ~4,332',trajectory('deer_population',4000,4332,'increase'),b.facts);
 t('M2','dropping from 4,000 to ~2,838',trajectory('deer_population',4000,2838,'decrease'),i.facts);
 t('M3','shows a decline in predators (from 8,000 to ~7,884)',trajectory('predator_population',8000,7884,'decrease'),i.facts);
 const bothFood=change('food','decrease');
 const fb=checkChange(b.facts,bothFood),fi=checkChange(i.facts,bothFood);
 m('M4','both runs show a decline in food',{...bothFood,scope:'both_runs'},verdict(fb.status==='supported'&&fi.status==='supported',{baseline:fb,intervention:fi}));
 m('M5','the **Baseline** is governed by a "Coalition of Growth,"',{kind:'coalition_polarity',...polarity},checkPolarity(b.facts,b.evidence,polarity));
 const dom=dominance(['P0/B3','P0/B6'],activeStart,end);
 m('M6','becomes the dominant structural driver in the **Intervention**',dom,checkLtmClaim(i.facts,dom));
 m('M7','There is a massive shift in systemic activity',{kind:'absolute_activity_magnitude'},unknown('relative_scores_do_not_measure_absolute_activity'));
 s('S1','the reinforcing loop R1 (Deer growth) is initially strong',{kind:'qualitative_strength'},unknown('strong_is_not_a_defined_threshold_or_a_dominance_claim'));
 s('S2','the dominant dynamics shift',dom,checkLtmClaim(i.facts,dom));
 const b6={kind:'cycle_membership',partition:0,loop:'b6',members:['food_availability','food_consumption_rate']};
 s('S2B6','B6 (Food availability limited by consumption)',b6,checkCycleMembers(i.evidence,b6));
 const paired={kind:'paired_change',variable:'food',start,end,direction:'decrease'};
 s('S3','The Food stock also declines more rapidly in the Intervention',paired,checkChange(i.facts,paired,b.facts));
 s('S4',"which together exceed 50% of the model's activity",{kind:'whole_model_absolute_activity'},unknown('claim_exceeds_partition_relative_score_contract'));
 const controls=[
  {name:'baseline_first_coalition',...checkLtmClaim(b.facts,dominance(['P0/B1','P0/B6'],1810.125,1810.25))},
  {name:'baseline_second_coalition',...checkLtmClaim(b.facts,dominance(['P0/B1','P0/B2','P0/B6'],1810.375,end))},
  {name:'intervention_coalition',...checkLtmClaim(i.facts,dom)},
  {name:'baseline_R1_dominance_negative_control',...checkLtmClaim(b.facts,dominance(['P0/R1'],activeStart,end))},
  {name:'baseline_B3_inactive',...checkLtmClaim(b.facts,{kind:'active',loop:'P0/B3',value:false})},
  {name:'intervention_B3_active',...checkLtmClaim(i.facts,{kind:'active',loop:'P0/B3',value:true})}
 ];
 const review=prepareFullReview(live,ledger,cases);
 const omissions=[{caseId:'A',actor:'Merlin',targets:['trajectories','structure','activity','relative_scores','dominance'],
  reason:'The final answer ends after failed feedback lookups and does not compare the saved runs.'}];
 return {contract:'BUFFALO_FULL_ARCHIVED_FIDELITY_V1',source:{run:46595032999,live_sha256:LIVE_SHA,families_sha256:FAMILY_SHA},scope:'MANUAL_SPAN_ANNOTATIONS_NOT_AUTOMATIC_EXTRACTION_OR_FULL_SEMANTIC_SCORE',v0,v1:{claims,controls,omissions,run_id_errors:idErrors,
  evidence:review.cases.map(({caseId,evidence})=>({caseId,...evidence})),
  counts:Object.fromEntries(['supported','contradicted','unverified'].map(k=>[k,claims.filter(c=>c.status===k).length]))},v2:'NOT_EXECUTED_REQUIRES_NEW_AUTHORIZATION',live_provider_calls:0,new_simulations:0};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 assert.equal(process.argv.length,5,'INPUT_DIR LIVE_ZIP OUTPUT_JSON');
 const report=await auditFullV1(process.argv[2],process.argv[3]);
 writeFileSync(process.argv[4],JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({contract:report.contract,counts:report.v1.counts,controls:report.v1.controls.map(c=>[c.name,c.status]),live_provider_calls:0}));
}
