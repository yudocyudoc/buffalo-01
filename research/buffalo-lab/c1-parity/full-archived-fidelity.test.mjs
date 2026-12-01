import test from 'node:test';
import assert from 'node:assert/strict';
import {computeLtmFacts} from '../../../infra/full-runtime/ltm-fidelity.mjs';
import {checkChange,checkPolarity,exactAnnotation,auditFullV1} from './full-archived-fidelity.mjs';
const time=[0,1,2],evidence={mode:'exhaustive',time,loops:[{id:'b1',partition:0,polarity:'B',signed:[0,-1,-1]}]};
const facts=values=>computeLtmFacts({time,x:values},evidence);
test('V1 checks signed changes only on exact compatible saved grids',()=>{
 const a=facts([10,8,6]),b=facts([10,9,8]),c={kind:'paired_change',variable:'x',start:0,end:2,direction:'decrease'};
 assert.equal(checkChange(a,c,b).status,'supported');
 assert.equal(checkChange(b,c,a).status,'contradicted');
 assert.equal(checkChange(a,{...c,end:1.5},b).status,'unverified');
 assert.equal(checkChange(a,c,{...b,time:[0,1,3]}).status,'unverified');
 assert.equal(checkChange(a,{...c,kind:'absolute_activity'},b).status,'unverified');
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
 assert.deepEqual(byId,{A1:'contradicted',A2:'contradicted',M1:'supported',M2:'supported',M3:'supported',M4:'supported',M5:'contradicted',M6:'supported',M7:'unverified',S1:'unverified',S2:'supported',S3:'contradicted',S4:'unverified'});
 assert.deepEqual(r.v1.counts,{supported:6,contradicted:4,unverified:3});
 assert.deepEqual(r.v1.controls.map(c=>c.status),['supported','supported','supported','contradicted','supported','supported']);
 assert.equal(r.v1.run_id_errors.length,3);
 assert.equal(r.live_provider_calls,0);assert.equal(r.new_simulations,0);
});
