/**
 * Returns the description for this category
 * @returns {string} The description describing this category
 */
export const description = () => {
    return `The structure conformance test evaluates whether an engine builds the stock-and-flow mechanisms a
description asks for: proportional drains, first-order adjustment toward a goal, proportional growth, transfers
between stocks and native delay and smoothing builtins. Grading uses Buffalo's deterministic structure analysis,
so equivalent formulations of the same mechanism pass and no language model judges the result.`;
};

import utils from '../../utilities/utils.js';
import { namesMatch } from '../utilities/nameMatching.js';
import { validateEvaluationResult } from '../evaluationSchema.js';
import { analyzeStructure } from '../../infra/full-runtime/structure-analysis.mjs';

const prompt = "Please give me a simulating stock-and-flow model that contains exactly the structure described in the background information. Give every parameter its own named constant.";
const problemStatement = "I need the model to implement the mechanisms in the description precisely, with the stated time constants, rates and goals.";
const nouns = utils.evalsGibberishNouns;

// Relative tolerance for nominal time constants, rates and goals.
export const TOLERANCE = 1e-6;
const close = (actual, expected) => Number.isFinite(actual) && Math.abs(actual - expected) <= TOLERANCE * Math.max(1, Math.abs(expected));

const test = (name, timeUnit, backgroundKnowledge, expectations) => ({
    name, prompt,
    additionalParameters: { problemStatement, backgroundKnowledge },
    expectations: { timeUnit, ...expectations },
});

const findStock = (analysis, name) => analysis.stocks.find((s) => namesMatch(s.name, name));

/**
 * Grade a generated model against the requested mechanisms.
 * @param {Object} generatedResponse The engine response
 * @param {Object} expectations The test's expectations
 * @returns {Array<{type: string, details: string}>} Failures; empty when the structure conforms
 */
export const evaluate = function(generatedResponse, expectations) {
    const model = generatedResponse?.model;
    if (!model || !Array.isArray(model.variables)) {
        return validateEvaluationResult([{ type: 'No model produced', details: 'The engine did not return a model with variables.' }]);
    }
    const analysis = analyzeStructure(model);
    const failures = [];
    const expectedNames = expectations.stocks.map((s) => s.name);

    const extra = analysis.stocks.filter((s) => !expectedNames.some((n) => namesMatch(s.name, n)));
    if (extra.length) {
        failures.push({ type: 'Unexpected stock', details: `The model has stocks the description did not ask for: ${extra.map((s) => s.name).join(', ')}. Expected only: ${expectedNames.join(', ')}.` });
    }

    for (const expected of expectations.stocks) {
        const stock = findStock(analysis, expected.name);
        if (!stock) {
            failures.push({ type: 'Expected stock not found', details: `No stock matches "${expected.name}". Stocks found: ${analysis.stocks.map((s) => s.name).join(', ') || 'none'}.` });
            continue;
        }
        const law = stock.net_law;
        if (law.class === 'indeterminate') {
            failures.push({ type: 'Stock not classifiable', details: `"${stock.name}" could not be analysed: ${law.reason}${law.detail ? ' ' + JSON.stringify(law.detail) : ''}.` });
            continue;
        }
        if (law.class !== expected.law) {
            failures.push({ type: 'Wrong net law', details: `"${stock.name}" has a ${law.class} net law; the description asks for ${expected.law}.` });
            continue;
        }
        if (expected.timeConstant !== undefined && !close(law.time_constant_nominal, expected.timeConstant)) {
            failures.push({ type: 'Wrong time constant', details: `"${stock.name}" has a time constant of ${law.time_constant_nominal}; expected ${expected.timeConstant}.` });
        }
        if (expected.goal !== undefined) {
            const goal = law.forcing_nominal / law.k_nominal;
            if (!close(goal, expected.goal)) {
                failures.push({ type: 'Wrong adjustment goal', details: `"${stock.name}" adjusts toward ${Number.isFinite(goal) ? goal : 'a goal that is not a nominal constant'}; expected ${expected.goal}.` });
            }
        }
        if (expected.growthRate !== undefined && !close(-law.k_nominal, expected.growthRate)) {
            failures.push({ type: 'Wrong growth rate', details: `"${stock.name}" grows at a net fractional rate of ${-law.k_nominal}; expected ${expected.growthRate}.` });
        }
    }

    for (const transfer of expectations.transfers ?? []) {
        const from = findStock(analysis, transfer.from), to = findStock(analysis, transfer.to);
        const shared = from && to && from.outflows.some((f) => to.inflows.some((g) => namesMatch(f, g)));
        if (!shared) {
            failures.push({ type: 'Expected transfer not found', details: `No flow leaves "${transfer.from}" and enters "${transfer.to}".` });
        }
    }

    for (const delay of expectations.delays ?? []) {
        const found = analysis.native_delays.some((d) => d.function === delay.function && close(d.roles.delay_time_nominal, delay.delayTime) &&
            (!delay.inputFrom || d.roles.input_references.some((r) => namesMatch(r, delay.inputFrom))));
        if (!found) {
            const seen = analysis.native_delays.map((d) => `${d.variable}=${d.function}(T=${d.roles.delay_time_nominal})`).join(', ') || 'none';
            failures.push({ type: 'Expected delay not found', details: `No ${delay.function} with a delay time of ${delay.delayTime}${delay.inputFrom ? ` fed by "${delay.inputFrom}"` : ''}. Native delays found: ${seen}.` });
        }
    }

    for (const expected of expectations.delayOfInflows ?? []) {
        const stock = findStock(analysis, expected.stock);
        const found = stock?.mechanisms.some((m) => m.pattern === 'native_material_delay_of_inflows' && m.roles.function === expected.function);
        if (!found) {
            failures.push({ type: 'Expected delay not found', details: `No outflow of "${expected.stock}" is built from a ${expected.function} of its own inflows.` });
        }
    }

    return validateEvaluationResult(failures);
};

/**
 * Returns the methodology for this category. Each `criteria[].name` is the exact failure `type`
 * {@link evaluate} records when that criterion is not met.
 */
export const methodology = () => ({
    howItWorks: [
        `Each test describes a small stock-and-flow structure in prose: which stocks exist, how each one fills and drains, and the time constants, rates and goals involved. Stock names are gibberish nouns, so the engine cannot fall back on a familiar model.`,
        `Grading runs Buffalo's deterministic structure analysis on the returned model. It classifies each stock's instantaneous net law dS/dt = b - k*S after expanding auxiliaries, recognizes native delay and smoothing builtins with their argument roles, and reads declared stock incidence.`,
        `Because the analysis expands auxiliaries and normalizes the arithmetic, equivalent formulations pass: S/T, S*(1/T), S*fraction with fraction = 1/T, ZIDZ(S, T), or a net flow written as one inflow. Time constants, rates and goals are compared at their nominal values with a relative tolerance of ${TOLERANCE}.`,
        `Initial values, units and simulated behavior are not graded here; other categories cover them.`
    ],
    criteria: [
        { name: 'No model produced', description: 'The engine returned no model with variables.' },
        { name: 'Unexpected stock', description: 'The model contains stocks the description did not ask for.' },
        { name: 'Expected stock not found', description: 'A stock the description asks for is missing (names are matched tolerating plurals).' },
        { name: 'Stock not classifiable', description: 'The analysis could not classify a requested stock: an unresolved reference, an equation it cannot parse, a declared flow that does not exist, and similar. The reason is recorded.' },
        { name: 'Wrong net law', description: 'A requested stock has a different class of net law than the mechanism described, for example an outflow that does not depend on the stock where a proportional drain was asked for.' },
        { name: 'Wrong time constant', description: 'A drain or adjustment has the right form but the wrong nominal time constant.' },
        { name: 'Wrong adjustment goal', description: 'A first-order adjustment converges to a different nominal goal than described.' },
        { name: 'Wrong growth rate', description: 'Proportional growth, alone or with a constant forcing such as a harvest, has the wrong net fractional rate.' },
        { name: 'Expected transfer not found', description: 'No flow leaves one requested stock and enters the other, as the description says.' },
        { name: 'Expected delay not found', description: 'The requested native delay or smoothing builtin, with its delay time and input, is absent; or no outflow is built from a delay of the stock\'s own inflows when that was requested.' }
    ],
    scoring: `A test passes only when every requested stock has the described net law with its time constant, goal or rate, every requested transfer and delay is present, and there are no extra stocks.`
});

export const groups = {
    "drainAndGrowth": [
        test("Proportional drain with no inflow", "week",
            `There is one stock named ${nouns[0]}, starting at 120. It has no inflow. It drains through a single outflow equal to ${nouns[0]} divided by an average residence time of 8 weeks.`,
            { stocks: [{ name: nouns[0], law: 'proportional_drain', timeConstant: 8 }] }),
        test("Proportional growth with no outflow", "year",
            `There is one stock named ${nouns[1]}, starting at 50. It grows through a single inflow equal to ${nouns[1]} times a fractional growth rate of 0.04 per year. It has no outflow.`,
            { stocks: [{ name: nouns[1], law: 'proportional_growth', growthRate: 0.04 }] }),
        test("Net growth from births and deaths", "year",
            `There is one stock named ${nouns[2]}, starting at 1000. Its inflow is ${nouns[2]} times a birth fraction of 0.06 per year. Its outflow is ${nouns[2]} divided by an average lifetime of 25 years.`,
            { stocks: [{ name: nouns[2], law: 'proportional_growth', growthRate: 0.02 }] }),
    ],
    "firstOrderAdjustment": [
        test("Constant inflow with a proportional drain", "week",
            `There is one stock named ${nouns[3]}, starting at 0. A constant inflow of 15 per week fills it. It drains through an outflow equal to ${nouns[3]} divided by an average residence time of 4 weeks.`,
            { stocks: [{ name: nouns[3], law: 'first_order_adjustment', timeConstant: 4, goal: 60 }] }),
        test("Goal seeking adjustment", "month",
            `There is one stock named ${nouns[4]}, starting at 10. It adjusts toward a goal of 50 through a single net flow equal to the gap between the goal and ${nouns[4]}, divided by an adjustment time of 5 months.`,
            { stocks: [{ name: nouns[4], law: 'first_order_adjustment', timeConstant: 5, goal: 50 }] }),
    ],
    "transfersAndDelays": [
        test("Two stage aging chain", "year",
            `There are two stocks, ${nouns[5]} and ${nouns[6]}, both starting at 0. A constant inflow of 10 per year enters ${nouns[5]}. A maturation flow equal to ${nouns[5]} divided by a maturation time of 5 years moves material from ${nouns[5]} into ${nouns[6]}. ${nouns[6]} drains through an outflow equal to ${nouns[6]} divided by an average lifetime of 20 years.`,
            { stocks: [{ name: nouns[5], law: 'first_order_adjustment', timeConstant: 5, goal: 50 }, { name: nouns[6], law: 'first_order_adjustment', timeConstant: 20 }],
              transfers: [{ from: nouns[5], to: nouns[6] }] }),
        test("Third order material delay with the builtin", "week",
            `There is one stock named ${nouns[7]}, starting at 0, which accounts for material in transit. A constant inflow of 20 per week enters ${nouns[7]}. Its outflow is a third-order material delay of that inflow with a total delay time of 6 weeks, written with the DELAY3 builtin.`,
            { stocks: [{ name: nouns[7], law: 'pure_accumulation' }],
              delays: [{ function: 'DELAY3', delayTime: 6 }], delayOfInflows: [{ stock: nouns[7], function: 'DELAY3' }] }),
        test("First order information smoothing", "week",
            `There is one stock named ${nouns[8]}, starting at 100, with a constant inflow of 10 per week and an outflow equal to ${nouns[8]} divided by a residence time of 10 weeks. An auxiliary named perceived ${nouns[8]} is a first-order exponential smooth of ${nouns[8]} with an averaging time of 3 weeks, written with the SMTH1 builtin.`,
            { stocks: [{ name: nouns[8], law: 'first_order_adjustment', timeConstant: 10, goal: 100 }],
              delays: [{ function: 'SMTH1', delayTime: 3, inputFrom: nouns[8] }] }),
    ],
    // Harder descriptions: the same mechanisms, combined or stated indirectly
    // (a derived goal, a percentage, another time unit), where an engine is
    // more likely to build the wrong structure or the wrong constant.
    "harderStructures": [
        test("Three stage aging chain", "year",
            `There are three stocks, ${nouns[12]}, ${nouns[13]} and ${nouns[14]}, all starting at 0. A constant inflow of 12 per year enters ${nouns[12]}. A flow equal to ${nouns[12]} divided by a stage time of 4 years moves material from ${nouns[12]} into ${nouns[13]}. A flow equal to ${nouns[13]} divided by a stage time of 6 years moves material from ${nouns[13]} into ${nouns[14]}. ${nouns[14]} drains through an outflow equal to ${nouns[14]} divided by an average lifetime of 10 years.`,
            { stocks: [{ name: nouns[12], law: 'first_order_adjustment', timeConstant: 4, goal: 48 },
                       { name: nouns[13], law: 'first_order_adjustment', timeConstant: 6 },
                       { name: nouns[14], law: 'first_order_adjustment', timeConstant: 10 }],
              transfers: [{ from: nouns[12], to: nouns[13] }, { from: nouns[13], to: nouns[14] }] }),
        test("Constant inflow with two parallel drains", "week",
            `There is one stock named ${nouns[10]}, starting at 0. A constant inflow of 20 per week fills it. It drains through two separate outflows: one equal to ${nouns[10]} divided by a residence time of 5 weeks, and another equal to ${nouns[10]} divided by a residence time of 20 weeks.`,
            { stocks: [{ name: nouns[10], law: 'first_order_adjustment', timeConstant: 4, goal: 80 }] }),
        test("Adjustment toward a derived goal", "month",
            `There is one stock named ${nouns[11]}, starting at 10. Its goal is not given directly: the goal is twice a reference level of 30. A single net flow equal to the gap between the goal and ${nouns[11]}, divided by an adjustment time of 3 months, moves ${nouns[11]} toward the goal.`,
            { stocks: [{ name: nouns[11], law: 'first_order_adjustment', timeConstant: 3, goal: 60 }] }),
        test("Drain stated as a percentage", "month",
            `There is one stock named ${nouns[15]}, starting at 500, with no inflow. Every month it loses 8 percent of its current content through a single outflow.`,
            { stocks: [{ name: nouns[15], law: 'proportional_drain', timeConstant: 12.5 }] }),
        test("Residence time stated in another time unit", "month",
            `The model runs in months. There is one stock named ${nouns[16]}, starting at 0. A constant inflow of 10 per month fills it. It drains through an outflow equal to ${nouns[16]} divided by an average residence time of 1.5 years.`,
            { stocks: [{ name: nouns[16], law: 'first_order_adjustment', timeConstant: 18, goal: 180 }] }),
        test("Equalization between two stocks", "day",
            `There are two stocks, ${nouns[17]} starting at 100 and ${nouns[18]} starting at 0. A single flow moves material from ${nouns[17]} into ${nouns[18]}, equal to the difference ${nouns[17]} minus ${nouns[18]} divided by an equalization time of 4 days. There are no other flows.`,
            { stocks: [{ name: nouns[17], law: 'first_order_adjustment', timeConstant: 4 },
                       { name: nouns[18], law: 'first_order_adjustment', timeConstant: 4 }],
              transfers: [{ from: nouns[17], to: nouns[18] }] }),
        test("Outflow equal to a third order smooth of the inflow", "week",
            `There is one stock named ${nouns[19]}, starting at 50. A constant inflow of 12 per week fills it. Its outflow equals the perceived inflow: a third-order exponential smooth of the inflow with an averaging time of 4 weeks, written with the SMTH3 builtin.`,
            { stocks: [{ name: nouns[19], law: 'pure_accumulation' }],
              delays: [{ function: 'SMTH3', delayTime: 4 }] }),
        test("Net growth with a constant harvest", "year",
            `There is one stock named ${nouns[21]}, starting at 2000. Its inflow is ${nouns[21]} times a birth fraction of 0.05 per year. It has two outflows: deaths equal to ${nouns[21]} divided by an average lifetime of 40 years, and a constant harvest of 10 per year.`,
            { stocks: [{ name: nouns[21], law: 'linear_unstable', growthRate: 0.025 }] }),
    ],
};
