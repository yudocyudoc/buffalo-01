// Exact prior Sol delta artifact; no new provider or simulation.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {verifyCaptureReceipt} from './semantic-packets.mjs';
import {verifyThreeWayReceipt} from './dispatch-history.mjs';
const path=process.argv[2],sha=x=>createHash('sha256').update(x).digest('hex');
assert.equal(sha(readFileSync(path)),'8c725f69841f87289a5427a9c2738da93352a71cb420d2ddd17b59b2f7e0328f');
const entries=execFileSync('unzip',['-Z1',path],{encoding:'utf8'}).trim().split('\n').filter(n=>/(^|\/)guarded-ws-report\.json$/.test(n));
assert.equal(entries.length,1);
const report=JSON.parse(execFileSync('unzip',['-p',path,entries[0]],{maxBuffer:32*1024*1024}));
assert.equal(report.fault,'progress-only');assert.equal(report.status,'PASS');
const attempts=report.ledger.attempts,receipts=report.transport_evidence.receipts;
assert.equal(attempts.length,6);assert.equal(receipts.length,6);
function reconcile(rows){
 return rows.map((receipt,i)=>{
  const a=attempts[i],wire=JSON.parse(a.request),call={wire,wire_sha256:a.request_sha,response:JSON.parse(a.response)},nested=a.kind==='engine';
  assert.equal(a.status,'RETURNED');assert.equal(sha(a.response),a.response_sha);
  verifyCaptureReceipt(receipt,call,{nested,schema:wire.response_format?.json_schema});
  return verifyThreeWayReceipt(a,call,receipt);
 });
}
assert.equal(reconcile(receipts).length,6);
const engines=attempts.flatMap((a,i)=>a.kind==='engine'?[i]:[]);
assert.equal(engines.length,2);
for(const i of engines){
 assert.equal(receipts[i].usage.total_tokens,70);
 for(const value of [71,69,undefined,null,'70']){
  const changed=structuredClone(receipts);
  if(value===undefined)delete changed[i].usage.total_tokens;else changed[i].usage.total_tokens=value;
  assert.throws(()=>reconcile(changed),/ENGINE_RECEIPT_TOTAL_TOKENS_MISMATCH/);
 }
}
const swapped=structuredClone(receipts);[swapped[engines[0]],swapped[engines[1]]]=[swapped[engines[1]],swapped[engines[0]]];assert.notEqual(receipts[engines[0]].request_bytes,receipts[engines[1]].request_bytes);
assert.throws(()=>reconcile(swapped),/RECEIPT_SIZE_MISMATCH/);
const wrongHash=structuredClone(receipts);wrongHash[engines[0]].request_sha256=receipts[engines[1]].request_sha256;
assert.throws(()=>reconcile(wrongHash),/ENGINE_RECEIPT_HASH_MISMATCH/);
console.log('G1_RECEIPT_TOTAL_REGRESSION_PASS '+JSON.stringify({archive:15298375507,original_links:6,engine_receipts:2,total_mutations_rejected:10,swapped_rejected:true,hash_only_rejected:true,live_provider_calls:0}));
