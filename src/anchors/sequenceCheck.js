// Conformance of a sequence view against code facts (docs/sequence-views.md → Items and statuses): per message, whether the
// calling method still makes the call, by name. Pure: the caller supplies the resolved locations and the facts of each file.
import { formatAnchor } from '../model/anchorString.js';

/**
 * @typedef {import('./classCheck.js').ClassLocation} SequenceLocation
 * @typedef {import('./classCheck.js').ItemResult} ItemResult
 * @typedef {{locationOf: (a: any) => SequenceLocation | null, factsOf: (a: any) => any | null, sourceOf: (a: any) => string | undefined, keyOf: (a: any) => string | null, baseCalls?: Set<string> | null}} SequenceDeps
 * `baseCalls` is set only in a transition's after picture: the message keys of the same view's base version (`messageKeys`), empty
 * when the base lacks the view.
 */

const FIELDISH = new Set(['field', 'property', 'constant', 'event']);
/** How many distinct callee names a `differs` reason lists. */
const CALLS_LISTED = 8;

/** The names a callee as written answers to: itself (whitespace collapsed, a leading `\` dropped) and its last segment (split on `.`, `::`, `->` and `\`). */
export function calleeNames(callee) {
  const whole = String(callee ?? '').replace(/\s+/g, '').replace(/^\\/, '');
  const last = whole.split(/\.|::|->|\\/).pop() ?? '';
  return whole === last ? [whole] : [whole, last];
}

/** Whether call fact `callFact` calls `call`: by its callee as written or by the callee's last segment. The receiver is ignored; a `new X(…)` is a call to `X`. */
export const callMatches = (callFact, call) => calleeNames(callFact?.callee).includes(call);

/** A message's identity for the transition rule: its caller anchor's key and its call; null when either is missing. */
function messageKeyOf(m, keyOf) {
  if (!m || typeof m !== 'object' || typeof m.call !== 'string' || !m.anchor || typeof m.anchor !== 'object') return null;
  const k = keyOf(m.anchor);
  return k ? `${k}\u0000${m.call}` : null;
}

/**
 * The keys (`<caller anchor key>\0<call>`) of the checkable messages of sequence view `view`, or an empty set for none: what a
 * transition judges the same view's messages against. A label or endpoint edit keeps a message's key; a caller or call change does not.
 */
export function messageKeys(view, keyOf) {
  const keys = new Set();
  for (const m of Array.isArray(view?.messages) ? view.messages : []) {
    if (m?.kind === 'return') continue;
    const k = messageKeyOf(m, keyOf);
    if (k) keys.add(k);
  }
  return keys;
}

/**
 * The items of sequence view `view` and what the code says of each: one per message with a `call` and a caller `anchor` (never a
 * return). A message whose caller anchor reads missing, ambiguous, unsupported or unreachable has none (the anchor already says so).
 * The calls searched are the caller definition's own and those of every local function or closure of the same file nested in its
 * line range; a type code facts reports inside the caller, and everything inside that type, is not the caller's. Known limit: a
 * member of a type facts cannot name (a Java anonymous class body, a JS/TS anonymous class expression, an object-literal method)
 * counts for the nearest named definition around it.
 * @param {any} view
 * @param {SequenceDeps} deps
 * @returns {ItemResult[]}
 */
export function checkSequenceView(view, deps) {
  const { locationOf, factsOf, sourceOf, keyOf, baseCalls = null } = deps;
  const parts = new Map((Array.isArray(view.participants) ? view.participants : []).map((p) => [p?.id, p]));
  const nameOf = (id) => (typeof parts.get(id)?.name === 'string' ? parts.get(id).name : id);
  const out = [];
  (Array.isArray(view.messages) ? view.messages : []).forEach((m, i) => {
    if (!m || typeof m !== 'object' || m.kind === 'return' || typeof m.call !== 'string' || !m.anchor || typeof m.anchor !== 'object') return;
    const a = m.anchor;
    const add = (status, reason, extra = {}) => out.push({
      owner: { view: view.id, message: i }, ref: formatAnchor({ project: a.project, path: a.path, symbol: a.symbol }), status, reason,
      line: extra.line ?? null, endLine: extra.endLine ?? null, approximate: extra.approximate === true, source: sourceOf(a), path: a.path,
      label: `${nameOf(m.from)} → ${nameOf(m.to)}: ${m.call}`,
    });
    const loc = locationOf(a);
    if (!loc) return;
    if (loc.planned) { add('planned', `caller ${a.symbol ?? a.path} is not built yet`); return; }
    if (loc.state !== 'resolved') return;
    if (!a.symbol) { add('unsupported', 'a call is checked in its caller: anchor the calling method'); return; }
    const facts = factsOf(a);
    if (!facts) return;
    if (facts.unreachable) { add('unreachable', facts.unreachable); return; }
    if (facts.unsupported) { add('unsupported', facts.unsupported); return; }
    if (facts.approximate) { add('unsupported', 'calls are not known in a file read by text match', { approximate: true }); return; }

    const defs = [...facts.types.flatMap((t) => t.members ?? []), ...facts.declarations];
    const named = defs.filter((d) => d.symbol === a.symbol);
    if (!named.length || facts.types.some((t) => t.symbol === a.symbol)) { add('unsupported', `${a.symbol} is not a method or function: anchor the calling method`); return; }
    const callers = named.filter((d) => !FIELDISH.has(d.kind));
    if (!callers.length) { add('unsupported', 'calls are not collected in a field, property, constant or event'); return; }
    if (callers.every((d) => d.calls === null)) { add('unsupported', 'calls are not known for this language'); return; }
    // Calls inside a nested definition (a local function, a named closure) belong to it, not to the method around it. A type facts
    // report inside the caller (a local or nested class) is not run by it: its members and whatever sits inside it are left out. A
    // member of a type facts cannot name (an anonymous class, an object literal) has no type to exclude it, so it is searched.
    const inside = (d, c) => d.line >= c.line && d.endLine <= c.endLine;
    const nested = (c) => {
      const localTypes = facts.types.filter((t) => inside(t, c) && !(t.members ?? []).includes(c));
      return defs.filter((d) => !callers.includes(d) && inside(d, c) && !localTypes.some((t) => inside(d, t)));
    };
    const calls = callers.flatMap((c) => [...(c.calls ?? []), ...nested(c).flatMap((d) => d.calls ?? [])]);
    const hit = calls.find((c) => callMatches(c, m.call));
    if (hit) { add('ok', null, { line: hit.line, endLine: hit.line }); return; }
    const where = { line: callers[0].line, endLine: callers[0].endLine };
    // In a transition, a call the same view's base never claimed from this caller is not built yet; one it claimed has diverged.
    if (baseCalls && !baseCalls.has(messageKeyOf(m, keyOf))) { add('planned', 'not built yet', where); return; }
    const names = [...new Set(calls.map((c) => calleeNames(c.callee).pop()))];
    const listed = names.length ? `it calls ${names.slice(0, CALLS_LISTED).join(', ')}${names.length > CALLS_LISTED ? '…' : ''}` : 'it makes no call';
    add('differs', `${a.symbol} does not call ${m.call} (${listed})`, where);
  });
  return out;
}
