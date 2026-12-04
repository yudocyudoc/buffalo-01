// Offline investigator handoff. No provider, claim, or activation path.
// Existing permitBytes/verifyLivePermit are the signing and validation authorities.
import assert from 'node:assert/strict';
import {createHash,createPublicKey,createPrivateKey,sign,randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PINS,POLICY,sha,verifyAcceptedCapture} from './semantic-live-plan.mjs';
import {SOURCE,prepareAcceptedCase} from './semantic-packets.mjs';
import {PLAN_HASH,verifyDisabledLedger} from './semantic-dispatch-guard.mjs';
import {QUOTE,quotedReserve,endpoint} from './commercial-contract.mjs';
import {permitBytes,verifyLivePermit,claimIdentity} from './quote-rehearsal-broker.mjs';
import {LIVE_ACTIVATION_ENABLED} from './live-activation.mjs';
import {FULL_PHASE,FULL_ALIAS_PHASE,FULL_RECOVERY_PHASE,FULL_COMPARISON_PHASES,FULL_PILOT_MAX_CALLS,fullPilotLedger,fullAliasPilotLedger,fullRecoveryPilotLedger,fullComparisonPilotLedger,fullPilotLedgerForHash,verifyFullPilotLedger} from './full-pilot-plan.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const hex=(s,n)=>typeof s==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(s);
export function publicFingerprint(pem){
 const key=createPublicKey(pem);assert.equal(key.asymmetricKeyType,'ed25519','AUTHORIZER_KEY_TYPE');
 return hash(key.export({type:'spki',format:'der'}));
}
function readZip(root,file,digest,entry){
 const path=join(root,file);assert.equal(hash(readFileSync(path)),digest,'HANDOFF_ARCHIVE_SHA');
 return JSON.parse(execFileSync('unzip',['-p',path,entry],{maxBuffer:32*1024*1024}));
}
export async function loadPilotInputs(root){
 const ledger=readZip(root,'plan.zip','b1bf12f78993c3374eaa54cd26c8a202d3adb776fbd0298c945e7e02519cb1cf','ledger.json');
 verifyDisabledLedger(ledger);
 const families=readZip(root,'families.zip',SOURCE.archive_sha256,'c1-parity-families-false-false-false-false-false-false-false-true.json');
 const templates={},cases={};
 for(const pin of PINS.filter(p=>['A','E'].includes(p.caseId))){
  const c=readZip(root,pin.caseId+'.zip',pin.archive_sha256,'semantic-capture-'+pin.caseId+'.json');
  await verifyAcceptedCapture(families,c,pin);templates[pin.caseId]=c.calls;cases[pin.caseId]=c;
 }
 return {ledger,templates,cases,families};
}
export async function loadFullPilotInputs(root,{aliases=false,recovery=false,comparisonArm=null,comparisonVersion=2}={}){
 const ledger=comparisonArm?fullComparisonPilotLedger(comparisonArm,{version:comparisonVersion}):recovery?fullRecoveryPilotLedger():aliases?fullAliasPilotLedger():fullPilotLedger();
 const families=readZip(root,'families.zip',SOURCE.archive_sha256,'c1-parity-families-false-false-false-false-false-false-false-true.json');
 const cases={};
 for(const row of ledger.rows){
  const prepared=await prepareAcceptedCase(families,row.caseId);
  assert.equal(prepared.evidence_sha256,row.evidence_sha256,'FULL_PILOT_SOURCE');
  cases[row.caseId]=prepared;
 }
 return {ledger,templates:structuredClone(ledger),cases};
}
export function pilotQuote(){
 const planner=quotedReserve({max_completion_tokens:POLICY.planner_max_output});
 const engine=quotedReserve({max_completion_tokens:POLICY.engine_max_output});
 return {planner_calls:8,engine_calls:8,planner_reserve_nano_usd:planner,engine_reserve_nano_usd:engine,full_route_reserve_nano_usd:8*planner+8*engine,basis:'PUBLISHED_RATE_ESTIMATE_NOT_INVOICE'};
}
export function fullPilotQuote(){
 const planner=quotedReserve({max_completion_tokens:POLICY.planner_max_output});
 const engine=quotedReserve({max_completion_tokens:POLICY.engine_max_output});
 return {max_calls:FULL_PILOT_MAX_CALLS,planner_reserve_nano_usd:planner,engine_reserve_nano_usd:engine,upper_bound_nano_usd:FULL_PILOT_MAX_CALLS*Math.max(planner,engine),basis:'PUBLISHED_RATE_ESTIMATE_NOT_INVOICE'};
}
export function makeUnsignedProposal({templates,expectedHead,accountId,runId,signerSha256,budgetNano,maxCalls,notBeforeMs,expiresMs,phase='pilot'}){
 assert(hex(expectedHead,40)&&hex(runId,32)&&hex(signerSha256,64),'HANDOFF_IDENTITY');endpoint(accountId);
 assert(Number.isSafeInteger(maxCalls)&&maxCalls>=1&&maxCalls<=POLICY.pilot_max_calls,'HANDOFF_CALL_CAP');
 assert(Number.isSafeInteger(budgetNano)&&budgetNano>0,'HANDOFF_BUDGET_REQUIRED');
 assert(Number.isSafeInteger(notBeforeMs)&&Number.isSafeInteger(expiresMs)&&expiresMs>notBeforeMs&&expiresMs-notBeforeMs<=3600000,'HANDOFF_WINDOW');
 const full=[FULL_PHASE,FULL_ALIAS_PHASE,FULL_RECOVERY_PHASE,...Object.values(FULL_COMPARISON_PHASES),...Object.values(FULL_COMPARISON_PHASES).map(p=>p+'_facts_v2')].includes(phase);
 if(full){
  verifyFullPilotLedger(templates);
  assert.equal(templates.phase,phase,'FULL_HANDOFF_PHASE_MISMATCH');
  if(templates.comparison_arm)assert(maxCalls===16&&budgetNano===449152000,'FULL_COMPARISON_EXACT_CEILING');
 }
 else{
  assert.deepEqual(Object.keys(templates),['A','E']);assert(Object.values(templates).every(t=>Array.isArray(t)&&t.length===6),'HANDOFF_TEMPLATES');
  assert(['pilot','pilot_retry_2'].includes(phase),'HANDOFF_PHASE');
 }
 const payload={contract:'BUFFALO_COMMERCIAL_QUOTE_PERMIT_V1',mode:'LIVE_PILOT',plan_sha256:full?templates.plan_sha256:PLAN_HASH,implementation_head:expectedHead,account_id:accountId,run_id:runId,model:POLICY.model,phase,max_calls:maxCalls,budget_nano_usd:budgetNano,quote_sha256:sha(QUOTE),template_sha256:sha(templates),not_before_ms:notBeforeMs,expires_ms:expiresMs};
 return {contract:'BUFFALO_UNSIGNED_PILOT_PROPOSAL_V1',authorization:false,signer_sha256:signerSha256,payload,canonical_sha256:hash(permitBytes(payload)),canonical_base64:permitBytes(payload).toString('base64'),claim_key:claimIdentity(payload),quote:full?fullPilotQuote():pilotQuote(),held_slots:full?0:12,activation_enabled:false};
}
export function verifySignedHandoff(proposal,envelope,trust,now=Date.now()){
 assert.equal(proposal.contract,'BUFFALO_UNSIGNED_PILOT_PROPOSAL_V1');assert.equal(proposal.authorization,false);
 assert.equal(proposal.signer_sha256,publicFingerprint(trust.trustedPublicKey),'AUTHORIZER_FINGERPRINT_MISMATCH');
 assert.deepEqual(envelope.payload,proposal.payload,'APPROVED_PAYLOAD_CHANGED');
 assert.equal(proposal.canonical_sha256,hash(permitBytes(envelope.payload)),'APPROVED_CANONICAL_CHANGED');
 assert.equal(proposal.canonical_base64,permitBytes(envelope.payload).toString('base64'),'APPROVED_BYTES_CHANGED');
 return verifyLivePermit(envelope,trust,now);
}
// Explicit local operator action only. Private key never returned, printed or written by this function.
// The independent public-key fingerprint and approved canonical digest must be supplied out of band.
// This signs a permit, not an activation or dispatch; no automated workflow invokes it.
export function signApprovedProposal(proposal,privatePem,expectedSigner,expectedCanonical){
 assert.equal(proposal.contract,'BUFFALO_UNSIGNED_PILOT_PROPOSAL_V1');assert.equal(proposal.authorization,false);
 assert(hex(expectedSigner,64)&&hex(expectedCanonical,64),'EXPLICIT_APPROVAL_REQUIRED');
 assert.equal(proposal.signer_sha256,expectedSigner,'AUTHORIZER_FINGERPRINT_MISMATCH');
 assert.equal(proposal.canonical_sha256,expectedCanonical,'APPROVED_CANONICAL_CHANGED');
 const key=createPrivateKey(privatePem);assert.equal(key.asymmetricKeyType,'ed25519','AUTHORIZER_KEY_TYPE');
 assert.equal(hash(createPublicKey(key).export({type:'spki',format:'der'})),expectedSigner,'AUTHORIZER_PRIVATE_KEY_MISMATCH');
 const bytes=permitBytes(proposal.payload);assert.equal(hash(bytes),expectedCanonical,'APPROVED_CANONICAL_CHANGED');assert.equal(bytes.toString('base64'),proposal.canonical_base64);
 assert.equal(proposal.payload.mode,'LIVE_PILOT');
 const full=fullPilotLedgerForHash(proposal.payload.plan_sha256);
 assert(full?proposal.payload.phase===full.phase:['pilot','pilot_retry_2'].includes(proposal.payload.phase),'HANDOFF_PHASE');
 assert.equal(proposal.payload.plan_sha256,full?.plan_sha256??PLAN_HASH);assert.equal(proposal.payload.quote_sha256,sha(QUOTE));assert.equal(proposal.payload.model,POLICY.model);
 if(full)assert.equal(proposal.payload.template_sha256,sha(full),'FULL_PERMIT_PROTOCOL');
 assert.equal(proposal.payload.contract,'BUFFALO_COMMERCIAL_QUOTE_PERMIT_V1');
 assert(Number.isSafeInteger(proposal.payload.max_calls)&&proposal.payload.max_calls>=1&&proposal.payload.max_calls<=16);
 assert(Number.isSafeInteger(proposal.payload.budget_nano_usd)&&proposal.payload.budget_nano_usd>0);
 assert(Number.isSafeInteger(proposal.payload.not_before_ms)&&Number.isSafeInteger(proposal.payload.expires_ms)&&proposal.payload.expires_ms>proposal.payload.not_before_ms&&proposal.payload.expires_ms-proposal.payload.not_before_ms<=3600000);
 return {payload:structuredClone(proposal.payload),signature:sign(null,bytes,key).toString('base64url')};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [cmd,...a]=process.argv.slice(2);const read=f=>JSON.parse(readFileSync(f,'utf8'));const write=(f,v)=>writeFileSync(f,JSON.stringify(v,null,2)+'\n',{flag:'wx',mode:0o600});
 if(['describe-full','describe-full-aliases','describe-full-recovery'].includes(cmd)){
  assert.equal(a.length,2,'describe-full INPUT_DIR OUTPUT_JSON');
  const {ledger,templates}=await loadFullPilotInputs(a[0],{aliases:cmd==='describe-full-aliases',recovery:cmd==='describe-full-recovery'});
  write(a[1],{contract:'BUFFALO_FULL_PILOT_DESCRIPTION_V1',ledger,template_sha256:sha(templates),quote_sha256:sha(QUOTE),quote:fullPilotQuote(),authorization:false,activation_enabled:LIVE_ACTIVATION_ENABLED});
 }else if(['prepare-full','prepare-full-aliases','prepare-full-recovery'].includes(cmd)){
  assert.equal(a.length,3,'prepare-full INPUT_DIR OPERATOR_CONFIG_JSON OUTPUT_JSON');
  const {templates}=await loadFullPilotInputs(a[0],{aliases:cmd==='prepare-full-aliases',recovery:cmd==='prepare-full-recovery'}),config=read(a[1]);
  write(a[2],makeUnsignedProposal({...config,templates,phase:templates.phase,runId:config.runId??randomBytes(16).toString('hex')}));
 }else if(cmd==='describe'){
  assert.equal(a.length,2,'describe INPUT_DIR OUTPUT_JSON');
  const {templates}=await loadPilotInputs(a[0]);
  write(a[1],{contract:'BUFFALO_PILOT_DESCRIPTION_V1',plan_sha256:PLAN_HASH,template_sha256:sha(templates),quote_sha256:sha(QUOTE),model:POLICY.model,quote:pilotQuote(),slots:6,held_slots:12,authorization:false,activation_enabled:LIVE_ACTIVATION_ENABLED});
 }else if(cmd==='prepare'){
  assert.equal(a.length,3,'prepare INPUT_DIR OPERATOR_CONFIG_JSON OUTPUT_JSON');
  const {templates}=await loadPilotInputs(a[0]),config=read(a[1]);
  write(a[2],makeUnsignedProposal({...config,templates,runId:config.runId??randomBytes(16).toString('hex')}));
 }else if(cmd==='fingerprint'){
  assert.equal(a.length,1,'fingerprint PUBLIC_PEM');console.log(publicFingerprint(readFileSync(a[0])));
 }else if(cmd==='sign'){
  assert.equal(a.length,6,'sign PROPOSAL PRIVATE_PEM EXPECTED_SIGNER_SHA EXPECTED_CANONICAL_SHA OUTPUT_JSON --approve-live-pilot');
  assert.equal(a[5],'--approve-live-pilot');write(a[4],signApprovedProposal(read(a[0]),readFileSync(a[1]),a[2],a[3]));
 }else throw Error('HANDOFF_COMMAND');
}
