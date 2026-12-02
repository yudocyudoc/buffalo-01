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
import {checkPairedTrajectoryEquality} from '../../../infra/full-runtime/ltm-fidelity.mjs';

function parseJson(text){
 if(typeof text!=='string')return null;
 try{return JSON.parse(text);}catch{return null;}
}
const wire=a=>JSON.parse(a.request);
const reply=a=>JSON.parse(a.response).choices[0].message.content;
const evidenceKind=type=>type==='feedback_request'?'feedback':'series';
const hashText=text=>createHash('sha256').update(text).digest('hex');

function observedEvidence(session,attempts,client){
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
   id,{variables:Object.keys(data).filter(k=>k!=='time').map(k=>k.toLowerCase().replace(/\s+/g,'_')),samples:data.time.length}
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
 return {client_delivered:received.map(({payload,...fact})=>fact),client_failed:failed,merlin_delivered:merlin,engines};
}

// Explicit reviewer projection, not an automatic natural-language classifier.
export function lintTrajectoryAnnotation(caseReview,annotation){
 const {output_id,start,end,quote,variable}=annotation;
 const output=caseReview.review.outputs.find(o=>o.id===output_id);
 assert(output&&Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&end>start&&end<=output.text.length,'REVIEW_ANNOTATION_SPAN');
 assert.equal(output.text.slice(start,end),quote,'REVIEW_ANNOTATION_QUOTE');
 assert.equal(annotation.kind,'identical_trajectory','REVIEW_ANNOTATION_KIND');
 const evidence=caseReview.evidence;
 const deliveries=output.actor==='Merlin' ? (evidence?.merlin_delivered??[]) :
  (evidence?.engines??[]).filter(e=>e.attempt_id===output.id).flatMap(e=>e.delivered);
 // A pair must be observed in the exact evidence sent to this actor, not merely in the client cache.
 const reference=caseReview.review.reference;
 const ids=reference.identities.map(i=>i.run_id);
 const delivered=deliveries.filter(d=>d.kind==='series');
 const observed=delivered.some(d=>ids.every(id=>d.run_ids.includes(id))&&
  Object.values(d.series??{}).length===2&&Object.values(d.series).every(s=>s.variables.includes(variable)&&s.samples===reference.samples));
 return {output_id,output_sha256:output.output_sha256,start,end,quote,kind:annotation.kind,variable,
  execution_evidence:observed?'FULL_GRID_PAIR_DELIVERED':'FULL_GRID_PAIR_NOT_ESTABLISHED',
  reference_verdict:checkPairedTrajectoryEquality(reference,variable)};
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
   const evidence=session?observedEvidence(session,attempts,savedRunClient(prepared.selected,ledger.run_identity)):null;
   return {caseId:row.caseId,session_status:session?.status??'NOT_EXECUTED',evidence,
    review:{question:ledger.question,reference:prepared.reference,targets:[...TARGETS],outputs}};
  })};
}

// Explicit annotations are separate from source evidence and never imply complete coverage.
export function lintFullReview(packet,annotations){
 assert(Array.isArray(annotations)&&annotations.length,'REVIEW_ANNOTATIONS_REQUIRED');
 assert(packet.origin!=='controlled_fixture','CONTROLLED_OUTPUT_NOT_SEMANTIC_EVIDENCE');
 const seen=new Set();
 return {contract:'BUFFALO_FULL_FACTUAL_LINT_V1',scope:'ANNOTATED_CLAIMS_ONLY',results:annotations.map(a=>{
  const c=packet.cases.find(c=>c.caseId===a.caseId);assert(c,'REVIEW_UNKNOWN_CASE');
  const key=JSON.stringify([a.caseId,a.output_id,a.start,a.end,a.variable]);assert(!seen.has(key),'REVIEW_DUPLICATE_ANNOTATION');seen.add(key);
  return {caseId:a.caseId,...lintTrajectoryAnnotation(c,a)};
 })};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 assert([5,6].includes(process.argv.length),'INPUT_DIR HOST_REPORT REVIEW_JSON [ANNOTATIONS_JSON]');
 const report=JSON.parse(readFileSync(process.argv[3],'utf8'));
 const ledger=fullPilotLedgerForHash(report.ledger.quote_broker.permit.payload.plan_sha256);
 assert(ledger,'REVIEW_FULL_PLAN');
 const {cases}=await loadFullPilotInputs(process.argv[2],{aliases:!!ledger.run_identity,recovery:ledger.phase===FULL_RECOVERY_PHASE});
 const packet=prepareFullReview(report,ledger,cases);
 if(process.argv[5]){
  packet.factual_lint=lintFullReview(packet,JSON.parse(readFileSync(process.argv[5],'utf8')));
  packet.factual_lint_status='ANNOTATED_CLAIMS_CHECKED_NOT_COMPLETE_COVERAGE';
 }
 writeFileSync(process.argv[4],JSON.stringify(packet,null,2)+'\n',{flag:'wx'});
}
