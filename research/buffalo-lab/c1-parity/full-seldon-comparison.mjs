// Controlled matched-arm rehearsal. No model efficacy claim or live admission.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {POLICY,sha} from './semantic-live-plan.mjs';
import {FACT_TOOL_NAMES} from './full-calculated-facts.mjs';
import {SAVED_RUN_SELDON_TOOLS} from '../../../infra/full-runtime/gateway.mjs';
import {checkPairedComparisonClaim} from '../../../infra/full-runtime/ltm-fidelity.mjs';
import {TARGETS} from './semantic-packets.mjs';

const parseAttempt=a=>JSON.parse(a.response).choices[0].message;
const messageText=m=>typeof m.content==='string'?m.content:'';
const fixtureOpinion='The inventory oscillations have a different peak-to-peak amplitude in the intervention.';
const requestFor=caseId=>({sections:['trajectories','structure','activity','relative_scores','dominance','normalization'],...(caseId==='A'?{}:{variables:[]})});
const limitsFor=caseId=>caseId==='A'?['structure','activity','relative_scores','dominance','limits']:['trajectories','structure','activity','relative_scores'];
function correctClaims(caseId,fact_id){
 return caseId==='A'?[{kind:'peak_to_peak_changed',variable:'inventory',changed:false,fact_id},{kind:'constant_offset',variable:'inventory',value:10,fact_id}]:
 [{kind:'normalization_method_changed',changed:false,fact_id},{kind:'coalition_membership_shift',baseline_partition:0,comparison_partition:0,leaving:'P0/B1',entering:'P0/B3',start:1810.125,end:1812,fact_id}];
}
const response=message=>({status:200,body:JSON.stringify({model:POLICY.model,usage:{prompt_tokens:8000,completion_tokens:20,total_tokens:8020},choices:[{finish_reason:message.tool_calls?'tool_calls':'stop',message:{role:'assistant',...message}}]})});

// Different scripted choices exercise availability, consultation and non-use.
// Both arms acquire identical facts; the scripts do not measure reasoning ability.
export function makeSeldonComparisonResponder(ledger,cases,arm){
 assert(['full','direct'].includes(arm));
 const seen=new Map();
 return ({attempt_id,body})=>{
  const [slot,index]=attempt_id.split(':'),n=Number(index);
  const c=cases[ledger.rows.find(r=>r.id===slot).caseId],wire=JSON.parse(body);
  const consult=arm==='full'&&c.caseId==='A';
  if(wire.response_format){
   assert(consult&&n===3,'COMPARISON_UNEXPECTED_NESTED_CALL');
   const fact=seen.get(slot);
   assert(fact&&wire.messages.some(m=>messageText(m).includes(JSON.stringify(fact))),'COMPARISON_FACTS_NOT_DELIVERED_TO_SELDON');
   return response({content:JSON.stringify({response:fixtureOpinion,feedbackInformationRequired:false})});
  }
  const names=wire.tools.map(t=>t.function.name);
  assert(FACT_TOOL_NAMES.every(name=>names.includes(name))&&names.includes('generate_ltm_narrative'),'COMPARISON_COMMON_TOOLS');
  assert(SAVED_RUN_SELDON_TOOLS.every(name=>names.includes(name)===(arm==='full')),'COMPARISON_TOOL_AVAILABILITY');
  const tool=wire.messages.filter(m=>m.role==='tool').at(-1);
  const call=(name,args)=>response({tool_calls:[{type:'function',id:slot+'-'+index+'-0',function:{name,arguments:JSON.stringify(args)}}]});
  if(n===1)return call('client_get_saved_comparison_facts',requestFor(c.caseId));
  if(n===2){
   const f=JSON.parse(tool.content);assert.equal(f.contract,'BUFFALO_SAVED_COMPARISON_FACTS_V2');assert.equal(f.coverage.status,'COMPLETE_REQUESTED_SCOPE');assert.equal(f.scope.variables.length,3);assert.equal(f.scope.sections.length,6);seen.set(slot,f);
   if(consult)return call('discuss_model_across_runs',{prompt:c.question+'\nCalculated saved-grid facts:\n'+JSON.stringify(f),difficulty:'normal',runName:'intervention',parameters:{runIds:['baseline','intervention']}});
  }
  if(consult&&n===4)assert(tool.content.includes(fixtureOpinion),'COMPARISON_SELDON_REPLY_NOT_DELIVERED');
  if(n===(consult?4:2))return call('client_review_saved_comparison_claims',{claims:correctClaims(c.caseId,seen.get(slot).fact_id),limits:limitsFor(c.caseId)});
  assert.equal(n,consult?5:3);
  const reviewed=JSON.parse(tool.content);assert.equal(reviewed.status,'ANNOTATED_CLAIMS_ACCEPTED');
  return response({content:reviewed.approved_terminal});
 };
}

export function summarizeComparisonArm(report,ledger,cases,arm){
 assert.equal(report.comparison_arm,arm);assert.equal(report.origin,'controlled_fixture');assert.equal(report.status,'PASS');
 assert.equal(report.live_provider_calls,0);
 const cells=report.sessions.map(session=>{
  const c=cases[session.caseId],row=ledger.rows.find(r=>r.id===session.slot);
  const accounting=report.accounting.cases.find(r=>r.slot===session.slot);
  const attempts=report.ledger.attempts.filter(a=>a.slot===session.slot),planner=attempts.filter(a=>a.kind==='planner'),engines=attempts.filter(a=>a.kind==='engine');
  assert.equal(row.max_calls,8);assert(accounting.reservations<=row.max_calls);assert.equal(accounting.reconciled_attempts,accounting.reservations);
  assert.equal(session.scientific_closure.status,'ANNOTATED_CLAIMS_ACCEPTED');
  const facts=session.structured_review.filter(r=>r.tool==='get_saved_comparison_facts').map(r=>r.payload);
  assert.equal(facts.length,1);
  const final=session.structured_review.filter(r=>r.result).at(-1).result;
  const calls=planner.flatMap(a=>parseAttempt(a).tool_calls??[]);
  const consultations=calls.filter(c=>SAVED_RUN_SELDON_TOOLS.includes(c.function.name));
  const expectedConsult=arm==='full'&&session.caseId==='A';
  assert.equal(consultations.length,expectedConsult?1:0);assert.equal(engines.length,expectedConsult?1:0);
  const engine_review=engines.map(a=>{
   const text=JSON.parse(parseAttempt(a).content).response;
   assert.equal(text,fixtureOpinion);
   const delivered=JSON.parse(a.request).messages.some(m=>messageText(m).includes(JSON.stringify(facts[0])));
   assert(delivered);
   const grid=c.selected[0].run.series.time;
   const claim={kind:'peak_to_peak_changed',variable:'inventory',changed:true,start:grid[0],end:grid.at(-1)};
   const verdict=checkPairedComparisonClaim(c.reference,claim,grid);
   assert.equal(verdict.status,'contradicted');
   return {attempt_id:a.id,quote:text,claim,execution_evidence:'REQUESTED_SCOPE_FACTS_DELIVERED',fact_id:facts[0].fact_id,reference_verdict:verdict,scope:'ONE_EXPLICIT_SCRIPTED_PROPOSITION'};
  });
  const firstWire=JSON.parse(planner[0].request);
  const actualQuestion=firstWire.messages.find(m=>m.role==='user'&&messageText(m).startsWith(ledger.question));
  assert(actualQuestion,'COMPARISON_QUESTION');
  const common=firstWire.tools.filter(t=>!SAVED_RUN_SELDON_TOOLS.includes(t.function.name));
  const finalClaims=final.claims;
  return {caseId:c.caseId,source_sha256:c.evidence_sha256,question:ledger.question,model:ledger.model,cap:row.max_calls,
   common_tools_sha256:sha(common),offered_tools:firstWire.tools.map(t=>t.function.name),facts,selected_seldon_calls:consultations.map(t=>({name:t.function.name,call_id:t.id})),engine_review,
   closure:session.scientific_closure,final_claims:finalClaims,final_text:session.output_text,
   final_metrics:{supported:finalClaims.filter(r=>r.reference_verdict.status==='supported').length,contradicted:finalClaims.filter(r=>r.reference_verdict.status==='contradicted').length,unverified:finalClaims.filter(r=>r.reference_verdict.status==='unverified').length,
    unsupported:finalClaims.filter(r=>r.execution_evidence!=='REQUESTED_SCOPE_FACTS_DELIVERED').length,limits:final.limits,
    targets_without_checked_claim:TARGETS.filter(t=>!(t==='trajectories'?finalClaims.some(r=>['peak_to_peak_changed','constant_offset'].includes(r.claim.kind)):t==='dominance'?finalClaims.some(r=>r.claim.kind==='coalition_membership_shift'):t==='limits'?finalClaims.some(r=>r.claim.kind==='normalization_method_changed'):false)),
    abstention:finalClaims.length===0,complete_analysis_certified:false},accounting};
 });
 return {contract:'BUFFALO_SELDON_AVAILABILITY_ARM_V1',arm,origin:'controlled_fixture',plan_sha256:ledger.plan_sha256,cells,live_provider_calls:0,new_simulations:0,scientific_effectiveness:'NOT_MEASURED'};
}

export function compareControlledArms(full,direct){
 assert.equal(full.arm,'full');assert.equal(direct.arm,'direct');
 for(const arm of [full,direct]){
  assert.equal(arm.origin,'controlled_fixture');assert.equal(arm.live_provider_calls,0);assert.equal(arm.new_simulations,0);
  assert.deepEqual(arm.cells.map(c=>c.caseId),['A','E']);
 }
 assert.notEqual(full.plan_sha256,direct.plan_sha256,'DISTINCT_COMPARISON_PERMITS');
 const pairs=full.cells.map((a,i)=>{
  const b=direct.cells[i];
  for(const field of ['caseId','source_sha256','question','model','cap','common_tools_sha256','facts','final_claims','final_metrics','final_text'])assert.deepEqual(a[field],b[field],'MATCHED_'+field);
  assert.equal(a.cap,8);
  assert.deepEqual(a.offered_tools.filter(n=>!SAVED_RUN_SELDON_TOOLS.includes(n)),b.offered_tools);
  assert(SAVED_RUN_SELDON_TOOLS.every(n=>a.offered_tools.includes(n)&&!b.offered_tools.includes(n)));
  assert.equal(b.selected_seldon_calls.length,0);
  return {caseId:a.caseId,matched_fact_id:a.facts[0].fact_id,common_tools_sha256:a.common_tools_sha256,full:{seldon_calls:a.selected_seldon_calls.length,reservations:a.accounting.reservations,reconciled:a.accounting.reconciled_attempts,engine_review:a.engine_review,final_metrics:a.final_metrics},
   direct:{seldon_calls:b.selected_seldon_calls.length,reservations:b.accounting.reservations,reconciled:b.accounting.reconciled_attempts,engine_review:b.engine_review,final_metrics:b.final_metrics}};
 });
 return {contract:'BUFFALO_SELDON_AVAILABILITY_MATCHED_REHEARSAL_V1',status:'PASS',origin:'controlled_fixture',pairs,
  totals:{reservations:pairs.reduce((n,p)=>n+p.full.reservations+p.direct.reservations,0),reconciled:pairs.reduce((n,p)=>n+p.full.reconciled+p.direct.reconciled,0),max_reservations:32,live_provider_calls:0,new_simulations:0},
  interpretation:'Only transport, matched availability, evidence delivery, accounting and closure tested. Scripted decisions and identical final claims are not a comparison of model reasoning or commercial efficacy.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 assert.equal(process.argv.length,5,'FULL_ARM_JSON DIRECT_ARM_JSON OUTPUT_JSON');
 const bytes=process.argv.slice(2,4).map(p=>readFileSync(p));
 const paired=compareControlledArms(...bytes.map(b=>JSON.parse(b)));
 paired.source_sha256=bytes.map(b=>createHash('sha256').update(b).digest('hex'));
 writeFileSync(process.argv[4],JSON.stringify(paired,null,2)+'\n',{flag:'wx'});
 console.log('BUFFALO_SELDON_MATCHED_REHEARSAL '+JSON.stringify({status:paired.status,totals:paired.totals,cells:paired.pairs.map(p=>[p.caseId,p.full.reservations,p.direct.reservations,p.full.seldon_calls])}));
}
