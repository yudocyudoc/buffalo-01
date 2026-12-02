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
export const FULL_COMPARISON_PHASES=Object.freeze({full:'full_seldon_available',direct:'full_seldon_unavailable'});
export function fullComparisonPilotLedger(arm,{version=2}={}){
 assert(Object.hasOwn(FULL_COMPARISON_PHASES,arm),'FULL_COMPARISON_ARM');
 const body={...recoveryPlan,contract:'BUFFALO_SD_AI_FULL_SELDON_COMPARISON_V1',phase:FULL_COMPARISON_PHASES[arm],
  intervention:'MATCHED_CALCULATED_FACTS_SELDON_AVAILABILITY_V1',comparison_arm:arm,
  scientific_review:'POST_RUN_EXPLICIT_ANNOTATIONS',structured_review:'OPTIONAL_NOT_TERMINAL_GATE'};
 assert(version===1||version===2,'FULL_COMPARISON_VERSION');
 if(version===2)Object.assign(body,{contract:'BUFFALO_SD_AI_FULL_SELDON_COMPARISON_V2',phase:FULL_COMPARISON_PHASES[arm]+'_facts_v2',intervention:'MATCHED_CALCULATED_FACTS_SELDON_AVAILABILITY_V2',fact_contract_version:2});
 return structuredClone({...body,plan_sha256:sha(body)});
}
export function fullPilotLedgerForHash(hash){
 if(hash===FULL_PLAN_HASH)return fullPilotLedger();
 if(hash===FULL_ALIAS_PLAN_HASH)return fullAliasPilotLedger();
 if(hash===FULL_RECOVERY_PLAN_HASH)return fullRecoveryPilotLedger();
 for(const arm of ['full','direct'])for(const version of [1,2]){const next=fullComparisonPilotLedger(arm,{version});if(hash===next.plan_sha256)return next;}
 return null;
}
export function verifyFullPilotLedger(ledger){
 const expected=fullPilotLedgerForHash(ledger?.plan_sha256);
 assert(expected,'FULL_PILOT_PLAN');
 assert.deepEqual(ledger,expected,'FULL_PILOT_PLAN');return expected.rows;
}

// Historical permits remain verifiable for audit, not usable for a new live run.
export function assertAliasLivePayload(payload){
 const ledger=fullPilotLedgerForHash(payload?.plan_sha256);
 assert(ledger&&payload.phase===ledger.phase&&(ledger.phase===FULL_RECOVERY_PHASE||ledger.comparison_arm),'FULL_ALIAS_LIVE_PERMIT_REQUIRED');
 if(ledger.comparison_arm){assert.equal(ledger.fact_contract_version,2,'HISTORICAL_COMPARISON_ADMISSION');assert(payload.max_calls===16&&payload.budget_nano_usd===449152000,'FULL_COMPARISON_EXACT_CEILING');}
}
