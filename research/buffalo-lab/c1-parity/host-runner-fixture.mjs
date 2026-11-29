// Explicit test-only setup: response variation belongs to the responder,
// not to the provider-independent host runner.
import assert from 'node:assert/strict';
import {readFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash,generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {PINS,POLICY,sha} from './semantic-live-plan.mjs';
import {SOURCE} from './semantic-packets.mjs';
import {PLAN_HASH} from './semantic-dispatch-guard.mjs';
import {QUOTE} from './commercial-contract.mjs';
import {permitBytes,QuoteRehearsalBroker,LocalClaimRegistry} from './quote-rehearsal-broker.mjs';
import {runBrokerPilot} from './pilot-host-runner.mjs';
import {session} from '../../../infra/full-runtime/test-session.mjs';
export async function exerciseHostRehearsal(request,key,bindProvider,input,out,head,variant,fault=null){
 assert([null,'missing-seal-evidence','planner-hash','direct-journal'].includes(fault));
 assert(['resolved','no-demand','unresolved'].includes(variant));mkdirSync(out,{recursive:true});
 const read=(file,expected,name)=>{const path=join(input,file);assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),expected);return JSON.parse(execFileSync('unzip',['-p',path,name],{maxBuffer:32*1024*1024}));};
 const ledger=read('plan.zip','b1bf12f78993c3374eaa54cd26c8a202d3adb776fbd0298c945e7e02519cb1cf','ledger.json');
 const families=read('families.zip',SOURCE.archive_sha256,'c1-parity-families-false-false-false-false-false-false-false-true.json');
 const cases=Object.fromEntries(PINS.filter(p=>['A','E'].includes(p.caseId)).map(p=>[p.caseId,read(p.caseId+'.zip',p.archive_sha256,'semantic-capture-'+p.caseId+'.json')]));
 const templates=Object.fromEntries(Object.entries(cases).map(([id,c])=>[id,c.calls]));
 const keys=generateKeyPairSync('ed25519'),now=Date.now(),account='1'.repeat(32),runId=randomBytes(16).toString('hex');
 const payload={contract:'BUFFALO_COMMERCIAL_QUOTE_PERMIT_V1',mode:'QUOTE_REHEARSAL_ONLY',plan_sha256:PLAN_HASH,implementation_head:head,account_id:account,run_id:runId,model:POLICY.model,phase:'pilot',max_calls:16,budget_nano_usd:500000000,quote_sha256:sha(QUOTE),template_sha256:sha(templates),not_before_ms:now-1000,expires_ms:now+600000};
 const envelope={payload,signature:sign(null,permitBytes(payload),keys.privateKey).toString('base64url')};
 const registry=new LocalClaimRegistry(join(out,'host-rehearsal-claims.sqlite'));
 const trust={accountId:account,expectedHead:head,expectedRunId:runId,templates,trustedPublicKey:keys.publicKey.export({type:'spki',format:'pem'}),registry,respond:async packet=>{
  const at=packet.attempt_id.lastIndexOf(':'),slot=packet.attempt_id.slice(0,at),seq=Number(packet.attempt_id.slice(at+1)),row=ledger.rows.find(r=>r.id===slot);assert(row&&row.phase==='pilot');
  const c=cases[row.caseId],wire=JSON.parse(packet.body),nested=!!wire.response_format;let message={role:'assistant'};
  if(row.arm==='merlin_guided'&&!nested&&seq<=3){message.tool_calls=structuredClone(c.calls[seq-1].response.choices[0].message.tool_calls);message.tool_calls[0].id='host-'+randomUUID();}
  else if(nested){message.content=JSON.stringify({response:'**Controlled rehearsal:** no scientific claim.',feedbackInformationRequired:row.arm==='merlin_guided'&&(seq===4?variant!=='no-demand':variant==='unresolved')});}
  else{message.content='**Controlled rehearsal.**\n\nThe response contains Markdown, not a terminal marker.';}
  return {status:200,body:JSON.stringify({model:POLICY.model,usage:{prompt_tokens:50,completion_tokens:20,total_tokens:70},choices:[{index:0,finish_reason:message.tool_calls?'tool_calls':'stop',message}]})};
 }};
 let broker;try{
  broker=new QuoteRehearsalBroker(out,ledger,envelope,trust);
  if(!fault){const r=await runBrokerPilot({broker,ledger,cases,families,request,key,bindProvider,session,out});assert.deepEqual(r.sessions.map(s=>s.terminal.flags),Array.from({length:2},()=>variant==='no-demand'?[false]:[true,variant==='unresolved']));}
  else{
   const wrapper=new Proxy(broker,{get(target,name){if(name==='sealSession')return (slot,id,evidence)=>{if(fault==='missing-seal-evidence')return target.sealSession(slot,id);if(fault==='planner-hash'){const changed=structuredClone(evidence);delete changed.receipts[0].request_sha256;return target.sealSession(slot,id,changed);}return target.sealSession(slot,id,evidence);};const value=target[name];return typeof value==='function'?value.bind(target):value;}});
   if(fault==='direct-journal'){const db=new DatabaseSync(join(out,'pilot.sqlite'));try{const direct=ledger.rows[1].id.replaceAll("'","''");db.exec(`CREATE TRIGGER controlled_direct_corruption AFTER UPDATE OF status ON attempts WHEN NEW.status='RETURNED' AND NEW.slot='${direct}' BEGIN UPDATE transport_receipts SET response_sha256='corrupted' WHERE attempt_id=NEW.id; END`);}finally{db.close();}}
   const witness=fault==='missing-seal-evidence'?/SESSION_EVIDENCE_REQUIRED/:fault==='planner-hash'?/GATEWAY_REQUEST_HASH/:/corrupted/;
   await assert.rejects(runBrokerPilot({broker:wrapper,ledger,cases,families,request,key,bindProvider,session,out}),witness);
   const before=broker.snapshot(),n=fault==='direct-journal'?7:6;assert.equal(before.attempts.length,n);assert.equal(before.transport_receipts.length,n);assert.equal(before.halted,'HOST_RECONCILIATION_FAILED');assert.equal(before.reconciled_attempts.length,fault==='direct-journal'?6:0);assert.equal(before.session_seals[0].status,fault==='direct-journal'?'VERIFIED':'FAILED');assert(before.attempts.every(a=>a.status==='RETURNED'&&a.charged!==null));
   const next=ledger.rows[fault==='direct-journal'?2:1];await assert.rejects(broker.dispatch({slotId:next.id,kind:'engine',wire:cases[next.caseId].candidates[next.arm].wire}),/PILOT_HALTED/);assert.equal(broker.snapshot().attempts.length,n);assert.equal(broker.snapshot().transport_receipts.length,n);
   const db=new DatabaseSync(join(out,'pilot.sqlite'),{readOnly:true});try{assert.equal(db.prepare('SELECT halted FROM meta WHERE id=1').get().halted,'HOST_RECONCILIATION_FAILED');}finally{db.close();}
   const {writeFileSync}=await import('node:fs');writeFileSync(join(out,'sol-negative.json'),JSON.stringify({status:'PASS',fault,attempts:n,next_callbacks:0,snapshot:broker.snapshot()},null,2)+'\n');console.log('G1_SOL_RECONCILIATION_NEGATIVE_PASS '+JSON.stringify({fault,attempts:n,next_callbacks:0}));
  }
 }finally{broker?.close();registry.close();}
}
