import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {PINS} from './semantic-live-plan.mjs';
import {FixtureDispatchGuard,fixtureAuthorization} from './semantic-dispatch-guard.mjs';
const input=process.argv[2];assert(input);
const read=(file,hash,name)=>{const p=join(input,file);assert.equal(createHash('sha256').update(readFileSync(p)).digest('hex'),hash);return JSON.parse(execFileSync('unzip',['-p',p,name],{maxBuffer:32*1024*1024}));};
const l=read('plan.zip','b1bf12f78993c3374eaa54cd26c8a202d3adb776fbd0298c945e7e02519cb1cf','ledger.json'),pin=PINS[0],c=read('A.zip',pin.archive_sha256,'semantic-capture-A.json');
const row=l.rows[0],context={caseId:c.caseId,evidence_sha256:c.evidence_sha256,question:c.question,ids:c.manifest.runs.map(r=>r.run_id),names:c.manifest.variables,manifest:c.manifest,behavior:c.behavior,feedbacks:c.feedback};
const call={slotId:row.id,kind:'planner',wire:c.calls[0].wire,context};
const response=JSON.stringify(c.calls[0].response);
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
console.log('C1_SEMANTIC_DISPATCH_FAULTS_PASS '+JSON.stringify({probes,live_provider_calls:0}));
