// Test-only signer and loopback fixture wiring, no actual account credentials.
import {generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {join} from 'node:path';
import {POLICY,sha} from './semantic-live-plan.mjs';
import {PLAN_HASH} from './semantic-dispatch-guard.mjs';
import {QUOTE} from './commercial-contract.mjs';
import {permitBytes,LocalClaimRegistry,QuoteRehearsalBroker} from './quote-rehearsal-broker.mjs';
export function quoteWsFixture(root,ledger,templates,head){
 const keys=generateKeyPairSync('ed25519'),now=Date.now(),account='1'.repeat(32),runId=randomBytes(16).toString('hex');
 const payload={contract:'BUFFALO_COMMERCIAL_QUOTE_PERMIT_V1',mode:'QUOTE_REHEARSAL_ONLY',plan_sha256:PLAN_HASH,implementation_head:head,account_id:account,run_id:runId,model:POLICY.model,phase:'pilot',max_calls:16,budget_nano_usd:500000000,quote_sha256:sha(QUOTE),template_sha256:sha(templates),not_before_ms:now-1000,expires_ms:now+600000};
 const envelope={payload,signature:sign(null,permitBytes(payload),keys.privateKey).toString('base64url')},registry=new LocalClaimRegistry(join(root,'rehearsal-claims.sqlite'));
 let active=null;
 const trust={accountId:account,expectedHead:head,expectedRunId:runId,templates,trustedPublicKey:keys.publicKey.export({type:'spki',format:'pem'}),registry,respond:async r=>{
  if(!active)throw Error('UNBOUND_QUOTE_REHEARSAL');
  const {model,...wire}=JSON.parse(r.body);
  return {status:200,body:await active({model,request:JSON.stringify(wire),request_sha256:r.request_sha256,attempt_id:r.attempt_id})};
 }};
 let broker;try{broker=new QuoteRehearsalBroker(root,ledger,envelope,trust);}catch(e){registry.close();throw e;}
 // Only the offline harness adapts historical fixture callbacks to a single
 // responder. The broker itself accepts no per-dispatch provider callback.
 return {snapshot:()=>broker.snapshot(),sealSession:(...a)=>broker.sealSession(...a),failSession:(...a)=>broker.failSession(...a),close(){broker.close();registry.close();},async dispatch(req,fixture,opts){if(active)throw Error('QUOTE_FIXTURE_BUSY');active=fixture;try{return await broker.dispatch(req,opts);}finally{active=null;}}};
}
