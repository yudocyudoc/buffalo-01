import test from 'node:test';
import assert from 'node:assert/strict';
import {computeLtmFacts} from '../../../infra/full-runtime/ltm-fidelity.mjs';
import {checkChange,checkTrajectory,checkCycleMembers,checkPolarity,exactAnnotation,auditFullV1} from './full-archived-fidelity.mjs';
const time=[0,1,2],evidence={mode:'exhaustive',time,loops:[{id:'b1',partition:0,polarity:'B',signed:[0,-1,-1]}]};
const facts=values=>computeLtmFacts({time,x:values},evidence);
test('V1 checks signed changes only on exact compatible saved grids',()=>{
 const a=facts([10,8,6]),b=facts([10,9,8]),c={kind:'paired_change',variable:'x',start:0,end:2,direction:'decrease'};
 assert.equal(checkChange(a,c,b).status,'supported');
 assert.equal(checkChange(b,c,a).status,'contradicted');
 assert.equal(checkChange(facts([10,10,11]),c,facts([10,11,12])).status,'contradicted');
 assert.equal(checkChange(a,c,facts([10,10,10])).status,'contradicted');
 const increase={...c,direction:'increase'};
 assert.equal(checkChange(facts([10,11,12]),increase,facts([10,10,11])).status,'supported');
 assert.equal(checkChange(b,increase,a).status,'contradicted');
 assert.equal(checkChange(a,{...c,end:1.5},b).status,'unverified');
 assert.equal(checkChange(a,c,{...b,time:[0,1,3]}).status,'unverified');
 assert.equal(checkChange(a,{...c,kind:'absolute_activity'},b).status,'unverified');
});
test('V1 trajectory claims require both endpoints and the asserted direction',()=>{
 const claim={kind:'trajectory',variable:'x',start:0,end:2,from:10,to:12,direction:'increase',decimals:0};
 assert.equal(checkTrajectory(facts([10,11,12.2]),claim).status,'supported');
 const wrongStart=checkTrajectory(facts([11,11.5,12]),claim);
 assert.equal(wrongStart.status,'contradicted');
 assert.equal(wrongStart.observed.initial.status,'contradicted');
 assert.equal(wrongStart.observed.final.status,'supported');
 assert.equal(checkTrajectory(facts([13,12.5,12]),claim).observed.direction.status,'contradicted');
 assert.equal(checkTrajectory(facts([10,11,13]),claim).observed.final.status,'contradicted');
 assert.equal(checkTrajectory(facts([10,11,12]),{...claim,end:1.5}).status,'unverified');
});
test('V1 cycle mechanism is checked independently of coalition dominance',()=>{
 const e={loops:[{id:'b6',partition:0,cycle:['food','food_regeneration_rate']}]};
 const claim={partition:0,loop:'b6',members:['food','food_regeneration_rate']};
 assert.equal(checkCycleMembers(e,claim).status,'supported');
 assert.deepEqual(checkCycleMembers(e,{...claim,members:['food_availability','food_consumption_rate']}),
  {status:'contradicted',observed:{cycle:['food','food_regeneration_rate']}});
 assert.equal(checkCycleMembers(e,{...claim,partition:1}).status,'unverified');
});
test('V1 polarity is not inferred from stock trend; unknown samples stay unknown',()=>{
 const a=facts([1,2,3]),c={partition:0,start:1,end:2,polarity:'R'};
 assert.equal(checkPolarity(a,evidence,c).status,'contradicted');
 assert.equal(checkPolarity(a,evidence,{...c,polarity:'B'}).status,'supported');
 assert.equal(checkPolarity(a,evidence,{...c,start:0,polarity:'B'}).status,'unverified');
 assert.throws(()=>exactAnnotation('abc abc','abc'),/V1_ANNOTATION_SPAN/);
 assert.throws(()=>exactAnnotation('abc','missing'),/V1_ANNOTATION_SPAN/);
});
const input=process.env.BUFFALO_V1_INPUT,zip=process.env.BUFFALO_V1_LIVE_ZIP;
test('V0/V1 archived Full real A/E regression, no new inference', {skip:!input||!zip},async()=>{
 const r=await auditFullV1(input,zip),byId=Object.fromEntries(r.v1.claims.map(c=>[c.id,c.status]));
 assert.deepEqual(byId,{A1:'contradicted',A2:'contradicted',M1:'supported',M2:'supported',M3:'supported',M4:'supported',M5:'contradicted',M6:'supported',M7:'unverified',S1:'unverified',S2:'supported',S2B6:'contradicted',S3:'contradicted',S4:'unverified'});
 assert.deepEqual(r.v1.counts,{supported:6,contradicted:5,unverified:3});
 const byClaim=new Map(r.v1.claims.map(c=>[c.id,c]));
 for(const id of ['M1','M2','M3'])assert.deepEqual(Object.values(byClaim.get(id).observed).map(c=>c.status),['supported','supported','supported']);
 assert.deepEqual(byClaim.get('S2B6').observed.cycle,['food','food_regeneration_rate']);
 assert.deepEqual(r.v1.controls.map(c=>c.status),['supported','supported','supported','contradicted','supported','supported']);
 assert.equal(r.v1.run_id_errors.length,3);
 const [a,e]=r.v1.evidence;
 assert.equal(a.client_failed.length,3);
 assert.deepEqual(a.merlin_delivered,[]);
 assert.deepEqual(a.engines,[]);
 assert.deepEqual(e.client_delivered.map(f=>f.kind),['feedback','series']);
 assert.deepEqual(e.merlin_delivered.map(f=>f.kind),['series']);
 assert.deepEqual(e.engines[0].delivered.map(f=>f.kind),['feedback','series']);
 assert.deepEqual(r.v1.omissions.map(o=>o.caseId),['A']);
 assert(r.v1.omissions[0].targets.includes('dominance'));
 assert.equal(r.live_provider_calls,0);assert.equal(r.new_simulations,0);
});

import {auditAliasRun} from './full-alias-archived-regression.mjs';
import {checkPairedTrajectoryEquality} from '../../../infra/full-runtime/ltm-fidelity.mjs';
test('Paired equality distinguishes translated levels from identical trajectories',()=>{
 const reference={samples:3,trajectories:[{variable:'x',delta:{min:{value:10},max:{value:10},max_abs:10}}]};
 assert.equal(checkPairedTrajectoryEquality(reference,'x').status,'contradicted');
 assert.equal(checkPairedTrajectoryEquality(reference,'missing').status,'unverified');
 assert.equal(checkPairedTrajectoryEquality({...reference,trajectories:[{variable:'x',delta:{min:{value:0},max:{value:0},max_abs:0}}]},'x').status,'supported');
});
test('Archived alias A/E: six invalid arguments rejected before handler, two false equality claims', {skip:!input||!process.env.BUFFALO_ALIAS_LIVE_ZIP},async()=>{
 const r=await auditAliasRun(input,process.env.BUFFALO_ALIAS_LIVE_ZIP);
 assert.equal(r.rejected.length,6);assert.equal(r.valid_control.handler_invocations,1);assert.equal(r.lint.results.length,2);
});


import {auditV3} from './full-v3-archived-regression.mjs';
import {claimEvidenceSufficiency} from './full-review-evidence.mjs';
import {checkPairedComparisonClaim} from '../../../infra/full-runtime/ltm-fidelity.mjs';
test('Claim sufficiency checks actor, exact variable and saved time coverage, not count alone',()=>{
 const grid=[0,1,2], reference={samples:3,identities:[{run_id:'a'},{run_id:'b'}]};
 const series={request_id:'r',kind:'series',run_ids:['a','b'],series:{baseline:{variables:['x'],time:grid,samples:3},intervention:{variables:['x'],time:grid,samples:3}}};
 const c={review:{reference,saved_grid:grid},evidence:{merlin_delivered:[{...series,attempt_id:'slot:3'}],engines:[{attempt_id:'slot:2',delivered:[]}]}};
 const claim={kind:'peak_to_peak_changed',variable:'x',start:0,end:2,changed:true};
 const merlin={actor:'Merlin',id:'slot:4'};
 assert.equal(claimEvidenceSufficiency(c,merlin,claim).status,'SUFFICIENT_DIRECT_EVIDENCE');
 assert.equal(claimEvidenceSufficiency(c,{actor:'nested_engine',id:'slot:2'},claim).status,'DIRECT_EVIDENCE_NOT_ESTABLISHED');
 assert.equal(claimEvidenceSufficiency(c,merlin,{...claim,variable:'y'}).status,'DIRECT_EVIDENCE_NOT_ESTABLISHED');
 series.series.intervention.time=[0,1,3];
 assert.equal(claimEvidenceSufficiency(c,merlin,claim).status,'DIRECT_EVIDENCE_NOT_ESTABLISHED');
 assert.equal(claimEvidenceSufficiency(c,merlin,{...claim,end:1}).status,'SUFFICIENT_DIRECT_EVIDENCE');
 assert.equal(claimEvidenceSufficiency(c,{actor:'Merlin',id:'slot:1'},claim).status,'DIRECT_EVIDENCE_NOT_ESTABLISHED');
});
test('V3 paired range does not confuse translated levels or a partial interval with amplitude change',()=>{
 const ref={samples:3,trajectories:[{variable:'x',baseline:{min:{value:0,times:[0]},max:{value:2,times:[2]}},comparison:{min:{value:10,times:[0]},max:{value:12,times:[2]}}}]};
 const claim={kind:'peak_to_peak_changed',variable:'x',start:0,end:2,changed:true};
 assert.equal(checkPairedComparisonClaim(ref,claim,[0,1,2]).status,'contradicted');
 assert.equal(checkPairedComparisonClaim(ref,{...claim,changed:false},[0,1,2]).status,'supported');
 assert.equal(checkPairedComparisonClaim(ref,{...claim,end:1},[0,1,2]).status,'unverified');
 assert.equal(checkPairedComparisonClaim(ref,{...claim,kind:'extrema_times_changed'},[0,1,2]).status,'contradicted');
});
test('V3 archived A/E sufficiency and factual claims, including preserved coalition shift', {skip:!input||!process.env.BUFFALO_V3_LIVE_ZIP},async()=>{
 const r=await auditV3(input,process.env.BUFFALO_V3_LIVE_ZIP);
 assert.equal(r.lint.results.length,11);assert.equal(r.lint.results.filter(x=>x.reference_verdict.status==='contradicted').length,8);
 assert.equal(r.lint.results.filter(x=>x.reference_verdict.status==='supported').length,2);
 assert.equal(r.lint.results.filter(x=>x.reference_verdict.status==='unverified').length,1);
 assert.equal(r.live_provider_calls,0);assert.equal(r.new_simulations,0);
});
