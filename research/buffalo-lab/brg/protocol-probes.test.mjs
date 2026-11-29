import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {PINS,sha,makeLedger,verifyAcceptedCapture} from '../c1-parity/semantic-live-plan.mjs';
import {PLAN_HASH,verifyDisabledLedger} from '../c1-parity/semantic-dispatch-guard.mjs';
import {SOURCE,prepareAcceptedCase,ABLATION_SYSTEM} from '../c1-parity/semantic-packets.mjs';
import {PLAN} from '../c1-parity/intervention-families.mjs';

const here=dirname(fileURLToPath(import.meta.url)),input=realpathSync(process.env.BRG_ARTIFACT_DIR??'');
const pins=JSON.parse(readFileSync(join(here,'artifacts.json'),'utf8'));
const hash=x=>createHash('sha256').update(x).digest('hex');
function bytes(file,name){
 const p=pins.find(x=>x.file===file);assert(p);
 const path=join(input,file);assert.equal(hash(readFileSync(path)),p.sha256,'BRG_ARCHIVE_HASH');
 return execFileSync('unzip',['-p',path,name],{maxBuffer:32*1024*1024});
}
const read=(f,n)=>JSON.parse(bytes(f,n));
const raw=bytes('families.zip','c1-parity-families-false-false-false-false-false-false-false-true.json'),families=JSON.parse(raw);
const ledger=read('plan.zip','ledger.json');
const capture=id=>read(id+'.zip','semantic-capture-'+id+'.json');
const pinA=PINS.find(p=>p.caseId==='A');
function stripSystem(wire){return {...wire,messages:wire.messages.filter(m=>m.role!=='system')};}
test('BRG-11 frozen six-case ledger and matched candidates',async()=>{
 assert.equal(pins.find(p=>p.file==='families.zip').sha256,SOURCE.archive_sha256);
 const prepared=[];
 for(const p of PINS){
  const c=capture(p.caseId),pin=pins.find(x=>x.file===p.caseId+'.zip');
  assert.equal(pin.artifact_id,p.artifact);assert.equal(pin.sha256,p.archive_sha256);
  assert.equal(c.source_json_sha256,hash(raw));
  const result=await verifyAcceptedCapture(families,c,p);prepared.push(result);
  const a=result.candidates.ile_direct_full_feedback.wire,b=result.candidates.ile_system_ablation.wire;
  assert.deepEqual(a,c.calls[4].wire);assert.deepEqual(stripSystem(a),stripSystem(b));
  assert.equal(b.messages.find(m=>m.role==='system').content,ABLATION_SYSTEM);
  assert.notEqual(a.messages.find(m=>m.role==='system').content,ABLATION_SYSTEM);
 }
 const rebuilt=makeLedger(prepared);
 assert.deepEqual(rebuilt,ledger);assert.equal(rebuilt.plan_sha256,PLAN_HASH);
 assert.deepEqual(verifyDisabledLedger(ledger),ledger.rows);
 assert.equal(ledger.rows.length,18);assert.equal(ledger.rows.filter(r=>r.phase==='pilot').length,6);
 assert.equal(ledger.rows.filter(r=>r.phase==='remaining').length,12);
 assert.equal(ledger.rows.filter(r=>r.phase==='pilot').reduce((n,r)=>n+r.max_calls,0),16);
 assert.equal(ledger.rows.reduce((n,r)=>n+r.max_calls,0),48);
 console.log('BRG_FROZEN_PROTOCOL '+JSON.stringify({cases:prepared.length,slots:18,pilot_slots:6,remaining_slots:12,pilot_call_ceiling:16,total_call_ceiling:48,authorization:null,execution:'DISABLED',plan_sha256:PLAN_HASH}));
});
test('BRG-11 stale digest cannot hide changed question',()=>{
 const l=structuredClone(ledger);l.question+=' altered';
 assert.throws(()=>verifyDisabledLedger(l),undefined,'BRG_MUTATION_WITNESS_FROZEN_PLAN');
});
test('BRG-11 rehashed ledger and authorization changes rejected',()=>{
 const l=structuredClone(ledger);l.question+=' altered';
 const {plan_sha256,execution,authorization,attempts,live_provider_calls,max_completion_tokens_total,pilot_max_completion_tokens,...plan}=l;
 l.plan_sha256=sha(plan);assert.notEqual(l.plan_sha256,PLAN_HASH);assert.throws(()=>verifyDisabledLedger(l));
 for(const change of [x=>x.authorization={mode:'CONTROLLED_FIXTURE_ONLY'},x=>x.execution='ENABLED',x=>x.attempts=[{status:'RETURNED'}],x=>x.live_provider_calls=1,x=>x.pilot_max_completion_tokens++]){const c=structuredClone(ledger);change(c);assert.throws(()=>verifyDisabledLedger(c));}
});
test('BRG-11 altered candidate cannot pass accepted capture',async()=>{
 const c=capture('A'),candidate=c.candidates.ile_system_ablation;
 candidate.wire.messages.find(m=>m.role==='user').content+=' changed evidence';candidate.wire_sha256=sha(candidate.wire);
 await assert.rejects(verifyAcceptedCapture(families,c,pinA));
});

// Exact-marker scanner over whole recorded effective request (not reviewer packet).
// It is deliberately not a paraphrase detector, and does not ban shared facts.
const marker='BUFFALO_INTERVENTION_REFERENCE_V1';
function scan(wire){
 const serialized=JSON.stringify(wire);
 assert(!serialized.includes(marker),'BRG_REFERENCE_MARKER');
 for(const p of PLAN)assert(!serialized.includes(JSON.stringify(p.hypothesis).slice(1,-1)),'BRG_EXACT_HYPOTHESIS');
}
test('BRG-12 archived wires exclude exact evaluator-only markers',()=>{
 let guided=0,candidates=0,guarded=0,direct=0;
 for(const p of PINS){
  const c=capture(p.caseId);assert.equal(c.origin,'controlled_fixture');assert.equal(c.semantic_accuracy,'not_measured');
  assert.equal(c.calls.length,6);assert.equal(Object.keys(c.candidates).length,2);
  for(const a of c.calls){scan(a.wire);guided++;}
  for(const a of Object.values(c.candidates)){assert.equal(a.status,'NOT_DISPATCHED');scan(a.wire);candidates++;}
 }
 for(const id of ['A','E']){const c=read('guarded-ws.zip','ws-'+id+'.json');assert.equal(c.calls.length,6);for(const a of c.calls){scan(a.wire);guarded++;}}
 const report=read('guarded-ws.zip','guarded-ws-report.json');
 for(const d of report.direct){const a=report.ledger.attempts.find(a=>a.id===d.attempt_id);assert(a);assert.equal(hash(a.request),a.request_sha);scan(JSON.parse(a.request));direct++;}
 assert.deepEqual({guided,candidates,guarded,direct},{guided:36,candidates:12,guarded:12,direct:4});
 console.log('BRG_WIRE_MARKER_AUDIT '+JSON.stringify({guided,candidates,guarded,direct,current_ws_executed:false,semantic_leakage_not_certified:true}));
});
function rehashedDiagnostic(suffix){
 const c=capture('A'),call=c.calls[3],receipt=c.receipts[3];
 call.wire.messages.find(m=>m.role==='user').content+=suffix;
 call.wire_sha256=sha(call.wire);receipt.request_sha256=call.wire_sha256;receipt.request_bytes=Buffer.byteLength(JSON.stringify(call.wire),'utf8');
 return c;
}
test('BRG-12 benign rehashed diagnostic capture is accepted',async()=>{
 // This is an in-memory validator test, not a replacement for an archive.
 const c=rehashedDiagnostic('\nAdditional ordinary diagnostic text.');
 await verifyAcceptedCapture(families,c,pinA);
});
test('BRG-12 rehashed nested reference marker is rejected',async()=>{
 const c=rehashedDiagnostic('\n'+marker);
 await assert.rejects(verifyAcceptedCapture(families,c,pinA),undefined,'BRG_MUTATION_WITNESS_REFERENCE_LEAK');
});
test('BRG-12 stored source tamper is rejected',async()=>{
 const f=structuredClone(families),c=f.cases.find(x=>x.id==='A');
 c.runs[0].originals.runBody+=' ';
 await assert.rejects(prepareAcceptedCase(f,'A'),/REFERENCE_RECORD_IDENTITY/);
});
test('BRG-12 wire scanner rejects markers and hypotheses across roles',()=>{
 for(const role of ['system','user','assistant','tool']){
  scan({messages:[{role,content:'Ordinary diagnostic text.'}]});
  assert.throws(()=>scan({messages:[{role,content:marker}]}),/BRG_REFERENCE_MARKER/);
  for(const p of PLAN)assert.throws(()=>scan({messages:[{role,content:p.hypothesis}]}),/BRG_EXACT_HYPOTHESIS/);
 }
});
