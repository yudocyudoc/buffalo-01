// One-shot quote/transport rehearsal, deliberately not a live provider adapter.
import assert from 'node:assert/strict';
import {createHash,createPublicKey,verify} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {realpathSync,lstatSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {POLICY,sha} from './semantic-live-plan.mjs';
import {FixtureDispatchGuard,fixtureAuthorization,PLAN_HASH,verifyDisabledLedger} from './semantic-dispatch-guard.mjs';
import {QUOTE,endpoint,rehearsalTransport} from './commercial-contract.mjs';
import {TransportJournal} from './transport-journal.mjs';
import {R2ClaimRegistry} from './r2-claim-registry.mjs';
import {openNativeJournal} from './bound-http-responder.mjs';
import {LIVE_ACTIVATION_ENABLED} from './live-activation.mjs';
export {LIVE_ACTIVATION_ENABLED};
const fields=['contract','mode','plan_sha256','implementation_head','account_id','run_id','model','phase','max_calls','budget_nano_usd','quote_sha256','template_sha256','not_before_ms','expires_ms'];
export const permitBytes=p=>Buffer.from(JSON.stringify(fields.map(k=>p[k])));
const digest=x=>createHash('sha256').update(x).digest('hex');
const hex=(x,n)=>typeof x==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(x);
export function verifyQuotePermit(envelope,trust,now=Date.now()){return verifyPermit(envelope,trust,now,'QUOTE_REHEARSAL_ONLY');}
export function verifyLivePermit(envelope,trust,now=Date.now()){return verifyPermit(envelope,trust,now,'LIVE_PILOT');}
function verifyPermit(envelope,trust,now,mode){
 assert(envelope&&Object.keys(envelope).sort().join(',')==='payload,signature','QUOTE_PERMIT_SHAPE');
 const p=envelope.payload;
 assert(p&&Object.keys(p).sort().join(',')===[...fields].sort().join(','),'QUOTE_PERMIT_FIELDS');
 assert.equal(p.contract,'BUFFALO_COMMERCIAL_QUOTE_PERMIT_V1');assert.equal(p.mode,mode,'LIVE_DISABLED');
 assert.equal(p.plan_sha256,PLAN_HASH);assert.equal(p.model,POLICY.model);assert.equal(p.phase,'pilot');
 assert(hex(trust.expectedHead,40)&&p.implementation_head===trust.expectedHead,'HEAD_MISMATCH');
 assert(hex(trust.expectedRunId,32)&&p.run_id===trust.expectedRunId,'RUN_MISMATCH');
 endpoint(trust.accountId);assert.equal(p.account_id,trust.accountId,'ACCOUNT_MISMATCH');
 assert(Number.isSafeInteger(p.max_calls)&&p.max_calls>0&&p.max_calls<=16,'CALL_CEILING');
 assert(Number.isSafeInteger(p.budget_nano_usd)&&p.budget_nano_usd>0,'BUDGET_INVALID');
 assert.equal(p.quote_sha256,sha(QUOTE),'QUOTE_MISMATCH');assert.equal(p.template_sha256,sha(trust.templates),'TEMPLATE_MISMATCH');
 assert(Number.isSafeInteger(p.not_before_ms)&&Number.isSafeInteger(p.expires_ms)&&p.expires_ms>p.not_before_ms&&p.expires_ms-p.not_before_ms<=3600000&&now>=p.not_before_ms&&now<p.expires_ms,'PERMIT_WINDOW');
 const key=createPublicKey(trust.trustedPublicKey);assert.equal(key.asymmetricKeyType,'ed25519');
 assert(typeof envelope.signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(envelope.signature),'SIGNATURE_ENCODING');
 const sig=Buffer.from(envelope.signature,'base64url');assert.equal(sig.toString('base64url'),envelope.signature,'SIGNATURE_ENCODING');
 assert(verify(null,permitBytes(p),key,sig),'SIGNATURE_INVALID');
 const der=key.export({type:'spki',format:'der'});
 return {payload:structuredClone(p),signature:envelope.signature,public_key_pem:key.export({type:'spki',format:'pem'}),signer_sha256:digest(der),digest:digest(Buffer.concat([permitBytes(p),sig,der]))};
}
// Trusted shared registry for local tests. One claim per account/plan/phase,
// independent of run ID, key, permit and pilot DB path. No reset/release.
export class LocalClaimRegistry{
 #db;
 constructor(path){this.#db=new DatabaseSync(path);this.#db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS claims (claim_key TEXT PRIMARY KEY, body TEXT NOT NULL)');}
 claim(key,body){const r=this.#db.prepare('INSERT OR IGNORE INTO claims VALUES(?,?)').run(key,body);assert.equal(r.changes,1,'PILOT_ALREADY_CLAIMED');assert.equal(this.#db.prepare('SELECT body FROM claims WHERE claim_key=?').get(key).body,body,'CLAIM_READBACK');}
 close(){this.#db.close();}
}
export function claimIdentity(p){return 'sha256/pilot-claims/'+sha([p.account_id,p.plan_sha256,p.phase])+'.json';}
// Deliberately closed until separate G1.5 acceptance and actual user approval.
const liveCapability=Symbol('trusted live host');
export function openLivePilot(root,ledger,envelope,trust){
 assert(LIVE_ACTIVATION_ENABLED,'LIVE_ACTIVATION_DISABLED');
 // No caller-supplied responder or registry in live mode. Host provisioning
 // must supply independently pinned trust and credentials in the activation delta.
 return new QuoteRehearsalBroker(root,ledger,envelope,trust,liveCapability);
}
export class QuoteRehearsalBroker{
 #guard;#permit;#claim;#transport;#journal;#directSlots;
 constructor(root,ledger,envelope,trust,capability=null){
  const live=capability===liveCapability;assert(capability===null||live,'BROKER_CAPABILITY');
  if(live)assert(LIVE_ACTIVATION_ENABLED,'LIVE_ACTIVATION_DISABLED');
  this.#directSlots=new Set(verifyDisabledLedger(ledger).filter(r=>r.phase==='pilot'&&r.arm!=='merlin_guided').map(r=>r.id));
  const templates=structuredClone(trust.templates);this.#permit=(live?verifyLivePermit:verifyQuotePermit)(envelope,{...trust,templates});const p=this.#permit.payload;
  const dir=realpathSync(root),path=join(dir,'pilot.sqlite');assert(lstatSync(dir).isDirectory()&&!existsSync(path),'FRESH_PILOT_REQUIRED');
  const respond=live?null:trust.respond;
  assert(live||typeof respond==='function','REHEARSAL_RESPONDER_REQUIRED');
  const registry=live?new R2ClaimRegistry({mode:'LIVE',credentials:trust.r2Credentials}):trust.registry;
  const key=claimIdentity(p),body=JSON.stringify({contract:'BUFFALO_ONE_SHOT_CLAIM_V1',key,permit:this.#permit});
  // Claim before creation of any dispatch state. Failed/ambiguous claim or
  // later initialization consumes the pilot conservatively. No resume path.
  const admitted=registry.claim(key,body);this.#claim=admitted??{key,body_sha256:digest(body),basis:'trusted_shared_registry_rehearsal'};
  const admission={digest:this.#permit.digest,max_calls:p.max_calls,not_before_ms:p.not_before_ms,expires_ms:p.expires_ms,billing:QUOTE.contract,...(live?{live:true}:{})};
  this.#guard=new FixtureDispatchGuard(path,ledger,fixtureAuthorization(p.budget_nano_usd),{templates,dynamicPlannerIds:true,requireSessionSeal:true,admission});
  const verifiedTrust={expectedHead:trust.expectedHead,expectedRunId:trust.expectedRunId,accountId:trust.accountId,trustedPublicKey:trust.trustedPublicKey,templates};
  const transportAdmission={permit:this.#permit,claim:this.#claim,guard_config:sha({mode:'CONTROLLED_BROKER_V1',admission,templates}),validate:e=>{assert.deepEqual((live?verifyLivePermit:verifyQuotePermit)({payload:e.permit.payload,signature:e.permit.signature},verifiedTrust),e.permit);assert.equal(e.claim.body_sha256,digest(JSON.stringify({contract:'BUFFALO_ONE_SHOT_CLAIM_V1',key:claimIdentity(e.permit.payload),permit:e.permit})));assert.equal(e.claim.key,claimIdentity(e.permit.payload));}};
  try{this.#journal=live?openNativeJournal(path,transportAdmission,trust.providerToken):new TransportJournal(path,respond,transportAdmission);this.#transport=rehearsalTransport(p.account_id,r=>this.#journal.send(r));}catch(e){this.#guard.close();throw e;}
 }
 async dispatch(request,options){const result=await this.#guard.dispatch(request,this.#transport,options);if(this.#directSlots.has(request.slotId))this.#guard.reconcileDirect(request.slotId);return result;}
 sealSession(slot,session,evidence){return this.#guard.sealSession(slot,session,evidence);}
 haltPilot(reason){return this.#guard.haltPilot(reason);}
 failSession(slot,session,reason){return this.#guard.failSession(slot,session,reason);}
 snapshot(){return {...this.#guard.snapshot(),transport_receipts:this.#journal.snapshot(),quote_broker:{permit:structuredClone(this.#permit),claim:structuredClone(this.#claim),live_transport:this.#permit.payload.mode==='LIVE_PILOT'?'LIVE':'DISABLED',accounting:'PUBLISHED_RATE_ESTIMATE_NOT_INVOICE'}};}
 close(){this.#guard.close();this.#journal.close();}
}
