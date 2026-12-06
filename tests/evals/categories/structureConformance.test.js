import { evaluate, groups, methodology } from '../../../evals/categories/structureConformance.js';
import utils from '../../../utilities/utils.js';

const n = utils.evalsGibberishNouns;
const stock = (name, inflows, outflows, equation = '0') => ({ name, type: 'stock', equation, inflows, outflows });
const flow = (name, equation) => ({ name, type: 'flow', equation });
const aux = (name, equation) => ({ name, type: 'variable', equation });
const response = (variables) => ({ model: { variables, relationships: [], specs: { timeUnits: 'week' } } });
const byName = Object.fromEntries(Object.values(groups).flat().map((t) => [t.name, t]));
const types = (t, variables) => evaluate(response(variables), byName[t].expectations).map((f) => f.type);

// A correct reference model for every test, written the way a modeller might.
const REFERENCE = {
  'Proportional drain with no inflow': [stock(n[0], [], ['outflow'], '120'), flow('outflow', `${n[0]}/residence_time`), aux('residence time', '8')],
  'Proportional growth with no outflow': [stock(n[1], ['growth'], [], '50'), flow('growth', `${n[1]}*growth_rate`), aux('growth rate', '0.04')],
  'Net growth from births and deaths': [stock(n[2], ['births'], ['deaths'], '1000'), flow('births', `${n[2]}*birth_fraction`), flow('deaths', `${n[2]}/average_lifetime`), aux('birth fraction', '0.06'), aux('average lifetime', '25')],
  'Constant inflow with a proportional drain': [stock(n[3], ['inflow'], ['outflow']), flow('inflow', 'inflow_rate'), flow('outflow', `${n[3]}/residence_time`), aux('inflow rate', '15'), aux('residence time', '4')],
  'Goal seeking adjustment': [stock(n[4], ['adjustment'], [], '10'), flow('adjustment', `(goal - ${n[4]})/adjustment_time`), aux('goal', '50'), aux('adjustment time', '5')],
  'Two stage aging chain': [stock(n[5], ['entry'], ['maturation']), stock(n[6], ['maturation'], ['exit']), flow('entry', 'entry_rate'), flow('maturation', `${n[5]}/maturation_time`), flow('exit', `${n[6]}/average_lifetime`), aux('entry rate', '10'), aux('maturation time', '5'), aux('average lifetime', '20')],
  'Third order material delay with the builtin': [stock(n[7], ['shipping'], ['arrivals']), flow('shipping', 'shipping_rate'), flow('arrivals', 'DELAY3(shipping, transit_time)'), aux('shipping rate', '20'), aux('transit time', '6')],
  'First order information smoothing': [stock(n[8], ['inflow'], ['outflow'], '100'), flow('inflow', 'inflow_rate'), flow('outflow', `${n[8]}/residence_time`), aux('inflow rate', '10'), aux('residence time', '10'), aux(`perceived ${n[8]}`, `SMTH1(${n[8]}, averaging_time)`), aux('averaging time', '3')],
};

describe('structureConformance', () => {
  test('every test has a correct reference model that passes', () => {
    expect(Object.keys(REFERENCE).sort()).toEqual(Object.keys(byName).sort());
    for (const [name, variables] of Object.entries(REFERENCE)) expect([name, types(name, variables)]).toEqual([name, []]);
  });

  test('equivalent formulations of the same mechanism pass', () => {
    const drain = 'Proportional drain with no inflow';
    for (const equation of [`${n[0]}*(1/residence_time)`, `${n[0]}*fraction`, `ZIDZ(${n[0]}, residence_time)`, `${n[0]}/MAX(residence_time, 1)`]) {
      expect([equation, types(drain, [stock(n[0], [], ['outflow'], '120'), flow('outflow', equation), aux('residence time', '8'), aux('fraction', '1/residence_time')])]).toEqual([equation, []]);
    }
    // Shape Gemma returned in the first baseline: a declared inflow equal to 0 and safe division.
    expect(types(drain, [stock(n[0], [n[0] + ' inflow'], [n[0] + ' outflow'], '120'), flow(n[0] + ' inflow', '0'), flow(n[0] + ' outflow', `${n[0]} // average_residence_time`), aux('average residence time', 'residence_time_constant'), aux('residence time constant', '8')])).toEqual([]);
    // Plural stock names and a net flow written as a single inflow.
    expect(types('Constant inflow with a proportional drain', [stock(n[3] + 's', ['net flow'], []), flow('net flow', `15 - ${n[3]}s/4`)])).toEqual([]);
  });

  test('non-conforming structures fail with the specific criterion', () => {
    const drain = 'Proportional drain with no inflow';
    expect(types(drain, [stock(n[0], [], ['outflow'], '120'), flow('outflow', '15')])).toEqual(['Wrong net law']);
    expect(types(drain, [stock(n[0], [], ['outflow'], '120'), flow('outflow', `${n[0]}/9`)])).toEqual(['Wrong time constant']);
    expect(types(drain, [stock(n[0], [], ['outflow'], '120'), flow('outflow', `${n[0]}/missing_time`)])).toEqual(['Stock not classifiable']);
    expect(types(drain, [stock('other', [], ['outflow'], '120'), flow('outflow', 'other/8')])).toEqual(['Unexpected stock', 'Expected stock not found']);
    expect(types('Goal seeking adjustment', [stock(n[4], ['adjustment'], [], '10'), flow('adjustment', `(40 - ${n[4]})/5`)])).toEqual(['Wrong adjustment goal']);
    expect(types('Net growth from births and deaths', [stock(n[2], ['births'], ['deaths'], '1000'), flow('births', `${n[2]}*0.06`), flow('deaths', `${n[2]}/50`)])).toEqual(['Wrong growth rate']);
    const chain = REFERENCE['Two stage aging chain'].map((v) => v.name === n[6] ? { ...v, inflows: ['entry2'] } : v).concat([flow('entry2', 'maturation')]);
    expect(types('Two stage aging chain', chain)).toEqual(['Expected transfer not found']);
    const delay1 = REFERENCE['Third order material delay with the builtin'].map((v) => v.name === 'arrivals' ? flow('arrivals', 'DELAY1(shipping, transit_time)') : v);
    expect(types('Third order material delay with the builtin', delay1)).toEqual(['Expected delay not found', 'Expected delay not found']);
    const smoothWrong = REFERENCE['First order information smoothing'].map((v) => v.name === `perceived ${n[8]}` ? aux(v.name, 'SMTH1(inflow, averaging_time)') : v);
    expect(types('First order information smoothing', smoothWrong)).toEqual(['Expected delay not found']);
    expect(evaluate({}, byName[drain].expectations).map((f) => f.type)).toEqual(['No model produced']);
  });

  test('every failure type is documented in the methodology', () => {
    const documented = new Set(methodology().criteria.map((c) => c.name));
    for (const type of ['No model produced', 'Unexpected stock', 'Expected stock not found', 'Stock not classifiable', 'Wrong net law', 'Wrong time constant', 'Wrong adjustment goal', 'Wrong growth rate', 'Expected transfer not found', 'Expected delay not found']) {
      expect(documented.has(type)).toBe(true);
    }
  });

  test('every test asks for a model and carries structural expectations', () => {
    for (const t of Object.values(groups).flat()) {
      expect(typeof t.prompt).toBe('string');
      expect(t.additionalParameters.backgroundKnowledge.length).toBeGreaterThan(50);
      expect(t.expectations.stocks.length).toBeGreaterThan(0);
    }
  });
});
