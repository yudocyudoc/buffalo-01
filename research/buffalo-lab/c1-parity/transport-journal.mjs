// Durable host-side transport receipt, not a provider attestation.
// The injected responder is exclusively a rehearsal boundary.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
const hash=x=>createHash('sha256').update(x).digest('hex');
export class TransportJournal{
 #db;#respond;
 constructor(path,respond){
  assert(typeof respond==='function');this.#respond=respond;
  this.#db=new DatabaseSync(path);this.#db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS transport_receipts (attempt_id TEXT PRIMARY KEY, request_sha256 TEXT NOT NULL, body TEXT NOT NULL, body_sha256 TEXT NOT NULL, endpoint TEXT NOT NULL, status TEXT NOT NULL, http_status INTEGER, response TEXT, response_sha256 TEXT, response_bytes INTEGER, reason TEXT)");
 }
 async send(r){
  assert.equal(hash(r.body),r.body_sha256);
  // Check durable admission in a separate connection; unique insert denies
  // transport replay even if a caller invokes this adapter twice.
  const a=this.#db.prepare('SELECT * FROM attempts WHERE id=?').get(r.attempt_id);
  assert(a&&a.status==='RESERVED'&&a.request_sha===r.request_sha256,'TRANSPORT_RESERVATION_REQUIRED');
  this.#db.prepare("INSERT INTO transport_receipts VALUES(?,?,?,?,?,'STARTED',NULL,NULL,NULL,NULL,NULL)").run(r.attempt_id,r.request_sha256,r.body,r.body_sha256,r.url);
  let response;
  try{response=await this.#respond(r);}
  catch{this.#db.prepare("UPDATE transport_receipts SET status='AMBIGUOUS',reason='RESPONDER_EXCEPTION' WHERE attempt_id=? AND status='STARTED'").run(r.attempt_id);throw Error('TRANSPORT_RESPONDER_EXCEPTION');}
  const status=Number.isSafeInteger(response?.status)&&response.status>=100&&response.status<=599?response.status:null;
  const text=typeof response?.body==='string'?response.body:null,bytes=text===null?null:Buffer.byteLength(text);
  const bounded=text!==null&&bytes<=1024*1024;
  const changed=this.#db.prepare("UPDATE transport_receipts SET status=?,http_status=?,response=?,response_sha256=?,response_bytes=?,reason=? WHERE attempt_id=? AND status='STARTED'").run(status!==null&&bounded?'OBSERVED':'AMBIGUOUS',status,bounded?text:null,text===null?null:hash(text),bytes,bounded?(status===null?'INVALID_HTTP_STATUS':null):'RESPONSE_BODY_MISSING_OR_OVER_CAP',r.attempt_id);
  assert.equal(changed.changes,1,'TRANSPORT_RECEIPT_SETTLEMENT');
  return response;
 }
 snapshot(){return this.#db.prepare('SELECT * FROM transport_receipts ORDER BY rowid').all();}
 close(){this.#db.close();}
}
