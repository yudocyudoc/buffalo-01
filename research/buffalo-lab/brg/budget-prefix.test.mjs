// Terra PARTIAL at 64f5858d: sum and max agree after one charge.
// Controlled fixture trajectory, not actual provider usage or billing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {FixtureDispatchGuard,fixtureAuthorization} from '../c1-parity/semantic-dispatch-guard.mjs';

const here=dirname(fileURLToPath(import.meta.url)),input=realpathSync(process.env.BRG_ARTIFACT_DIR??'');
const pins=JSON.parse(readFileSync(join(here,'artifacts.json'),'utf8'));
const hash=x=>createHash('sha256').update(x).digest('hex');
function read(file,name){
 const pin=pins.find(p=>p.file===file);assert(pin);
 const path=join(input,file);assert.equal(hash(readFileSync(path)),pin.sha256,'BRG_ARCHIVE_HASH');
 return JSON.parse(execFileSync('unzip',['-p',path,name],{maxBuffer:32*1024*1024}));
}
const ledger=read('plan.zip','ledger.json'),a=read('A.zip','semantic-capture-A.json');
const context={caseId:a.caseId,evidence_sha256:a.evidence_sha256,question:a.question,ids:a.manifest.runs.map(r=>r.run_id),names:a.manifest.variables,manifest:a.manifest,behavior:a.behavior,feedbacks:a.feedback};
const guided=ledger.rows[0],direct=ledger.rows[1];
assert.equal(guided.arm,'merlin_guided');assert.equal(direct.arm,'ile_direct_full_feedback');assert.equal(direct.caseId,a.caseId);
assert.equal(a.calls.length,6);
assert.equal(direct.wire_sha256,a.calls[4].wire_sha256);
const plan=[...a.calls.map((v,i)=>({v,slotId:guided.id,kind:i===3||i===4?'engine':'planner'})),{v:a.calls[4],slotId:direct.id,kind:'engine'}];
// Independent literal tariff; don't call the guard's charge/cap helpers.
// Second scenario modifies only usage counts in synthetic responses.
function trajectory(varied){
 let spent=0;
 return plan.map(({v,slotId,kind},i)=>{
  const response=structuredClone(v.response);
  if(varied){const prompt=50+13*i,completion=20+7*(i%3);response.usage={prompt_tokens:prompt,completion_tokens:completion,total_tokens:prompt+completion};}
  const {prompt_tokens,completion_tokens}=response.usage;
  const charge=100*prompt_tokens+300*completion_tokens;
  const reserve=256000*100+v.wire.max_completion_tokens*300;
  const threshold=spent+reserve;spent+=charge;
  return {call:{slotId,kind,wire:v.wire,context},raw:JSON.stringify(response),charge,reserve,threshold,spent};
 });
}
function inspect(path){
 const db=new DatabaseSync(path,{readOnly:true});
 try{return db.prepare('SELECT id,slot,seq,status,reserved,charged FROM attempts ORDER BY rowid').all().map(r=>({...r}));}
 finally{db.close();}
}
async function exercise(sequence,budget){
 const dir=mkdtempSync(join(tmpdir(),'brg-budget-prefix-')),path=join(dir,'fixture.sqlite');
 const auth=fixtureAuthorization(budget);
 let g,callbacks=0,blocked=null,reopened=false;
 const settled=[];
 try{
  g=new FixtureDispatchGuard(path,ledger,auth);
  for(const [i,s] of sequence.entries()){
   // Persisted, not merely in-memory, accounting after two settlements.
   if(i===2){const before=g.snapshot();g.close();g=null;g=new FixtureDispatchGuard(path,ledger,auth);assert.deepEqual(g.snapshot(),before);reopened=true;}
   const before=g.snapshot(),beforeCallbacks=callbacks;
   assert.deepEqual(inspect(path),settled);
   const callback=packet=>{
    callbacks++;
    const rows=inspect(path);assert.deepEqual(rows.slice(0,-1),settled);
    assert.equal(rows.length,settled.length+1);
    const row=rows.at(-1);assert.equal(row.id,packet.attempt_id);assert.equal(row.slot,s.call.slotId);
    assert.equal(row.seq,settled.filter(x=>x.slot===s.call.slotId).length+1);
    assert.equal(row.status,'RESERVED');assert.equal(row.reserved,s.reserve);assert.equal(row.charged,null);
    return s.raw;
   };
   if(budget<s.threshold){
    await assert.rejects(g.dispatch(s.call,callback),/BUDGET_CAP/,'BRG_MUTATION_WITNESS_SUM_SPEND');
    assert.equal(callbacks,beforeCallbacks);
    assert.deepEqual(g.snapshot(),before);
    assert.deepEqual(inspect(path),settled);
    blocked=i;break;
   }
   const r=await g.dispatch(s.call,callback);assert.equal(r.status,'RETURNED');assert.equal(callbacks,beforeCallbacks+1);
   settled.push({id:r.attempt_id,slot:s.call.slotId,seq:settled.filter(x=>x.slot===s.call.slotId).length+1,status:'RETURNED',reserved:s.reserve,charged:s.charge});
   assert.deepEqual(inspect(path),settled);
   assert.equal(inspect(path).reduce((total,row)=>total+row.charged,0),s.spent);
  }
  assert.equal(callbacks,settled.length);
  return {callbacks,blocked,reopened,settled:structuredClone(settled)};
 }finally{try{g?.close()}finally{rmSync(dir,{recursive:true,force:true});}}
}
function boundaryBudgets(sequence){
 // A lower cap later in the route may be unreachable at its own -1 budget,
 // because an earlier, larger reserve already blocks. Check the actual first
 // failing prefix rather than pretending every later boundary is reachable.
 return [...new Set(sequence.flatMap(s=>[-1,0,1].map(d=>s.threshold+d)))].sort((a,b)=>a-b);
}
test('BRG-05 sum of settled charges gates every reachable prefix',async()=>{
 const exact=trajectory(false);
 assert.deepEqual(exact.slice(0,3).map(s=>s.charge),[11000,11000,11000]);
 assert.deepEqual(exact.slice(0,3).map(s=>s.reserve),[26214400,26214400,26214400]);
 assert.equal(exact[2].threshold,26236400);
 // Terra's exact discriminator first, with explicit positive control below.
 const denied=await exercise(exact,26236399);
 assert.equal(denied.blocked,2);assert.equal(denied.callbacks,2);assert.equal(denied.reopened,true);
 for(const budget of [26236400,26236401]){
  const accepted=await exercise(exact,budget);
  assert(accepted.callbacks>=3);assert.equal(accepted.settled[2].charged,11000);
 }
 const summary=[];
 for(const varied of [false,true]){
  const sequence=trajectory(varied),budgets=boundaryBudgets(sequence);
  for(const budget of budgets){
   const first=sequence.findIndex(s=>budget<s.threshold);
   const observed=await exercise(sequence,budget);
   assert.equal(observed.blocked,first===-1?null:first);
   assert.equal(observed.callbacks,first===-1?sequence.length:first);
  }
  summary.push({varied,steps:sequence.length,budgets:budgets.length,thresholds:sequence.map(s=>s.threshold)});
 }
 console.log('BRG_BUDGET_PREFIX_BOUNDARIES '+JSON.stringify({terra_negative:26236399,terra_positive:[26236400,26236401],scenarios:summary}));
});
test('BRG-05 full guided and next-slot positive accounting',async()=>{
 for(const varied of [false,true]){
  const sequence=trajectory(varied),ceiling=Math.max(...sequence.map(s=>s.threshold));
  for(const budget of [ceiling,ceiling+1]){
   const r=await exercise(sequence,budget);
   assert.equal(r.blocked,null);assert.equal(r.callbacks,7);assert.equal(r.reopened,true);
   assert.equal(r.settled[5].slot,guided.id);assert.equal(r.settled[5].seq,6);
   assert.equal(r.settled[6].slot,direct.id);assert.equal(r.settled[6].seq,1);
   assert.equal(r.settled.reduce((n,row)=>n+row.charged,0),sequence.at(-1).spent);
  }
 }
});
