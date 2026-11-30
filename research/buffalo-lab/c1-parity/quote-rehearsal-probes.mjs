import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,rmSync,writeFileSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,generateKeyPairSync,sign,verify,createPublicKey} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {EventEmitter} from 'node:events';
import {boundHttpResponder} from './bound-http-responder.mjs';
import {TransportJournal} from './transport-journal.mjs';
import {PINS,POLICY,sha} from './semantic-live-plan.mjs';
import {PLAN_HASH} from './semantic-dispatch-guard.mjs';
import {QUOTE,quotedCharge,quotedReserve} from './commercial-contract.mjs';
import {permitBytes,verifyQuotePermit,LocalClaimRegistry,QuoteRehearsalBroker,claimIdentity} from './quote-rehearsal-broker.mjs';
const [input,out]=process.argv.slice(2);assert(input&&out);
const read=(file,digest,entry)=>{const p=join(input,file);assert.equal(createHash('sha256').update(readFileSync(p)).digest('hex'),digest);return JSON.parse(execFileSync('unzip',['-p',p,entry],{maxBuffer:32*1024*1024}));};
const ledger=read('plan.zip','b1bf12f78993c3374eaa54cd26c8a202d3adb776fbd0298c945e7e02519cb1cf','ledger.json');
const cases=Object.fromEntries(PINS.filter(p=>['A','E'].includes(p.caseId)).map(p=>[p.caseId,read(p.caseId+'.zip',p.archive_sha256,'semantic-capture-'+p.caseId+'.json')]));
const templates={A:cases.A.calls,E:cases.E.calls},c=cases.A,row=ledger.rows[0],session='sess_'+'1'.repeat(32);
const context={caseId:c.caseId,evidence_sha256:c.evidence_sha256,question:c.question,ids:c.manifest.runs.map(r=>r.run_id),names:c.manifest.variables,manifest:c.manifest,behavior:c.behavior,feedbacks:c.feedback};
const runInfo=JSON.parse(c.calls[1].wire.messages.find(m=>m.role==='tool').content);delete runInfo.count;
const action=c.calls[0].response.choices[0].message.tool_calls[0],event={type:'tool_call_completed',sessionId:session,callId:action.id,toolName:action.function.name,isError:false,result:[{type:'text',text:c.calls[1].wire.messages.find(m=>m.role==='tool').content}]};
const request=i=>({slotId:row.id,kind:'planner',wire:c.calls[i].wire,context}),options=i=>({history:{sessionId:session,runInfo,events:i===0?[]:[event]}});
const root=mkdtempSync(join(tmpdir(),'quote-broker-')),records=[];
let i=0;
function setup({budget=500000000,maxCalls=16,account='1'.repeat(32),responseStatus=200,alter=null,httpFault=null}={}){
 const dir=join(root,String(++i));mkdirSync(dir);const pilot=join(dir,'pilot');mkdirSync(pilot);
 const registry=new LocalClaimRegistry(join(dir,'registry.sqlite')),keys=generateKeyPairSync('ed25519'),now=Date.now();
 const payload={contract:'BUFFALO_COMMERCIAL_QUOTE_PERMIT_V1',mode:'QUOTE_REHEARSAL_ONLY',plan_sha256:PLAN_HASH,implementation_head:'1'.repeat(40),account_id:account,run_id:'2'.repeat(32),model:POLICY.model,phase:'pilot',max_calls:maxCalls,budget_nano_usd:budget,quote_sha256:sha(QUOTE),template_sha256:sha(templates),not_before_ms:now-1000,expires_ms:now+600000};
 const seal=p=>({payload:p,signature:sign(null,permitBytes(p),keys.privateKey).toString('base64url')});
 const calls=[],http={requests:0,destroys:0,response:null,onObserved:null,onCancelled:null,settled:false,drainGate:null};
 const trust={accountId:account,expectedHead:payload.implementation_head,expectedRunId:payload.run_id,templates,trustedPublicKey:keys.publicKey.export({type:'spki',format:'pem'}),registry,respond:async (r,{signal}={})=>{
  const db=new DatabaseSync(join(pilot,'pilot.sqlite'),{readOnly:true});try{const a=db.prepare('SELECT * FROM attempts WHERE id=?').get(r.attempt_id);assert.equal(a.status,'RESERVED');assert.equal(a.request_sha,r.request_sha256);assert.equal(a.reserved,quotedReserve(JSON.parse(a.request)));const w=JSON.parse(r.body);assert.equal(w.model,POLICY.model);delete w.model;assert.deepEqual(w,JSON.parse(a.request));}finally{db.close();}
  assert.equal(r.url,'https://api.cloudflare.com/client/v4/accounts/'+account+'/ai/v1/chat/completions');assert.equal(r.retry,0);assert.equal(r.redirect,'error');assert.equal(r.body_sha256,createHash('sha256').update(r.body).digest('hex'));
  calls.push(r);
  if(httpFault){const respond=boundHttpResponder(account,'fake-token',{maxBytes:4,timeoutMs:5000,request:(url,opts,cb)=>{http.requests++;const q=new EventEmitter();q.destroy=()=>{http.destroys++;http.onCancelled?.();};q.end=()=>queueMicrotask(()=>{const res=new EventEmitter();http.response=res;res.statusCode=503;cb(res);res.emit('data',httpFault==='invalid'?Buffer.from([255]):Buffer.from(httpFault==='oversize'?'abcde':'ab'));http.onObserved?.();if(httpFault!=='guard-deadline')res.emit(httpFault==='abort'?'aborted':'end');});return q;}});try{return await respond(r,{signal});}catch(e){if(httpFault==='guard-deadline'){if(http.drainGate)await http.drainGate;else await new Promise(resolve=>setTimeout(resolve,30));}http.settled=true;throw e;}}
  const response=structuredClone(c.calls[calls.length-1].response);if(alter)alter(response);
  return {status:responseStatus,body:JSON.stringify(response)};
 }};
 return {dir,pilot,registry,trust,payload,seal,envelope:seal(payload),calls,http};
}
async function scenario(name,settings,fn){const s=setup(settings);let b;try{b=new QuoteRehearsalBroker(s.pilot,ledger,s.envelope,s.trust);await fn(s,b);const snap=b.snapshot();assert.equal(snap.transport_receipts.length,s.calls.length);for(const [i,r] of snap.transport_receipts.entries()){assert.equal(r.attempt_id,s.calls[i].attempt_id);assert.equal(r.request_sha256,s.calls[i].request_sha256);assert.equal(r.body_sha256,s.calls[i].body_sha256);if(r.response!==null)assert.equal(r.response_sha256,createHash('sha256').update(r.response).digest('hex'));else if(r.failure_evidence){const f=JSON.parse(r.failure_evidence);assert.equal(r.response_sha256,f.observed_sha256);assert.equal(r.response_bytes,f.observed_bytes);}}records.push({name,status:'PASS',calls:s.calls.map(x=>({attempt_id:x.attempt_id,request_sha256:x.request_sha256,body_sha256:x.body_sha256})),snapshot:b.snapshot()});}finally{b?.close();s.registry.close();}}
try{
 assert.equal(quotedReserve(c.calls[0].wire),26224000);
 assert.equal(quotedCharge(50,20),22000);
 await scenario('exact-boundary-and-one-shot',{budget:26224000},async(s,b)=>{
  await b.dispatch(request(0),options(0));assert.equal(b.snapshot().attempts[0].charged,22000);assert.equal(s.calls.length,1);
  await assert.rejects(b.dispatch(request(1),options(1)),/BUDGET_CAP/);assert.equal(s.calls.length,1);
  const p=b.snapshot().quote_broker.permit;assert(verify(null,permitBytes(p.payload),createPublicKey(p.public_key_pem),Buffer.from(p.signature,'base64url')));
  // Same permit across independent pilot root and separate registry connection.
  const other=join(s.dir,'other');mkdirSync(other);const copy=join(s.dir,'copy');mkdirSync(copy);copyFileSync(join(s.pilot,'pilot.sqlite'),join(copy,'pilot.sqlite'));
  const shared=new LocalClaimRegistry(join(s.dir,'registry.sqlite'));
  try{
   assert.throws(()=>new QuoteRehearsalBroker(other,ledger,s.envelope,{...s.trust,registry:shared}),/PILOT_ALREADY_CLAIMED/);
   const newRun='3'.repeat(32);assert.throws(()=>new QuoteRehearsalBroker(other,ledger,s.seal({...s.payload,run_id:newRun}),{...s.trust,expectedRunId:newRun,registry:shared}),/PILOT_ALREADY_CLAIMED/);
   assert.throws(()=>new QuoteRehearsalBroker(copy,ledger,s.envelope,{...s.trust,registry:shared}),/FRESH_PILOT_REQUIRED/);
  }finally{shared.close();}
  assert.equal(s.calls.length,1);
 });
 await scenario('below-reserve',{budget:26223999},async(s,b)=>{await assert.rejects(b.dispatch(request(0),options(0)),/BUDGET_CAP/);assert.equal(s.calls.length,0);assert.equal(b.snapshot().attempts.length,0);});
 await scenario('call-ceiling',{maxCalls:1},async(s,b)=>{await b.dispatch(request(0),options(0));await assert.rejects(b.dispatch(request(1),options(1)),/BROKER_CALL_CAP/);assert.equal(s.calls.length,1);});
 await scenario('http-429-no-retry',{responseStatus:429},async(s,b)=>{await assert.rejects(b.dispatch(request(0),options(0)),/TRANSPORT_HTTP_FAILURE/);await assert.rejects(b.dispatch(request(0),options(0)),/PILOT_HALTED/);assert.equal(s.calls.length,1);assert.equal(b.snapshot().attempts[0].charged,null);const r=b.snapshot().transport_receipts[0];assert.equal(r.http_status,429);assert.equal(r.status,'OBSERVED');assert.equal(r.response_sha256,createHash('sha256').update(r.response).digest('hex'));});
 await scenario('unknown-usage',{alter:r=>{r.usage.cached_tokens=2;}},async(s,b)=>{await assert.rejects(b.dispatch(request(0),options(0)),/QUOTE_USAGE_FIELDS/);assert.equal(s.calls.length,1);const a=b.snapshot().attempts[0];assert.equal(a.reserved,26224000);assert.equal(a.charged,null);assert.equal(a.status,'FAILED_OR_AMBIGUOUS');assert.equal(JSON.parse(a.response).usage.cached_tokens,2);assert.equal(a.response_sha,createHash('sha256').update(a.response).digest('hex'));});
 await scenario('contradictory-total',{alter:r=>{r.usage.total_tokens++;}},async(s,b)=>{await assert.rejects(b.dispatch(request(0),options(0)),/QUOTE_TOTAL_MISMATCH/);const a=b.snapshot().attempts[0];assert.equal(a.status,'FAILED_OR_AMBIGUOUS');assert.equal(a.charged,null);assert.equal(JSON.parse(a.response).usage.total_tokens,71);assert.equal(a.response_sha,createHash('sha256').update(a.response).digest('hex'));assert.equal(s.calls.length,1);});
 for(const [fault,reason,bytes,prefix] of [['invalid','HTTP_RESPONSE_NOT_UTF8',Buffer.from([255]),Buffer.from([255])],['oversize','HTTP_RESPONSE_OVER_CAP',Buffer.from('abcde'),Buffer.from('abcd')],['abort','HTTP_RESPONSE_ABORTED',Buffer.from('ab'),Buffer.from('ab')]])await scenario('http-'+fault,{httpFault:fault},async(s,b)=>{
  await assert.rejects(b.dispatch(request(0),options(0)),new RegExp(reason));const snap=b.snapshot(),r=snap.transport_receipts[0],a=snap.attempts[0];assert.equal(r.status,'AMBIGUOUS');assert.equal(r.http_status,503);assert.equal(r.reason,reason);assert.equal(r.response_bytes,bytes.length);assert.equal(r.response_sha256,createHash('sha256').update(bytes).digest('hex'));assert.equal(JSON.parse(r.failure_evidence).prefix_base64,prefix.toString('base64'));assert.equal(a.charged,null);assert.equal(a.status,'FAILED_OR_AMBIGUOUS');await assert.rejects(b.dispatch(request(0),options(0)),/PILOT_HALTED/);assert.equal(s.calls.length,1);
 });
 // Sol's counterexample: real broker, guard and journal, short host deadline,
 // longer HTTP timeout, headers and bytes already observed, immediate close.
 {
  const s=setup({httpFault:'guard-deadline'});let b,closed=false;
  try{
   b=new QuoteRehearsalBroker(s.pilot,ledger,s.envelope,s.trust);
   const observed=new Promise(resolve=>{s.http.onObserved=resolve;});
   const cancelled=new Promise(resolve=>{s.http.onCancelled=resolve;});
   const dispatch=b.dispatch(request(0),{...options(0),timeoutMs:100});
   // Attach the rejection handler before waiting for the emitter.
   const rejected=assert.rejects(dispatch,/HOST_DISPATCH_DEADLINE/);
   await Promise.race([observed,dispatch]);assert.equal(s.http.requests,1);
   assert.throws(()=>b.close()); // no close while the transport is active
   await Promise.race([cancelled,dispatch]);assert.equal(s.http.settled,false,'EXPECTED_CONTROLLED_DELAY');
   assert.throws(()=>b.close()); // cancelled, but durable settlement still pending
   await rejected;assert.equal(s.http.settled,true,'DISPATCH_REJECTED_BEFORE_TRANSPORT_DRAIN');
   const snap=b.snapshot();
   b.close();closed=true; // no wait for the HTTPS timer or late abort
   assert.equal(s.http.destroys,1,'DEADLINE_DID_NOT_CANCEL_TRANSPORT');
   // Late emitter events must neither reopen the receipt nor write to closed DB.
   s.http.response.emit('data',Buffer.from('late'));s.http.response.emit('aborted');s.http.response.emit('end');
   await new Promise(resolve=>setImmediate(resolve));
   const db=new DatabaseSync(join(s.pilot,'pilot.sqlite'),{readOnly:true});
   try{
    const r=db.prepare('SELECT * FROM transport_receipts').all(),a=db.prepare('SELECT * FROM attempts').all();
    assert.deepEqual(r,snap.transport_receipts);assert.deepEqual(a,snap.attempts);
    assert.equal(r.length,1);assert.equal(a.length,1);assert.equal(r[0].status,'AMBIGUOUS');
    assert.equal(r[0].http_status,503);assert.equal(r[0].reason,'HTTP_HOST_DISPATCH_DEADLINE');
    assert.equal(r[0].response_bytes,2);assert.equal(r[0].response_sha256,createHash('sha256').update('ab').digest('hex'));
    assert.deepEqual(JSON.parse(r[0].failure_evidence),{http_status:503,reason:'HTTP_HOST_DISPATCH_DEADLINE',observed_bytes:2,observed_sha256:r[0].response_sha256,prefix_base64:Buffer.from('ab').toString('base64'),body_complete:false});
    assert.equal(a[0].status,'FAILED_OR_AMBIGUOUS');assert.equal(a[0].charged,null);assert.equal(a[0].reserved,26224000);assert.match(a[0].error,/HOST_DISPATCH_DEADLINE/);
    assert.equal(db.prepare('SELECT halted FROM meta WHERE id=1').get().halted,'DISPATCH_FAILED_OR_AMBIGUOUS');
    assert.equal(s.calls.length,1);
    records.push({name:'guard-deadline-immediate-close',status:'PASS',calls:s.calls.map(x=>({attempt_id:x.attempt_id,request_sha256:x.request_sha256,body_sha256:x.body_sha256})),snapshot:snap,witness:{guard_timeout_ms:100,http_timeout_ms:5000,request_destroys:s.http.destroys,controlled_settlement_delay_ms:30,close_during_drain_rejected:true,closed_immediately:true,late_events_ignored:true,sqlite_readback:true}});
   }finally{db.close();}
  }finally{if(!closed)b?.close();s.registry.close();}
 }
 // Sol's next counterexample: a real SQLite trigger aborts only the
 // failure-state write. Also exercise failure of the separate halt write.
 for(const sqliteAction of ['ABORT','ROLLBACK'])for(const failHalt of [false,true]){
  const s=setup({httpFault:'guard-deadline'});let b,closed=false,release,dispatch;
  s.http.drainGate=new Promise(resolve=>{release=resolve;});
  try{
   b=new QuoteRehearsalBroker(s.pilot,ledger,s.envelope,s.trust);
   const db=new DatabaseSync(join(s.pilot,'pilot.sqlite'));
   try{
    db.exec(`CREATE TRIGGER fail_attempt_failure BEFORE UPDATE OF status ON attempts WHEN NEW.status='FAILED_OR_AMBIGUOUS' BEGIN SELECT RAISE(${sqliteAction},'SOL_ATTEMPT_WRITE_FAILURE'); END`);
    if(failHalt)db.exec(`CREATE TRIGGER fail_fallback_halt BEFORE UPDATE OF halted ON meta BEGIN SELECT RAISE(${sqliteAction},'SOL_HALT_WRITE_FAILURE'); END`);
   }finally{db.close();}
   const observed=new Promise(resolve=>{s.http.onObserved=resolve;});
   const cancelled=new Promise(resolve=>{s.http.onCancelled=resolve;});
   let rejectedEarly=false,errorCauses=null;
   dispatch=b.dispatch(request(0),{...options(0),timeoutMs:100});
   const rejected=assert.rejects(dispatch,e=>{
    rejectedEarly=!s.http.settled;
    assert(e instanceof AggregateError);assert.equal(e.message,'GUARD_FAILURE_PERSISTENCE_FAILED');
    assert.equal(e.errors.length,failHalt?3:2);assert.match(e.errors[0].message,/HOST_DISPATCH_DEADLINE/);
    assert.match(e.errors[1].message,/SOL_ATTEMPT_WRITE_FAILURE/);
    if(failHalt)assert.match(e.errors[2].message,/SOL_HALT_WRITE_FAILURE/);
    errorCauses=e.errors.map(x=>({message:x.message,code:x.code??null}));
    assert.deepEqual(errorCauses.map(x=>x.message),['HOST_DISPATCH_DEADLINE','SOL_ATTEMPT_WRITE_FAILURE',...(failHalt?['SOL_HALT_WRITE_FAILURE']:[])]);
    return true;
   });rejected.catch(()=>{});
   await Promise.race([observed,dispatch]);await Promise.race([cancelled,dispatch]);
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(s.http.settled,false);assert.equal(rejectedEarly,false,'DISPATCH_REJECTED_BEFORE_DRAIN');
   assert.throws(()=>b.close(),/BROKER_BUSY/);
   const pending=b.snapshot(); // both SQLite connections remain usable
   assert.equal(pending.attempts[0].status,'RESERVED');assert.equal(pending.transport_receipts[0].status,'STARTED');
   assert.equal(pending.halted,failHalt?null:'GUARD_FAILURE_PERSISTENCE_FAILED');
   await assert.rejects(b.dispatch(request(0),options(0)),/BROKER_BUSY/);
   release();await rejected;assert.equal(rejectedEarly,false);
   assert.equal(s.http.settled,true);assert.equal(s.http.destroys,1);
   const snap=b.snapshot();assert.equal(snap.attempts.length,1);assert.equal(snap.transport_receipts.length,1);
   assert.equal(snap.attempts[0].status,'RESERVED');assert.equal(snap.attempts[0].charged,null);assert.equal(snap.attempts[0].reserved,26224000);
   assert.equal(snap.halted,failHalt?null:'GUARD_FAILURE_PERSISTENCE_FAILED');
   assert.equal(snap.transport_receipts[0].status,'AMBIGUOUS');assert.equal(snap.transport_receipts[0].http_status,503);
   assert.equal(snap.transport_receipts[0].reason,'HTTP_HOST_DISPATCH_DEADLINE');assert.equal(snap.transport_receipts[0].response_bytes,2);
   assert.equal(snap.transport_receipts[0].response_sha256,createHash('sha256').update('ab').digest('hex'));
   assert.deepEqual(JSON.parse(snap.transport_receipts[0].failure_evidence),{http_status:503,reason:'HTTP_HOST_DISPATCH_DEADLINE',observed_bytes:2,observed_sha256:snap.transport_receipts[0].response_sha256,prefix_base64:'YWI=',body_complete:false});
   await assert.rejects(b.dispatch(request(0),options(0)),/GUARD_PERSISTENCE_FAILED/);
   assert.equal(s.calls.length,1);assert.deepEqual(b.snapshot(),snap);
   b.close();closed=true;
   s.http.response.emit('data',Buffer.from('late'));s.http.response.emit('aborted');s.http.response.emit('end');
   await new Promise(resolve=>setImmediate(resolve));
   const readback=new DatabaseSync(join(s.pilot,'pilot.sqlite'),{readOnly:true});
   try{
    assert.deepEqual(readback.prepare('SELECT * FROM attempts').all(),snap.attempts);
    assert.deepEqual(readback.prepare('SELECT * FROM transport_receipts').all(),snap.transport_receipts);
    assert.equal(readback.prepare('SELECT halted FROM meta WHERE id=1').get().halted,snap.halted);
   }finally{readback.close();}
   records.push({name:(failHalt?'guard-deadline-attempt-and-halt-write-failure':'guard-deadline-attempt-write-failure')+(sqliteAction==='ROLLBACK'?'-rollback':''),status:'PASS',calls:s.calls.map(x=>({attempt_id:x.attempt_id,request_sha256:x.request_sha256,body_sha256:x.body_sha256})),snapshot:snap,witness:{guard_timeout_ms:100,http_timeout_ms:5000,fail_halt:failHalt,sqlite_action:sqliteAction,error_causes:errorCauses,request_destroys:s.http.destroys,close_during_drain_rejected:true,both_connections_readable:true,rejection_after_drain:true,closed_immediately:true,sqlite_readback:true,next_callbacks:0}});
  }finally{release();if(dispatch)await dispatch.catch(()=>{});if(!closed)b?.close();s.registry.close();}
 }
 const s=setup();try{
  for(const [field,value] of Object.entries({mode:'LIVE',account_id:'0'.repeat(32),quote_sha256:'0'.repeat(64),plan_sha256:'0'.repeat(64),max_calls:17,expires_ms:0})){assert.throws(()=>verifyQuotePermit(s.seal({...s.payload,[field]:value}),s.trust),undefined,field);}
  assert.throws(()=>verifyQuotePermit({...s.envelope,payload:{...s.payload,budget_nano_usd:1}},s.trust),/SIGNATURE_INVALID/);
  assert.equal(s.calls.length,0);records.push({name:'signed-scope',status:'PASS',calls:[]});
 }finally{s.registry.close();}
 writeFileSync(out,JSON.stringify({contract:'BUFFALO_G1_4B_QUOTE_REHEARSAL_V1',status:'PASS',quote:QUOTE,records,live_provider_calls:0,invoice_verified:false,registry_scope:'shared local SQLite; remote immutable conditional claim not exercised'},null,2)+'\n');
 console.log('G1_QUOTE_REHEARSAL_PASS '+JSON.stringify({scenarios:records.length,callbacks:records.reduce((n,r)=>n+r.calls.length,0),live_provider_calls:0}));
}finally{rmSync(root,{recursive:true,force:true});}
