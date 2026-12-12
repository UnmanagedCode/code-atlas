// What a transition does to one schema view, as the viewer draws it (docs/schema.md → View diff): the union of the
// before and after documents, with a change per node, edge, step and participant. Pure, and imported by the viewer
// through `@shared`, so the backend and the viewer share one diff.
import { CHANGE_KINDS } from './schema.js';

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
 * The diff of flow `before` → `after` (either null). Returns `{doc, steps: (change|null)[], afterIndex: (number|null)[],
 * participants: {ref: change|null}}`. Steps merge by a longest common subsequence on `from|to|label`: a matched step
 * whose kind, note or anchor differs is `changed`, a before-only step stays at its before place (`removed`, placed before
 * the added ones of the same gap). `afterIndex` maps each merged step to its index in after (null for a removed one).
 * Participants are after's with the removed ones at their before place. `doc.fragments` are after's, remapped onto the
 * merged steps, so a fragment encloses the removed steps inside it.
 */
export function diffFlow(before, after, elementChanges = {}) {
  const b = before ?? {};
  const a = after ?? before ?? {};
  const bs = list(b.steps);
  const as = after ? list(after.steps) : [];
  const pairs = lcs(bs.map(stepKey), as.map(stepKey));

  const stepList = [];
  const steps = [];
  const afterIndex = [];
  const mergedOf = new Map(); // after index → merged index
  let i = 0;
  let j = 0;
  const flush = (untilI, untilJ) => {
    for (; i < untilI; i++) { stepList.push(bs[i]); steps.push('removed'); afterIndex.push(null); }
    for (; j < untilJ; j++) { mergedOf.set(j, stepList.length); stepList.push(as[j]); steps.push('added'); afterIndex.push(j); }
  };
  for (const [pi, pj] of pairs) {
    flush(pi, pj);
    const x = bs[pi];
    const y = as[pj];
    const changed = (x.kind ?? null) !== (y.kind ?? null) || (x.note ?? null) !== (y.note ?? null) || anchorOf(x.anchor) !== anchorOf(y.anchor);
    mergedOf.set(pj, stepList.length);
    stepList.push(y);
    steps.push(changed ? 'changed' : null);
    afterIndex.push(pj);
    i = pi + 1;
    j = pj + 1;
  }
  flush(bs.length, as.length);

  const beforeParts = list(b.participants);
  const afterParts = after ? list(after.participants) : [];
  const inBefore = new Set(beforeParts);
  const inAfter = new Set(afterParts);
  const partList = mergeKeepingPlace(beforeParts, afterParts);
  const participants = Object.fromEntries(partList.map((r) => [r, memberChange(r, inBefore.has(r), inAfter.has(r), elementChanges)]));

  const at = (k) => mergedOf.get(k) ?? k;
  const fragments = (after ? list(after.fragments) : []).map((f) => ({
    ...f, first: at(f.first), last: at(f.last),
    ...(Array.isArray(f.else) ? { else: f.else.map((e) => ({ ...e, at: at(e.at) })) } : {}),
  }));

  const doc = { ...a, participants: partList, steps: stepList, ...(fragments.length || a.fragments ? { fragments } : {}) };
  return { doc, steps, afterIndex, participants };
}
