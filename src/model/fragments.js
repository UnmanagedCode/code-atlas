// A flow's fragments (docs/schema.md → Flow), and a sequence view's (docs/sequence-views.md): index ranges over its steps or
// messages. One analysis serves both the validator and the viewer's layout, so what is refused and what is drawn cannot drift apart.
import { LABEL_MAX, VIEW_ITEMS_MAX } from '../limits.js';
import { CANONICAL_KEYS, FRAGMENT_KINDS } from './schema.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isIndex = (v, n) => Number.isInteger(v) && v >= 0 && v < n;

/**
 * Analyses `list` against a flow of `n` steps (`unit` 'step') or a sequence view of `n` messages (`unit` 'message'): `unit` only words the messages. `problems` are `{code, path, message}` (`path` under the flow, from `$`);
 * `kept` are the indexes of the fragments that are well-formed and in no conflict, safe to draw. Never throws, whatever
 * `list` holds.
 */
export function analyzeFragments(list, n, unit = 'step') {
  const problems = [];
  const add = (code, path, message) => problems.push({ code, path, message });
  const kept = new Set();
  const labelOk = (o, path) => {
    if (o.label === undefined) { add('FIELD_REQUIRED', `${path}.label`, "'label' is required"); return false; }
    if (typeof o.label !== 'string' || o.label.trim() === '') { add('FIELD_INVALID', `${path}.label`, "'label' must be a non-empty string"); return false; }
    if (o.label.length > LABEL_MAX) { add('FIELD_INVALID', `${path}.label`, `'label' must be at most ${LABEL_MAX} characters`); return false; }
    return true;
  };
  (Array.isArray(list) ? list : []).forEach((f, i) => {
    const p = `$.fragments[${i}]`;
    if (!isObj(f)) { add('FIELD_INVALID', p, 'a fragment must be an object'); return; }
    let ok = true;
    for (const k of Object.keys(f)) if (!CANONICAL_KEYS.fragment.includes(k)) add('KEY_UNKNOWN', `${p}.${k}`, `unknown key '${k}'`);
    if (f.kind === undefined) { add('FIELD_REQUIRED', `${p}.kind`, "'kind' is required"); ok = false; }
    else if (!FRAGMENT_KINDS.includes(f.kind)) { add('FIELD_INVALID', `${p}.kind`, `'kind' must be one of ${FRAGMENT_KINDS.join(', ')}`); ok = false; }
    if (!labelOk(f, p)) ok = false;
    const rangeMsg = `'first' and 'last' must be ${unit} indexes (integers from 0 to ${n - 1}) with first ≤ last`;
    const rangeOk = isIndex(f.first, n) && isIndex(f.last, n) && f.first <= f.last;
    if (!rangeOk) {
      add('FIELD_INVALID', `${p}.${isIndex(f.first, n) ? 'last' : 'first'}`, rangeMsg);
      ok = false;
    }
    if (f.else !== undefined) {
      if (f.kind !== 'alt') { add('FIELD_INVALID', `${p}.else`, "'else' is only for an alt fragment"); ok = false; }
      else if (!Array.isArray(f.else)) { add('FIELD_INVALID', `${p}.else`, "'else' must be an array"); ok = false; }
      else {
        if (f.else.length > VIEW_ITEMS_MAX) add('COUNT_EXCEEDED', `${p}.else`, `'else' has ${f.else.length} entries; at most ${VIEW_ITEMS_MAX}`);
        let prev = rangeOk ? f.first : -1;
        f.else.forEach((e, j) => {
          const ep = `${p}.else[${j}]`;
          if (!isObj(e)) { add('FIELD_INVALID', ep, 'an else entry must be {at, label}'); ok = false; return; }
          for (const k of Object.keys(e)) if (!CANONICAL_KEYS.fragmentElse.includes(k)) add('KEY_UNKNOWN', `${ep}.${k}`, `unknown key '${k}'`);
          if (!labelOk(e, ep)) ok = false;
          if (!rangeOk) return;
          if (!Number.isInteger(e.at) || e.at <= prev || e.at > f.last) {
            add('FIELD_INVALID', `${ep}.at`, `an else 'at' must be a ${unit} index after 'first' and at most 'last', each after the one before`);
            ok = false;
          } else prev = e.at;
        });
      }
    }
    if (ok) kept.add(i);
  });

  // Well-formed ranges nest or lie apart; the later of two in conflict is the one dropped. Of two equal ranges, the earlier is the outer.
  const range = (i) => `${unit}s ${list[i].first}–${list[i].last}`;
  const contains = (o, i) => list[o].first <= list[i].first && list[i].last <= list[o].last && (list[o].first !== list[i].first || list[o].last !== list[i].last || o < i);
  const order = [...kept].sort((a, b) => a - b);
  for (let b = 1; b < order.length; b++) {
    for (let a = 0; a < b; a++) {
      const [i, j] = [order[a], order[b]];
      if (!kept.has(i) || !kept.has(j)) continue;
      if (list[i].last < list[j].first || list[j].last < list[i].first) continue;
      const [outer, inner] = contains(i, j) ? [i, j] : contains(j, i) ? [j, i] : [null, null];
      if (outer === null) {
        add('FRAGMENT_OVERLAP', `$.fragments[${j}]`, `fragments[${j}] (${range(j)}) partly overlaps fragments[${i}] (${range(i)}); fragments nest or are apart`);
        kept.delete(j);
        break;
      }
      const cut = (list[outer].else ?? []).find((e) => e.at > list[inner].first && e.at <= list[inner].last);
      if (cut) {
        add('FRAGMENT_OVERLAP', `$.fragments[${inner}]`, `fragments[${inner}] (${range(inner)}) crosses the else at ${unit} ${cut.at} of fragments[${outer}]`);
        kept.delete(inner);
        if (inner === j) break;
      }
    }
  }
  return { problems, kept: [...kept].sort((a, b) => a - b) };
}
