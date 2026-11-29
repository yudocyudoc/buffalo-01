import test from 'node:test';
import assert from 'node:assert/strict';
import {blindPacket,ARMS} from '../c1-parity/semantic-packets.mjs';
import {comparisonHash} from '../../../agent/tools/builtin/c1ParityComparison.js';

const input=()=>({caseId:'A',reference:{samples:3},question:'Compare.',records:ARMS.map((arm,i)=>({arm,text:'synthetic label-control '+i,origin:'real_provider'}))});
const ids=()=>{let i=0;return ()=>String(++i);};
test('BRG-10 explicit controlled dry run and real-label branch',()=>{
 const p=input(),{review,privateKey}=blindPacket(p,{idFactory:ids()});
 assert.equal(review.semantic_accuracy,'pending_annotation'); // label control, NOT real-provider evidence
 assert.deepEqual(Object.keys(review).sort(),['caseId','contract','outputs','question','reference','semantic_accuracy','targets']);
 for(const out of review.outputs){
  assert.deepEqual(Object.keys(out).sort(),['id','text']);
  const k=privateKey.find(k=>k.id===out.id);assert.equal(k.output_sha256,comparisonHash(out.text));assert.equal(k.origin,'real_provider');
 }
 for(const r of p.records)r.origin='controlled_fixture';
 const dry=blindPacket(p,{allowControlled:true,idFactory:ids()});
 assert.equal(dry.review.semantic_accuracy,'not_measured');
 assert(dry.privateKey.every(k=>k.origin==='controlled_fixture'));
});
test('BRG-10 mixed origin cannot enter default blind review',()=>{
 for(const i of [0,1,2]){
  const p=input();p.records[i].origin='controlled_fixture';
  assert.throws(()=>blindPacket(p,{idFactory:ids()}),/CONTROLLED_OUTPUT_NOT_SEMANTIC_EVIDENCE/,'BRG_MUTATION_WITNESS_ORIGIN');
 }
});
test('BRG-10 unknown origin is rejected even in dry run',()=>{
 const p=input();p.records[0].origin='unknown';
 for(const allowControlled of [false,true])assert.throws(()=>blindPacket(p,{allowControlled,idFactory:ids()}),/CONTROLLED_OUTPUT_NOT_SEMANTIC_EVIDENCE/);
});
