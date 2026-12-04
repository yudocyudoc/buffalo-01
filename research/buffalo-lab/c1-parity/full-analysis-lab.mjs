// Mechanical control through original SD-AI WS and three native engine tools.
import assert from 'node:assert/strict';
import {POLICY} from './semantic-live-plan.mjs';
const markerA='Controlled LTM narrative: distinguish levels from changes.';
const markerM='Which invariant separates the level shift from a change in amplitude?';
const markerE='Loss of dominance is not inactivity. Check both active sample counts.';
const all=['trajectories','structure','activity','relative_scores','dominance','normalization'];
const ids=['baseline','intervention'];
const response=message=>({status:200,body:JSON.stringify({model:POLICY.model,usage:{prompt_tokens:8000,completion_tokens:20,total_tokens:8020},choices:[{finish_reason:message.tool_calls?'tool_calls':'stop',message:{role:'assistant',...message}}]})});
export function makeAnalysisLabResponder(ledger,cases){
 const seen=new Map();
 return ({attempt_id,body})=>{
  const [slot,index]=attempt_id.split(':'),n=Number(index),c=cases[ledger.rows.find(r=>r.id===slot).caseId],wire=JSON.parse(body);
  const a=c.caseId==='A',fact=seen.get(slot),messages=wire.messages.map(m=>m.content).filter(x=>typeof x==='string');
  if(wire.response_format){
   const feedback=c.feedbacks.map((f,i)=>({...f,run_alias:ids[i]}));
   assert(messages.some(m=>[JSON.stringify(feedback),JSON.stringify(feedback,null,2)].some(x=>m.includes(x))),'LAB_BOUND_FEEDBACK_NOT_DELIVERED');
   if(a&&n===3){
    assert(wire.response_format.json_schema.schema?.properties?.narrativeMarkdown||wire.response_format.json_schema.properties?.narrativeMarkdown,'LAB_LTM_SCHEMA');
    return response({content:JSON.stringify({feedbackLoops:[],narrativeMarkdown:markerA})});
   }
   if(a&&n===5){assert(messages.some(m=>m.includes(markerA)),'LAB_MENTOR_DID_NOT_RECEIVE_PRIOR_NARRATIVE');return response({content:JSON.stringify({response:markerM,feedbackInformationRequired:false})});}
   assert(!a&&n===4&&messages.some(m=>m.includes('active_samples')),'LAB_SELDON_CRITIQUE_CONTEXT');
   return response({content:JSON.stringify({response:markerE,feedbackInformationRequired:false})});
  }
  assert(['discuss_with_mentor','generate_ltm_narrative','discuss_model_across_runs','discuss_model_with_seldon'].every(name=>wire.tools.some(t=>t.function.name===name)),'LAB_TOOL_SCOPE');
  const latest=wire.messages.filter(m=>m.role==='tool').at(-1);
  const calls=list=>response({tool_calls:list.map(([name,args],i)=>({type:'function',id:slot+'-'+index+'-'+i,function:{name,arguments:JSON.stringify(args)}}))});
  const one=(name,args)=>calls([[name,args]]);
  const submit=(claims,limits)=>one('client_review_saved_comparison_claims',{claims,limits});
  const read=()=>JSON.parse(latest.content);
  if(n===1)return calls([['get_feedback_information',{runIds:ids}],['client_get_saved_comparison_facts',{sections:all}]]);
  if(n===2){
   const f=read();assert.equal(f.contract,'BUFFALO_SAVED_COMPARISON_FACTS_V2');assert.equal(f.coverage.status,'COMPLETE_REQUESTED_SCOPE');seen.set(slot,f);
   if(a)return one('generate_ltm_narrative',{difficulty:'normal',parameters:{runIds:ids,problemStatement:'Explain the observed saved-grid level shift without inferring amplitude change.'}});
   return submit([{kind:'cycle_active_samples',side:'comparison',loop:'P0/B1',value:0,fact_id:f.fact_id},{kind:'trajectory_endpoint',side:'baseline',variable:'predator_population',endpoint:'final',value:8013.14,decimals:2,fact_id:f.fact_id}],['structure','relative_scores','dominance','limits']);
  }
  if(a){
   if(n===4){assert(latest.content.includes(markerA),'LAB_LTM_RESULT_NOT_CONSUMED');return one('discuss_with_mentor',{prompt:markerA+' Ask a question to check the interpretation against the evidence.',difficulty:'normal',parameters:{runIds:ids}});}
   if(n===6){assert(latest.content.includes(markerM),'LAB_MENTOR_RESULT_NOT_CONSUMED');return submit([{kind:'constant_offset',variable:'inventory',value:10,fact_id:fact.fact_id},{kind:'peak_to_peak_changed',variable:'inventory',changed:false,fact_id:fact.fact_id}],['structure','activity','relative_scores','dominance','limits']);}
   assert.equal(n,7);
  }else{
   if(n===3){
    const r=read();assert.deepEqual(r.claims.map(x=>x.reference_verdict.status),['contradicted','supported']);
    assert.equal(r.claims[0].reference_verdict.observed.active_samples,16);
    return one('discuss_model_across_runs',{prompt:'Critique the preliminary claim B1 is inactive against the review diagnostic and facts: '+JSON.stringify(r)+'\n'+JSON.stringify(fact),difficulty:'normal',runName:'intervention',parameters:{runIds:ids}});
   }
   if(n===5){assert(latest.content.includes(markerE),'LAB_SELDON_RESULT_NOT_CONSUMED');return submit([{kind:'cycle_active_samples',side:'comparison',loop:'P0/B1',value:16,fact_id:fact.fact_id},{kind:'cycle_active_samples',side:'comparison',loop:'P0/B2',value:16,fact_id:fact.fact_id},{kind:'trajectory_endpoint',side:'baseline',variable:'predator_population',endpoint:'final',value:8013.14,decimals:2,fact_id:fact.fact_id},{kind:'structural_cycles_changed',changed:false,fact_id:fact.fact_id}],['relative_scores','dominance','limits']);}
   assert.equal(n,6);
  }
  const r=read();assert.equal(r.status,'ANNOTATED_CLAIMS_ACCEPTED');return response({content:r.approved_terminal});
 };
}
export function summarizeAnalysisLab(report){
 assert.equal(report.status,'PASS');assert.equal(report.origin,'controlled_fixture');assert.equal(report.live_provider_calls,0);
 assert.deepEqual(report.accounting.cases.map(c=>[c.reservations,c.reconciled_attempts,c.engine_reservations]),[[7,7,2],[6,6,1]]);
 const cells=report.sessions.map(s=>({caseId:s.caseId,tools:s.events.map(e=>[e.toolName,e.isError]),review:s.structured_review,closure:s.scientific_closure}));
 assert(cells.every(c=>c.closure.status==='ANNOTATED_CLAIMS_ACCEPTED'&&c.tools.every(([,error])=>!error)));
 assert.deepEqual(cells[1].review.filter(r=>r.result).map(r=>r.result.status),['REVIEW_REQUIRED','ANNOTATED_CLAIMS_ACCEPTED']);
 return {contract:'BUFFALO_ANALYSIS_LAB_CONTROLLED_V1',status:'PASS',cells,accounting:report.accounting,live_provider_calls:0,scientific_effectiveness:'NOT_MEASURED',complete_analysis_certified:false};
}
