import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {PINS} from './semantic-live-plan.mjs';
import {FixtureDispatchGuard,fixtureAuthorization} from './semantic-dispatch-guard.mjs';
const [input,out]=process.argv.slice(2);assert(input&&out);mkdirSync(out,{recursive:true});
const read=(file,hash,name)=>{const p=join(input,file);assert.equal(createHash('sha256').update(readFileSync(p)).digest('hex'),hash);return JSON.parse(execFileSync('unzip',['-p',p,name],{maxBuffer:32*1024*1024}));};
const ledger=read('plan.zip','b1bf12f78993c3374eaa54cd26c8a202d3adb776fbd0298c945e7e02519cb1cf','ledger.json');
const cases=Object.fromEntries(PINS.filter(p=>['A','E'].includes(p.caseId)).map(p=>[p.caseId,read(p.caseId+'.zip',p.archive_sha256,'semantic-capture-'+p.caseId+'.json')]));
const db=join(out,'pilot.sqlite'),reportPath=join(out,'fixture-report.json');
let guard=new FixtureDispatchGuard(db,ledger,fixtureAuthorization());
const save=()=>writeFileSync(reportPath,JSON.stringify(guard.snapshot(),null,2)+'\n');save();
let calls=0;
try{
 for(const row of ledger.rows.filter(r=>r.phase==='pilot')){
  const c=cases[row.caseId],context={caseId:c.caseId,evidence_sha256:c.evidence_sha256,question:c.question,ids:c.manifest.runs.map(r=>r.run_id),names:c.manifest.variables,manifest:c.manifest,behavior:c.behavior,feedbacks:c.feedback};
  const items=row.arm==='merlin_guided'?c.calls.map((call,i)=>({kind:i===3||i===4?'engine':'planner',wire:call.wire,response:call.response})):[{kind:'engine',wire:c.candidates[row.arm].wire,response:c.calls[4].response}];
  for(const item of items){
   await guard.dispatch({slotId:row.id,kind:item.kind,wire:item.wire,context},async packet=>{
    calls++;assert.equal(packet.request,JSON.stringify(item.wire));assert.equal(packet.request_sha256,createHash('sha256').update(packet.request).digest('hex'));return JSON.stringify(item.response);
   });save();
  }
 }
 const snap=guard.snapshot();assert.equal(calls,16);assert.equal(snap.attempts.length,16);assert.equal(snap.slots.filter(x=>x.status==='RETURNED').length,6);assert.equal(snap.slots.filter(x=>x.status==='HELD').length,12);assert.equal(snap.halted,null);
 guard.close();guard=new FixtureDispatchGuard(db,ledger,fixtureAuthorization());assert.deepEqual(guard.snapshot(),snap);
 console.log('C1_SEMANTIC_DISPATCH_FIXTURE_PASS '+JSON.stringify({calls,slots:6,held:12,reserved_nano_usd:snap.attempts.reduce((n,x)=>n+x.reserved,0),charged_fixture_nano_usd:snap.attempts.reduce((n,x)=>n+x.charged,0),live_provider_calls:0}));
}catch(e){save();throw e;}finally{guard.close();}
