import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync,writeSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {PINS} from './semantic-live-plan.mjs';
import {FixtureDispatchGuard,fixtureAuthorization} from './semantic-dispatch-guard.mjs';
const input=process.argv[2];assert(input);
const read=(file,hash,name)=>{const p=join(input,file);assert.equal(createHash('sha256').update(readFileSync(p)).digest('hex'),hash);return JSON.parse(execFileSync('unzip',['-p',p,name],{maxBuffer:32*1024*1024}));};
const l=read('plan.zip','b1bf12f78993c3374eaa54cd26c8a202d3adb776fbd0298c945e7e02519cb1cf','ledger.json'),pin=PINS[0],c=read('A.zip',pin.archive_sha256,'semantic-capture-A.json');
const row=l.rows[0],context={caseId:c.caseId,evidence_sha256:c.evidence_sha256,question:c.question,ids:c.manifest.runs.map(r=>r.run_id),names:c.manifest.variables,manifest:c.manifest,behavior:c.behavior,feedbacks:c.feedback};
const call={slotId:row.id,kind:'planner',wire:c.calls[0].wire,context};
const response=JSON.stringify(c.calls[0].response);
if(process.argv[3]==='--crash-child'){
 const path=process.argv[4],g=new FixtureDispatchGuard(path,l,fixtureAuthorization());
 await g.dispatch(call,async packet=>{
  const other=new DatabaseSync(path,{readOnly:true});const stored=other.prepare('SELECT * FROM attempts WHERE id=?').get(packet.attempt_id);other.close();
  assert.equal(stored.status,'RESERVED');assert.equal(stored.request,packet.request);assert.equal(stored.request_sha,packet.request_sha256);assert(stored.reserved>0);
  writeSync(1,'COMMITTED_RESERVATION_VISIBLE_BEFORE_KILL\\n');process.kill(process.pid,'SIGKILL');throw Error('UNREACHABLE');
 });throw Error('CRASH_NOT_OBSERVED');
}
let probes=0;
async function probe(fn,budget){
 const dir=mkdtempSync(join(tmpdir(),'dispatch-fault-')),path=join(dir,'db.sqlite');let g=new FixtureDispatchGuard(path,l,fixtureAuthorization(budget));
 try{await fn(g,path);probes++;}finally{try{g.close()}catch{}rmSync(dir,{recursive:true,force:true});}
}
await probe(async g=>{let n=0;await assert.rejects(g.dispatch(call,async()=>{n++;return response}),/BUDGET_CAP/);assert.equal(n,0);assert.equal(g.snapshot().attempts.length,0);},1);
await probe(async g=>{let n=0;const f=async()=>{n++;return response};await assert.rejects(g.dispatch({...call,slotId:l.rows.find(r=>r.phase==='remaining').id},f),/PHASE_NOT_AUTHORIZED/);await assert.rejects(g.dispatch({...call,slotId:l.rows[1].id,kind:'engine',wire:c.candidates[l.rows[1].arm].wire},f),/SCHEDULE_ORDER/);assert.equal(n,0);});
await probe(async g=>{let n=0;await assert.rejects(g.dispatch({...call,wire:{...call.wire,messages:[{role:'user',content:'tampered'}]}},async()=>{n++;return response}),/GUIDED_INITIAL_TEMPLATE_MISMATCH/);assert.equal(n,0);});
await probe(async g=>{let n=0;await assert.rejects(g.dispatch(call,async()=>{n++;throw Error('timeout')}),/timeout/);assert.equal(g.snapshot().attempts[0].status,'FAILED_OR_AMBIGUOUS');assert.equal(g.snapshot().attempts[0].charged,null);assert(g.snapshot().halted);await assert.rejects(g.dispatch(call,async()=>{n++;return response}),/PILOT_HALTED/);assert.equal(n,1);});
await probe(async g=>{const r=JSON.parse(response);r.choices[0].finish_reason='length';await assert.rejects(g.dispatch(call,async()=>JSON.stringify(r)));assert(g.snapshot().attempts[0].response.includes('length'));assert(g.snapshot().halted);});
await probe(async g=>{const r=JSON.parse(response);delete r.usage.total_tokens;await assert.rejects(g.dispatch(call,async()=>JSON.stringify(r)),/TOTAL_USAGE_UNKNOWN/);assert(g.snapshot().halted);});
await probe(async g=>{const r=JSON.parse(response);r.choices[0].message.tool_calls[0].function.name='run_model';await assert.rejects(g.dispatch(call,async()=>JSON.stringify(r)));assert(g.snapshot().halted);});
await probe(async g=>{let release;const waiting=new Promise(r=>release=r);const p=g.dispatch(call,async()=>{await waiting;return response});assert.equal(g.snapshot().attempts[0].status,'RESERVED');await assert.rejects(g.dispatch(call,async()=>response),/DISPATCH_BUSY/);release();await p;assert.equal(g.snapshot().attempts.length,1);});
await probe(async(g,path)=>{const sql=new DatabaseSync(path);sql.prepare("INSERT INTO attempts(id,slot,seq,kind,status,request,request_sha,reserved,started) VALUES(?,?,?,?,?,?,?,?,?)").run('crash',row.id,1,'planner','RESERVED','{}','fake',1,new Date().toISOString());sql.close();const restarted=new FixtureDispatchGuard(path,l,fixtureAuthorization());try{assert.equal(restarted.snapshot().halted,'UNRESOLVED_RESERVATION_ON_OPEN');await assert.rejects(restarted.dispatch(call,async()=>response),/PILOT_HALTED/);}finally{restarted.close();}});
await probe(async g=>{let release,n=0;const late=new Promise(r=>release=r);await assert.rejects(g.dispatch(call,async()=>{n++;return late},{timeoutMs:25}),/HOST_DISPATCH_DEADLINE/);const snap=g.snapshot();assert.equal(snap.attempts[0].charged,null);assert.equal(snap.attempts[0].status,'FAILED_OR_AMBIGUOUS');release(response);await new Promise(r=>setImmediate(r));assert.deepEqual(g.snapshot(),snap);await assert.rejects(g.dispatch(call,async()=>{n++;return response}),/PILOT_HALTED/);assert.equal(n,1);});
await probe(async g=>{let n=0;await assert.rejects(g.dispatch(call,()=>{n++;const until=performance.now()+80;while(performance.now()<until){}return response},{timeoutMs:20}),/HOST_DISPATCH_DEADLINE/);assert.equal(n,1);const s=g.snapshot();assert.equal(s.attempts[0].charged,null);assert.equal(s.attempts[0].response,response);assert(s.halted);});
await probe(async g=>{let reject;const late=new Promise((_,r)=>reject=r);await assert.rejects(g.dispatch(call,()=>late,{timeoutMs:20}),/HOST_DISPATCH_DEADLINE/);const s=g.snapshot();reject(Error('late rejection'));await new Promise(r=>setImmediate(r));assert.deepEqual(g.snapshot(),s);});
await probe(async g=>{let n=0;for(const timeoutMs of [0,-1,1.5,30001,NaN,Infinity])await assert.rejects(g.dispatch(call,()=>{n++;return response},{timeoutMs}),/INVALID_DEADLINE/);assert.equal(n,0);assert.equal(g.snapshot().attempts.length,0);});
await probe(async(g,path)=>{const child=spawnSync(process.execPath,['--import','./research/buffalo-lab/c1/offline-guard.mjs',process.argv[1],input,'--crash-child',path],{encoding:'utf8',timeout:15000});assert.ifError(child.error);assert.equal(child.signal,'SIGKILL',child.stderr);assert(child.stdout.includes('COMMITTED_RESERVATION_VISIBLE_BEFORE_KILL'));const s=g.snapshot();assert.equal(s.attempts.length,1);assert.equal(s.attempts[0].status,'RESERVED');assert.equal(s.attempts[0].charged,null);const reopened=new FixtureDispatchGuard(path,l,fixtureAuthorization());try{assert.equal(reopened.snapshot().halted,'UNRESOLVED_RESERVATION_ON_OPEN');await assert.rejects(reopened.dispatch(call,async()=>response),/PILOT_HALTED/);}finally{reopened.close();}});
await probe(async(g,path)=>{const strictPath=path+'.strict',ep=PINS.find(p=>p.caseId==='E'),ec=read('E.zip',ep.archive_sha256,'semantic-capture-E.json'),templates={A:c.calls,E:ec.calls},strict=new FixtureDispatchGuard(strictPath,l,fixtureAuthorization(),{templates});let n=0;try{await assert.rejects(strict.dispatch(call,()=>{n++;return response}),/WS_HISTORY_REQUIRED/);const s=strict.snapshot();assert.equal(n,0);assert.equal(s.attempts.length,0);assert.equal(s.preflight_rejections.length,1);assert.equal(s.halted,'PRE_DISPATCH_REJECTED');assert.equal(s.slots[0].status,'PRE_DISPATCH_REJECTED');}finally{strict.close();}const reopened=new FixtureDispatchGuard(strictPath,l,fixtureAuthorization(),{templates});try{assert.equal(reopened.snapshot().halted,'PRE_DISPATCH_REJECTED');assert.equal(reopened.snapshot().preflight_rejections.length,1);}finally{reopened.close();}});
// Terra F3: a rejected second request must leave a previously settled
// attempt and its associated history exactly intact.
const ep=PINS.find(p=>p.caseId==='E'),ec=read('E.zip',ep.archive_sha256,'semantic-capture-E.json'),templates={A:c.calls,E:ec.calls};
const strictOptions={templates},firstHistory={events:[],runInfo:{runs:[]}};
await probe(async(g,path)=>{
 const strictPath=path+'.settled',strict=new FixtureDispatchGuard(strictPath,l,fixtureAuthorization(),strictOptions);
 let n=0;
 try{
  await strict.dispatch(call,()=>{n++;return response},{history:firstHistory});
  const before=strict.snapshot();assert.equal(before.attempts.length,1);assert.equal(before.attempts[0].status,'RETURNED');assert(before.attempts[0].charged>0);assert.equal(before.attempt_history.length,1);
  const next={...call,wire:c.calls[1].wire};
  await assert.rejects(strict.dispatch(next,()=>{n++;return response}),/WS_HISTORY_REQUIRED/);
  const after=strict.snapshot();assert.equal(n,1);assert.deepEqual(after.attempts,before.attempts);assert.deepEqual(after.attempt_history,before.attempt_history);
  assert.equal(after.preflight_rejections.length,1);assert.equal(after.halted,'PRE_DISPATCH_REJECTED');assert.equal(after.slots[0].status,'PRE_DISPATCH_REJECTED');
 }finally{strict.close();}
 const reopened=new FixtureDispatchGuard(strictPath,l,fixtureAuthorization(),strictOptions);
 try{const s=reopened.snapshot();assert.equal(s.attempts.length,1);assert.equal(s.attempts[0].status,'RETURNED');assert.equal(s.preflight_rejections.length,1);assert.equal(s.halted,'PRE_DISPATCH_REJECTED');}finally{reopened.close();}
 console.log('C1_STRICT_REJECTION_PRESERVES_SETTLED_PASS');
});
// Two connections opened BEFORE the first reservation: do not fake a row,
// and do not rely on the constructor's restart halt. While one invocation is
// outstanding, the second must reject without dispatching or touching it.
await probe(async(g,path)=>{
 const strictPath=path+'.outstanding',owner=new FixtureDispatchGuard(strictPath,l,fixtureAuthorization(),strictOptions);
 const other=new FixtureDispatchGuard(strictPath,l,fixtureAuthorization(),strictOptions);
 let release,n=0,pending;
 const waiting=new Promise(r=>release=r);
 try{
  pending=owner.dispatch(call,()=>{n++;return waiting},{history:firstHistory});
  // Attach rejection handler immediately; the owner must refuse settlement
  // once the second connection has halted the experiment.
  const outcome=assert.rejects(pending,/HALTED_DURING_DISPATCH/);
  const before=owner.snapshot();
  assert.equal(before.halted,null);assert.equal(before.attempts.length,1);assert.equal(before.attempts[0].status,'RESERVED');assert.equal(before.attempts[0].charged,null);assert(before.attempts[0].reserved>0);
  await assert.rejects(other.dispatch(call,()=>{n++;return response},{history:firstHistory}),/OUTSTANDING_RESERVATION/);
  const after=other.snapshot();assert.deepEqual(after.attempts,before.attempts);assert.deepEqual(after.attempt_history,before.attempt_history);
  assert.equal(after.preflight_rejections.length,1);assert.equal(after.halted,'PRE_DISPATCH_REJECTED');assert.equal(after.slots[0].status,'PRE_DISPATCH_REJECTED');
  release(response);await outcome;
  const final=owner.snapshot();assert.equal(n,1);assert.equal(final.attempts.length,1);assert.equal(final.attempts[0].id,before.attempts[0].id);assert.equal(final.attempts[0].request,before.attempts[0].request);assert.equal(final.attempts[0].request_sha,before.attempts[0].request_sha);assert.equal(final.attempts[0].reserved,before.attempts[0].reserved);assert.equal(final.attempts[0].charged,null);assert.equal(final.attempts[0].status,'FAILED_OR_AMBIGUOUS');assert.deepEqual(final.attempt_history,before.attempt_history);assert.equal(final.preflight_rejections.length,1);assert.equal(final.halted,'PRE_DISPATCH_REJECTED');
 }finally{release(response);if(pending)await pending.catch(()=>{});other.close();owner.close();}
 const reopened=new FixtureDispatchGuard(strictPath,l,fixtureAuthorization(),strictOptions);
 try{const s=reopened.snapshot();assert.equal(s.attempts.length,1);assert.equal(s.attempts[0].charged,null);assert(s.attempts[0].reserved>0);assert.equal(s.attempts[0].status,'FAILED_OR_AMBIGUOUS');assert.equal(s.halted,'PRE_DISPATCH_REJECTED');await assert.rejects(reopened.dispatch(call,()=>{n++;return response},{history:firstHistory}),/PILOT_HALTED/);assert.equal(n,1);}finally{reopened.close();}
 console.log('C1_STRICT_REJECTION_PRESERVES_OUTSTANDING_PASS');
});
console.log('C1_SEMANTIC_DISPATCH_FAULTS_PASS '+JSON.stringify({probes,live_provider_calls:0}));
