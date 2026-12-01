import assert from 'node:assert/strict';
import {PINS,POLICY,sha} from './semantic-live-plan.mjs';
import {RUBRIC} from './intervention-families.mjs';
import {SOURCE} from './semantic-packets.mjs';

export const FULL_PHASE='full_saved_runs';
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
export function verifyFullPilotLedger(ledger){assert.deepEqual(ledger,fullPilotLedger(),'FULL_PILOT_PLAN');return structuredClone(plan.rows);}
