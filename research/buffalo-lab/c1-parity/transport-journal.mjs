// Host-side journal. Trusted host/DB, not a provider attestation.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {rollbackAndThrow} from './sqlite-rollback.mjs';
import {createHash} from 'node:crypto';
import {POLICY,checkWire,sha} from './semantic-live-plan.mjs';
import {QUOTE,endpoint,quotedReserve} from './commercial-contract.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const errors=new Set(['HTTP_ABSOLUTE_TIMEOUT','HTTP_RESPONSE_ERROR','HTTP_RESPONSE_ABORTED','HTTP_RESPONSE_OVER_CAP','HTTP_RESPONSE_NOT_UTF8','HTTP_REQUEST_ERROR','HTTP_HOST_DISPATCH_DEADLINE']);
export class TransportJournal{
 #db;#respond;#admission;#validate;#active=false;
 constructor(path,respond,admission){
  assert(typeof respond==='function'&&admission&&typeof admission.validate==='function','TRANSPORT_ADMISSION_REQUIRED');
  this.#respond=respond;this.#validate=admission.validate;
  this.#admission=structuredClone({permit:admission.permit,claim:admission.claim,guard_config:admission.guard_config,...(admission.transport?{transport:admission.transport}:{})});
  this.#db=new DatabaseSync(path);
  try{
   this.#db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS transport_receipts (attempt_id TEXT PRIMARY KEY, request_sha256 TEXT NOT NULL, body TEXT NOT NULL, body_sha256 TEXT NOT NULL, endpoint TEXT NOT NULL, status TEXT NOT NULL, http_status INTEGER, response TEXT, response_sha256 TEXT, response_bytes INTEGER, reason TEXT, failure_evidence TEXT); CREATE TABLE IF NOT EXISTS transport_admission (id INTEGER PRIMARY KEY CHECK(id=1), evidence TEXT NOT NULL)");
   assert.equal(this.#db.prepare('SELECT template_sha FROM guard_config WHERE id=1').get()?.template_sha,this.#admission.guard_config,'TRANSPORT_GUARD_CONFIG');
   this.#db.prepare('INSERT INTO transport_admission VALUES(1,?)').run(JSON.stringify(this.#admission));
  }catch(e){this.#db.close();throw e;}
 }
 async send(r,{signal}={}){
  assert(!this.#active,'TRANSPORT_JOURNAL_BUSY');this.#active=true;
  try{return await this.#send(r,signal);}finally{this.#active=false;}
 }
 async #send(r,signal){
  assert(!signal?.aborted,'TRANSPORT_CANCELLED_BEFORE_START');
  let packet;
  this.#db.exec('BEGIN IMMEDIATE');
  try{
   const evidence=JSON.parse(this.#db.prepare('SELECT evidence FROM transport_admission WHERE id=1').get().evidence);
   assert.deepEqual(evidence,this.#admission,'TRANSPORT_ADMISSION_CHANGED');this.#validate(evidence);
   const p=evidence.permit.payload;
   assert.equal(this.#db.prepare('SELECT template_sha FROM guard_config WHERE id=1').get()?.template_sha,evidence.guard_config,'TRANSPORT_GUARD_CONFIG');
   const meta=this.#db.prepare('SELECT * FROM meta WHERE id=1').get();assert.equal(meta.halted,null,'TRANSPORT_HALTED');
   assert.equal(JSON.parse(meta.auth).budget_nano_usd,p.budget_nano_usd,'TRANSPORT_BUDGET_IDENTITY');
   assert(Date.now()>=p.not_before_ms&&Date.now()<p.expires_ms,'TRANSPORT_PERMIT_WINDOW');
   const a=this.#db.prepare('SELECT * FROM attempts WHERE id=?').get(r.attempt_id);
   assert(a&&a.status==='RESERVED'&&a.request_sha===r.request_sha256&&hash(a.request)===a.request_sha,'TRANSPORT_RESERVATION_REQUIRED');
   const wire=JSON.parse(a.request);checkWire(wire,a.kind==='engine');
   assert.equal(a.reserved,quotedReserve(wire),'TRANSPORT_RESERVE_MISMATCH');
   const totals=this.#db.prepare("SELECT count(*) n,coalesce(sum(coalesce(charged,reserved)),0) spend,sum(CASE WHEN status='RESERVED' THEN 1 ELSE 0 END) outstanding FROM attempts").get();
   assert(totals.n<=p.max_calls&&totals.spend<=p.budget_nano_usd&&totals.outstanding===1,'TRANSPORT_LIMITS');
   const body=JSON.stringify({...wire,model:POLICY.model});
   packet={url:endpoint(p.account_id,evidence.transport),method:'POST',body,body_sha256:hash(body),request_sha256:a.request_sha,attempt_id:a.id,redirect:'error',retry:0};
   assert.deepEqual(r,packet,'TRANSPORT_PACKET_MISMATCH');
   this.#db.prepare("INSERT INTO transport_receipts VALUES(?,?,?,?,?,'STARTED',NULL,NULL,NULL,NULL,NULL,NULL)").run(a.id,a.request_sha,body,packet.body_sha256,packet.url);
   this.#db.exec('COMMIT');
  }catch(e){rollbackAndThrow(this.#db,e);}
  let response;
  try{response=await this.#respond(packet,{signal});}
  catch(e){
   const x=e?.transportEvidence;
   let failure=null;
   if(x&&errors.has(x.reason)&&Number.isSafeInteger(x.observed_bytes)&&x.observed_bytes>=0&&/^[a-f0-9]{64}$/.test(x.observed_sha256)&&typeof x.prefix_base64==='string'&&x.prefix_base64.length<=1398104){
    const prefix=Buffer.from(x.prefix_base64,'base64');
    if(prefix.length<=1048576&&prefix.length<=x.observed_bytes&&prefix.toString('base64')===x.prefix_base64)failure={http_status:Number.isSafeInteger(x.http_status)&&x.http_status>=100&&x.http_status<=599?x.http_status:null,reason:x.reason,observed_bytes:x.observed_bytes,observed_sha256:x.observed_sha256,prefix_base64:x.prefix_base64,body_complete:x.body_complete===true};
   }
   const changed=this.#db.prepare("UPDATE transport_receipts SET status='AMBIGUOUS',http_status=?,reason=?,response_bytes=?,response_sha256=?,failure_evidence=? WHERE attempt_id=? AND status='STARTED'").run(failure?.http_status??null,failure?.reason??'RESPONDER_EXCEPTION',failure?.observed_bytes??null,failure?.observed_sha256??null,failure?JSON.stringify(failure):null,r.attempt_id);
   assert.equal(changed.changes,1,'TRANSPORT_RECEIPT_SETTLEMENT');
   throw Error(failure?.reason??'TRANSPORT_RESPONDER_EXCEPTION');
  }
  const status=Number.isSafeInteger(response?.status)&&response.status>=100&&response.status<=599?response.status:null;
  const text=typeof response?.body==='string'?response.body:null,bytes=text===null?null:Buffer.byteLength(text);
  const bounded=text!==null&&bytes<=1024*1024;
  const changed=this.#db.prepare("UPDATE transport_receipts SET status=?,http_status=?,response=?,response_sha256=?,response_bytes=?,reason=? WHERE attempt_id=? AND status='STARTED'").run(status!==null&&bounded?'OBSERVED':'AMBIGUOUS',status,bounded?text:null,text===null?null:hash(text),bytes,bounded?(status===null?'INVALID_HTTP_STATUS':null):'RESPONSE_BODY_MISSING_OR_OVER_CAP',r.attempt_id);
  assert.equal(changed.changes,1,'TRANSPORT_RECEIPT_SETTLEMENT');
  return response;
 }
 snapshot(){return this.#db.prepare('SELECT * FROM transport_receipts ORDER BY rowid').all();}
 assertIdle(){assert(!this.#active,'TRANSPORT_JOURNAL_BUSY');}
 close(){this.assertIdle();this.#db.close();}
}
