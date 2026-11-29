import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {performance} from 'node:perf_hooks';
import {FixtureDispatchGuard,fixtureAuthorization} from '../c1-parity/semantic-dispatch-guard.mjs';
import {verifyThreeWayReceipt} from '../c1-parity/dispatch-history.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const root=realpathSync(join(here,'../../..'));
const input=realpathSync(process.env.BRG_ARTIFACT_DIR??'');
const pins=JSON.parse(readFileSync(join(here,'artifacts.json'),'utf8'));
const hash=x=>createHash('sha256').update(x).digest('hex');
function bytes(file,name){
 const pin=pins.find(p=>p.file===file);assert(pin);
 const path=join(input,file);assert.equal(hash(readFileSync(path)),pin.sha256,'BRG_ARCHIVE_HASH');
 return execFileSync('unzip',['-p',path,name],{maxBuffer:32*1024*1024});
}
const read=(f,n)=>JSON.parse(bytes(f,n));
const ledger=read('plan.zip','ledger.json'),a=read('A.zip','semantic-capture-A.json'),e=read('E.zip','semantic-capture-E.json');
const context={caseId:a.caseId,evidence_sha256:a.evidence_sha256,question:a.question,ids:a.manifest.runs.map(r=>r.run_id),names:a.manifest.variables,manifest:a.manifest,behavior:a.behavior,feedbacks:a.feedback};
const call={slotId:ledger.rows[0].id,kind:'planner',wire:a.calls[0].wire,context};
const response=JSON.stringify(a.calls[0].response);
const strict={templates:{A:a.calls,E:e.calls}},history={events:[],runInfo:{runs:[]}};
async function withGuard(fn,options,budget=500000000){
 const dir=mkdtempSync(join(tmpdir(),'brg-dispatch-')),path=join(dir,'fixture.sqlite');
 let g;
 try{g=new FixtureDispatchGuard(path,ledger,fixtureAuthorization(budget),options);await fn(g,path);}
 finally{try{g?.close()}catch{}rmSync(dir,{recursive:true,force:true});}
}
test('BRG-04 synchronous deadline rejects and retains reservation',async()=>{
 await withGuard(async g=>{
  let n=0;
  await assert.rejects(g.dispatch(call,()=>{n++;const until=performance.now()+80;while(performance.now()<until){}return response;},{timeoutMs:20}),/HOST_DISPATCH_DEADLINE/,'BRG_MUTATION_WITNESS_DEADLINE');
  const s=g.snapshot();assert.equal(n,1);assert.equal(s.attempts.length,1);assert.equal(s.attempts[0].status,'FAILED_OR_AMBIGUOUS');assert.equal(s.attempts[0].charged,null);assert(s.attempts[0].reserved>0);assert.equal(s.attempts[0].response,response);assert(s.halted);
 });
});
test('BRG-04 valid dispatch settles',async()=>{
 await withGuard(async(g,path)=>{
  const r=await g.dispatch(call,packet=>{
   const db=new DatabaseSync(path,{readOnly:true});try{const row=db.prepare('SELECT * FROM attempts WHERE id=?').get(packet.attempt_id);assert.equal(row.status,'RESERVED');assert.equal(row.request,packet.request);assert.equal(row.request_sha,packet.request_sha256);}finally{db.close()}
   return response;
  });
  assert.equal(r.status,'RETURNED');const s=g.snapshot();assert.equal(s.attempts[0].status,'RETURNED');assert(s.attempts[0].charged>0);assert.equal(s.halted,null);
 });
});
test('BRG-04 async late completion cannot settle',async()=>{
 await withGuard(async g=>{
  let release;const late=new Promise(r=>release=r);
  await assert.rejects(g.dispatch(call,()=>late,{timeoutMs:25}),/HOST_DISPATCH_DEADLINE/);
  const before=g.snapshot();assert.equal(before.attempts[0].charged,null);assert(before.attempts[0].reserved>0);
  release(response);await new Promise(r=>setImmediate(r));assert.deepEqual(g.snapshot(),before);
 });
});
test('BRG-05 existing pinned dispatch fault suite',()=>{
 const stdout=execFileSync(process.execPath,['--import',join(root,'research/buffalo-lab/c1/offline-guard.mjs'),join(here,'../c1-parity/dispatch-faults.mjs'),input],{cwd:root,encoding:'utf8',timeout:45000,maxBuffer:1024*1024});
 assert(stdout.includes('C1_STRICT_REJECTION_PRESERVES_SETTLED_PASS'));
 assert(stdout.includes('C1_STRICT_REJECTION_PRESERVES_OUTSTANDING_PASS'));
 const matches=stdout.split('\n').filter(l=>l.startsWith('C1_SEMANTIC_DISPATCH_FAULTS_PASS '));assert.equal(matches.length,1);
 const result=JSON.parse(matches[0].slice('C1_SEMANTIC_DISPATCH_FAULTS_PASS '.length));
 assert.equal(result.probes,17);assert.equal(result.live_provider_calls,0);console.log('BRG_REUSED_FAULT_PROBES '+JSON.stringify(result));
});
test('BRG-05 settled attempt and history survive full reopen',async()=>{
 await withGuard(async(g,path)=>{
  await g.dispatch(call,()=>response,{history});
  const settled=g.snapshot();
  let n=0;await assert.rejects(g.dispatch({...call,wire:a.calls[1].wire},()=>{n++;return response}),/WS_HISTORY_REQUIRED/);
  const after=g.snapshot();assert.equal(n,0);assert.deepEqual(after.attempts,settled.attempts);assert.deepEqual(after.attempt_history,settled.attempt_history);
  assert.equal(after.preflight_rejections.length,1);
  const reopened=new FixtureDispatchGuard(path,ledger,fixtureAuthorization(),strict);
  try{assert.deepEqual(reopened.snapshot(),after);}finally{reopened.close();}
 },strict);
});
test('BRG-05 outstanding reservation precedes invalid history',async()=>{
 await withGuard(async(owner,path)=>{
  const other=new FixtureDispatchGuard(path,ledger,fixtureAuthorization(),strict);
  let release,n=0;const waiting=new Promise(r=>release=r);
  let pending;
  try{
   pending=owner.dispatch(call,()=>{n++;return waiting},{history});
   const outcome=assert.rejects(pending,/HALTED_DURING_DISPATCH/);
   const before=owner.snapshot();assert.equal(before.attempts[0].status,'RESERVED');
   // Both history and the outstanding reservation are invalid. The latter
   // must block earlier; do not force reachability of the later history check.
   await assert.rejects(other.dispatch(call,()=>{n++;return response},{history:{events:null}}),/OUTSTANDING_RESERVATION/);
   const after=other.snapshot();assert.deepEqual(after.attempts,before.attempts);assert.deepEqual(after.attempt_history,before.attempt_history);
   assert.equal(after.preflight_rejections.length,1);assert.match(after.preflight_rejections[0].error,/OUTSTANDING_RESERVATION/);
   release(response);await outcome;assert.equal(n,1);
   const end=owner.snapshot();assert.equal(end.attempts[0].charged,null);assert.equal(end.attempts[0].reserved,before.attempts[0].reserved);assert.equal(end.attempts[0].status,'FAILED_OR_AMBIGUOUS');assert.deepEqual(end.attempt_history,before.attempt_history);
  }finally{release(response);if(pending)await pending.catch(()=>{});other.close();}
 },strict);
});
test('BRG-06 strict rejection does not invoke fixture',async()=>{
 await withGuard(async g=>{
  let n=0;const fixture=()=>{n++;return response};
  await assert.rejects(g.dispatch(call,fixture),/WS_HISTORY_REQUIRED/);
  const s=g.snapshot();assert.equal(n,0);assert.equal(s.attempts.length,0);assert.equal(s.preflight_rejections.length,1);assert.equal(s.halted,'PRE_DISPATCH_REJECTED');
  await assert.rejects(g.dispatch(call,fixture,{history}),/PILOT_HALTED/);assert.equal(n,0);
 },strict);
});
test('BRG-06 historical WS evidence reconciles with SQLite',()=>{
 const report=read('guarded-ws.zip','guarded-ws-report.json'),snap=report.ledger;
 assert.equal(report.contract,'BUFFALO_GUARDED_WS_FIXTURE_V1');assert.equal(report.status,'PASS');assert.equal(report.origin,'controlled_fixture');
 assert.equal(snap.halted,null);assert.equal(snap.attempts.length,16);assert.equal(snap.preflight_rejections.length,0);
 assert.equal(snap.slots.filter(s=>s.status==='RETURNED').length,6);assert.equal(snap.slots.filter(s=>s.status==='HELD').length,12);
 assert.equal(report.ws.length,2);assert.equal(report.direct.length,4);assert.equal(snap.attempt_history.length,12);
 assert.deepEqual(report.history.map(h=>h.linked_actions),[0,1,2,3,0,1,2,3]);
 const seen=new Set();let engines=0;
 for(const w of report.ws){
  assert(['A','E'].includes(w.caseId));const c=read('guarded-ws.zip','ws-'+w.caseId+'.json');
  assert.equal(c.caseId,w.caseId);assert.equal(c.merlin.session_id,w.session);assert.equal(c.calls.length,6);assert.equal(c.receipts.length,6);
  const rows=snap.attempts.filter(r=>r.slot===w.slot);assert.equal(rows.length,6);
  for(let i=0;i<rows.length;i++){
   const row=rows[i],call=c.calls[i];assert(!seen.has(row.id));seen.add(row.id);assert.equal(row.seq,i+1);assert.equal(row.status,'RETURNED');assert.equal(hash(row.response),row.response_sha);assert.deepEqual(JSON.parse(row.response),call.response);
   const receipt=verifyThreeWayReceipt(row,call,c.receipts[i]);assert.deepEqual(receipt,w.receiptLinks[i]);if(receipt.status==='HOST_CAPTURE_ENGINE_RECEIPT_MATCH')engines++;
  }
 }
 assert.equal(engines,4);
 for(const d of report.direct){const row=snap.attempts.find(r=>r.id===d.attempt_id);assert(row&&!seen.has(row.id));seen.add(row.id);assert.equal(row.slot,d.slot);assert.equal(row.kind,'engine');assert.equal(row.status,'RETURNED');assert.equal(hash(row.request),row.request_sha);assert.equal(hash(row.response),row.response_sha);const pin=ledger.rows.find(r=>r.id===d.slot);assert.equal(row.request_sha,pin.wire_sha256);}
 assert.equal(seen.size,16);
 const dir=mkdtempSync(join(tmpdir(),'brg-historical-db-'));
 try{
  const path=join(dir,'pilot.sqlite');writeFileSync(path,bytes('guarded-ws.zip','pilot.sqlite'));
  const db=new DatabaseSync(path,{readOnly:true});
  try{
   for(const [table,order] of [['attempts','rowid'],['slots','rowid'],['attempt_history','rowid'],['preflight_rejections','id']]){
    const actual=db.prepare('SELECT * FROM '+table+' ORDER BY '+order).all().map(x=>({...x}));assert.deepEqual(actual,snap[table]);
   }
   assert.equal(db.prepare('SELECT halted FROM meta WHERE id=1').get().halted,snap.halted);
  }finally{db.close();}
 }finally{rmSync(dir,{recursive:true,force:true});}
 console.log('BRG_HISTORICAL_WS_RECEIPTS '+JSON.stringify({ws:2,attempts:16,guided:12,direct:4,engine_three_way:engines,current_ws_executed:false}));
});

test('BRG-05 exact synthetic reservation and cumulative budget boundary',async()=>{
 // Independent arithmetic oracle from the frozen tariff and archived request.
 const inputCeiling=256000,inputRate=100,outputRate=300;
 const reserve=inputCeiling*inputRate+call.wire.max_completion_tokens*outputRate;
 assert.equal(reserve,26214400);
 const insufficient=async(g,next,reply)=>{
  let n=0;
  await assert.rejects(g.dispatch(next,()=>{n++;return reply}),/BUDGET_CAP/,'BRG_MUTATION_WITNESS_RESERVE');
  assert.equal(n,0);
 };
 // First exercise the discriminating negative: reduced cap admits the callback.
 await withGuard(async g=>{await insufficient(g,call,response);assert.equal(g.snapshot().attempts.length,0);},undefined,reserve-1);
 await withGuard(async g=>{await insufficient(g,call,response);assert.equal(g.snapshot().attempts.length,0);},undefined,20000000);
 const cost=a.calls[0].response.usage.prompt_tokens*inputRate+a.calls[0].response.usage.completion_tokens*outputRate;
 assert.equal(cost,11000);
 const observe=(g,path,reply,expectedCharge,expectedReserve)=>packet=>{
  const db=new DatabaseSync(path,{readOnly:true});
  try{const row=db.prepare('SELECT status,reserved,charged FROM attempts WHERE id=?').get(packet.attempt_id);assert.equal(row.status,'RESERVED');assert.equal(row.reserved,expectedReserve);assert.equal(row.charged,null);}finally{db.close();}
  return reply;
 };
 for(const budget of [reserve,reserve+1]){
  await withGuard(async(g,path)=>{
   let n=0;const result=await g.dispatch(call,p=>{n++;return observe(g,path,response,cost,reserve)(p);});
   assert.equal(n,1);assert.equal(result.status,'RETURNED');
   const row=g.snapshot().attempts[0];assert.equal(row.reserved,reserve);assert.equal(row.charged,cost);
  },undefined,budget);
 }
 const second={...call,wire:a.calls[1].wire},reply=JSON.stringify(a.calls[1].response);
 const reserve2=inputCeiling*inputRate+second.wire.max_completion_tokens*outputRate;
 for(const delta of [-1,0,1]){
  await withGuard(async(g,path)=>{
   await g.dispatch(call,observe(g,path,response,cost,reserve));
   const before=g.snapshot().attempts;
   if(delta<0){await insufficient(g,second,reply);assert.deepEqual(g.snapshot().attempts,before);}
   else{const r=await g.dispatch(second,observe(g,path,reply,cost,reserve2));assert.equal(r.status,'RETURNED');const rows=g.snapshot().attempts;assert.equal(rows.length,2);assert.deepEqual(rows[0],before[0]);assert.equal(rows[1].reserved,reserve2);}
  },undefined,cost+reserve2+delta);
 }
});
