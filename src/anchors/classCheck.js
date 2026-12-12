// Conformance of a class view against code facts (docs/class-views.md → Items and statuses). Pure: the caller supplies the
// resolved locations, the facts of each file and its source lines, so the rules here are testable on canned facts.
import { formatAnchor } from '../model/anchorString.js';
import { compareSignature } from '../model/signature.js';

/**
 * @typedef {{state: string, planned?: boolean, reason?: string}} ClassLocation
 * @typedef {{owner: any, ref: string, evidencePath?: string, label?: string, status: string, reason: string | null, line: number | null, endLine: number | null, approximate: boolean, source: string | undefined, path: string}} ItemResult
 * @typedef {{locationOf: (a: any) => ClassLocation | null, factsOf: (a: any) => any | null, linesOf: (a: any, from: number, to: number) => string[], sourceOf: (a: any) => string | undefined, keyOf: (a: any) => string | null, base?: {members: Map<string, any[]>, relations: Set<string>} | null}} ClassDeps
 */

const FIELDISH = new Set(['field', 'property', 'constant', 'event']);
const ID_CHARS = '\\p{L}\\p{N}_$';
const lastSegment = (s) => String(s).split(/\.|::/).pop();
const quoteList = (xs) => xs.map((x) => `"${x}"`).join(', ');

/** The name a relation to type `t` is looked for under in the code: its anchor symbol's last segment, else its name without type arguments. */
export function relationTarget(t) {
  if (typeof t?.anchor?.symbol === 'string') return lastSegment(t.anchor.symbol);
  return lastSegment(String(t?.name ?? '').replace(/<[^<>]*(?:<[^<>]*>[^<>]*)*>/g, '').replace(/\[[^\]]*\]/g, '').trim());
}

/** Whether `text` mentions `name` as a whole identifier token. */
export function mentions(text, name) {
  if (typeof text !== 'string' || !name) return false;
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![${ID_CHARS}])${esc}(?![${ID_CHARS}])`, 'u').test(text);
}

/**
 * The base item index of a transition: for each member (keyed by its explicit anchor's key, else `<type anchor key>\0<name>`)
 * its base versions, and the keys `<from anchor key>\0<kind>\0<target>` of the base relations.
 * @param {any[]} views class-view documents of the base picture
 * @param {(a: any) => string | null} keyOf
 */
export function baseItemIndex(views, keyOf) {
  const members = new Map();
  const relations = new Set();
  for (const v of views) {
    const types = new Map((Array.isArray(v?.types) ? v.types : []).map((t) => [t?.id, t]));
    for (const t of types.values()) {
      for (const m of Array.isArray(t?.members) ? t.members : []) {
        const key = memberKey(t, m, keyOf);
        if (key) (members.get(key) ?? members.set(key, []).get(key)).push(m);
      }
    }
    for (const r of Array.isArray(v?.relations) ? v.relations : []) {
      const from = types.get(r?.from);
      const to = types.get(r?.to);
      const fk = from?.anchor && keyOf(from.anchor);
      if (fk && to) relations.add(`${fk}\u0000${r.kind}\u0000${relationTarget(to)}`);
    }
  }
  return { members, relations };
}

function memberKey(t, m, keyOf) {
  if (m?.anchor?.symbol) return keyOf(m.anchor);
  const tk = t?.anchor ? keyOf(t.anchor) : null;
  return tk && typeof m?.name === 'string' ? `${tk}\u0000${m.name}` : null;
}

/**
 * The items of class view `view` and what the code says of each: one per type with an anchor that resolves, one per member of it,
 * one per relation from it. A type with no anchor is external context and has none; a type whose anchor reads missing, ambiguous,
 * unsupported or unreachable has none (the anchor already says so). Facts that are approximate (the text fallback) check existence only.
 * @param {any} view
 * @param {ClassDeps} deps
 * @returns {ItemResult[]}
 */
export function checkClassView(view, deps) {
  const { locationOf, factsOf, linesOf, sourceOf, keyOf, base = null } = deps;
  const out = [];
  const types = Array.isArray(view.types) ? view.types : [];
  const byId = new Map(types.map((t) => [t.id, t]));
  const add = (owner, anchor, symbol, status, reason, extra = {}) => {
    out.push({
      owner, ref: formatAnchor({ project: anchor.project, path: anchor.path, symbol }), status, reason: reason ?? null,
      // The path and source are those of the file the line comes from (`extra.evidence`: a member's own anchor, a Go method's file), else the anchor's.
      line: extra.line ?? null, endLine: extra.endLine ?? null, approximate: extra.approximate === true, source: sourceOf(extra.evidence ?? anchor), path: (extra.evidence ?? anchor).path,
      // Set only when the cited lines are in another file than the ref's.
      // A file is identified by its source and path: the same path in another checkout is another file.
      ...(extra.evidence && (extra.evidence.path !== anchor.path || sourceOf(extra.evidence) !== sourceOf(anchor)) ? { evidencePath: sourceOf(extra.evidence) !== sourceOf(anchor) ? formatAnchor({ project: extra.evidence.project, path: extra.evidence.path }) : extra.evidence.path } : {}),
      ...(extra.label ? { label: extra.label } : {}),
    });
  };
  const plan = new Map(); // type id → {mode, ...}

  for (const t of types) {
    if (!t.anchor) continue;
    const owner = { view: view.id, type: t.id };
    const loc = locationOf(t.anchor);
    if (!loc) continue;
    const members = Array.isArray(t.members) ? t.members : [];
    const memberOwner = (j) => ({ view: view.id, type: t.id, member: j });
    const memberRef = (m) => (m.anchor?.symbol ? [m.anchor, m.anchor.symbol] : [t.anchor, `${t.anchor.symbol ?? ''}.${m.name}`.replace(/^\./, '')]);
    if (loc.planned) {
      const why = `type ${t.name} is not built yet`;
      add(owner, t.anchor, t.anchor.symbol, 'planned', why);
      members.forEach((m, j) => add(memberOwner(j), memberRef(m)[0], memberRef(m)[1], 'planned', why));
      plan.set(t.id, { mode: 'planned', why });
      continue;
    }
    if (loc.state !== 'resolved') continue;
    if (!t.anchor.symbol) {
      add(owner, t.anchor, undefined, 'unsupported', 'a type is checked through its symbol: anchor it at the type');
      continue;
    }
    const facts = factsOf(t.anchor);
    if (!facts) continue;
    if (facts.unsupported || facts.unreachable) {
      const status = facts.unreachable ? 'unreachable' : 'unsupported';
      const why = facts.unreachable ?? facts.unsupported;
      add(owner, t.anchor, t.anchor.symbol, status, why);
      members.forEach((m, j) => add(memberOwner(j), memberRef(m)[0], memberRef(m)[1], status, why));
      plan.set(t.id, { mode: 'status', status, why });
      continue;
    }
    const approximate = facts.approximate === true;
    const found = facts.types.find((x) => x.symbol === t.anchor.symbol);
    if (found) {
      const differs = !approximate && found.kind && t.kind && found.kind !== t.kind;
      add(owner, t.anchor, t.anchor.symbol, differs ? 'differs' : 'ok', differs ? `kind differs: view ${t.kind}, code ${found.kind}` : null, { line: found.line, endLine: found.endLine, approximate, evidence: t.anchor });
    } else {
      const decl = facts.declarations.find((d) => d.symbol === t.anchor.symbol);
      if (decl) add(owner, t.anchor, t.anchor.symbol, 'differs', `${t.anchor.symbol} is a ${decl.kind ?? 'declaration'}, not a type`, { line: decl.line, endLine: decl.endLine, approximate, evidence: t.anchor });
      else add(owner, t.anchor, t.anchor.symbol, 'unsupported', `the code facts have no type ${t.anchor.symbol}`, { approximate });
    }

    // The TypeFacts of this type: its anchor's file, and the files of its members' own anchors (Go methods, C# partials, Rust impls).
    const tfs = [];
    const seenFiles = new Set();
    const addFile = (a) => {
      const f = factsOf(a);
      const k = keyOf({ project: a.project, path: a.path });
      if (!f || f.unsupported || f.unreachable || seenFiles.has(k)) return;
      seenFiles.add(k);
      for (const tf of f.types) if (tf.symbol === t.anchor.symbol) tfs.push({ tf, anchor: a, approximate: f.approximate === true });
    };
    addFile(t.anchor);
    for (const m of members) if (m.anchor?.symbol) addFile(m.anchor);
    plan.set(t.id, { mode: 'check', tfs, approximate, line: found?.line, endLine: found?.endLine });

    members.forEach((m, j) => {
      const [anchor, symbol] = memberRef(m);
      const evalOne = (version) => evalMember(version, t, tfs, factsOf, approximate);
      let r;
      if (m.anchor?.symbol) {
        const f = factsOf(m.anchor);
        if (f && (f.unsupported || f.unreachable)) {
          add(memberOwner(j), anchor, symbol, f.unreachable ? 'unreachable' : 'unsupported', f.unreachable ?? f.unsupported);
          return;
        }
      }
      r = evalOne(m);
      if (base && (r.status === 'missing' || r.status === 'differs')) {
        const key = memberKey(t, m, keyOf);
        const versions = key ? base.members.get(key) : null;
        if (key && !versions) r = { status: 'planned', reason: 'not built yet' };
        else if (key && versions.some((v) => evalOne(v).status === 'ok')) r = { status: 'planned', reason: 'still as before: to change' };
      }
      add(memberOwner(j), anchor, symbol, r.status, r.reason, { line: r.candidate?.line, endLine: r.candidate?.endLine, approximate: r.approximate ?? approximate, evidence: r.evidence });
    });
  }

  (Array.isArray(view.relations) ? view.relations : []).forEach((rel, k) => {
    const from = byId.get(rel.from);
    const to = byId.get(rel.to);
    const p = from && plan.get(from.id);
    if (!from || !to || !p) return;
    const owner = { view: view.id, relation: k };
    const label = `${from.name} — ${rel.kind} ${to.name}`;
    if (p.mode === 'planned') { add(owner, from.anchor, from.anchor.symbol, 'planned', p.why, { label }); return; }
    if (p.mode === 'status') { add(owner, from.anchor, from.anchor.symbol, p.status, p.why, { label }); return; }
    if (p.approximate) { add(owner, from.anchor, from.anchor.symbol, 'unsupported', 'relations are not checked in a file read by text match', { approximate: true, label }); return; }
    const target = relationTarget(to);
    let r = evalRelation(rel.kind, target, p.tfs, linesOf);
    if (base && (r.status === 'missing' || r.status === 'differs')) {
      const fk = keyOf(from.anchor);
      if (fk && !base.relations.has(`${fk}\u0000${rel.kind}\u0000${target}`)) r = { status: 'planned', reason: 'not built yet' };
    }
    add(owner, from.anchor, from.anchor.symbol, r.status, r.reason, r.line != null ? { line: r.line, endLine: r.endLine, approximate: false, evidence: r.evidence, label } : { line: p.line, endLine: p.endLine, approximate: false, evidence: from.anchor, label });
  });
  return out;
}

/** One member against the code: `{status, reason, candidate?, approximate?}`. */
function evalMember(m, t, tfs, factsOf, typeApproximate) {
  let candidates;
  let evidence;
  let approximate = typeApproximate;
  if (m.anchor?.symbol) {
    const f = factsOf(m.anchor);
    approximate = f?.approximate === true;
    candidates = f ? [...f.types.flatMap((x) => x.members ?? []), ...f.declarations].filter((c) => c.symbol === m.anchor.symbol) : [];
    evidence = m.anchor;
  } else {
    // An unanchored member is looked up in the type anchor's own file only (a member in another file carries its own anchor).
    evidence = t.anchor;
    candidates = tfs.filter(({ anchor }) => anchor === t.anchor).flatMap(({ tf }) => (tf.members ?? []).filter((c) => c.name === m.name));
  }
  if (!candidates.length) return { status: 'missing', reason: `no member ${m.name} in the code of ${t.name}`, approximate, evidence };
  if (approximate) return { status: 'ok', reason: null, candidate: candidates[0], approximate, evidence };
  let kept = candidates;
  if (typeof m.signature === 'string') {
    // Each candidate meets the view's signature: a full match first, then one only compatible (cut before the name), then one without a signature.
    const met = candidates.map((c) => ({ c, how: c.signature === null ? 'none' : compareSignature(m.signature, c.signature, m.name) }));
    const rank = { match: 0, prefix: 1, none: 2 };
    kept = met.filter((x) => x.how in rank).sort((a, b) => rank[a.how] - rank[b.how]).map((x) => x.c);
    if (!kept.length) {
      if (met.some((x) => x.how === 'unknown')) return { status: 'unsupported', reason: `the code's signature is cut before the name: ${quoteList(candidates.map((c) => c.signature))} cannot be compared with the view's`, candidate: candidates[0], approximate, evidence };
      return { status: 'differs', reason: `signature differs: view "${m.signature}", code ${quoteList(candidates.map((c) => c.signature))}`, candidate: candidates[0], approximate, evidence };
    }
  }
  const c = kept[0];
  if (m.kind && c.kind && m.kind !== c.kind) return { status: 'differs', reason: `kind differs: view ${m.kind}, code ${c.kind}`, candidate: c, approximate, evidence };
  if (m.visibility && c.visibility && m.visibility !== c.visibility) return { status: 'differs', reason: `visibility differs: view ${m.visibility}, code ${c.visibility}`, candidate: c, approximate, evidence };
  return { status: 'ok', reason: null, candidate: c, approximate, evidence };
}

const INHERITS = ['extends', 'embeds', 'mixes-in', null];
const IMPLEMENTS = ['implements', 'mixes-in', null];

/** One relation `kind` to the type named `target`, against the TypeFacts `tfs` (`{tf, anchor}`): `{status, reason, line?, endLine?, evidence?}`; `evidence` is the anchor of the file the line is in.
 * @returns {{status: string, reason: string, line?: any, endLine?: any, evidence?: any}} */
function evalRelation(kind, target, tfs, linesOf) {
  if (!tfs.length) return { status: 'unsupported', reason: 'the code facts have no such type' };
  const supers = tfs.flatMap(({ tf, anchor }) => (tf.supertypes ?? []).map((s) => ({ ...s, anchor })));
  const named = supers.filter((s) => s.name === target || lastSegment(s.name) === target);
  const at = (x) => ({ line: x.line, endLine: x.endLine ?? x.line, evidence: x.anchor });
  if (kind === 'inherits' || kind === 'implements') {
    const ok = kind === 'inherits' ? INHERITS : IMPLEMENTS;
    const hit = named.find((s) => ok.includes(s.relation));
    if (hit) return { status: 'ok', reason: null, ...at(hit) };
    if (named.length) return { status: 'differs', reason: `${target} is a supertype by ${named.map((s) => s.relation).join(', ')}, not ${kind}`, ...at(named[0]) };
    if (tfs.every(({ tf }) => tf.supertypes === null)) return { status: 'unsupported', reason: 'supertypes are not known for this language' };
    return { status: 'missing', reason: `no supertype ${target} in the code` };
  }
  const allMembers = tfs.flatMap(({ tf, anchor }) => (tf.members ?? []).map((m) => ({ ...m, anchor })));
  if (tfs.every(({ tf }) => tf.members === null)) return { status: 'unsupported', reason: 'members are not known for this language' };
  if (kind === 'composes' || kind === 'aggregates') {
    const field = allMembers.find((m) => FIELDISH.has(m.kind) && mentions(m.signature, target));
    if (field) return { status: 'ok', reason: null, ...at(field) };
    const embeds = named.find((s) => s.relation === 'embeds');
    if (embeds) return { status: 'ok', reason: null, ...at(embeds) };
    return { status: 'missing', reason: `no field, property or embedding of ${target} in the code` };
  }
  // uses
  const sig = allMembers.find((m) => mentions(m.signature, target));
  if (sig) return { status: 'ok', reason: null, ...at(sig) };
  for (const m of allMembers) {
    const call = (m.calls ?? []).find((c) => mentions(c.callee, target) || mentions(c.receiver, target));
    if (call) return { status: 'ok', reason: null, ...at({ line: call.line, anchor: m.anchor }) };
  }
  for (const { tf, anchor } of tfs) {
    const ranges = [[tf.line, tf.endLine], ...(tf.members ?? []).map((m) => [m.line, m.endLine])].filter(([a, b]) => a && b);
    for (const [from, to] of ranges) {
      const lines = linesOf(anchor, from, to);
      const i = lines.findIndex((l) => mentions(l, target));
      if (i !== -1) return { status: 'ok', reason: null, ...at({ line: from + i, anchor }) };
    }
  }
  return { status: 'missing', reason: `${target} is not mentioned by the code of the type` };
}
