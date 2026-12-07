// Integrity of model edits: the language model proposes an edit, this code
// checks its contract, computes exactly what it changed, detects edits that
// change nothing or undo earlier ones, and reports how the causal links relate
// to the equations. Nothing here decides what the model should be.
import { createHash } from 'crypto';

// Same equivalence the edit tools use for names: case and space/underscore.
export const nameKey = s => typeof s === 'string' ? s.toLowerCase().replace(/[ _]/g, '_') : s;
const linkKey = r => nameKey(r?.from) + '\u0000' + nameKey(r?.to);

// Key order and array order that carry no meaning do not change the hash:
// variables, relationships and modules are sets keyed by name or endpoints.
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
  }
  return value;
}
const sortedBy = (list, key) => [...(list ?? [])].map(stable).sort((a, b) => {
  const x = JSON.stringify([key(a), a]), y = JSON.stringify([key(b), b]);
  return x < y ? -1 : x > y ? 1 : 0;
});
export function canonicalModel(model) {
  const { variables, relationships, modules, ...rest } = model ?? {};
  return JSON.stringify({
    ...stable(rest),
    variables: sortedBy(variables, v => nameKey(v.name)),
    relationships: sortedBy(relationships, linkKey),
    modules: sortedBy(modules, m => nameKey(m.name)),
  });
}
export const modelHash = model => createHash('sha256').update(canonicalModel(model)).digest('hex');

const MAX_LISTED = 20;
const cap = list => list.length > MAX_LISTED ? [...list.slice(0, MAX_LISTED), `… and ${list.length - MAX_LISTED} more`] : list;
const label = r => `${r.from} -> ${r.to}`;

// Exactly what an edit changed. Relationship copies are counted, so removing a
// link that had a duplicate reports both copies.
export function diffModels(before, after) {
  const vars = m => new Map((m?.variables ?? []).map(v => [nameKey(v.name), v]));
  const a = vars(before), b = vars(after);
  const added = [], removed = [], changed = [];
  for (const [k, v] of a) {
    if (!b.has(k)) { removed.push(v.name); continue; }
    const w = b.get(k), fields = [...new Set([...Object.keys(v), ...Object.keys(w)])]
      .filter(f => JSON.stringify(stable(v[f])) !== JSON.stringify(stable(w[f])));
    if (fields.length) changed.push(`${w.name} (${fields.sort().join(', ')})`);
  }
  for (const [k, w] of b) if (!a.has(k)) added.push(w.name);
  const count = m => (m?.relationships ?? []).reduce((acc, r) => acc.set(linkKey(r), [...(acc.get(linkKey(r)) ?? []), r]), new Map());
  const ra = count(before), rb = count(after), linksAdded = [], linksRemoved = [], linksChanged = [];
  for (const [k, list] of rb) {
    const prev = ra.get(k) ?? [];
    for (let i = prev.length; i < list.length; i++) linksAdded.push(label(list[i]));
    if (prev.length && list.length && JSON.stringify(stable(prev[0])) !== JSON.stringify(stable(list[0]))) linksChanged.push(label(list[0]));
  }
  for (const [k, list] of ra) {
    const next = rb.get(k) ?? [];
    for (let i = next.length; i < list.length; i++) linksRemoved.push(label(list[i]));
  }
  const specs = [...new Set([...Object.keys(before?.specs ?? {}), ...Object.keys(after?.specs ?? {})])]
    .filter(k => JSON.stringify(stable(before?.specs?.[k])) !== JSON.stringify(stable(after?.specs?.[k])));
  const mods = m => new Set((m?.modules ?? []).map(x => nameKey(x.name)));
  const ma = mods(before), mb = mods(after);
  const out = {
    variables_added: cap(added), variables_removed: cap(removed), variables_changed: cap(changed),
    relationships_added: cap(linksAdded), relationships_removed: cap(linksRemoved), relationships_changed: cap(linksChanged),
    specs_changed: specs,
    modules_added: (after?.modules ?? []).filter(m => !ma.has(nameKey(m.name))).map(m => m.name),
    modules_removed: (before?.modules ?? []).filter(m => !mb.has(nameKey(m.name))).map(m => m.name),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v.length));
}

// Names an equation refers to, by the same equivalence as the edit tools
// (equations write spaces as underscores). Quoted names count too.
function referencedNames(variable, keys) {
  const texts = [variable.equation, ...(variable.arrayEquations ?? []).map(e => e?.equation)].filter(t => typeof t === 'string');
  const found = new Set();
  for (const text of texts) {
    for (const m of text.matchAll(/"([^"]+)"|([A-Za-z_][A-Za-z0-9_.]*)/g)) {
      const k = nameKey(m[1] ?? m[2]);
      if (keys.has(k)) found.add(k);
    }
  }
  return found;
}

// How the causal links relate to the equations (stock-and-flow models only).
// Report only: nothing is added or removed here.
// - missing: a variable's equation refers to another variable but no link
//   from it exists (derived links whose meaning is established);
// - unsupported: a link whose source neither appears in the target's equation
//   nor is a flow of the target stock; it may be outdated or a causal link the
//   modeller declared on purpose, so it is reported, never deleted;
// - dangling: a link with an endpoint that is no longer a variable;
// - duplicates: the same link stored more than once.
// Links between a flow and its stock are not required: models differ on
// whether they draw them.
export function relationshipReport(model, focus = null) {
  const variables = model?.variables ?? [], relationships = model?.relationships ?? [];
  const byKey = new Map(variables.map(v => [nameKey(v.name), v]));
  const keys = new Set(byKey.keys());
  const links = new Set(relationships.map(linkKey));
  const inFocus = (...names) => !focus || names.some(n => focus.has(nameKey(n)));
  const missing = [], unsupported = [], dangling = [];
  for (const v of variables) {
    for (const ref of referencedNames(v, keys)) {
      if (ref === nameKey(v.name)) continue;
      if (!links.has(ref + '\u0000' + nameKey(v.name)) && inFocus(v.name, byKey.get(ref).name)) missing.push(`${byKey.get(ref).name} -> ${v.name}`);
    }
  }
  const seen = new Map();
  for (const r of relationships) {
    const k = linkKey(r);
    seen.set(k, (seen.get(k) ?? 0) + 1);
    if (!inFocus(r.from, r.to)) continue;
    const from = byKey.get(nameKey(r.from)), to = byKey.get(nameKey(r.to));
    if (!from || !to) { dangling.push(label(r)); continue; }
    const wired = to.type === 'stock' && [...(to.inflows ?? []), ...(to.outflows ?? [])].some(f => nameKey(f) === nameKey(from.name));
    if (!wired && !referencedNames(to, keys).has(nameKey(from.name))) unsupported.push(label(r));
  }
  const duplicates = [...seen].filter(([k, n]) => n > 1 && inFocus(...k.split('\u0000'))).map(([k, n]) => {
    const r = relationships.find(x => linkKey(x) === k);
    return `${label(r)} (${n} copies)`;
  });
  const out = { missing: cap(missing), unsupported: cap(unsupported), dangling: cap(dangling), duplicates: cap(duplicates) };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v.length));
}

// Names an edit touched, to keep the report about the edit.
export function touchedNames(before, after) {
  const names = new Set();
  const vb = new Map((before?.variables ?? []).map(v => [nameKey(v.name), v]));
  const va = new Map((after?.variables ?? []).map(v => [nameKey(v.name), v]));
  for (const k of new Set([...vb.keys(), ...va.keys()])) {
    if (JSON.stringify(stable(vb.get(k))) !== JSON.stringify(stable(va.get(k)))) names.add(k);
  }
  // A link is touched when its stored copies differ in number or content.
  const group = m => (m?.relationships ?? []).reduce((acc, r) => acc.set(linkKey(r), [...(acc.get(linkKey(r)) ?? []), JSON.stringify(stable(r))].sort()), new Map());
  const gb = group(before), ga = group(after);
  for (const k of new Set([...gb.keys(), ...ga.keys()])) {
    if (JSON.stringify(gb.get(k) ?? []) !== JSON.stringify(ga.get(k) ?? [])) for (const n of k.split('\u0000')) names.add(n);
  }
  return names;
}
