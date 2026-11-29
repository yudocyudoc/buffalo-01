import test from 'node:test';
import assert from 'node:assert/strict';
import {compareSample} from './evidence-availability.mjs';
test('omitted interior extreme cannot be presented as full saved grid',()=>{
 const r=compareSample([0,9,1],[0,1,2],[0,2]);assert.equal(r.full.max.value,9);assert.equal(r.sample.max.value,1);assert.equal(r.max_value_preserved_exact,false);assert.equal(r.coverage,'SAMPLED_ONLY');
});
test('matching extrema values do not imply all tied times retained',()=>{
 const r=compareSample([1,1,2],[0,1,2],[0,2]);assert.equal(r.min_value_preserved_exact,true);assert.equal(r.min_all_tied_times_preserved,false);
});
test('full saved grid preserves exact extrema and ties',()=>{
 const r=compareSample([1,1,2],[0,1,2],[0,1,2]);assert.equal(r.coverage,'FULL_SAVED_GRID');assert(r.min_all_tied_times_preserved&&r.max_all_tied_times_preserved);
});
