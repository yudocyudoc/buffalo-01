// The language model proposes edits; the tools guarantee their integrity.
// These cases reproduce the edit_relationships loop diagnosed in the seeded
// Merlin experiment (batch 1) and check each guarantee separately.
import {
  createEditVariablesTool,
  createEditRelationshipsTool
} from '../../../agent/tools/builtin/largeModelTools.js';
import { modelHash, diffModels, relationshipReport } from '../../../agent/tools/builtin/modelEditIntegrity.js';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

// The harvest model Gemma returned in the structureConformance v4 run, reduced.
const HARVEST = {
  specs: { startTime: 0, stopTime: 100, dt: 0.1, timeUnits: 'year' },
  variables: [
    { name: 'crypteral', type: 'stock', equation: '2000', inflows: ['crypteral births'], outflows: ['crypteral deaths', 'crypteral harvest'] },
    { name: 'crypteral births', type: 'flow', equation: 'crypteral // birth_fraction' },
    { name: 'crypteral deaths', type: 'flow', equation: 'crypteral // average_lifetime' },
    { name: 'crypteral harvest', type: 'flow', equation: 'constant_harvest_rate' },
    { name: 'birth fraction', type: 'variable', equation: '0.05' },
    { name: 'average lifetime', type: 'variable', equation: '40' },
    { name: 'constant harvest rate', type: 'variable', equation: '10' }
  ],
  relationships: [
    { from: 'crypteral', to: 'crypteral births', polarity: '+' },
    { from: 'crypteral', to: 'crypteral deaths', polarity: '+' },
    { from: 'crypteral', to: 'crypteral harvest', polarity: '+' },
    { from: 'birth fraction', to: 'crypteral births', polarity: '+' },
    { from: 'average lifetime', to: 'crypteral deaths', polarity: '-' },
    { from: 'constant harvest rate', to: 'crypteral harvest', polarity: '+' }
  ]
};

let dir, session, sent;
function tools(model = HARVEST, mode = 'sfd') {
  writeFileSync(join(dir, 'model.sdjson'), JSON.stringify(model));
  sent = [];
  session = { mode, context: {}, pendingModelRequests: new Map() };
  const sessionManager = {
    getSession: () => session,
    getSessionTempDir: () => dir,
    // Like the real session manager: the accepted model becomes the session file.
    updateClientModel: (id, m) => { writeFileSync(join(dir, 'model.sdjson'), JSON.stringify(m)); return { issues: null }; }
  };
  const sendToClient = async (msg) => {
    if (msg.type !== 'update_model') return;
    sent.push(JSON.parse(JSON.stringify(msg.modelData)));
    setTimeout(() => {
      const p = session.pendingModelRequests.get(msg.requestId);
      clearTimeout(p.timeout); p.resolve(msg.modelData);
    }, 0);
  };
  return {
    variables: createEditVariablesTool(sessionManager, 's', sendToClient),
    relationships: createEditRelationshipsTool(sessionManager, 's', sendToClient)
  };
}
const body = r => { expect(r.isError).toBeFalsy(); return JSON.parse(r.content[0].text); };
const current = () => JSON.parse(readFileSync(join(dir, 'model.sdjson'), 'utf-8'));
const links = () => current().relationships.map(r => `${r.from} > ${r.to}`);

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sd-ai-integrity-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('contract', () => {
  it('adding an existing link (written with underscores) changes nothing and is not sent', async () => {
    const t = tools();
    const r = body(await t.relationships.handler({ operation: 'add', data: [{ from: 'birth_fraction', to: 'crypteral_births', polarity: '+' }] }));
    expect(r.changed).toBe(false);
    expect(r.message).toMatch(/Do not repeat this edit/);
    expect(r.notes[0]).toMatch(/already existed: it was updated, not duplicated/);
    expect(sent).toHaveLength(0);
    expect(links()).toHaveLength(6);
  });

  it('adding an existing link with a new polarity updates that one link', async () => {
    const t = tools();
    const r = body(await t.relationships.handler({ operation: 'add', data: [{ from: 'birth_fraction', to: 'crypteral_births', polarity: '-' }] }));
    expect(r.changed).toBe(true);
    expect(r.changes.relationships_changed).toEqual(['birth fraction -> crypteral births']);
    expect(links()).toHaveLength(6);
  });

  it('the diagnosed loop can no longer delete the original link', async () => {
    const t = tools();
    await t.relationships.handler({ operation: 'add', data: [{ from: 'birth_fraction', to: 'crypteral_births', polarity: '+' }] });
    const r = body(await t.relationships.handler({ operation: 'remove', data: [{ from: 'birth fraction', to: 'crypteral births' }] }));
    // A remove is still a remove: the single stored copy goes, and the report says so.
    expect(r.changes.relationships_removed).toEqual(['birth fraction -> crypteral births']);
    expect(r.relationship_check.missing).toEqual(['birth fraction -> crypteral births']);
    expect(links()).toHaveLength(5);
  });

  it('rejects a link to a variable that does not exist, and applies nothing from the batch', async () => {
    const t = tools();
    const r = await t.relationships.handler({ operation: 'add', data: [{ from: 'crypteral', to: 'crypteral births', polarity: '-' }, { from: 'ghost', to: 'crypteral births', polarity: '+' }] });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/"ghost"/);
    expect(sent).toHaveLength(0);
  });

  it('removing a link that is not there changes nothing and says so', async () => {
    const t = tools();
    const r = body(await t.relationships.handler({ operation: 'remove', data: [{ from: 'birth fraction', to: 'crypteral deaths' }] }));
    expect(r.changed).toBe(false);
    expect(r.notes).toEqual(['"birth fraction" -> "crypteral deaths" was not found: nothing removed.']);
    expect(sent).toHaveLength(0);
  });

  it('removing a link stored twice reports both copies', async () => {
    const t = tools({ ...HARVEST, relationships: [...HARVEST.relationships, { from: 'birth fraction', to: 'crypteral births', polarity: '+' }] });
    const r = body(await t.relationships.handler({ operation: 'remove', data: [{ from: 'birth_fraction', to: 'crypteral_births' }] }));
    expect(r.notes[0]).toMatch(/stored 2 times: all 2 copies were removed/);
    expect(r.changes.relationships_removed).toHaveLength(2);
  });

  it('a rename carries the links with it', async () => {
    const t = tools();
    const r = body(await t.variables.handler({ operation: 'update', data: [{ name: 'birth fraction', newName: 'fertility' }] }));
    expect(current().variables.find(v => v.name === 'crypteral births').equation).toBe('crypteral // fertility');
    expect(links()).toContain('fertility > crypteral births');
    expect(links().some(l => l.includes('birth fraction'))).toBe(false);
    expect(r.relationship_check?.dangling).toBeUndefined();
  });
});

describe('consequences and redundancy', () => {
  it('an equation fix reports exactly what changed and leaves every link in place', async () => {
    const t = tools();
    const r = body(await t.variables.handler({ operation: 'update', data: [{ name: 'crypteral births', equation: 'crypteral * birth_fraction' }] }));
    expect(r.changes).toEqual({ variables_changed: ['crypteral births (equation)'] });
    expect(r.relationship_check).toBeUndefined();
    expect(links()).toHaveLength(6);
  });

  it('a link no equation supports is reported and kept, never deleted', async () => {
    const t = tools();
    const r = body(await t.variables.handler({ operation: 'update', data: [{ name: 'crypteral harvest', equation: 'constant_harvest_rate * 1' }] }));
    expect(r.relationship_check.unsupported).toEqual(['crypteral -> crypteral harvest']);
    expect(links()).toContain('crypteral > crypteral harvest');
  });

  it('a new equation reference without a link is reported as missing, not added', async () => {
    const t = tools();
    const r = body(await t.variables.handler({ operation: 'update', data: [{ name: 'crypteral harvest', equation: 'constant_harvest_rate * average_lifetime / 40' }] }));
    expect(r.relationship_check.missing).toEqual(['average lifetime -> crypteral harvest']);
    expect(links()).toHaveLength(6);
  });

  it('undoing an edit is applied but flagged as a return to an earlier state', async () => {
    const t = tools();
    body(await t.relationships.handler({ operation: 'remove', data: [{ from: 'crypteral', to: 'crypteral harvest' }] }));
    const back = body(await t.relationships.handler({ operation: 'add', data: [{ from: 'crypteral', to: 'crypteral harvest', polarity: '+' }] }));
    expect(back.changed).toBe(true);
    expect(back.warning).toMatch(/exact state it had 2 edits ago/);
    expect(sent).toHaveLength(2);
  });

  it('causal loop diagrams are not checked against equations', async () => {
    const t = tools(HARVEST, 'cld');
    const r = body(await t.variables.handler({ operation: 'update', data: [{ name: 'crypteral harvest', equation: 'x' }] }));
    expect(r.relationship_check).toBeUndefined();
  });
});

describe('helpers', () => {
  it('the hash ignores the order of variables, links and keys, not their content', () => {
    const shuffled = { relationships: [...HARVEST.relationships].reverse(), variables: [...HARVEST.variables].reverse().map(v => Object.fromEntries(Object.entries(v).reverse())), specs: HARVEST.specs };
    expect(modelHash(shuffled)).toBe(modelHash(HARVEST));
    expect(modelHash({ ...HARVEST, relationships: HARVEST.relationships.slice(1) })).not.toBe(modelHash(HARVEST));
  });

  it('the report on the whole harvest model finds the one link no equation supports', () => {
    expect(relationshipReport(HARVEST)).toEqual({ unsupported: ['crypteral -> crypteral harvest'] });
    expect(diffModels(HARVEST, HARVEST)).toEqual({});
  });
});
