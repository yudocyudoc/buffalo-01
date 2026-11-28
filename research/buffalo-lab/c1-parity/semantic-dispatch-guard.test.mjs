import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {FixtureDispatchGuard,fixtureAuthorization,verifyDisabledLedger} from './semantic-dispatch-guard.mjs';
// Real pinned ledger is used by integration test; unit-level DB fault probes
// use that exact artifact via fixture runner (see dispatch-faults.mjs).
test('authorization is explicitly fixture-only; disabled ledger cannot be forged',()=>{
 assert.equal(fixtureAuthorization().mode,'CONTROLLED_FIXTURE_ONLY');assert.equal(fixtureAuthorization().max_calls,16);
 assert.throws(()=>fixtureAuthorization(0));assert.throws(()=>fixtureAuthorization(1.2));assert.throws(()=>verifyDisabledLedger({plan_sha256:'fake'}));
});
