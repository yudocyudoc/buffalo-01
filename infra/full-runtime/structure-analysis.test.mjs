import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {analyzeStructure, STRUCTURE_ANALYZER_VERSION} from './structure-analysis.mjs';
import {projectModel} from './project.mjs';
import {projectStructure} from './project-structure.mjs';

// S' = inflow - outflow, written in equivalent and non-equivalent ways.
const stock = (inflows, outflows) => ({name: 'S', type: 'stock', equation: '100', inflows, outflows});
const flow = (name, equation) => ({name, type: 'flow', equation});
const aux = (name, equation) => ({name, type: 'variable', equation});
const model = variables => ({variables, relationships: []});
const base = [flow('inflow', '5'), aux('T', '10')];
const law = m => analyzeStructure(m).stocks.find(s => s.name === 'S').net_law;

const EQUIVALENT = {
  'out = S/T': model([stock(['inflow'], ['out']), flow('out', 'S/T'), ...base]),
  'out = S*(1/T)': model([stock(['inflow'], ['out']), flow('out', 'S*(1/T)'), ...base]),
  'out = S*frac, frac = 1/T': model([stock(['inflow'], ['out']), flow('out', 'S*frac'), aux('frac', '1/T'), ...base]),
  'out = ZIDZ(S, T)': model([stock(['inflow'], ['out']), flow('out', 'ZIDZ(S, T)'), ...base]),
  'out = S/MAX(T, DT)': {...model([stock(['inflow'], ['out']), flow('out', 'S/MAX(T, DT)'), ...base]), specs: {dt: 0.25}},
  'out = IF T > 0 THEN S/T ELSE 0': model([stock(['inflow'], ['out']), flow('out', 'IF T > 0 THEN S/T ELSE 0'), ...base]),
  'named net inflow': model([stock(['net'], []), flow('net', 'inflow - S/T'), ...base]),
  'negative inflow': model([stock(['inflow', 'neg'], []), flow('neg', '-S/T'), ...base]),
  'two inflows': model([stock(['inflow', 'extra'], ['out']), flow('out', 'S/T'), flow('extra', '0'), ...base]),
  'split outflow': model([stock(['inflow'], ['o1', 'o2']), flow('o1', 'S/(2*T)'), flow('o2', 'S/(2*T)'), ...base]),
};

test('equivalent rewrites of S\' = 5 - S/10 give the same first-order law', () => {
  for (const [name, m] of Object.entries(EQUIVALENT)) {
    const l = law(m);
    assert.equal(l.class, 'first_order_adjustment', name);
    assert(Math.abs(l.k_nominal - 0.1) < 1e-12, name);
    assert(Math.abs(l.time_constant_nominal - 10) < 1e-9, name);
    assert(Math.abs(l.goal_nominal - 50) < 1e-9, name);
  }
});

test('drain flows are reported per flow, also outside one-in-one-out balances', () => {
  for (const name of ['out = S/T', 'two inflows']) {
    const out = analyzeStructure(EQUIVALENT[name]).stocks[0].flows.find(f => f.name === 'out');
    assert(Math.abs(out.proportional_drain.time_constant_nominal - 10) < 1e-9, name);
  }
  const split = analyzeStructure(EQUIVALENT['split outflow']).stocks[0].flows.filter(f => f.proportional_drain);
  assert.deepEqual(split.map(f => f.name), ['o1', 'o2']);
  assert(split.every(f => Math.abs(f.proportional_drain.time_constant_nominal - 20) < 1e-9));
});

test('assumptions behind guarded divisions and nominal branches are explicit', () => {
  assert.match(analyzeStructure(EQUIVALENT['out = ZIDZ(S, T)']).stocks[0].assumptions.join(), /ZIDZ treated as ordinary division/);
  assert.match(analyzeStructure(EQUIVALENT['out = IF T > 0 THEN S/T ELSE 0']).stocks[0].assumptions.join(), /branch selected at nominal values/);
});

test('non-equivalent formulations are not promoted to a drain or a first-order law', () => {
  const affine = analyzeStructure(model([stock(['inflow'], ['out']), flow('out', 'S/T + 1'), ...base])).stocks[0];
  assert.equal(affine.flows.find(f => f.name === 'out').proportional_drain, undefined);
  assert.equal(affine.net_law.class, 'first_order_adjustment');
  assert.equal(affine.net_law.forcing_nominal, 4);
  assert.equal(law(model([stock(['inflow'], ['out']), flow('out', 'MIN(S/T, 3)'), ...base])).class, 'nonlinear_in_stock');
  assert.equal(law(model([stock(['inflow'], ['out']), flow('out', 'S/(T + TIME)'), ...base])).class, 'non_constant_coefficient');
  assert.equal(law(model([stock(['inflow'], ['out']), flow('out', 'S/T'), flow('inflow', '5'), aux('T', '-10')])).class, 'linear_unstable');
  assert.equal(law(model([stock([], ['out']), flow('out', 'S/T'), aux('T', '10')])).class, 'proportional_drain');
  assert.equal(law(model([stock(['g'], []), flow('g', 'S*r'), aux('r', '0.05')])).class, 'proportional_growth');
  assert.equal(law(model([stock(['inflow'], []), ...base])).class, 'pure_accumulation');
  assert.equal(law(model([stock(['inflow'], ['out']), flow('out', 'S*S/T'), ...base])).class, 'nonlinear_in_stock');
});

test('unresolved, unparsable, missing and ambiguous inputs are indeterminate with a reason', () => {
  const reason = m => law(m).reason;
  assert.equal(reason(model([stock(['inflow'], ['out']), flow('out', 'S/Tau'), ...base])), 'unresolved_reference');
  assert.equal(reason(model([stock(['inflow'], ['out']), flow('out', 'S/(T'), ...base])), 'equation_not_parsed');
  assert.equal(reason(model([stock(['inflow'], ['gone']), ...base])), 'declared_flow_not_found');
  assert.equal(reason(model([stock(['inflow'], []), ...base, aux('t', '3')])), 'ambiguous_variable_names');
  assert.equal(reason(model([stock(['inflow'], ['out']), flow('out', 'S/a'), aux('a', 'b'), aux('b', 'a'), ...base])), 'auxiliary_cycle');
  assert.equal(law(model([stock(['inflow'], ['out']), flow('out', 'S*STEP(1, 5)'), ...base])).class, 'non_constant_coefficient');
  assert.equal(reason(model([stock(['inflow'], ['out']), flow('out', 'S/MAX(T, DT)'), ...base])), 'coefficient_not_nominally_evaluable');
});

test('lookups of the stock are nonlinear; lookups of other inputs are opaque forcing', () => {
  const table = {points: [{x: 0, y: 0}, {x: 10, y: 1}]};
  assert.equal(law(model([stock(['inflow'], ['out']), flow('out', 'effect'), {...aux('effect', 'S'), graphicalFunction: table}, ...base])).reason, 'lookup_of_stock');
  assert.equal(law(model([stock(['bump'], []), flow('bump', 'effect'), {...aux('effect', 'TIME'), graphicalFunction: table}])).class, 'pure_accumulation');
});

test('native delays are recognised with roles; their outputs are hidden states', () => {
  const m = model([
    stock(['arrivals'], ['departures']), flow('arrivals', '4'), flow('departures', 'DELAY3(arrivals, transit)'),
    aux('transit', '6'), {name: 'Perceived', type: 'variable', equation: 'SMTH1(S, 2, 0)'},
  ]);
  const r = analyzeStructure(m);
  assert.deepEqual(r.native_delays.map(c => [c.variable, c.function, c.family, c.order, c.roles.delay_time_nominal]),
    [['departures', 'DELAY3', 'material_delay', 3, 6], ['Perceived', 'SMTH1', 'information_smooth', 1, 2]]);
  const s = r.stocks[0];
  assert.equal(s.net_law.class, 'pure_accumulation');
  assert.deepEqual(s.mechanisms.map(x => [x.pattern, x.status, x.roles.outflow, x.roles.order]),
    [['native_material_delay_of_inflows', 'outflow_is_delay_of_all_inflows', 'departures', 3]]);
  const n = analyzeStructure(model([stock(['a'], ['d']), flow('a', '1'), flow('d', 'DELAYN(a, 6, k, 0)'), aux('k', '4')]));
  assert.equal(n.native_delays[0].order, 'k');
});

test('the archived COVID model: delays of inflows, parallel stocks and feedback through hidden state', () => {
  const covid = JSON.parse(readFileSync(new URL('../../evals/categories/quantitativeErrorFixingData/covid_correct.json', import.meta.url), 'utf8'));
  const r = analyzeStructure(covid.model ?? covid);
  assert.equal(r.summary.native_delays, 5);
  assert(r.native_delays.every(c => c.function === 'DELAY3' && c.arguments_complete));
  const by = Object.fromEntries(r.stocks.map(s => [s.name, s]));
  assert.equal(by['Susceptible population'].net_law.class, 'nonlinear_in_stock');
  assert.equal(by['Exposed population'].net_law.class, 'nonlinear_in_stock');
  for (const name of ['Presymptomatic infectious', 'Asymptomatic infectious', 'Recovered population']) {
    assert.equal(by[name].net_law.class, 'pure_accumulation', name);
    assert.equal(by[name].mechanisms[0].status, 'outflow_is_delay_of_all_inflows', name);
    assert(by[name].feedback_through_native_delay.length > 0, name);
  }
  assert.deepEqual(by['Symptomatic infectious'].mechanisms.map(x => x.roles.outflow).sort(), ['Dying of COVID', 'Recovery']);
  assert.equal(r.summary.equations_not_parsed, 0);
});

test('modular models resolve local names and cross-level ghosts', () => {
  const m = JSON.parse(readFileSync(new URL('../../evals/categories/modularModificationData/resourceUse.json', import.meta.url), 'utf8'));
  const r = analyzeStructure(m.model ?? m);
  const by = Object.fromEntries(r.stocks.map(s => [s.name, s.net_law]));
  // Births and deaths are proportional to Population with lookup-driven multipliers.
  assert.equal(by['Population.Population'].class, 'non_constant_coefficient');
  assert.equal(by['Resources.Natural Resources'].reason, 'lookup_of_stock');
  assert(r.stocks.every(s => s.net_law.reason !== 'unresolved_reference'));
});

test('the analysis is deterministic and serializes identically', () => {
  for (const m of Object.values(EQUIVALENT)) assert.equal(JSON.stringify(analyzeStructure(m)), JSON.stringify(analyzeStructure(m)));
  assert.deepEqual(analyzeStructure({variables: [], relationships: []}).stocks, []);
});

// Real SQLite with the Durable Object's statements and transaction boundary.
function storage() {
  const db = new DatabaseSync(':memory:');
  return {sql: {exec(query, ...bindings) {
    const statement = db.prepare(query);
    if (/^\s*SELECT\b/i.test(query)) { const rows = statement.all(...bindings); return {toArray: () => rows}; }
    statement.run(...bindings); return {toArray: () => []};
  }}, transactionSync(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }};
}
const request = (method = 'GET', body, headers = {}) =>
  new Request('https://fixture.invalid/project', {method, headers, ...(body === undefined ? {} : {body})});

test('analysis route binds the record to the exact stored revision and stores it once', async () => {
  const store = storage();
  const first = EQUIVALENT['out = S/T'];
  assert.equal((await projectModel(request('PUT', JSON.stringify(first), {'if-none-match': '*'}), store)).status, 201);
  const changed = model([stock(['inflow'], ['out']), flow('out', 'MIN(S/T, 3)'), ...base]);
  assert.equal((await projectModel(request('PUT', JSON.stringify(changed), {'if-match': '"1"'}), store)).status, 204);
  const one = await projectStructure(request(), store, 1);
  assert.equal(one.status, 200);
  const text = await one.text(), record = JSON.parse(text);
  assert.equal(record.revision, 1);
  assert.equal(record.model_sha256, one.headers.get('x-buffalo-model-sha256'));
  assert.equal(record.analyzer_version, STRUCTURE_ANALYZER_VERSION);
  assert.equal(record.stocks[0].net_law.class, 'first_order_adjustment');
  const again = await projectStructure(request(), store, 1);
  assert.equal(await again.text(), text);
  assert.equal(again.headers.get('x-buffalo-analysis-sha256'), one.headers.get('x-buffalo-analysis-sha256'));
  assert.equal(store.sql.exec('SELECT COUNT(*) AS n FROM structure_analyses').toArray()[0].n, 1);
  assert.equal(JSON.parse(await (await projectStructure(request(), store, 2)).text()).stocks[0].net_law.class, 'nonlinear_in_stock');
  assert.equal((await projectStructure(request(), store, 3)).status, 404);
  assert.equal((await projectStructure(request('PUT', '{}'), store, 1)).status, 405);
});

import {structureSummary} from './structure-tools.mjs';
test('formulation linter findings travel with the analysis; the agent view omits feedback through delays', () => {
  const m = model([stock(['inflow'], ['out']), flow('out', 'S*0.1'), flow('inflow', 'IF TIME > 5 THEN 5 ELSE 0')]);
  const r = analyzeStructure(m);
  assert.deepEqual(r.formulation_findings.map(f => [f.variable, f.rule]).sort(),
    [['inflow', 'embedded constant'], ['inflow', 'hard-coded time switch'], ['out', 'embedded constant']]);
  assert.equal(r.summary.formulation_findings, 3);
  const covid = JSON.parse(readFileSync(new URL('../../evals/categories/quantitativeErrorFixingData/covid_correct.json', import.meta.url), 'utf8'));
  const record = {revision: 1, model_sha256: 'a'.repeat(64), ...analyzeStructure(covid.model ?? covid)};
  assert(record.stocks.some(s => s.feedback_through_native_delay));
  const view = structureSummary({record, analysis_sha256: 'b'.repeat(64)});
  assert(view.stocks.every(s => !('feedback_through_native_delay' in s)));
  assert.deepEqual(view.formulation_findings, record.formulation_findings);
  assert.equal(view.truncated, false);
});

test('a declared inflow that is a constant zero does not turn a drain into an adjustment', () => {
  // Shape returned by Gemma in the first structureConformance baseline (drain case).
  const gemma = model([stock(['S inflow'], ['S outflow']), flow('S inflow', '0'), flow('S outflow', 'S // average_residence_time'),
    aux('average residence time', 'residence_time_constant'), aux('residence time constant', '8')]);
  const s = analyzeStructure(gemma).stocks[0];
  assert.equal(s.net_law.class, 'proportional_drain');
  assert(Math.abs(s.net_law.time_constant_nominal - 8) < 1e-12);
  assert.match(s.assumptions.join(), /constant equal to zero/);
  assert.equal(law(model([stock(['g'], []), flow('g', 'S*r'), aux('r', '0.05'), flow('zero', '0')])).class, 'proportional_growth');
  assert.equal(law(model([stock(['g', 'z'], []), flow('g', 'S*r'), aux('r', '0.05'), flow('z', 'zero_level'), aux('zero level', '0')])).class, 'proportional_growth');
  // Nonzero constants and zero values that vary in time remain forcing.
  assert.equal(law(model([stock(['in'], ['out']), flow('in', '3'), flow('out', 'S/8')])).class, 'first_order_adjustment');
  assert.equal(law(model([stock(['in'], ['out']), flow('in', 'STEP(5, 10)'), flow('out', 'S/8')])).class, 'first_order_adjustment');
  // A goal exists only for a stable adjustment toward a nominally constant forcing.
  assert.equal(law(model([stock(['in'], ['out']), flow('in', '3'), flow('out', 'S/8')])).goal_nominal, 24);
  assert.equal(law(model([stock(['in'], []), flow('in', '3 + S*0.1')])).goal_nominal, undefined);
  assert.equal(analyzeStructure(model([stock(['in'], ['out']), flow('in', '5'), flow('out', 'S/T'), aux('T', '10')])).stocks[0].net_law.k, '1 / T');
});
