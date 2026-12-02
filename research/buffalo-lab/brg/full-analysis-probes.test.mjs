import test from 'node:test';
import assert from 'node:assert/strict';
import {calculatedFacts,createStructuredReview} from '../c1-parity/full-calculated-facts.mjs';
import {sha} from '../c1-parity/semantic-live-plan.mjs';

function fixture(){
 const time=[0,1,2],series={time,inventory:[1,2,3],demand:[2,2,2]};
 const extrema=(value,times=time)=>({value,times});
 const trajectory={variable:'inventory',baseline:{initial:1,final:3,min:extrema(1,[0]),max:extrema(3,[2])},comparison:{initial:11,final:13,min:extrema(11,[0]),max:extrema(13,[2])},delta:{min:extrema(10),max:extrema(10),max_abs:10}};
 return {caseId:'synthetic',evidence_sha256:'a'.repeat(64),selected:[{run:{series},model:{variables:[{name:'Inventory'},{name:'Demand'}]}}],feedbacks:[{normalization:'n'},{normalization:'n'}],reference:{samples:3,time_units:'day',identities:[{run_id:'a'},{run_id:'b'}],trajectories:[trajectory],structural_cycles:{shared:[],added:[],removed:[]}}};
}
const request={sections:['trajectories','structure'],variables:['Inventory','Demand']};
test('BRG-13 broad fact requests preserve exact scope and distinguish absent variables',()=>{
 const p=fixture(),v=calculatedFacts(p,request,{version:2});
 assert.equal(v.coverage.status,'PARTIAL');
 assert.deepEqual(v.scope.variables,['inventory']);
 assert.deepEqual(v.coverage.unreturned_variables,[{requested:'Demand',reason:'NOT_IN_SELECTED_REFERENCE'}]);
 const all=calculatedFacts(p,{sections:['trajectories']},{version:2});
 assert.deepEqual(all.facts.trajectories[0].delta.min.times,{kind:'ALL_SAVED_GRID_TIMES',count:3,time_sha256:sha([0,1,2])});
 assert.equal(all.facts.trajectories[0].delta.min.value,10);
 const rejected=calculatedFacts(p,{sections:['trajectories'],variables:['Demand']},{version:2});
 assert.equal(rejected.status,'REQUEST_REJECTED');assert.equal(rejected.fact_id,undefined);
});
test('BRG-13 calculated fact identity is not evidence of delivery',()=>{
 const p=fixture(),r=createStructuredReview(p,{version:2});
 const fact=r.handle({toolName:'get_saved_comparison_facts',arguments:{sections:['trajectories']}},[],[]);
 const review={toolName:'review_saved_comparison_claims',arguments:{claims:[{kind:'constant_offset',variable:'inventory',value:10,fact_id:fact.fact_id}],limits:['structure','activity','relative_scores','dominance','limits']}};
 const content=JSON.stringify(fact,null,2),event={toolName:'client_get_saved_comparison_facts',callId:'f',isError:false,result:[{type:'text',text:content}]};
 const absent=r.handle(review,[{kind:'planner',request:JSON.stringify({messages:[]})}],[event]);
 assert.equal(absent.claims[0].execution_evidence,'REQUESTED_SCOPE_FACTS_NOT_ESTABLISHED','BRG_MUTATION_WITNESS_FACT_DELIVERY');
 const delivered=[{kind:'planner',request:JSON.stringify({messages:[{role:'tool',tool_call_id:'f',content}]})}];
 const yes=r.handle(review,delivered,[event]);assert.equal(yes.status,'ANNOTATED_CLAIMS_ACCEPTED');
});
test('BRG-13 structured closure rejects extra claims and preserves contradictions',()=>{
 const p=fixture(),r=createStructuredReview(p,{version:2});
 const fact=r.handle({toolName:'get_saved_comparison_facts',arguments:{sections:['trajectories']}},[],[]);
 const content=JSON.stringify(fact,null,2),event={toolName:'client_get_saved_comparison_facts',callId:'f',isError:false,result:[{type:'text',text:content}]};
 const history=[{kind:'planner',request:JSON.stringify({messages:[{role:'tool',tool_call_id:'f',content}]})}];
 const review=value=>({toolName:'review_saved_comparison_claims',arguments:{claims:[{kind:'constant_offset',variable:'inventory',value,fact_id:fact.fact_id}],limits:['structure','activity','relative_scores','dominance','limits']}});
 const yes=r.handle(review(10),history,[event]);assert.equal(yes.status,'ANNOTATED_CLAIMS_ACCEPTED');
 assert.doesNotThrow(()=>r.assertTerminal(yes.approved_terminal));
 assert.throws(()=>r.assertTerminal(yes.approved_terminal+' extra'),/FULL_STRUCTURED_TERMINAL_NOT_APPROVED/);
 const no=r.handle(review(11),history,[event]);assert.equal(no.claims[0].reference_verdict.status,'contradicted');
 assert.throws(()=>r.assertTerminal(yes.approved_terminal),/FULL_STRUCTURED_TERMINAL_NOT_APPROVED/);
});
