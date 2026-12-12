// What a transition does to one schema view, as the viewer draws it (docs/schema.md → View diff): the union of the
// before and after documents, with a change per node, edge, step, message and participant. Pure, and imported by the viewer
// through `@shared`, so the backend and the viewer share one diff.
import { CHANGE_KINDS } from './schema.js';
import { normalizeSignature } from './signature.js';

export { CHANGE_KINDS };

const list = (v) => (Array.isArray(v) ? v : []);
const edgeKey = (e) => `${e?.from}|${e?.to}|${e?.label ?? ''}`;
const stepKey = (s) => `${s?.from}|${s?.to}|${s?.label ?? ''}`;
const anchorOf = (a) => (a && typeof a === 'object' ? JSON.stringify([a.project ?? null, a.path ?? null, a.symbol ?? null]) : null);
/** A shown element's change: added or removed by membership, else changed when the transition changes the element. */
const memberChange = (ref, inBefore, inAfter, elementChanges) => {
  if (!inBefore) return 'added';
  if (!inAfter) return 'removed';
  return elementChanges?.[ref] === 'changed' ? 'changed' : null;
};

/** Index pairs `[i, j]` of a longest common subsequence of `a` and `b` by key, in order. */
function lcs(a, b) {
  const n = a.length;
  const m = b.length;
  const t = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const pairs = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[i] === b[j]) { pairs.push([i, j]); i++; j++; } else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++;
  }
  return pairs;
}

/** `after` with each item of `before` it lacks inserted after the nearest earlier `before` item it holds (at the start when none). */
function mergeKeepingPlace(before, after) {
  const out = [...after];
  const inAfter = new Set(after);
  let pos = -1;
  for (const x of before) {
    if (inAfter.has(x)) pos = out.indexOf(x);
    else out.splice(++pos, 0, x);
  }
  return out;
}

/**
 * The diff of map `before` → `after` (either null for a view one side lacks). `elementChanges` is `{ref: change}` from
 * the backend (`get_view`'s `transition.elements`). Returns `{doc, nodes: {ref: change|null}, edges: (change|null)[]}`:
 * `doc` is after's document with the removed nodes appended (each in its before group when after has that group) and
 * the removed edges after after's; `edges` follows `doc.edges`. null means unchanged.
 */
export function diffMap(before, after, elementChanges = {}) {
  const b = before ?? {};
  const a = after ?? before ?? {};
  const beforeNodes = list(b.nodes);
  const afterNodes = after ? list(after.nodes) : [];
  const inBefore = new Set(beforeNodes);
  const inAfter = new Set(afterNodes);
  const removed = beforeNodes.filter((r) => !inAfter.has(r));
  const nodeList = [...afterNodes, ...removed];
  const nodes = Object.fromEntries(nodeList.map((r) => [r, memberChange(r, inBefore.has(r), inAfter.has(r), elementChanges)]));

  // Edges by identity (from|to|label), each before edge matched at most once: first to an after edge with the same
  // technology, then the rest in order, so a repeated key never pairs an unchanged edge with its sibling.
  const tech = (e) => e?.technology ?? null;
  const pool = new Map();
  for (const e of list(b.edges)) {
    const k = edgeKey(e);
    if (!pool.has(k)) pool.set(k, []);
    pool.get(k).push(e);
  }
  const afterEdges = after ? list(after.edges) : [];
  const take = (e, same) => {
    const rest = pool.get(edgeKey(e));
    const at = rest ? rest.findIndex((x) => !same || tech(x) === tech(e)) : -1;
    return at < 0 ? undefined : rest.splice(at, 1)[0];
  };
  const exact = afterEdges.map((e) => take(e, true));
  const edgeList = [...afterEdges];
  /** @type {(string | null)[]} */
  const edges = afterEdges.map((e, i) => (exact[i] ? null : take(e, false) ? 'changed' : 'added'));
  for (const rest of pool.values()) for (const e of rest) { edgeList.push(e); edges.push('removed'); }

  // A removed node goes back into its before group when after still has that group.
  const groupOf = new Map();
  const walkBefore = (gs) => list(gs).forEach((g) => { list(g?.members).forEach((m) => groupOf.set(m, g.id)); walkBefore(g?.groups); });
  walkBefore(b.groups);
  const groups = structuredClone(after ? list(after.groups) : []);
  const byId = new Map();
  const walkAfter = (gs) => gs.forEach((g) => { if (g && typeof g === 'object') { byId.set(g.id, g); walkAfter(list(g.groups)); } });
  walkAfter(groups);
  for (const r of removed) {
    const g = byId.get(groupOf.get(r));
    if (g) g.members = [...list(g.members), r];
  }

  const doc = { ...a, nodes: nodeList, edges: edgeList, ...(groups.length || a.groups ? { groups } : {}) };
  return { doc, nodes, edges };
}

/**
 * `before` and `after` merged by a longest common subsequence on `keyOf`: a matched item is after's, marked `changed` when
 * `changed(x, y)` says so, else null; a before-only item stays at its before place (`removed`, placed before the added ones of
 * the same gap). Returns `{list, marks, afterIndex, mergedOf}`: `afterIndex` maps each merged item to its index in after (null for
 * a removed one), `mergedOf` each after index to its merged index.
 */
export function mergeOrdered(before, after, keyOf, changed) {
  const pairs = lcs(before.map(keyOf), after.map(keyOf));
  const merged = [];
  const marks = [];
  const afterIndex = [];
  const mergedOf = new Map();
  let i = 0;
  let j = 0;
  const flush = (untilI, untilJ) => {
    for (; i < untilI; i++) { merged.push(before[i]); marks.push('removed'); afterIndex.push(null); }
    for (; j < untilJ; j++) { mergedOf.set(j, merged.length); merged.push(after[j]); marks.push('added'); afterIndex.push(j); }
  };
  for (const [pi, pj] of pairs) {
    flush(pi, pj);
    mergedOf.set(pj, merged.length);
    merged.push(after[pj]);
    marks.push(changed(before[pi], after[pj]) ? 'changed' : null);
    afterIndex.push(pj);
    i = pi + 1;
    j = pj + 1;
  }
  flush(before.length, after.length);
  return { list: merged, marks, afterIndex, mergedOf };
}

/** `fragments` (after's) with their indexes moved onto the merged list `mergedOf` maps to, so a fragment encloses the removed items inside it. */
export function remapFragments(fragments, mergedOf) {
  const at = (k) => mergedOf.get(k) ?? k;
  return list(fragments).map((f) => ({
    ...f, first: at(f.first), last: at(f.last),
    ...(Array.isArray(f.else) ? { else: f.else.map((e) => ({ ...e, at: at(e.at) })) } : {}),
  }));
}

/**
 * The diff of flow `before` → `after` (either null). Returns `{doc, steps: (change|null)[], afterIndex: (number|null)[],
 * participants: {ref: change|null}}`. Steps merge by a longest common subsequence on `from|to|label` (`mergeOrdered`): a matched step
 * whose kind, note or anchor differs is `changed`, a before-only step stays at its before place. `afterIndex` maps each merged step
 * to its index in after (null for a removed one). Participants are after's with the removed ones at their before place.
 * `doc.fragments` are after's, remapped onto the merged steps, so a fragment encloses the removed steps inside it.
 */
export function diffFlow(before, after, elementChanges = {}) {
  const b = before ?? {};
  const a = after ?? before ?? {};
  const changed = (x, y) => (x.kind ?? null) !== (y.kind ?? null) || (x.note ?? null) !== (y.note ?? null) || anchorOf(x.anchor) !== anchorOf(y.anchor);
  const m = mergeOrdered(list(b.steps), after ? list(after.steps) : [], stepKey, changed);

  const beforeParts = list(b.participants);
  const afterParts = after ? list(after.participants) : [];
  const inBefore = new Set(beforeParts);
  const inAfter = new Set(afterParts);
  const partList = mergeKeepingPlace(beforeParts, afterParts);
  const participants = Object.fromEntries(partList.map((r) => [r, memberChange(r, inBefore.has(r), inAfter.has(r), elementChanges)]));

  const fragments = remapFragments(after ? after.fragments : [], m.mergedOf);
  const doc = { ...a, participants: partList, steps: m.list, ...(fragments.length || a.fragments ? { fragments } : {}) };
  return { doc, steps: m.marks, afterIndex: m.afterIndex, participants };
}

/** A sequence message's identity across a transition: `from|to|label`, as a flow step's. */
export const messageKey = stepKey;

/** The message of sequence view `before` (null: none) each message of `after` pairs with (after index → before message), as `diffSequence` pairs them. */
export function pairSequence(before, after) {
  const was = list(before?.messages);
  return new Map(lcs(was.map(messageKey), list(after?.messages).map(messageKey)).map(([i, j]) => [j, was[i]]));
}

const typeRefOf = (t) => (t && typeof t === 'object' ? JSON.stringify([t.view ?? null, t.type ?? null]) : null);

/**
 * The diff of sequence view `before` → `after` (either null). Returns `{doc, participants: {id: change|null}, messages: (change|null)[],
 * afterIndex: (number|null)[]}`. Messages merge by a longest common subsequence on `from|to|label` (`mergeOrdered`): a matched message
 * whose kind, call, note or anchor differs is `changed`. Participants pair by `id`: one is `changed` when its name, element or type
 * differs, or when the transition changes its element (`elementChanges`); a removed one stays at its before place. `doc.fragments`
 * are after's, remapped onto the merged messages.
 */
export function diffSequence(before, after, elementChanges = {}) {
  const b = before ?? {};
  const a = after ?? before ?? {};
  const changed = (x, y) => (x.kind ?? null) !== (y.kind ?? null) || (x.call ?? null) !== (y.call ?? null) || (x.note ?? null) !== (y.note ?? null) || anchorOf(x.anchor) !== anchorOf(y.anchor);
  const m = mergeOrdered(list(b.messages), after ? list(after.messages) : [], messageKey, changed);

  const idOf = (p) => p?.id;
  const beforeParts = new Map(list(b.participants).map((p) => [idOf(p), p]));
  const afterParts = new Map((after ? list(after.participants) : []).map((p) => [idOf(p), p]));
  const ids = mergeKeepingPlace([...beforeParts.keys()], [...afterParts.keys()]);
  const partList = ids.map((id) => afterParts.get(id) ?? beforeParts.get(id));
  const participants = Object.fromEntries(ids.map((id) => {
    const x = beforeParts.get(id);
    const y = afterParts.get(id);
    if (!x) return [id, 'added'];
    if (!y) return [id, 'removed'];
    const own = (x.name ?? null) !== (y.name ?? null) || (x.element ?? null) !== (y.element ?? null) || typeRefOf(x.type) !== typeRefOf(y.type);
    return [id, own || (typeof y.element === 'string' && elementChanges?.[y.element] === 'changed') ? 'changed' : null];
  }));

  const fragments = remapFragments(after ? after.fragments : [], m.mergedOf);
  const doc = { ...a, participants: partList, messages: m.list, ...(fragments.length || a.fragments ? { fragments } : {}) };
  return { doc, participants, messages: m.marks, afterIndex: m.afterIndex };
}

const memberSig = (m) => normalizeSignature(m?.signature);
const memberChanged = (x, y) => (x.kind ?? null) !== (y.kind ?? null) || (x.visibility ?? null) !== (y.visibility ?? null) || memberSig(x) !== memberSig(y) || anchorOf(x.anchor) !== anchorOf(y.anchor);
const relationKey = (r) => `${r?.from}|${r?.to}|${r?.kind}`;

/**
 * The pairing of a class view's after items with their base versions (either view may be null): diffClass's marks and a transition's
 * `planned` (classCheck.js) both read it. `types[id]` is the before type or null; `members[id][i]` the before member of after member `i`
 * (all null for a type the base lacks); `relations[k]` the before relation of after relation `k`; `removedRelations` the unpaired before
 * relations. Types pair by `id`, members by name within the type (an equal normalised signature first, then the rest in order), relations
 * by `from|to|kind`.
 * @param {any} before
 * @param {any} after
 */
export function pairClass(before, after) {
  const beforeTypes = new Map(list(before?.types).map((t) => [t?.id, t]));
  const types = {};
  const members = {};
  for (const t of after ? list(after.types) : []) {
    const old = beforeTypes.get(t.id);
    types[t.id] = old ?? null;
    const now = list(t.members);
    if (!old) { members[t.id] = now.map(() => null); continue; }
    const pool = new Map();
    for (const m of list(old.members)) pool.set(m.name, [...(pool.get(m.name) ?? []), m]);
    const take = (m, same) => {
      const rest = pool.get(m.name);
      const at = rest ? rest.findIndex((o) => !same || memberSig(o) === memberSig(m)) : -1;
      return at < 0 ? undefined : rest.splice(at, 1)[0];
    };
    const exact = now.map((m) => take(m, true));
    members[t.id] = now.map((m, i) => exact[i] ?? take(m, false) ?? null);
  }
  const pool = new Map();
  for (const r of list(before?.relations)) pool.set(relationKey(r), [...(pool.get(relationKey(r)) ?? []), r]);
  const relations = (after ? list(after.relations) : []).map((r) => pool.get(relationKey(r))?.shift() ?? null);
  const removedRelations = [];
  for (const rest of pool.values()) removedRelations.push(...rest);
  return { types, members, relations, removedRelations };
}

/**
 * The diff of class view `before` → `after` (either null). Returns `{doc, types: {id: change|null}, members: {typeId: (change|null)[]},
 * relations: (change|null)[]}`: `doc` is after's document with the removed types appended, each type's removed members at their
 * before place and the removed relations after after's; `members` and `relations` follow the doc. The pairing is `pairClass`.
 * A type is `changed` when its name, kind, description or anchor differs, or any of its members is marked; the members of an added
 * or removed type are unmarked (the type carries the change).
 */
export function diffClass(before, after) {
  const b = before ?? {};
  const a = after ?? before ?? {};
  const pairing = pairClass(before, after);
  const beforeTypes = new Map(list(b.types).map((t) => [t?.id, t]));
  const afterTypes = after ? list(after.types) : [];
  const typeList = [];
  const types = {};
  const members = {};
  const mergeMembers = (x, y) => {
    const was = list(x?.members);
    const now = list(y.members);
    const paired = pairing.members[y.id];
    const pairedBefore = new Map();
    const marks = new Map();
    now.forEach((m, i) => {
      const o = paired[i];
      if (o) { pairedBefore.set(o, m); marks.set(m, memberChanged(o, m) ? 'changed' : null); } else marks.set(m, 'added');
    });
    const merged = mergeKeepingPlace(was.map((m) => pairedBefore.get(m) ?? m), now);
    return { merged, marks: merged.map((m) => (marks.has(m) ? marks.get(m) : 'removed')) };
  };
  for (const t of afterTypes) {
    const old = pairing.types[t.id];
    if (!old) { typeList.push(t); types[t.id] = 'added'; members[t.id] = list(t.members).map(() => null); continue; }
    const { merged, marks } = mergeMembers(old, t);
    typeList.push({ ...t, members: merged });
    members[t.id] = marks;
    const own = (old.name ?? null) !== (t.name ?? null) || (old.kind ?? null) !== (t.kind ?? null) || (old.description ?? null) !== (t.description ?? null) || anchorOf(old.anchor) !== anchorOf(t.anchor);
    types[t.id] = own || marks.some(Boolean) ? 'changed' : null;
  }
  const inAfter = new Set(afterTypes.map((t) => t.id));
  for (const [id, t] of beforeTypes) {
    if (inAfter.has(id)) continue;
    typeList.push(t);
    types[id] = 'removed';
    members[id] = list(t.members).map(() => null);
  }

  const afterRelations = after ? list(after.relations) : [];
  const relationList = [...afterRelations];
  /** @type {(string | null)[]} */
  const relations = afterRelations.map((r, k) => {
    const o = pairing.relations[k];
    if (!o) return 'added';
    return (o.label ?? null) !== (r.label ?? null) || anchorOf(o.anchor) !== anchorOf(r.anchor) ? 'changed' : null;
  });
  for (const r of pairing.removedRelations) { relationList.push(r); relations.push('removed'); }

  return { doc: { ...a, types: typeList, relations: relationList }, types, members, relations };
}
