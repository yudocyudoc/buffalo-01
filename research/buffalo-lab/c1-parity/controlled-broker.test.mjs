import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {rehearsalPermit} from './controlled-broker-fixture.mjs';
import {verifyRehearsalPermit} from './controlled-pilot-broker.mjs';
const templates={A:[1,2,3,4,5,6],E:[1,2,3,4,5,6]},now=1700000000000;
test('signed controlled permit accepts only exact authorized scope',()=>{
 const {envelope,trust,seal}=rehearsalPermit(templates,{now});
 const verify=(e,t=trust)=>verifyRehearsalPermit(e,{...t,now});
 assert.equal(verify(envelope).payload.max_calls,16);
 for(const [key,value] of Object.entries({mode:'REAL_PROVIDER',plan_sha256:'0'.repeat(64),implementation_head:'2'.repeat(40),run_id:'0'.repeat(32),model:'other',phase:'remaining',max_calls:17,budget_nano_usd:0,tariff_sha256:'0'.repeat(64),template_sha256:'0'.repeat(64),expires_ms:now})){
  assert.throws(()=>verify(seal({...envelope.payload,[key]:value})),undefined,key);
 }
 assert.throws(()=>verify({...envelope,payload:{...envelope.payload,budget_nano_usd:envelope.payload.budget_nano_usd+1}}),/BROKER_SIGNATURE_INVALID/);
 assert.throws(()=>verify(envelope,{...trust,trustedPublicKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'})}),/BROKER_SIGNATURE_INVALID/);
 assert.throws(()=>verify({...envelope,payload:{...envelope.payload,extra:true}}),/BROKER_PAYLOAD_SHAPE/);
 assert.throws(()=>verify(envelope,{...trust,templates:{...templates,A:[2]}}),/BROKER_TEMPLATE_MISMATCH/);
 assert.throws(()=>verifyRehearsalPermit(envelope,{...trust,now:envelope.payload.expires_ms}),/BROKER_AUTHORIZATION_WINDOW/);
 assert.throws(()=>verifyRehearsalPermit(envelope,{...trust,now:envelope.payload.not_before_ms-1}),/BROKER_AUTHORIZATION_WINDOW/);
});
