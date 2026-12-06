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
  'Three stage aging chain': [stock(n[12], ['entry'], ['m1']), stock(n[13], ['m1'], ['m2']), stock(n[14], ['m2'], ['exit']), flow('entry', 'entry_rate'), flow('m1', `${n[12]}/stage_one_time`), flow('m2', `${n[13]}/stage_two_time`), flow('exit', `${n[14]}/average_lifetime`), aux('entry rate', '12'), aux('stage one time', '4'), aux('stage two time', '6'), aux('average lifetime', '10')],
  'Constant inflow with two parallel drains': [stock(n[10], ['inflow'], ['fast', 'slow']), flow('inflow', 'inflow_rate'), flow('fast', `${n[10]}/fast_time`), flow('slow', `${n[10]}/slow_time`), aux('inflow rate', '20'), aux('fast time', '5'), aux('slow time', '20')],
  'Adjustment toward a derived goal': [stock(n[11], ['adjust'], [], '10'), flow('adjust', `(goal - ${n[11]})/adjustment_time`), aux('goal', 'multiplier*reference_level'), aux('multiplier', '2'), aux('reference level', '30'), aux('adjustment time', '3')],
  'Drain stated as a percentage': [stock(n[15], [], ['loss'], '500'), flow('loss', `${n[15]}*loss_fraction`), aux('loss fraction', '0.08')],
  'Residence time stated in another time unit': [stock(n[16], ['inflow'], ['outflow']), flow('inflow', 'inflow_rate'), flow('outflow', `${n[16]}/(residence_time_years*months_per_year)`), aux('inflow rate', '10'), aux('residence time years', '1.5'), aux('months per year', '12')],
  'Equalization between two stocks': [stock(n[17], [], ['transfer'], '100'), stock(n[18], ['transfer'], []), flow('transfer', `(${n[17]} - ${n[18]})/equalization_time`), aux('equalization time', '4')],
  'Outflow equal to a third order smooth of the inflow': [stock(n[19], ['inflow'], ['outflow'], '50'), flow('inflow', 'inflow_rate'), flow('outflow', 'SMTH3(inflow, averaging_time)'), aux('inflow rate', '12'), aux('averaging time', '4')],
  'Net growth with a constant harvest': [stock(n[21], ['births'], ['deaths', 'harvest'], '2000'), flow('births', `${n[21]}*birth_fraction`), flow('deaths', `${n[21]}/average_lifetime`), flow('harvest', 'harvest_rate'), aux('birth fraction', '0.05'), aux('average lifetime', '40'), aux('harvest rate', '10')],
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

  test('the harder descriptions fail on the mistakes they are meant to expose', () => {
    const swap = (name, from, to) => REFERENCE[name].map((v) => v.name === from ? to : v);
    // Percentage taken as 8 rather than 0.08, and an inflow of 8 percent instead of a drain.
    expect(types('Drain stated as a percentage', swap('Drain stated as a percentage', 'loss fraction', aux('loss fraction', '8')))).toEqual(['Wrong time constant']);
    expect(types('Drain stated as a percentage', [stock(n[15], [], ['loss'], '500'), flow('loss', '40')])).toEqual(['Wrong net law']);
    // Residence time left in years.
    expect(types('Residence time stated in another time unit', swap('Residence time stated in another time unit', 'months per year', aux('months per year', '1')))).toEqual(['Wrong time constant', 'Wrong adjustment goal']);
    // Goal taken as the reference level itself.
    expect(types('Adjustment toward a derived goal', swap('Adjustment toward a derived goal', 'multiplier', aux('multiplier', '1')))).toEqual(['Wrong adjustment goal']);
    // Only one of the two parallel drains.
    expect(types('Constant inflow with two parallel drains', REFERENCE['Constant inflow with two parallel drains'].filter((v) => v.name !== 'slow').map((v) => v.name === n[10] ? { ...v, outflows: ['fast'] } : v))).toEqual(['Wrong time constant', 'Wrong adjustment goal']);
    // Equalization written as a one-way drain, then with the wrong direction.
    expect(types('Equalization between two stocks', swap('Equalization between two stocks', 'transfer', flow('transfer', `${n[17]}/equalization_time`)))).toEqual(['Wrong net law', 'Wrong net law']);
    expect(types('Equalization between two stocks', [stock(n[17], ['transfer'], [], '100'), stock(n[18], [], ['transfer']), flow('transfer', `(${n[18]} - ${n[17]})/equalization_time`), aux('equalization time', '4')])).toEqual(['Expected transfer not found']);
    // A material delay or a first-order smooth instead of the third-order smooth.
    expect(types('Outflow equal to a third order smooth of the inflow', swap('Outflow equal to a third order smooth of the inflow', 'outflow', flow('outflow', 'DELAY3(inflow, averaging_time)')))).toEqual(['Expected delay not found']);
    expect(types('Outflow equal to a third order smooth of the inflow', swap('Outflow equal to a third order smooth of the inflow', 'outflow', flow('outflow', 'SMTH1(inflow, averaging_time)')))).toEqual(['Expected delay not found']);
    // Harvest left out, and a harvest proportional to the stock.
    expect(types('Net growth with a constant harvest', REFERENCE['Net growth with a constant harvest'].filter((v) => v.name !== 'harvest').map((v) => v.name === n[21] ? { ...v, outflows: ['deaths'] } : v))).toEqual(['Wrong net law']);
    expect(types('Net growth with a constant harvest', swap('Net growth with a constant harvest', 'harvest', flow('harvest', `${n[21]}*0.005`)))).toEqual(['Wrong net law']);
    // The middle stage of the chain skipped.
    const skipped = [stock(n[12], ['entry'], ['m1']), stock(n[14], ['m1'], ['exit']), flow('entry', 'entry_rate'), flow('m1', `${n[12]}/4`), flow('exit', `${n[14]}/10`), aux('entry rate', '12')];
    expect(types('Three stage aging chain', skipped)).toEqual(['Expected stock not found', 'Expected transfer not found', 'Expected transfer not found']);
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
