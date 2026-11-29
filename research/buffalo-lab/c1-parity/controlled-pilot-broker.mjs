// Offline rehearsal only. No API client, no token/secret, no network path.
// The caller is the trusted research host, not model/tool data.
import assert from 'node:assert/strict';
import {createHash,createPublicKey,verify} from 'node:crypto';
import {realpathSync,lstatSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {POLICY,sha} from './semantic-live-plan.mjs';
import {FixtureDispatchGuard,fixtureAuthorization,FIXTURE_TARIFF,PLAN_HASH,verifyDisabledLedger} from './semantic-dispatch-guard.mjs';
const fields=['contract','mode','plan_sha256','implementation_head','run_id','model','phase','max_calls','budget_nano_usd','tariff_sha256','template_sha256','not_before_ms','expires_ms'];
const hex=(x,n)=>typeof x==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(x);
const positive=n=>Number.isSafeInteger(n)&&n>0;
export const authorizationBytes=p=>Buffer.from(JSON.stringify(fields.map(k=>p[k])),'utf8');
export function verifyRehearsalPermit(envelope,{trustedPublicKey,expectedHead,expectedRunId,templates,now=Date.now()}){
 assert(envelope&&Object.keys(envelope).sort().join(',')==='payload,signature','BROKER_ENVELOPE_SHAPE');
 const p=envelope.payload;assert(p&&Object.keys(p).sort().join(',')===[...fields].sort().join(','),'BROKER_PAYLOAD_SHAPE');
 assert.equal(p.contract,'BUFFALO_BROKER_AUTHORIZATION_V1');assert.equal(p.mode,'CONTROLLED_REHEARSAL_ONLY','BROKER_LIVE_DISABLED');
 assert.equal(p.plan_sha256,PLAN_HASH);assert(hex(expectedHead,40)&&p.implementation_head===expectedHead,'BROKER_HEAD_MISMATCH');
 assert(hex(expectedRunId,32)&&p.run_id===expectedRunId,'BROKER_RUN_ID_MISMATCH');
 assert.equal(p.model,POLICY.model);assert.equal(p.phase,'pilot');
 assert(positive(p.max_calls)&&p.max_calls<=POLICY.pilot_max_calls,'BROKER_CALL_CEILING');
 assert(positive(p.budget_nano_usd),'BROKER_BUDGET_INVALID');
 assert.equal(p.tariff_sha256,sha(FIXTURE_TARIFF),'BROKER_TARIFF_MISMATCH');
 assert.equal(p.template_sha256,sha(templates),'BROKER_TEMPLATE_MISMATCH');
 assert(Number.isSafeInteger(p.not_before_ms)&&Number.isSafeInteger(p.expires_ms)&&p.expires_ms>p.not_before_ms&&p.expires_ms-p.not_before_ms<=3600000,'BROKER_AUTHORIZATION_WINDOW');
 assert(Number.isSafeInteger(now)&&now>=p.not_before_ms&&now<p.expires_ms,'BROKER_AUTHORIZATION_WINDOW');
 const key=createPublicKey(trustedPublicKey);assert.equal(key.asymmetricKeyType,'ed25519','BROKER_KEY_TYPE');
 assert(typeof envelope.signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(envelope.signature),'BROKER_SIGNATURE_ENCODING');
 const sig=Buffer.from(envelope.signature,'base64url');assert.equal(sig.toString('base64url'),envelope.signature,'BROKER_SIGNATURE_ENCODING');
 const bytes=authorizationBytes(p);assert(verify(null,bytes,key,sig),'BROKER_SIGNATURE_INVALID');
 return {payload:structuredClone(p),signature:envelope.signature,signer_public_key_pem:key.export({type:'spki',format:'pem'}),signer_sha256:createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex'),digest:createHash('sha256').update(bytes).update(sig).update(key.export({type:'spki',format:'der'})).digest('hex')};
}
export class ControlledPilotBroker{
 #guard;#permit;
 constructor(root,ledger,envelope,trust){
  verifyDisabledLedger(ledger);
  const templates=structuredClone(trust.templates);this.#permit=verifyRehearsalPermit(envelope,{...trust,templates,now:Date.now()});
  const p=this.#permit.payload;const dir=realpathSync(root);assert(lstatSync(dir).isDirectory(),'BROKER_STORAGE_ROOT');
  // Single stable database in the trusted host's directory. Never choose a
  // database path from a model request. No cross-host/global replay claim.
  const path=join(dir,'pilot.sqlite');
  if(existsSync(path))assert(lstatSync(path).isFile()&&!lstatSync(path).isSymbolicLink(),'BROKER_STORAGE_FILE');
  this.#guard=new FixtureDispatchGuard(path,ledger,fixtureAuthorization(p.budget_nano_usd),{templates,dynamicPlannerIds:true,requireSessionSeal:true,admission:{digest:this.#permit.digest,max_calls:p.max_calls,not_before_ms:p.not_before_ms,expires_ms:p.expires_ms}});
 }
 snapshot(){return {...this.#guard.snapshot(),broker:{contract:'BUFFALO_CONTROLLED_BROKER_V1',permit:structuredClone(this.#permit),commercial_transport:'DISABLED',accounting:'SYNTHETIC_NOT_COMMERCIAL'}};}
 dispatch(request,fixture,options){return this.#guard.dispatch(request,fixture,options);}
 sealSession(slot,session){return this.#guard.sealSession(slot,session);}
 failSession(slot,session,reason){return this.#guard.failSession(slot,session,reason);}
 close(){this.#guard.close();}
}
