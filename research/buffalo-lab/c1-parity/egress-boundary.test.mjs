// Actual journal with an isolated SQLite reservation and signed permit. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {TransportJournal} from './transport-journal.mjs';
import {permitBytes,verifyQuotePermit,claimIdentity} from './quote-rehearsal-broker.mjs';
import {POLICY,sha} from './semantic-live-plan.mjs';
import {PLAN_HASH} from './semantic-dispatch-guard.mjs';
import {QUOTE,endpoint,quotedReserve} from './commercial-contract.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
test('egress rejects changed body even with recomputed hash, wrong endpoint, no reservation, changed permit, insufficient reserve and replay',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'egress-')),path=join(dir,'pilot.sqlite'),db=new DatabaseSync(path);let journal;
 try{
  const templates={},keys=generateKeyPairSync('ed25519'),now=Date.now(),account='1'.repeat(32),head='2'.repeat(40),runId='3'.repeat(32);
  const payload={contract:'BUFFALO_COMMERCIAL_QUOTE_PERMIT_V1',mode:'QUOTE_REHEARSAL_ONLY',plan_sha256:PLAN_HASH,implementation_head:head,account_id:account,run_id:runId,model:POLICY.model,phase:'pilot',max_calls:1,budget_nano_usd:26224000,quote_sha256:sha(QUOTE),template_sha256:sha(templates),not_before_ms:now-1000,expires_ms:now+60000};
  const envelope={payload,signature:sign(null,permitBytes(payload),keys.privateKey).toString('base64url')},trust={expectedHead:head,expectedRunId:runId,accountId:account,trustedPublicKey:keys.publicKey.export({type:'spki',format:'pem'}),templates};
  const permit=verifyQuotePermit(envelope,trust),key=claimIdentity(payload),claim={key,body_sha256:hash(JSON.stringify({contract:'BUFFALO_ONE_SHOT_CLAIM_V1',key,permit})),basis:'test'};
  const wire={messages:[{role:'user',content:'controlled'}],max_completion_tokens:2048,stream:false,chat_template_kwargs:{enable_thinking:false}},request=JSON.stringify(wire),body=JSON.stringify({...wire,model:POLICY.model}),a='slot:1',config='4'.repeat(64);
  db.exec("CREATE TABLE guard_config(id INTEGER PRIMARY KEY,template_sha TEXT); CREATE TABLE meta(id INTEGER PRIMARY KEY,auth TEXT,halted TEXT); CREATE TABLE attempts(id TEXT PRIMARY KEY,status TEXT,kind TEXT,request TEXT,request_sha TEXT,reserved INTEGER,charged INTEGER)");
  db.prepare('INSERT INTO guard_config VALUES(1,?)').run(config);db.prepare('INSERT INTO meta VALUES(1,?,NULL)').run(JSON.stringify({budget_nano_usd:payload.budget_nano_usd}));
  let calls=0;journal=new TransportJournal(path,async()=>{calls++;return {status:200,body:'{}'};},{permit,claim,guard_config:config,validate:e=>assert.deepEqual(verifyQuotePermit({payload:e.permit.payload,signature:e.permit.signature},trust),e.permit)});
  const packet={url:endpoint(account),method:'POST',body,body_sha256:hash(body),request_sha256:hash(request),attempt_id:a,redirect:'error',retry:0};
  await assert.rejects(journal.send(packet),/TRANSPORT_RESERVATION_REQUIRED/);
  db.prepare("INSERT INTO attempts VALUES(?,'RESERVED','planner',?,?,?,NULL)").run(a,request,hash(request),quotedReserve(wire));
  const changed=JSON.stringify({...wire,model:POLICY.model,messages:[{role:'user',content:'different'}]});
  await assert.rejects(journal.send({...packet,body:changed,body_sha256:hash(changed)}),/TRANSPORT_PACKET_MISMATCH/);
  await assert.rejects(journal.send({...packet,url:endpoint('5'.repeat(32))}),/TRANSPORT_PACKET_MISMATCH/);
  db.exec('UPDATE attempts SET reserved=reserved-1');await assert.rejects(journal.send(packet),/TRANSPORT_RESERVE_MISMATCH/);db.exec('UPDATE attempts SET reserved=reserved+1');
  const stored=db.prepare('SELECT evidence FROM transport_admission WHERE id=1').get().evidence;const altered=JSON.parse(stored);altered.permit.payload.max_calls=2;
  db.prepare('UPDATE transport_admission SET evidence=?').run(JSON.stringify(altered));await assert.rejects(journal.send(packet),/TRANSPORT_ADMISSION_CHANGED/);db.prepare('UPDATE transport_admission SET evidence=?').run(stored);
  assert.equal(calls,0);assert.equal(journal.snapshot().length,0);
  await journal.send(packet);assert.equal(calls,1);await assert.rejects(journal.send(packet),/UNIQUE/);assert.equal(calls,1);assert.equal(journal.snapshot().length,1);
 }finally{journal?.close();db.close();rmSync(dir,{recursive:true,force:true});}
});
