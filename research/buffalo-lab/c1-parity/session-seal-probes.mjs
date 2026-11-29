// Exercise the seal gate without relying on injected WS failures or their halt.
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {PINS} from './semantic-live-plan.mjs';
import {FixtureDispatchGuard,fixtureAuthorization} from './semantic-dispatch-guard.mjs';
const input=process.argv[2];assert(input);
const read=(name,digest,entry)=>{const f=join(input,name);assert.equal(createHash('sha256').update(readFileSync(f)).digest('hex'),digest);return JSON.parse(execFileSync('unzip',['-p',f,entry],{maxBuffer:32*1024*1024}));};
const ledger=read('plan.zip','b1bf12f78993c3374eaa54cd26c8a202d3adb776fbd0298c945e7e02519cb1cf','ledger.json');
const cases=Object.fromEntries(PINS.filter(p=>['A','E'].includes(p.caseId)).map(p=>[p.caseId,read(p.caseId+'.zip',p.archive_sha256,'semantic-capture-'+p.caseId+'.json')]));
const c=cases.A,row=ledger.rows[0],next=ledger.rows[1],session='sess_'+'1'.repeat(32),foreign='sess_'+'2'.repeat(32);
const options={templates:{A:c.calls,E:cases.E.calls},dynamicPlannerIds:true,requireSessionSeal:true};
const context={caseId:c.caseId,evidence_sha256:c.evidence_sha256,question:c.question,ids:c.manifest.runs.map(r=>r.run_id),names:c.manifest.variables,manifest:c.manifest,behavior:c.behavior,feedbacks:c.feedback};
const runInfo=JSON.parse(c.calls[1].wire.messages.find(m=>m.role==='tool').content);delete runInfo.count;
const names=new Map(c.calls.filter(x=>!x.wire.response_format).flatMap(x=>(x.response.choices[0].message.tool_calls??[]).map(a=>[a.id,a.function.name])));
let count=0;
async function fill(g){
 for(const item of c.calls){
  const kind=item.wire.response_format?'engine':'planner';
  const events=item.wire.messages.filter(m=>m.role==='tool').map(m=>({type:'tool_call_completed',sessionId:session,callId:m.tool_call_id,toolName:names.get(m.tool_call_id),isError:false,result:[{type:'text',text:m.content}]}));
  await g.dispatch({slotId:row.id,kind,wire:item.wire,context},()=>JSON.stringify(item.response),{history:{sessionId:session,runInfo,events}});
 }
 const snap=g.snapshot();assert.equal(snap.attempts.length,6);assert(snap.attempts.every(a=>a.status==='RETURNED'&&a.charged!==null));assert.equal(snap.slots[0].status,'RETURNED');assert.equal(snap.halted,null);assert.equal(snap.session_seals[0].status,'PENDING');
 return snap;
}
async function nextDispatch(g,fn){
 return g.dispatch({slotId:next.id,kind:'engine',wire:c.candidates[next.arm].wire},fn);
}
async function check(fn){
 const dir=mkdtempSync(join(tmpdir(),'g1-session-seal-')),path=join(dir,'guard.sqlite');let g=new FixtureDispatchGuard(path,ledger,fixtureAuthorization(),options);
 try{await fn(g,path);count++;}finally{try{g.close()}catch{}rmSync(dir,{recursive:true,force:true});}
}
await check(async g=>{
 const before=await fill(g);let n=0;
 await assert.rejects(nextDispatch(g,()=>{n++;throw Error('unexpected');}),/PREVIOUS_SESSION_UNSEALED/);
 const after=g.snapshot();assert.equal(n,0);assert.deepEqual(after.attempts,before.attempts);assert.deepEqual(after.slots,before.slots);assert.deepEqual(after.session_seals,before.session_seals);assert.equal(after.halted,'PRE_DISPATCH_REJECTED');
});
await check(async(g,path)=>{
 const before=await fill(g);g.close();
 const opened=new FixtureDispatchGuard(path,ledger,fixtureAuthorization(),options);
 try{let n=0;const after=opened.snapshot();assert.equal(after.halted,'UNSEALED_SESSION_ON_OPEN');assert.deepEqual(after.attempts,before.attempts);assert.deepEqual(after.slots,before.slots);assert.deepEqual(after.session_seals,before.session_seals);
 await assert.rejects(nextDispatch(opened,()=>{n++;throw Error('unexpected');}),/PILOT_HALTED/);assert.equal(n,0);assert.deepEqual(opened.snapshot().slots,before.slots);}finally{opened.close();}
});
await check(async(g,path)=>{
 assert.throws(()=>g.sealSession(row.id,session),/SESSION_SEAL_IDENTITY/);
 const before=await fill(g);assert.throws(()=>g.sealSession(row.id,foreign),/SESSION_SEAL_IDENTITY/);assert.deepEqual(g.snapshot(),before);
 g.sealSession(row.id,session);const sealed=g.snapshot();assert.equal(sealed.session_seals[0].status,'VERIFIED');assert.deepEqual(sealed.attempts,before.attempts);assert.deepEqual(sealed.slots,before.slots);
 assert.throws(()=>g.sealSession(row.id,session),/SESSION_SEAL_IDENTITY/);g.close();
 const opened=new FixtureDispatchGuard(path,ledger,fixtureAuthorization(),options);try{assert.deepEqual(opened.snapshot(),sealed);let n=0;await nextDispatch(opened,()=>{n++;return JSON.stringify(c.calls[4].response);});assert.equal(n,1);assert.equal(opened.snapshot().attempts.length,7);}finally{opened.close();}
});
console.log('G1_SESSION_SEAL_PROBES_PASS '+JSON.stringify({probes:count,live_provider_calls:0}));
