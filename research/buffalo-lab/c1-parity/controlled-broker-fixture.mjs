// Test harness signer. Ephemeral key; never a real user authorization.
import {generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {authorizationBytes,ControlledPilotBroker} from './controlled-pilot-broker.mjs';
import {FIXTURE_TARIFF,PLAN_HASH} from './semantic-dispatch-guard.mjs';
import {POLICY,sha} from './semantic-live-plan.mjs';
export function rehearsalPermit(templates,{head='1'.repeat(40),runId=randomBytes(16).toString('hex'),budget=500000000,maxCalls=16,now=Date.now(),keyPair=generateKeyPairSync('ed25519')}={}){
 const payload={contract:'BUFFALO_BROKER_AUTHORIZATION_V1',mode:'CONTROLLED_REHEARSAL_ONLY',plan_sha256:PLAN_HASH,implementation_head:head,run_id:runId,model:POLICY.model,phase:'pilot',max_calls:maxCalls,budget_nano_usd:budget,tariff_sha256:sha(FIXTURE_TARIFF),template_sha256:sha(templates),not_before_ms:now-1000,expires_ms:now+600000};
 const trust={trustedPublicKey:keyPair.publicKey.export({type:'spki',format:'pem'}),expectedHead:head,expectedRunId:runId,templates};
 const seal=p=>({payload:p,signature:sign(null,authorizationBytes(p),keyPair.privateKey).toString('base64url')});
 return {envelope:seal(payload),trust,seal};
}
export function fixtureBroker(root,ledger,templates,head){
 const {envelope,trust}=rehearsalPermit(templates,{head});
 return new ControlledPilotBroker(root,ledger,envelope,trust);
}
