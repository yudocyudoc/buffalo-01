import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {toolResultToText} from '../../../agent/utilities/ToolResultFormatter.js';
import {verifyFullPilotLedger,fullPilotLedgerForHash,FULL_RECOVERY_PHASE} from './full-pilot-plan.mjs';
import {loadFullPilotInputs} from './pilot-permit-handoff.mjs';
import {TARGETS} from './semantic-packets.mjs';
import {sha} from './semantic-live-plan.mjs';
import {savedRunClient} from './full-saved-runs.mjs';
import {calculatedFacts} from './full-calculated-facts.mjs';
import {checkPairedComparisonClaim} from '../../../infra/full-runtime/ltm-fidelity.mjs';

function parseJson(text){
 if(typeof text!=='string')return null;
 try{return JSON.parse(text);}catch{return null;}
}
const wire=a=>JSON.parse(a.request);
const reply=a=>JSON.parse(a.response).choices[0].message.content;
const evidenceKind=type=>type==='feedback_request'?'feedback':'series';
const hashText=text=>createHash('sha256').update(text).digest('hex');

function observedEvidence(session,attempts,client,prepared=null,version=1){
 const requests=session.requests.filter(({request})=>['feedback_request','get_variable_data'].includes(request.type));
 const received=[],failed=[];
 for(const entry of requests){
  const request=entry.request;
  const fact={request_id:request.requestId,kind:evidenceKind(request.type)};
  if(entry.is_error){failed.push({...fact,requested_ids:request.runIds,run_bindings:entry.run_bindings});continue;}
  const bindings=[];
  const payload=client(request,bindings);
  assert.equal(sha({result:payload,isError:false}),entry.response_sha256,'REVIEW_EVIDENCE_RESPONSE_HASH');
  if(entry.run_bindings!==undefined)assert.deepEqual(entry.run_bindings,bindings,'REVIEW_EVIDENCE_RUN_BINDINGS');
  if(fact.kind==='series'&&Object.values(payload).every(s=>Object.keys(s).length===1))continue;
  const series = fact.kind==='series' ? Object.fromEntries(Object.entries(payload).map(([id,data])=>[
   id,{variables:Object.keys(data).filter(k=>k!=='time'&&Array.isArray(data[k])&&data[k].length===data.time.length&&data[k].every(Number.isFinite)).map(k=>k.toLowerCase().replace(/\s+/g,'_')),samples:data.time.length,time:[...data.time]}
  ])) : undefined;
  received.push({...fact,payload,run_ids:bindings.map(b=>b.native_run_id),...(series?{series}: {})});
 }
 const planner=attempts.filter(a=>a.kind==='planner');
 const readEvents=session.events.filter(e=>e.toolName==='read_file'&&e.isError===false);
 const merlin=[];
 for(const event of readEvents){
  const result=toolResultToText(event.result),data=parseJson(parseJson(result)?.content);
  if(data===null)continue;
  const subsequent=planner.find(a=>wire(a).messages.some(m=>m.role==='tool'&&m.tool_call_id===event.callId&&m.content===result));
  if(!subsequent)continue;
  for(const {payload,...fact} of received)if(isDeepStrictEqual(data,payload)){
   merlin.push({...fact,read_call_id:event.callId,attempt_id:subsequent.id});
  }
 }
 const engines=attempts.filter(a=>a.kind==='engine').map(attempt=>{
  const messages=wire(attempt).messages.map(m=>m.content).filter(s=>typeof s==='string');
  const delivered=[];
  for(const {payload,...fact} of received){
   const value=fact.kind==='feedback'?payload.feedbackContent:payload;
   const candidates=[JSON.stringify(value),JSON.stringify(value,null,2)];
   if(messages.some(message=>candidates.some(candidate=>message.includes(candidate))))delivered.push(fact);
  }
  return {attempt_id:attempt.id,delivered};
 });
 // Calculated facts are a different evidence form from raw series. Match
 // the successful client response hash, exact tool event and actual wire.
 if(prepared){
  const calculated=[];
  for(const entry of session.requests.filter(r=>r.request.type==='tool_call_request'&&r.request.toolName==='get_saved_comparison_facts'&&!r.is_error)){
   let p;try{p=calculatedFacts(prepared,entry.request.arguments,{version});}catch{continue;}
   if(!p.fact_id||sha({result:p,isError:false})!==entry.response_sha256)continue;
   calculated.push(p);
  }
  const factDelivery=p=>({kind:'calculated_facts',fact_id:p.fact_id,request_id:p.fact_id,run_ids:p.source.identities.map(i=>i.run_id),scope:p.scope,grid:p.grid});
  for(const event of session.events.filter(e=>e.toolName==='client_get_saved_comparison_facts'&&!e.isError)){
   const text=toolResultToText(event.result),payload=parseJson(text);
   const p=calculated.find(p=>isDeepStrictEqual(JSON.parse(JSON.stringify(p)),payload));if(!p)continue;
   const next=planner.find(a=>wire(a).messages.some(m=>m.role==='tool'&&m.tool_call_id===event.callId&&m.content===text));
   if(next)merlin.push({...factDelivery(p),attempt_id:next.id,read_call_id:event.callId});
  }
  for(const engine of engines){
   const a=attempts.find(t=>t.id===engine.attempt_id);
   for(const p of calculated)if(wire(a).messages.some(m=>typeof m.content==='string'&&[JSON.stringify(p),JSON.stringify(p,null,2)].some(v=>m.content.includes(v))))engine.delivered.push(factDelivery(p));
  }
 }
 return {client_delivered:received.map(({payload,...fact})=>fact),client_failed:failed,merlin_delivered:merlin,engines};
}

// Direct, exact archived deliveries only; indirect summaries are not raw data.
export function claimEvidenceSufficiency(caseReview,output,claim){
 const {kind,variable,start,end}=claim,reference=caseReview.review.reference;
 const grid=caseReview.review.saved_grid;
 const valid=Array.isArray(grid)&&grid.length===reference.samples&&grid.includes(start)&&grid.includes(end)&&start<=end;
 const evidence=caseReview.evidence;
 const deliveries=output.actor==='Merlin' ? (evidence?.merlin_delivered??[]).filter(d=>d.attempt_id===output.id||Number(d.attempt_id?.split(':').at(-1))<Number(output.id.split(':').at(-1))) :
  (evidence?.engines??[]).filter(e=>e.attempt_id===output.id).flatMap(e=>e.delivered);
 const ids=reference.identities.map(i=>i.run_id);
 const required=grid?.filter(t=>t>=start&&t<=end)??[];
 const series=['identical_trajectory','peak_to_peak_changed','extrema_times_changed'].includes(kind);
 const feedback=['dominance_changed','structural_cycles_changed','normalization_groups_changed','normalization_method_changed','coalition_membership_shift'].includes(kind);
 const relevant=deliveries.filter(d=>d.kind===(series?'series':'feedback'));
 let covered=false;
 if(valid&&series&&typeof variable==='string'){
  covered=relevant.some(d=>d.run_ids?.length===2&&ids.every(id=>d.run_ids.includes(id))&&
   Object.values(d.series??{}).length===2&&Object.values(d.series).every(v=>v.variables.includes(variable)&&required.every(t=>v.time?.includes(t))));
 }else if(valid&&feedback){
  covered=relevant.some(d=>ids.every(id=>d.run_ids.includes(id)));
 }
 const section=series?'trajectories':kind==='structural_cycles_changed'?'structure':kind.startsWith('normalization_')?'normalization':feedback?'dominance':null;
 const calculated=valid&&section?deliveries.filter(d=>d.kind==='calculated_facts'&&ids.every(id=>d.run_ids.includes(id))&&d.scope.sections.includes(section)&&(!series||d.scope.variables.includes(variable))&&d.grid.start===grid[0]&&d.grid.end===grid.at(-1)&&d.grid.samples===grid.length&&d.grid.time_sha256===sha(grid)):[];
 const rawCovered=covered;covered=covered||calculated.length>0;
 return {status:covered?'SUFFICIENT_DIRECT_EVIDENCE':'DIRECT_EVIDENCE_NOT_ESTABLISHED',evidence_form:rawCovered?'raw':calculated.length?'calculated_facts':'not_established',
  required_kind:series?'series':feedback?'feedback':'unsupported',variable:variable??null,interval:{start,end},required_samples:required.length,
  matched_request_ids:[...relevant,...calculated].map(d=>d.request_id),basis:'EXACT_ARCHIVED_PAYLOAD_MATCHES_NOT_COMPREHENSION'};
}

// Explicit reviewer projection, not an automatic natural-language classifier.
export function lintTrajectoryAnnotation(caseReview,annotation){
 const {output_id,start,end,quote,variable}=annotation;
 const output=caseReview.review.outputs.find(o=>o.id===output_id);
 assert(output&&Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&end>start&&end<=output.text.length,'REVIEW_ANNOTATION_SPAN');
 assert.equal(output.text.slice(start,end),quote,'REVIEW_ANNOTATION_QUOTE');
 const reference=caseReview.review.reference,grid=caseReview.review.saved_grid;
 const claim={...annotation,start:annotation.interval?.start??grid[0],end:annotation.interval?.end??grid.at(-1)};
 const sufficiency=claimEvidenceSufficiency(caseReview,output,claim);
 const proposition=checkPairedComparisonClaim(reference,claim,grid);
 const reference_verdict=annotation.modality==='tentative'?{status:'unverified',reason:'tentative_not_categorical',proposition}:proposition;
 const execution_evidence=sufficiency.evidence_form==='calculated_facts'?'REQUESTED_SCOPE_FACTS_DELIVERED':sufficiency.required_kind==='series'?
  (sufficiency.status==='SUFFICIENT_DIRECT_EVIDENCE'?(claim.start===grid[0]&&claim.end===grid.at(-1)?'FULL_GRID_PAIR_DELIVERED':'REQUESTED_INTERVAL_PAIR_DELIVERED'):(claim.start===grid[0]&&claim.end===grid.at(-1)?'FULL_GRID_PAIR_NOT_ESTABLISHED':'REQUESTED_INTERVAL_PAIR_NOT_ESTABLISHED')):
  sufficiency.status;
 return {output_id,actor:output.actor,output_sha256:output.output_sha256,start,end,quote,kind:annotation.kind,...(variable?{variable}:{}),
  modality:annotation.modality??'asserted',execution_evidence,sufficiency,reference_verdict};
}

// Create a post-run review packet. Evidence delivery is verified independently
// from manual claim and omission annotation. Coverage records exact matches.
export function prepareFullReview(report,ledger,cases){
 verifyFullPilotLedger(ledger);
 assert.equal(report.ledger.quote_broker.permit.payload.plan_sha256,ledger.plan_sha256,'REVIEW_PLAN_IDENTITY');
 return {contract:'BUFFALO_FULL_POST_RUN_REVIEW_V1',origin:report.origin,
  delivery_basis:'EXACT_ARCHIVED_PAYLOAD_MATCHES',
  annotation_status:report.origin==='controlled_fixture'?'CONTROLLED_OUTPUT_ONLY':'AWAITING_MANUAL_REVIEW',
  factual_lint_status:'PENDING_EXPLICIT_ANNOTATIONS',
  cases:ledger.rows.map(row=>{
   const prepared=cases[row.caseId];
   assert.equal(prepared.evidence_sha256,row.evidence_sha256,'REVIEW_SOURCE_IDENTITY');
   const session=report.sessions.find(s=>s.slot===row.id);
   const attempts=report.ledger.attempts.filter(a=>a.slot===row.id&&a.status==='RETURNED');
   for(const attempt of attempts){
    assert.equal(hashText(attempt.request),attempt.request_sha,'REVIEW_REQUEST_HASH');
    assert.equal(hashText(attempt.response),attempt.response_sha,'REVIEW_RESPONSE_HASH');
   }
   const outputs=[];
   function add(actor,attempt,text){
    outputs.push({id:attempt.id,actor,text,output_sha256:hashText(text)});
   }
   if(typeof session?.output_text==='string'){
    const last=attempts.at(-1);
    assert.equal(last?.kind,'planner','REVIEW_TERMINAL_PLANNER');
    assert.equal(reply(last),session.output_text,'REVIEW_TERMINAL_IDENTITY');
    add('Merlin',last,session.output_text);
   }
   for(const engine of attempts.filter(a=>a.kind==='engine')){
    const raw=reply(engine),parsed=parseJson(raw);
    add('nested_engine',engine,parsed?.response??parsed?.narrativeMarkdown??raw);
   }
   const evidence=session?observedEvidence(session,attempts,savedRunClient(prepared.selected,ledger.run_identity),ledger.comparison_arm?prepared:null,ledger.fact_contract_version??1):null;
   return {caseId:row.caseId,session_status:session?.status??'NOT_EXECUTED',evidence,
    review:{question:ledger.question,reference:{...prepared.reference,normalization_rules:prepared.feedbacks.map(f=>f.normalization)},saved_grid:[...prepared.selected[0].run.series.time],targets:[...TARGETS],outputs}};
  })};
}

// Explicit annotations are separate from source evidence and never imply complete coverage.
export function lintFullReview(packet,annotations){
 assert(Array.isArray(annotations)&&annotations.length,'REVIEW_ANNOTATIONS_REQUIRED');
 assert(packet.origin!=='controlled_fixture','CONTROLLED_OUTPUT_NOT_SEMANTIC_EVIDENCE');
 const seen=new Set();
 const results=annotations.map(a=>{
  const c=packet.cases.find(c=>c.caseId===a.caseId);assert(c,'REVIEW_UNKNOWN_CASE');
  const key=JSON.stringify([a.caseId,a.output_id,a.start,a.end,a.kind,a.variable,a.interval,a.extrema,a.baseline_partition,a.comparison_partition,a.leaving,a.entering]);assert(!seen.has(key),'REVIEW_DUPLICATE_ANNOTATION');seen.add(key);
  return {caseId:a.caseId,...lintTrajectoryAnnotation(c,a)};
 });
 return {contract:'BUFFALO_FULL_FACTUAL_LINT_V1',scope:'ANNOTATED_CLAIMS_ONLY',results,
  acceptance:{status:results.some(r=>r.reference_verdict.status!=='supported'||r.sufficiency.status!=='SUFFICIENT_DIRECT_EVIDENCE')?'REVIEW_REQUIRED':'ANNOTATED_CLAIMS_ONLY_NO_BLOCKER',complete_analysis_certified:false,
   action:'Agent may obtain relevant evidence or explicitly limit the claim; no prescribed tool order.'}};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 assert([5,6].includes(process.argv.length),'INPUT_DIR HOST_REPORT REVIEW_JSON [ANNOTATIONS_JSON]');
 const report=JSON.parse(readFileSync(process.argv[3],'utf8'));
 const ledger=fullPilotLedgerForHash(report.ledger.quote_broker.permit.payload.plan_sha256);
 assert(ledger,'REVIEW_FULL_PLAN');
 const {cases}=await loadFullPilotInputs(process.argv[2],{aliases:!!ledger.run_identity,recovery:ledger.phase===FULL_RECOVERY_PHASE,comparisonArm:ledger.comparison_arm??null,comparisonVersion:ledger.fact_contract_version??1});
 const packet=prepareFullReview(report,ledger,cases);
 if(process.argv[5]){
  packet.factual_lint=lintFullReview(packet,JSON.parse(readFileSync(process.argv[5],'utf8')));
  packet.factual_lint_status='ANNOTATED_CLAIMS_CHECKED_NOT_COMPLETE_COVERAGE';
 }
 writeFileSync(process.argv[4],JSON.stringify(packet,null,2)+'\n',{flag:'wx'});
}
