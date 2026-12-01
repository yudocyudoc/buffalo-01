// One-shot quote/transport rehearsal, deliberately not a live provider adapter.
import assert from 'node:assert/strict';
import {createHash,createPublicKey,verify} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {realpathSync,lstatSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {POLICY,sha} from './semantic-live-plan.mjs';
import {FixtureDispatchGuard,fixtureAuthorization,PLAN_HASH,verifyPilotLedger} from './semantic-dispatch-guard.mjs';
import {FULL_PHASE,FULL_ALIAS_PHASE,FULL_PLAN_HASH,fullPilotLedgerForHash} from './full-pilot-plan.mjs';
import {QUOTE,endpoint,rehearsalTransport} from './commercial-contract.mjs';
import {TransportJournal} from './transport-journal.mjs';
import {R2ClaimRegistry} from './r2-claim-registry.mjs';
import {request as httpsRequest} from 'node:https';
import {request as httpRequest} from 'node:http';
import {TextDecoder} from 'node:util';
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
 const full=fullPilotLedgerForHash(p.plan_sha256);
 assert.equal(p.plan_sha256,full?.plan_sha256??PLAN_HASH);assert.equal(p.model,POLICY.model);
 assert(full?p.phase===full.phase:p.phase==='pilot'||(mode==='LIVE_PILOT'&&p.phase==='pilot_retry_2'),'PERMIT_PHASE');
 if(full){
  assert(full.phase!==FULL_ALIAS_PHASE||mode==='QUOTE_REHEARSAL_ONLY','FULL_ALIASES_REHEARSAL_ONLY');
  assert.deepEqual(trust.templates,full,'FULL_PERMIT_PROTOCOL');
 }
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
 assert.equal(envelope?.payload?.phase,FULL_PHASE,'FULL_PILOT_PERMIT_REQUIRED');
 assert.equal(envelope?.payload?.plan_sha256,FULL_PLAN_HASH,'FULL_PILOT_PERMIT_REQUIRED');
 // No caller-supplied responder or registry in live mode. Host provisioning
 // must supply independently pinned trust and credentials in the activation delta.
 return new QuoteRehearsalBroker(root,ledger,envelope,trust,liveCapability);
}
export class QuoteRehearsalBroker{
 #guard;#permit;#claim;#transport;#journal;#directSlots;#active=false;#closed=false;
 constructor(root,ledger,envelope,trust,capability=null){
  const live=capability===liveCapability;assert(capability===null||live,'BROKER_CAPABILITY');
  if(live)assert(LIVE_ACTIVATION_ENABLED,'LIVE_ACTIVATION_DISABLED');
  const rows=verifyPilotLedger(ledger);
  this.#directSlots=new Set(rows.filter(r=>r.phase==='pilot'&&r.arm!=='merlin_guided'&&r.arm!=='sd_ai_full').map(r=>r.id));
  const templates=structuredClone(trust.templates);this.#permit=(live?verifyLivePermit:verifyQuotePermit)(envelope,{...trust,templates});const p=this.#permit.payload;
  assert.equal(ledger.plan_sha256,p.plan_sha256,'BROKER_PERMIT_PLAN');
  const dir=realpathSync(root),path=join(dir,'pilot.sqlite');assert(lstatSync(dir).isDirectory()&&!existsSync(path),'FRESH_PILOT_REQUIRED');
  const respond=live?null:trust.respond;
  if(live){assert(typeof trust.nativeSocket==='string'&&trust.nativeSocket.startsWith('/')&&lstatSync(trust.nativeSocket).isSocket(),'NATIVE_BINDING_SOCKET_REQUIRED');}
  const transport=live?'NATIVE_BINDING':'REST';
  assert(live||typeof respond==='function','REHEARSAL_RESPONDER_REQUIRED');
  const registry=live?new R2ClaimRegistry({mode:'LIVE',credentials:trust.r2Credentials}):trust.registry;
  const key=claimIdentity(p),body=JSON.stringify({contract:'BUFFALO_ONE_SHOT_CLAIM_V1',key,permit:this.#permit});
  // Claim before creation of any dispatch state. Failed/ambiguous claim or
  // later initialization consumes the pilot conservatively. No resume path.
  const admitted=registry.claim(key,body);if(live){assert(admitted&&admitted.key===key&&admitted.body_sha256===digest(body)&&admitted.basis==='R2_CONDITIONAL_CREATE_ACK_AND_EXACT_READBACK','LIVE_REMOTE_CLAIM_REQUIRED');}this.#claim=admitted??{key,body_sha256:digest(body),basis:'trusted_shared_registry_rehearsal'};
  const admission={digest:this.#permit.digest,max_calls:p.max_calls,not_before_ms:p.not_before_ms,expires_ms:p.expires_ms,billing:QUOTE.contract,...(live?{live:true}:{})};
  this.#guard=new FixtureDispatchGuard(path,ledger,fixtureAuthorization(p.budget_nano_usd,p.plan_sha256),{templates,dynamicPlannerIds:true,requireSessionSeal:true,admission});
  const verifiedTrust={expectedHead:trust.expectedHead,expectedRunId:trust.expectedRunId,accountId:trust.accountId,trustedPublicKey:trust.trustedPublicKey,templates};
  const transportAdmission={permit:this.#permit,claim:this.#claim,guard_config:sha({mode:'CONTROLLED_BROKER_V1',admission,templates}),...(live?{transport}:{}),validate:e=>{assert.deepEqual((live?verifyLivePermit:verifyQuotePermit)({payload:e.permit.payload,signature:e.permit.signature},verifiedTrust),e.permit);assert.equal(e.claim.body_sha256,digest(JSON.stringify({contract:'BUFFALO_ONE_SHOT_CLAIM_V1',key:claimIdentity(e.permit.payload),permit:e.permit})));assert.equal(e.claim.key,claimIdentity(e.permit.payload));}};
  try{this.#journal=new TransportJournal(path,live?responder(p.account_id,null,{bindingSocket:trust.nativeSocket}):respond,transportAdmission);this.#transport=rehearsalTransport(p.account_id,(r,options)=>this.#journal.send(r,options),transport);}catch(e){this.#guard.close();throw e;}
 }
 async dispatch(request,options){
  assert(!this.#closed,'BROKER_CLOSED');assert(!this.#active,'BROKER_BUSY');this.#active=true;
  try{const result=await this.#guard.dispatch(request,this.#transport,options);if(this.#directSlots.has(request.slotId))this.#guard.reconcileDirect(request.slotId);return result;}
  finally{this.#active=false;}
 }
 sealSession(slot,session,evidence){return this.#guard.sealSession(slot,session,evidence);}
 haltPilot(reason){return this.#guard.haltPilot(reason);}
 failSession(slot,session,reason){return this.#guard.failSession(slot,session,reason);}
 snapshot(){return {...this.#guard.snapshot(),transport_receipts:this.#journal.snapshot(),quote_broker:{permit:structuredClone(this.#permit),claim:structuredClone(this.#claim),live_transport:this.#permit.payload.mode==='LIVE_PILOT'?'LIVE':'DISABLED',...(this.#permit.payload.mode==='LIVE_PILOT'?{transport:'NATIVE_BINDING',http_status_basis:'LOCAL_PRIVATE_BINDING_RELAY_NOT_PROVIDER_HTTP',provider_call:'env.AI.run'}:{}),accounting:'PUBLISHED_RATE_ESTIMATE_NOT_INVOICE'}};}
 close(){
  assert(!this.#closed,'BROKER_CLOSED');assert(!this.#active,'BROKER_BUSY');
  // Check both owners synchronously before closing either connection.
  this.#guard.assertIdle();this.#journal.assertIdle();
  this.#guard.close();this.#journal.close();this.#closed=true;
 }
}

// Private native responder: no exported token-owning transport factory.
function responder(account,token,{request=httpsRequest,timeoutMs=25000,maxBytes=1024*1024,bindingSocket=null}={}){
 const url=endpoint(account,bindingSocket?'NATIVE_BINDING':'REST');if(!bindingSocket)assert(typeof token==='string'&&/^[A-Za-z0-9._~-]+$/.test(token),'PROVIDER_TOKEN_INVALID');
 assert(Number.isSafeInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=25000);assert(Number.isSafeInteger(maxBytes)&&maxBytes>0&&maxBytes<=1024*1024);
 return (packet,{signal}={})=>{
  assert.equal(packet.url,url,'HTTP_ENDPOINT_MISMATCH');assert.equal(packet.method,'POST');assert.equal(packet.redirect,'error');assert.equal(packet.retry,0);
  assert.equal(createHash('sha256').update(packet.body).digest('hex'),packet.body_sha256,'HTTP_BODY_HASH');
  return new Promise((resolve,reject)=>{
   let req,settled=false,timer,status=null,length=0,kept=0;const chunks=[],observed=createHash('sha256');
   const onAbort=()=>finish('HTTP_HOST_DISPATCH_DEADLINE');
   const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',onAbort);if(error){const evidence={http_status:status,reason:error,observed_bytes:length,observed_sha256:observed.digest('hex'),prefix_base64:Buffer.concat(chunks).toString('base64'),body_complete:error==='HTTP_RESPONSE_NOT_UTF8'};try{req?.destroy();}catch{/* preserve the original observed evidence */}reject(Object.assign(Error(error),{transportEvidence:evidence}));}else resolve(value);};
   if(signal?.aborted){onAbort();return;}
   signal?.addEventListener('abort',onAbort,{once:true});
   timer=setTimeout(()=>finish('HTTP_ABSOLUTE_TIMEOUT'),timeoutMs);
   try{
    const headers={'Content-Type':'application/json','Accept':'application/json','Accept-Encoding':'identity','Content-Length':Buffer.byteLength(packet.body)};
    const onResponse=res=>{
     if(settled){res.destroy?.();return;}
     status=Number.isSafeInteger(res.statusCode)?res.statusCode:null;
     res.on('error',()=>finish('HTTP_RESPONSE_ERROR'));
     res.on('aborted',()=>finish('HTTP_RESPONSE_ABORTED'));
     res.on('data',chunk=>{if(settled)return;const b=Buffer.from(chunk);length+=b.length;observed.update(b);const part=b.subarray(0,Math.min(b.length,maxBytes-kept));chunks.push(part);kept+=part.length;if(length>maxBytes){finish('HTTP_RESPONSE_OVER_CAP');return;}});
     res.on('end',()=>{if(settled)return;try{const body=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Buffer.concat(chunks));finish(null,{status:res.statusCode,body});}catch{finish('HTTP_RESPONSE_NOT_UTF8');}});
    };
    req=bindingSocket?httpRequest({socketPath:bindingSocket,path:'/infer',method:'POST',agent:false,headers:{...headers,'X-Buffalo-Attempt':String(packet.attempt_id),'X-Buffalo-Request-Sha256':packet.request_sha256}},onResponse):request(url,{method:'POST',agent:false,headers:{...headers,Authorization:'Bearer '+token}},onResponse);
    req.on('error',()=>finish('HTTP_REQUEST_ERROR'));
    req.end(packet.body);
   }catch{finish('HTTP_REQUEST_ERROR');}
  });
 };
}

export function boundHttpResponder(account,token,options={}){
 assert(token==='fake-token'&&typeof options.request==='function'&&options.request!==httpsRequest,'HTTP_CONTROLLED_EMITTER_ONLY');
 return responder(account,token,options);
}
