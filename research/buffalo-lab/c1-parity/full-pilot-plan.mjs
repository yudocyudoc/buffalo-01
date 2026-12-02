import assert from 'node:assert/strict';
import {PINS,POLICY,sha} from './semantic-live-plan.mjs';
import {RUBRIC} from './intervention-families.mjs';
import {SOURCE} from './semantic-packets.mjs';
import {FULL_SAVED_RUN_ALIASES} from '../../../agent/tools/builtin/fullSavedRunAliases.js';

export const FULL_PHASE='full_saved_runs';
export const FULL_ALIAS_PHASE='full_saved_runs_aliases';
export const FULL_RECOVERY_PHASE='full_saved_runs_alias_recovery';
export const FULL_PILOT_MAX_CALLS=POLICY.pilot_max_calls;
const pins=PINS.filter(pin=>pin.caseId==='A'||pin.caseId==='E');
const plan={
 contract:'BUFFALO_SD_AI_FULL_SAVED_RUNS_V1',
 phase:FULL_PHASE,
 model:POLICY.model,
 question:RUBRIC.question,
 source:SOURCE,
 read_only:true,
 provider_calls_max:FULL_PILOT_MAX_CALLS,
 rows:pins.map(pin=>({
  id:'G2-FULL-'+pin.caseId,caseId:pin.caseId,arm:'sd_ai_full',phase:'pilot',
  evidence_sha256:pin.evidence_sha256,max_calls:FULL_PILOT_MAX_CALLS/pins.length
 })),
 execution:'DISABLED',
};
export const FULL_PLAN_HASH=sha(plan);
export function fullPilotLedger(){return structuredClone({...plan,plan_sha256:FULL_PLAN_HASH});}
const aliasPlan={...plan,contract:'BUFFALO_SD_AI_FULL_SAVED_RUNS_V2',phase:FULL_ALIAS_PHASE,run_identity:FULL_SAVED_RUN_ALIASES};
export const FULL_ALIAS_PLAN_HASH=sha(aliasPlan);
export function fullAliasPilotLedger(){return structuredClone({...aliasPlan,plan_sha256:FULL_ALIAS_PLAN_HASH});}
const recoveryPlan={...aliasPlan,contract:'BUFFALO_SD_AI_FULL_SAVED_RUNS_V3',phase:FULL_RECOVERY_PHASE,
 intervention:'PRE_HANDLER_ARGUMENT_VALIDATION_AND_AGGREGATED_RECOVERY_DIAGNOSTIC_V1'};
export const FULL_RECOVERY_PLAN_HASH=sha(recoveryPlan);
export function fullRecoveryPilotLedger(){return structuredClone({...recoveryPlan,plan_sha256:FULL_RECOVERY_PLAN_HASH});}
export function fullPilotLedgerForHash(hash){
 if(hash===FULL_PLAN_HASH)return fullPilotLedger();
 if(hash===FULL_ALIAS_PLAN_HASH)return fullAliasPilotLedger();
 if(hash===FULL_RECOVERY_PLAN_HASH)return fullRecoveryPilotLedger();
 return null;
}
export function verifyFullPilotLedger(ledger){
 const expected=fullPilotLedgerForHash(ledger?.plan_sha256);
 assert(expected,'FULL_PILOT_PLAN');
 assert.deepEqual(ledger,expected,'FULL_PILOT_PLAN');return expected.rows;
}

// Historical permits remain verifiable for audit, not usable for a new live run.
export function assertAliasLivePayload(payload){
 assert(payload?.phase===FULL_RECOVERY_PHASE&&payload.plan_sha256===FULL_RECOVERY_PLAN_HASH,'FULL_ALIAS_LIVE_PERMIT_REQUIRED');
}
