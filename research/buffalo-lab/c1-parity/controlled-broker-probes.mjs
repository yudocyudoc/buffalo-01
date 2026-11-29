// Archive-based controlled broker probes; actual guard and SQLite.
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {PINS} from './semantic-live-plan.mjs';
import {ControlledPilotBroker} from './controlled-pilot-broker.mjs';
import {rehearsalPermit} from './controlled-broker-fixture.mjs';
const input=process.argv[2];
const read=(file,digest,entry)=>{const p=join(input,file);assert.equal(createHash('sha256').update(readFileSync(p)).digest('hex'),digest);return JSON.parse(execFileSync('unzip',['-p',p,entry],{maxBuffer:32*1024*1024}));};
const ledger=read('plan.zip','b1bf12f78993c3374eaa54cd26c8a202d3adb776fbd0298c945e7e02519cb1cf','ledger.json');
const cases=Object.fromEntries(PINS.filter(p=>['A','E'].includes(p.caseId)).map(p=>[p.caseId,read(p.caseId+'.zip',p.archive_sha256,'semantic-capture-'+p.caseId+'.json')]));
const templates={A:cases.A.calls,E:cases.E.calls},c=cases.A,row=ledger.rows[0],session='sess_'+'1'.repeat(32);
const context={caseId:c.caseId,evidence_sha256:c.evidence_sha256,question:c.question,ids:c.manifest.runs.map(r=>r.run_id),names:c.manifest.variables,manifest:c.manifest,behavior:c.behavior,feedbacks:c.feedback};
const runInfo=JSON.parse(c.calls[1].wire.messages.find(m=>m.role==='tool').content);delete runInfo.count;
const action=c.calls[0].response.choices[0].message.tool_calls[0],secondEvent={type:'tool_call_completed',sessionId:session,callId:action.id,toolName:action.function.name,isError:false,result:[{type:'text',text:c.calls[1].wire.messages.find(m=>m.role==='tool').content}]};
const call=i=>({slotId:row.id,kind:'planner',wire:c.calls[i].wire,context});
const opts=i=>({history:{sessionId:session,runInfo,events:i===0?[]:[secondEvent]}});
let count=0;
async function scenario(settings,fn){
 const dir=mkdtempSync(join(tmpdir(),'broker-rehearsal-')),p=rehearsalPermit(templates,settings);let b=new ControlledPilotBroker(dir,ledger,p.envelope,p.trust);
 try{await fn(b,dir,p);count++;}finally{try{b.close()}catch{}rmSync(dir,{recursive:true,force:true});}
}
await scenario({maxCalls:1},async(b,dir,p)=>{
 let callbacks=0;await b.dispatch(call(0),packet=>{
  callbacks++;const db=new DatabaseSync(join(dir,'pilot.sqlite'),{readOnly:true});try{const a=db.prepare('SELECT * FROM attempts WHERE id=?').get(packet.attempt_id);assert.equal(a.status,'RESERVED');assert.equal(a.reserved,26214400);assert.equal(a.request,packet.request);}finally{db.close();}
  return JSON.stringify(c.calls[0].response);
 },opts(0));
 assert.equal(b.snapshot().attempts[0].charged,11000);
 await assert.rejects(b.dispatch(call(1),()=>{callbacks++;},opts(1)),/BROKER_CALL_CAP/);
 assert.equal(callbacks,1);assert.equal(b.snapshot().attempts.length,1);assert.equal(b.snapshot().slots.filter(x=>x.status==='HELD').length,12);
 b.close();const reopened=new ControlledPilotBroker(dir,ledger,p.envelope,p.trust);try{await assert.rejects(reopened.dispatch(call(1),()=>{callbacks++;},opts(1)),/PILOT_HALTED/);assert.equal(callbacks,1);}finally{reopened.close();}
});
await scenario({budget:26214399},async b=>{let n=0;await assert.rejects(b.dispatch(call(0),()=>{n++;},opts(0)),/BUDGET_CAP/);assert.equal(n,0);assert.equal(b.snapshot().attempts.length,0);});
await scenario({budget:26214400},async b=>{let n=0;await b.dispatch(call(0),()=>{n++;return JSON.stringify(c.calls[0].response);},opts(0));assert.equal(n,1);assert.equal(b.snapshot().attempts[0].reserved,26214400);await assert.rejects(b.dispatch(call(1),()=>{n++;},opts(1)),/BUDGET_CAP/);assert.equal(n,1);});
await scenario({},async(b,dir,p)=>{
 const replacement=p.seal({...p.envelope.payload,max_calls:15});
 assert.throws(()=>new ControlledPilotBroker(dir,ledger,replacement,p.trust),/GUARD_MODE_MISMATCH/);
 const other=p.seal({...p.envelope.payload,budget_nano_usd:1});
 assert.throws(()=>new ControlledPilotBroker(dir,ledger,other,p.trust));
 assert.equal(b.snapshot().attempts.length,0);
});
await scenario({},async(b,dir,p)=>{
 const old=Date.now;let n=0;
 try{Date.now=()=>p.envelope.payload.expires_ms;await assert.rejects(b.dispatch(call(0),()=>{n++;},opts(0)),/BROKER_AUTHORIZATION_WINDOW/);}finally{Date.now=old;}
 assert.equal(n,0);assert.equal(b.snapshot().attempts.length,0);assert.equal(b.snapshot().halted,'PRE_DISPATCH_REJECTED');
});
await scenario({},async b=>{
 const held=ledger.rows.find(r=>r.phase==='remaining');let n=0;
 await assert.rejects(b.dispatch({slotId:held.id,kind:'engine',wire:c.candidates.ile_direct_full_feedback.wire},()=>{n++;}),/PHASE_NOT_AUTHORIZED/);
 assert.equal(n,0);assert.equal(b.snapshot().attempts.length,0);assert.equal(b.snapshot().slots.filter(x=>x.status==='HELD').length,12);
});
await scenario({},async b=>{
 let n=0;const r=structuredClone(c.calls[0].response);r.usage.extra_billable=1;
 await assert.rejects(b.dispatch(call(0),()=>{n++;return JSON.stringify(r);},opts(0)),/UNSUPPORTED_USAGE_FIELDS/);
 const a=b.snapshot().attempts[0];assert.equal(a.status,'FAILED_OR_AMBIGUOUS');assert.equal(a.charged,null);assert.equal(a.reserved,26214400);
 await assert.rejects(b.dispatch(call(1),()=>{n++;},opts(1)),/PILOT_HALTED/);assert.equal(n,1);
});
console.log('G1_BROKER_PROBES_PASS '+JSON.stringify({probes:count,live_provider_calls:0,accounting:'synthetic',commercial_transport:'DISABLED'}));
