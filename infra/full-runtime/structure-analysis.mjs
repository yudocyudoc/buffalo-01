// Deterministic structural analysis of an accepted SD-JSON model.
//
// For every stock it reports, without simulating and without a language model:
//   - the explicit material incidence (declared inflows and outflows);
//   - native delay and smoothing calls (DELAY, DELAY1, DELAY3, DELAYN, SMTH1,
//     SMTH3, SMTHN) with their argument roles;
//   - flows that drain the stock in proportion to its level;
//   - outflows built from a native delay of the stock's own inflows;
//   - the class of the instantaneous net law dS/dt = b - k*S, or an explicit
//     reason why it cannot be classified.
// It also carries the findings of the existing formulation linter
// (evals/utilities/formulationLint.js): embedded constants, unguarded
// divisions by stocks, hard-coded time switches and overloaded equations.
//
// Every claim is structural or nominal. Units, initial values, array
// subscripts and dynamic equivalence are not verified. Native delays are
// recognised by name and argument position; their hidden state is never
// expanded or treated as an algebraic function of its input.

import {parseEquation} from '../../evals/utilities/units/equationParser.js';
import {lintFormulations} from '../../evals/utilities/formulationLint.js';

export const STRUCTURE_ANALYZER_VERSION = 'buffalo-structure-analysis/4';
export const STRUCTURE_ANALYSIS_SCHEMA = 'BUFFALO_STRUCTURE_ANALYSIS_V1';

// Argument positions follow the XMILE builtin signatures.
const NATIVE_DELAYS = {
  DELAY: {family: 'pipeline_delay', order: 'fixed', time: 1, n: null, initial: 2},
  DELAY1: {family: 'material_delay', order: 1, time: 1, n: null, initial: 2},
  DELAY3: {family: 'material_delay', order: 3, time: 1, n: null, initial: 2},
  DELAYN: {family: 'material_delay', order: 'n', time: 1, n: 2, initial: 3},
  SMTH1: {family: 'information_smooth', order: 1, time: 1, n: null, initial: 2},
  SMTH3: {family: 'information_smooth', order: 3, time: 1, n: null, initial: 2},
  SMTHN: {family: 'information_smooth', order: 'n', time: 1, n: 2, initial: 3},
};
// Builtins whose value is a hidden state: at a given instant it does not
// depend algebraically on its arguments, so it is an opaque atom of the
// instantaneous net law. Feedback through such a state is reported separately.
const HIDDEN_STATE = new Set([...Object.keys(NATIVE_DELAYS), 'TREND', 'FORCST', 'INIT', 'PREVIOUS']);
// Test inputs and random draws are functions of the clock, not of stocks.
const TEST_INPUTS = new Set(['STEP', 'PULSE', 'RAMP', 'RANDOM', 'NORMAL', 'UNIFORM', 'POISSON', 'LOGNORMAL', 'EXPRND']);
const CLOCK = new Set(['time', 'dt', 'starttime', 'stoptime', 'start_time', 'stop_time', 'pi']);
const PURE_STATIC = {
  ABS: Math.abs, EXP: Math.exp, LN: Math.log, LOG10: Math.log10, SQRT: Math.sqrt, SIN: Math.sin, COS: Math.cos,
  TAN: Math.tan, INT: Math.trunc, ROUND: Math.round, MIN: Math.min, MAX: Math.max,
};

export const fold = name => String(name ?? '').replace(/\\n/g, ' ').replace(/"/g, '').replace(/[\s_]+/g, '_')
  .replace(/^_|_$/g, '').toLowerCase();

const ZERO = {type: 'number', value: 0};
const isZero = n => n.type === 'number' && n.value === 0;
const num = value => ({type: 'number', value});
const neg = n => n.type === 'number' ? num(-n.value) : n.type === 'unary' && n.op === '-' ? n.arg
  : n.type === 'binary' && (n.op === '/' || n.op === '*') && n.left.type === 'number' ? {...n, left: num(-n.left.value)}
  : {type: 'unary', op: '-', arg: n};
const add = (x, y) => isZero(x) ? y : isZero(y) ? x
  : x.type === 'number' && y.type === 'number' ? num(x.value + y.value)
  : y.type === 'unary' && y.op === '-' ? {type: 'binary', op: '-', left: x, right: y.arg}
  : {type: 'binary', op: '+', left: x, right: y};
const mul = (x, y) => isZero(x) || isZero(y) ? ZERO
  : x.type === 'number' && x.value === 1 ? y : y.type === 'number' && y.value === 1 ? x
  : x.type === 'number' && y.type === 'number' ? num(x.value * y.value) : {type: 'binary', op: '*', left: x, right: y};
const div = (x, y) => isZero(x) ? ZERO : y.type === 'number' && y.value === 1 ? x
  : {type: 'binary', op: '/', left: x, right: y};

// Readable text for a node, used for roles and coefficients in the report.
export function render(n) {
  switch (n.type) {
    case 'number': return String(n.value);
    case 'name': return n.name;
    case 'ref': return n.display;
    case 'unary': return n.op === 'not' ? `NOT ${render(n.arg)}` : `${n.op}${wrap(n.arg)}`;
    case 'binary': return `${wrap(n.left)} ${n.op === 'and' ? 'AND' : n.op === 'or' ? 'OR' : n.op} ${wrap(n.right)}`;
    case 'if': return `IF ${render(n.cond)} THEN ${render(n.then)} ELSE ${render(n.else)}`;
    case 'call': return `${n.name}(${n.args.map(render).join(', ')})`;
    default: return '?';
  }
}
const wrap = n => ['binary', 'if'].includes(n.type) ? `(${render(n)})` : render(n);

class Indeterminate extends Error {
  constructor(reason, detail) { super(reason); this.reason = reason; this.detail = detail; }
}
class NonLinear extends Error {
  constructor(reason, detail) { super(reason); this.reason = reason; this.detail = detail; }
}

/**
 * Analyse a model.
 * @param {Object} model An SD-JSON model
 * @returns {Object} A BUFFALO_STRUCTURE_ANALYSIS_V1 record without model identity
 */
export function analyzeStructure(model) {
  const variables = (Array.isArray(model?.variables) ? model.variables : [])
    .filter(v => v && typeof v.name === 'string' && v.type !== 'module');
  const byName = new Map();
  const duplicates = new Set();
  for (const v of variables) {
    const key = fold(v.name);
    if (byName.has(key)) duplicates.add(v.name); else byName.set(key, v);
  }
  const parsed = new Map();
  const parseErrors = new Map();
  const astOf = v => {
    const key = fold(v.name);
    if (parsed.has(key)) return parsed.get(key);
    if (parseErrors.has(key)) throw new Indeterminate('equation_not_parsed', {variable: v.name, error: parseErrors.get(key)});
    const text = v.equation === undefined || v.equation === null ? '' : String(v.equation).trim();
    if (!text) { parseErrors.set(key, 'empty equation'); throw new Indeterminate('missing_equation', {variable: v.name}); }
    try { const ast = parseEquation(text); resolveNames(ast, v.name); parsed.set(key, ast); return ast; }
    catch (error) { parseErrors.set(key, error.message); throw new Indeterminate('equation_not_parsed', {variable: v.name, error: error.message}); }
  };
  // Modular models name variables "Module.Name" while equations use local
  // names; a cross-level ghost stands for its source variable.
  const canonical = key => {
    const seen = new Set();
    while (byName.get(key)?.crossLevelGhostOf && !seen.has(key)) { seen.add(key); key = fold(byName.get(key).crossLevelGhostOf); }
    return byName.has(key) ? key : null;
  };
  const resolveKey = (name, owner) => {
    const local = String(owner).includes('.') ? fold(String(owner).slice(0, String(owner).lastIndexOf('.')) + '.' + name) : null;
    if (local && byName.has(local)) return canonical(local);
    return byName.has(fold(name)) ? canonical(fold(name)) : null;
  };
  const resolveNames = (n, owner) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'name') n.key = CLOCK.has(fold(n.name)) ? fold(n.name) : resolveKey(n.name, owner);
    for (const k of ['arg', 'left', 'right', 'cond', 'then', 'else']) resolveNames(n[k], owner);
    (n.args || []).forEach(a => resolveNames(a, owner));
  };
  const keyOf = n => n.key !== undefined ? n.key : fold(n.name);
  const isLookup = v => Array.isArray(v.graphicalFunction) ? v.graphicalFunction.length > 0
    : (v.graphicalFunction?.points || []).length > 0;
  const isGhost = v => Boolean(v.crossLevelGhostOf);

  const dtNominal = Number.isFinite(model?.specs?.dt) && model.specs.dt > 0 ? model.specs.dt : NaN;
  // Whether a coefficient can change during a run: it references the clock, a
  // stock, a lookup, a hidden state or a test input, directly or through auxiliaries.
  const varies = (n, seen = new Set()) => {
    switch (n.type) {
      case 'name': {
        const raw = fold(n.name);
        if (raw === 'time') return true;
        if (CLOCK.has(raw)) return false;
        const key = keyOf(n), v = byName.get(key);
        if (!v || v.type === 'stock' || isGhost(v) || isLookup(v)) return true;
        if (seen.has(key)) return true;
        try { return varies(astOf(v), new Set([...seen, key])); } catch { return true; }
      }
      case 'unary': return varies(n.arg, seen);
      case 'binary': return varies(n.left, seen) || varies(n.right, seen);
      case 'if': return varies(n.cond, seen) || varies(n.then, seen) || varies(n.else, seen);
      case 'call': return HIDDEN_STATE.has(n.name) || TEST_INPUTS.has(n.name) || n.args.some(a => varies(a, seen));
      default: return false;
    }
  };
  // Nominal values of plain constants: auxiliaries whose whole equation is a
  // number, or an arithmetic expression of such constants.
  const constants = new Map();
  const nominal = (n, seen = new Set()) => {
    switch (n.type) {
      case 'number': return n.value;
      case 'ref': return n.kind === 'constant' ? n.value : NaN;
      case 'name': {
        const v = byName.get(keyOf(n));
        if (fold(n.name) === 'pi') return Math.PI;
        if (fold(n.name) === 'dt') return dtNominal;
        const nk = keyOf(n);
        if (!v || v.type === 'stock' || isLookup(v) || isGhost(v) || seen.has(nk)) return NaN;
        if (constants.has(nk)) return constants.get(nk);
        let value = NaN;
        try { value = nominal(astOf(v), new Set([...seen, nk])); } catch { value = NaN; }
        constants.set(nk, value);
        return value;
      }
      case 'unary': { const a = nominal(n.arg, seen); return n.op === '-' ? -a : n.op === '+' ? a : NaN; }
      case 'binary': {
        const a = nominal(n.left, seen), b = nominal(n.right, seen);
        switch (n.op) {
          case '+': return a + b; case '-': return a - b; case '*': return a * b;
          case '/': return b === 0 ? NaN : a / b; case '//': return b === 0 ? 0 : a / b;
          case '^': return a ** b;
          case '>': return a > b ? 1 : 0; case '>=': return a >= b ? 1 : 0;
          case '<': return a < b ? 1 : 0; case '<=': return a <= b ? 1 : 0;
          case '=': return a === b ? 1 : 0; case '<>': return a !== b ? 1 : 0;
          default: return NaN;
        }
      }
      case 'call': {
        const f = PURE_STATIC[n.name];
        if (!f) return NaN;
        return f(...n.args.map(a => nominal(a, seen)));
      }
      case 'if': { const c = nominal(n.cond, seen); return Number.isNaN(c) ? NaN : nominal(c ? n.then : n.else, seen); }
      default: return NaN;
    }
  };
  const finite = x => typeof x === 'number' && Number.isFinite(x);

  // Expand a node with respect to one stock S into an affine form a*S + b,
  // where a and b do not depend on S. Other stocks, lookups of S-free inputs,
  // native delays of S-free inputs and the clock become opaque atoms.
  const affineFor = (stockKey, assumptions, throughState = false) => {
    const dependsMemo = new Map();
    const dependsOn = (n, seen = new Set()) => {
      switch (n.type) {
        case 'number': case 'ref': return false;
        case 'name': {
          if (CLOCK.has(fold(n.name))) return false;
          const key = keyOf(n);
          if (key === stockKey) return true;
          const v = byName.get(key);
          if (!v) throw new Indeterminate('unresolved_reference', {name: n.name});
          if (v.type === 'stock' || isGhost(v)) return false;
          if (seen.has(key)) throw new Indeterminate('auxiliary_cycle', {variable: v.name});
          if (dependsMemo.has(key)) return dependsMemo.get(key);
          const result = dependsOn(astOf(v), new Set([...seen, key]));
          dependsMemo.set(key, result);
          return result;
        }
        case 'unary': return dependsOn(n.arg, seen);
        case 'binary': return dependsOn(n.left, seen) || dependsOn(n.right, seen);
        case 'if': return dependsOn(n.cond, seen) || dependsOn(n.then, seen) || dependsOn(n.else, seen);
        case 'call': return (throughState || !HIDDEN_STATE.has(n.name)) && n.args.some(a => dependsOn(a, seen));
        default: return false;
      }
    };
    const affine = (n, seen = new Set()) => {
      if (!dependsOn(n, seen)) return {a: ZERO, b: n};
      switch (n.type) {
        case 'name': {
          const key = keyOf(n);
          if (key === stockKey) return {a: num(1), b: ZERO};
          const v = byName.get(key);
          if (isLookup(v)) throw new NonLinear('lookup_of_stock', {variable: v.name});
          return affine(astOf(v), new Set([...seen, key]));
        }
        case 'unary': {
          if (n.op === '+') return affine(n.arg, seen);
          if (n.op === '-') { const x = affine(n.arg, seen); return {a: neg(x.a), b: neg(x.b)}; }
          throw new NonLinear('logical_expression_of_stock');
        }
        case 'binary': {
          if (n.op === '+' || n.op === '-') {
            const x = affine(n.left, seen), y = affine(n.right, seen);
            return n.op === '+' ? {a: add(x.a, y.a), b: add(x.b, y.b)} : {a: add(x.a, neg(y.a)), b: add(x.b, neg(y.b))};
          }
          if (n.op === '*') {
            const lx = dependsOn(n.left, seen), ly = dependsOn(n.right, seen);
            if (lx && ly) throw new NonLinear('product_of_stock_terms', {expression: render(n)});
            const x = affine(lx ? n.left : n.right, seen), c = lx ? n.right : n.left;
            return {a: mul(x.a, c), b: mul(x.b, c)};
          }
          if (n.op === '/' || n.op === '//') {
            if (dependsOn(n.right, seen)) throw new NonLinear('division_by_stock_term', {expression: render(n)});
            const d = nominal(n.right);
            if (n.op === '//') {
              if (!finite(d) || d === 0) throw new Indeterminate('safe_division_denominator_not_nominally_nonzero', {expression: render(n)});
              assumptions.add('safe division treated as ordinary division at nonzero nominal denominator');
            } else if (finite(d) && d === 0) throw new Indeterminate('division_by_nominal_zero', {expression: render(n)});
            const x = affine(n.left, seen);
            return {a: div(x.a, n.right), b: div(x.b, n.right)};
          }
          throw new NonLinear(n.op === '^' ? 'power_of_stock_term' : 'comparison_of_stock_term', {expression: render(n)});
        }
        case 'if': {
          if (dependsOn(n.cond, seen)) throw new NonLinear('piecewise_in_stock', {expression: render(n)});
          const c = nominal(n.cond);
          if (!finite(c)) throw new Indeterminate('branch_condition_not_nominal', {expression: render(n.cond)});
          assumptions.add(`branch selected at nominal values: ${render(n.cond)} is ${c ? 'true' : 'false'}`);
          return affine(c ? n.then : n.else, seen);
        }
        case 'call': {
          if (n.name === 'ZIDZ' || n.name === 'XIDZ' || n.name === 'SAFEDIV') {
            const [x, y] = n.args;
            if (dependsOn(y, seen)) throw new NonLinear('division_by_stock_term', {expression: render(n)});
            const d = nominal(y);
            if (!finite(d) || d === 0) throw new Indeterminate('safe_division_denominator_not_nominally_nonzero', {expression: render(n)});
            assumptions.add(`${n.name} treated as ordinary division at nonzero nominal denominator`);
            const z = affine(x, seen);
            return {a: div(z.a, y), b: div(z.b, y)};
          }
          if (n.name === 'MIN' || n.name === 'MAX') throw new NonLinear('piecewise_in_stock', {expression: render(n)});
          if (TEST_INPUTS.has(n.name)) throw new Indeterminate('test_input_depends_on_stock', {expression: render(n)});
          throw new NonLinear('nonlinear_function_of_stock', {expression: render(n)});
        }
        default: throw new Indeterminate('unsupported_expression', {expression: render(n)});
      }
    };
    // A coefficient is constant when it references only nominal constants.
    const constantCoefficient = n => finite(nominal(n));
    return {affine, dependsOn, constantCoefficient};
  };

  const nativeCalls = [];
  const collectNative = (n, owner) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'call' && NATIVE_DELAYS[n.name]) {
      const spec = NATIVE_DELAYS[n.name];
      const arg = i => (i === null || n.args[i] === undefined ? null : n.args[i]);
      const time = arg(spec.time), order = spec.n === null ? spec.order : arg(spec.n), initial = arg(spec.initial);
      const refs = new Set();
      const walk = x => { if (!x) return; if (x.type === 'name') refs.add(x.key ? byName.get(x.key).name : x.name); for (const k of ['arg', 'left', 'right', 'cond', 'then', 'else']) walk(x[k]); (x.args || []).forEach(walk); };
      walk(n.args[0]);
      nativeCalls.push({
        variable: owner.name, function: n.name, family: spec.family,
        order: typeof order === 'object' && order ? render(order) : order,
        roles: {
          input: n.args[0] ? render(n.args[0]) : null,
          input_references: [...refs].sort(),
          delay_time: time ? render(time) : null,
          delay_time_nominal: time && finite(nominal(time)) ? nominal(time) : null,
          initial: initial ? render(initial) : null,
        },
        arguments_complete: n.args.length >= (spec.n === null ? 2 : 3),
        status: 'native_form_recognized_hidden_state_not_expanded',
      });
      Object.defineProperty(nativeCalls.at(-1), 'ast', {value: n.args[0] ?? {type: 'number', value: 0}, enumerable: false});
    }
    for (const k of ['arg', 'left', 'right', 'cond', 'then', 'else']) collectNative(n[k], owner);
    (n.args || []).forEach(a => collectNative(a, owner));
  };
  for (const v of variables) {
    if (v.type === 'stock' || isGhost(v)) continue;
    try { collectNative(astOf(v), v); } catch { /* reported per stock when it matters */ }
  }

  const stocks = [];
  for (const s of variables.filter(v => v.type === 'stock' && !isGhost(v)).sort((x, y) => fold(x.name) < fold(y.name) ? -1 : 1)) {
    const key = fold(s.name);
    const inflows = (Array.isArray(s.inflows) ? s.inflows : []).map(String);
    const outflows = (Array.isArray(s.outflows) ? s.outflows : []).map(String);
    const entry = {name: s.name, inflows, outflows, flows: [], mechanisms: [], net_law: null, assumptions: []};
    const assumptions = new Set();
    const {affine, constantCoefficient} = affineFor(key, assumptions);
    const missing = [...inflows, ...outflows].filter(f => !byName.has(fold(f)) || byName.get(fold(f)).type !== 'flow');
    if (duplicates.size) {
      entry.net_law = {class: 'indeterminate', reason: 'ambiguous_variable_names', detail: [...duplicates].sort()};
    } else if (missing.length) {
      entry.net_law = {class: 'indeterminate', reason: 'declared_flow_not_found', detail: missing};
    } else {
      // Per-flow properties: proportional drain and native delay content.
      for (const [direction, list] of [['in', inflows], ['out', outflows]]) {
        for (const name of list) {
          const v = byName.get(fold(name));
          const flow = {name: v.name, direction};
          try {
            const {a, b} = affine({type: 'name', name: v.name});
            if (isZero(a)) flow.depends_on_stock = false;
            else if (constantCoefficient(a)) {
              const k = nominal(a);
              flow.depends_on_stock = true;
              flow.stock_coefficient_nominal = k;
              if (direction === 'out' && isZero(b) && k > 0) {
                flow.proportional_drain = {coefficient: render(a), time_constant_nominal: 1 / k};
              }
            } else {
              flow.depends_on_stock = true;
              flow.stock_coefficient = render(a);
              flow.stock_coefficient_constant = false;
            }
          } catch (error) {
            flow.depends_on_stock = error instanceof NonLinear ? true : null;
            flow.not_classified = {reason: error.reason ?? 'internal_error', ...(error.detail ? {detail: error.detail} : {})};
          }
          const delays = nativeCalls.filter(c => fold(c.variable) === fold(v.name));
          if (delays.length) flow.native_delays = delays.map(c => c.function);
          entry.flows.push(flow);
        }
      }
      // Outflow produced by a native delay whose input uses this stock's inflows.
      for (const name of outflows) {
        const reachable = nativeCallsReachable(fold(name), byName, astOf, isLookup, isGhost, nativeCalls);
        for (const call of reachable) {
          const used = call.roles.input_references.filter(r => inflows.some(i => fold(i) === fold(r)));
          if (!used.length) continue;
          const exact = call.roles.input_references.length === used.length && used.length === inflows.length
            && fold(call.variable) === fold(name);
          entry.mechanisms.push({
            pattern: 'native_material_delay_of_inflows',
            roles: {stock: s.name, outflow: byName.get(fold(name)).name, delay_variable: call.variable,
              function: call.function, inflows_in_input: used.map(r => byName.get(fold(r)).name),
              delay_time: call.roles.delay_time, order: call.order},
            status: exact ? 'outflow_is_delay_of_all_inflows' : 'outflow_built_from_delay_of_some_inflows',
            note: 'the delay holds the material in hidden state; the stock accounts for the same quantity in parallel',
          });
        }
      }
      // Net law.
      const net = [...inflows.map(f => ({type: 'name', name: byName.get(fold(f)).name})),
        ...outflows.map(f => neg({type: 'name', name: byName.get(fold(f)).name}))].reduce(add, ZERO);
      try {
        const {a, b} = affine(net);
        if (isZero(a)) entry.net_law = {class: 'pure_accumulation', stock_coefficient_nominal: 0};
        else if (!constantCoefficient(a)) entry.net_law = varies(a)
          ? {class: 'non_constant_coefficient', coefficient: render(neg(a))}
          : {class: 'indeterminate', reason: 'coefficient_not_nominally_evaluable', coefficient: render(neg(a))};
        else {
          const k = -nominal(a);
          // A forcing that is a run constant equal to zero (for example a
          // declared inflow whose equation is 0) does not change the law.
          const zeroConstantForcing = !isZero(b) && !varies(b) && nominal(b) === 0;
          if (zeroConstantForcing) assumptions.add(`forcing ${render(b)} is a constant equal to zero at nominal values`);
          const forced = !isZero(b) && !zeroConstantForcing;
          entry.net_law = k > 0
            ? {class: forced ? 'first_order_adjustment' : 'proportional_drain', k_nominal: k, time_constant_nominal: 1 / k}
            : k < 0 ? {class: forced ? 'linear_unstable' : 'proportional_growth', k_nominal: k, growth_rate_nominal: -k}
            : {class: 'pure_accumulation', stock_coefficient_nominal: 0, note: 'stock terms cancel at nominal values'};
          entry.net_law.k = render(neg(a));
          if (forced) {
            entry.net_law.forcing = render(b);
            const bn = nominal(b);
            if (finite(bn)) {
              entry.net_law.forcing_nominal = bn;
              // The level a first-order adjustment converges to: b / k.
              if (entry.net_law.class === 'first_order_adjustment') entry.net_law.goal_nominal = bn / k;
            }
          }
        }
      } catch (error) {
        entry.net_law = error instanceof NonLinear
          ? {class: 'nonlinear_in_stock', reason: error.reason, ...(error.detail ? {detail: error.detail} : {})}
          : {class: 'indeterminate', reason: error.reason ?? 'internal_error', ...(error.detail ? {detail: error.detail} : {})};
      }
    }
    if (entry.flows.length) {
      const {dependsOn: dependsThroughState} = affineFor(key, new Set(), true);
      const feedback = new Set();
      for (const name of [...inflows, ...outflows]) {
        for (const call of nativeCallsReachable(fold(name), byName, astOf, isLookup, isGhost, nativeCalls)) {
          try { if (dependsThroughState(call.ast)) feedback.add(call.variable); } catch { /* reported elsewhere */ }
        }
      }
      if (feedback.size) {
        entry.feedback_through_native_delay = [...feedback].sort();
        assumptions.add('native delay outputs are hidden states: feedback from this stock through them is outside the instantaneous net law');
      }
    }
    entry.assumptions = [...assumptions].sort();
    stocks.push(entry);
  }

  const counts = {};
  for (const s of stocks) counts[s.net_law.class] = (counts[s.net_law.class] || 0) + 1;
  // Formulation best-practice findings from the existing deterministic linter.
  let formulation;
  try { formulation = lintFormulations(model); } catch (error) { formulation = null; }
  return {
    schema: STRUCTURE_ANALYSIS_SCHEMA,
    analyzer_version: STRUCTURE_ANALYZER_VERSION,
    stocks,
    native_delays: nativeCalls,
    formulation_findings: formulation ?? [],
    summary: {stocks: stocks.length, net_law_classes: counts, native_delays: nativeCalls.length,
      equations_not_parsed: [...parseErrors.keys()].length,
      formulation_findings: formulation === null ? null : formulation.length},
    limits: ['units_not_verified', 'initial_values_not_checked', 'arrays_and_modules_not_expanded',
      'nominal_parameter_values_only', 'no_dynamic_equivalence_claim'],
  };
}

// Native delay calls reached from a flow through auxiliaries (not through stocks).
function nativeCallsReachable(start, byName, astOf, isLookup, isGhost, nativeCalls) {
  const seen = new Set(), found = [];
  const visit = key => {
    if (seen.has(key)) return; seen.add(key);
    const v = byName.get(key);
    if (!v || v.type === 'stock' || isGhost(v)) return;
    found.push(...nativeCalls.filter(c => fold(c.variable) === key));
    let ast;
    try { ast = astOf(v); } catch { return; }
    const walk = n => {
      if (!n) return;
      if (n.type === 'name' && n.key !== null) visit(n.key ?? fold(n.name));
      if (n.type === 'call' && n.name in {DELAY: 1, DELAY1: 1, DELAY3: 1, DELAYN: 1, SMTH1: 1, SMTH3: 1, SMTHN: 1}) return;
      for (const k of ['arg', 'left', 'right', 'cond', 'then', 'else']) walk(n[k]);
      (n.args || []).forEach(walk);
    };
    walk(ast);
  };
  visit(start);
  return found;
}
