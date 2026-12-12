// A transition: a named change set on an atlas (docs/schema.md → Transition document). Pure: documents and models in,
// documents, models and problems out. The ops (src/transitionOps.js) read and write the one file it lives in.
import { createHash } from 'node:crypto';
import { DESCRIPTION_MAX, ELEMENTS_MAX, TITLE_MAX, VIEWS_MAX } from '../limits.js';
import { elementFile, fromFiles, serialize, sourceFile, transitionFile, viewFile } from '../store/files.js';
import { CANONICAL_KEYS, ITEM_HASH_RE, SOURCE_EXT, isId, isProjectName } from './schema.js';
import { carryElementStamps, carryViewStamps, unstampElement, unstampView } from './stamps.js';
import { problem } from './validate.js';

/** The two item kinds an entry names, and the transition key holding each. */
export const ITEM_KINDS = { element: 'elements', view: 'views' };

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => structuredClone(v);
const MAIN_SELECTOR = '@main';

/**
 * The fingerprint of an item (`{doc, source?, raw?}` as the model holds it), or null for an absent one: `v1:` + 16 hex of
 * sha256 over the canonical text of the **unstamped** document, `\0`, and the view's source. An unparsable file is
 * fingerprinted by its raw text. A re-stamp never changes it.
 */
export function itemHash(kind, item) {
  if (!item) return null;
  let text;
  if (isObj(item.doc)) {
    const d = clone(item.doc);
    if (kind === 'element') { unstampElement(d); text = serialize.element(d); } else { unstampView(d, item.source); text = serialize.view(d); }
  } else text = `\u0000raw\u0000${item.raw ?? ''}`;
  const source = kind === 'view' && typeof item.source === 'string' ? item.source : '';
  return `v1:${createHash('sha256').update(`${text}\u0000${source}`, 'utf8').digest('hex').slice(0, 16)}`;
}

/** Whether `entry` is one an after picture applies: a put of an object or a delete, with a well-formed base. */
function wellFormed(entry) {
  if (!isObj(entry)) return false;
  if (!(entry.base === null || (typeof entry.base === 'string' && ITEM_HASH_RE.test(entry.base)))) return false;
  if (entry.delete !== undefined) return entry.delete === true && entry.put === undefined && entry.base !== null;
  return isObj(entry.put);
}

/** Every entry of `doc` an after picture applies, as `[{kind, id, entry}]`: elements first, each map in key order. */
export function entriesOf(doc) {
  const out = [];
  if (!isObj(doc)) return out;
  for (const [kind, key] of Object.entries(ITEM_KINDS)) {
    if (!isObj(doc[key])) continue;
    for (const id of Object.keys(doc[key]).sort()) if (isId(id) && wellFormed(doc[key][id])) out.push({ kind, id, entry: doc[key][id] });
  }
  return out;
}

/**
 * The problems of a transition document stored as `transitions/<tid>.json`: its own keys and entries. The documents its
 * entries put are checked in the after picture (composeAfter), whose problems point back into this file.
 */
export function validateTransition(doc, { tid, scope }) {
  const file = transitionFile(tid);
  const out = [];
  const add = (code, path, message) => out.push(problem(code, file, path, message));
  if (!isObj(doc)) { add('FIELD_INVALID', '$', 'a transition must be a JSON object'); return out; }
  const allowed = scope === 'cross' ? CANONICAL_KEYS.transition : CANONICAL_KEYS.transition.filter((k) => k !== 'links');
  for (const k of Object.keys(doc)) if (!allowed.includes(k)) add('KEY_UNKNOWN', `$.${k}`, k === 'links' ? "'links' is for cross-atlas transitions only" : `unknown key '${k}'`);
  if (doc.id === undefined) add('FIELD_REQUIRED', '$.id', "'id' is required");
  else if (!isId(doc.id)) add('ID_INVALID', '$.id', "'id' must be lowercase kebab starting with a letter");
  else if (doc.id !== tid) add('ID_MISMATCH', '$.id', `'id' is '${doc.id}' but the file is named '${tid}'`);
  if (doc.title === undefined) add('FIELD_REQUIRED', '$.title', "'title' is required");
  else if (typeof doc.title !== 'string' || doc.title.trim() === '' || doc.title.length > TITLE_MAX) add('FIELD_INVALID', '$.title', `'title' must be a non-empty string of at most ${TITLE_MAX} characters`);
  if (doc.description !== undefined && (typeof doc.description !== 'string' || doc.description.length > DESCRIPTION_MAX)) add('FIELD_INVALID', '$.description', `'description' must be a string of at most ${DESCRIPTION_MAX} characters`);
  if (scope === 'cross' && doc.links !== undefined) {
    if (!isObj(doc.links)) add('FIELD_INVALID', '$.links', "'links' must be an object from project name to {worktree?, transition?}");
    else {
      for (const [p, l] of Object.entries(doc.links)) {
        const lp = `$.links.${p}`;
        if (!isProjectName(p)) add('FIELD_INVALID', lp, `'${p}' is not a cc project name`);
        if (!isObj(l)) { add('FIELD_INVALID', lp, 'a link must be {worktree?, transition?}'); continue; }
        for (const k of Object.keys(l)) if (!CANONICAL_KEYS.transitionLink.includes(k)) add('KEY_UNKNOWN', `${lp}.${k}`, `unknown key '${k}'`);
        if (l.worktree !== undefined && (typeof l.worktree !== 'string' || l.worktree === '' || l.worktree === MAIN_SELECTOR)) add('FIELD_INVALID', `${lp}.worktree`, `'worktree' must be a worktree name (not ${MAIN_SELECTOR})`);
        if (l.transition !== undefined && !isId(l.transition)) add('FIELD_INVALID', `${lp}.transition`, "'transition' must be a transition id");
      }
    }
  }
  for (const [kind, key] of Object.entries(ITEM_KINDS)) {
    const map = doc[key];
    if (map === undefined) continue;
    if (!isObj(map)) { add('FIELD_INVALID', `$.${key}`, `'${key}' must be an object from id to entry`); continue; }
    const max = kind === 'element' ? ELEMENTS_MAX : VIEWS_MAX;
    if (Object.keys(map).length > max) add('COUNT_EXCEEDED', `$.${key}`, `${Object.keys(map).length} entries; at most ${max}`);
    for (const [id, e] of Object.entries(map)) {
      const ep = `$.${key}.${id}`;
      if (!isId(id)) add('ID_INVALID', ep, `'${id}' is not ${kind === 'element' ? 'an element' : 'a view'} id`);
      if (!isObj(e)) { add('FIELD_INVALID', ep, 'an entry must be {base, put} or {base, delete: true}'); continue; }
      const keys = kind === 'view' ? CANONICAL_KEYS.transitionEntry : CANONICAL_KEYS.transitionEntry.filter((k) => k !== 'source');
      for (const k of Object.keys(e)) if (!keys.includes(k)) add('KEY_UNKNOWN', `${ep}.${k}`, `unknown key '${k}'`);
      if (e.base === undefined) add('FIELD_REQUIRED', `${ep}.base`, "'base' is required (null when the base had no such item)");
      else if (!(e.base === null || (typeof e.base === 'string' && ITEM_HASH_RE.test(e.base)))) add('FIELD_INVALID', `${ep}.base`, "'base' must be an item fingerprint (ITEM_HASH_RE) or null");
      const has = ['put', 'delete'].filter((k) => e[k] !== undefined);
      if (has.length !== 1) { add('FIELD_INVALID', ep, 'an entry has exactly one of put, delete'); continue; }
      if (has[0] === 'delete') {
        if (e.delete !== true) add('FIELD_INVALID', `${ep}.delete`, "'delete' must be true");
        else if (e.base === null) add('FIELD_INVALID', `${ep}.base`, 'a delete names the base item it removes: its base cannot be null');
        if (e.source !== undefined) add('FIELD_INVALID', `${ep}.source`, "'source' goes with put only");
        continue;
      }
      if (!isObj(e.put)) { add('FIELD_INVALID', `${ep}.put`, `'put' must be ${kind === 'element' ? 'an element' : 'a view'} document`); continue; }
      if (kind === 'view' && e.source !== undefined) {
        if (typeof e.source !== 'string') add('FIELD_INVALID', `${ep}.source`, "'source' must be a string");
        else if (!SOURCE_EXT[e.put.tier]) add('FIELD_INVALID', `${ep}.source`, `a ${typeof e.put.tier === 'string' ? e.put.tier : 'schema'} view takes no source`);
      }
    }
  }
  return out;
}

/** The files an item occupies in the atlas layout. */
const itemRels = (kind, id) => (kind === 'element' ? [elementFile(id)] : [viewFile(id), ...Object.values(SOURCE_EXT).map((x) => `views/${id}.${x}`)]);

/**
 * The after picture of transition `doc` (stored as `transitions/<tid>.json`) over the base atlas read as `files` (the store's
 * `readAll().files`, `base` being `fromFiles(files)`): the base files with each entry's files replaced or removed, read back
 * through fromFiles. A put document is written unstamped with the base item's stamps carried over (carryElementStamps,
 * carryViewStamps), as apply writes it. Returns `{model, writes, removes, remap}`: `writes` maps each rel the after picture
 * adds or replaces to its text, `removes` lists the base rels it drops, and `remap(problems)` points a problem in a written
 * file into the transition file (`$.elements.<id>.put…`, `$.views.<id>.put…`, `$.views.<id>.source[ <path>]`).
 */
export function composeAfter(files, base, doc, tid) {
  const writes = new Map();
  const touched = new Set();
  const origin = new Map(); // written rel → path prefix inside the transition file
  for (const { kind, id, entry } of entriesOf(doc)) {
    for (const rel of itemRels(kind, id)) touched.add(rel);
    if (entry.delete) continue;
    const d = clone(entry.put);
    if (kind === 'element') {
      unstampElement(d);
      carryElementStamps(d, base.elements.get(id)?.doc);
      writes.set(elementFile(id), serialize.element(d));
      origin.set(elementFile(id), `$.elements.${id}.put`);
      continue;
    }
    const source = typeof entry.source === 'string' ? entry.source : undefined;
    unstampView(d, source);
    carryViewStamps(d, base.views.get(id), source);
    writes.set(viewFile(id), serialize.view(d));
    origin.set(viewFile(id), `$.views.${id}.put`);
    const src = sourceFile(id, d.tier);
    if (src && source !== undefined) {
      writes.set(src, source);
      origin.set(src, `$.views.${id}.source`);
    }
  }
  const kept = files.filter((f) => !touched.has(f.rel));
  const removes = files.filter((f) => touched.has(f.rel) && !writes.has(f.rel)).map((f) => f.rel);
  const model = fromFiles([...kept, ...[...writes].map(([rel, text]) => ({ rel, text }))]);
  const file = transitionFile(tid);
  const remap = (problems) => problems.map((p) => {
    const at = origin.get(p.file);
    if (!at) return p;
    const path = p.path === '$' ? at : p.path.startsWith('$') ? `${at}${p.path.slice(1)}` : `${at} ${p.path}`;
    return { ...p, file, path };
  });
  return { model, writes, removes, remap };
}

/**
 * The entries of `doc` that conflict with the base now: the base item's fingerprint differs from the entry's `base` and
 * the base does not already equal the entry's target (the put document, or absence for a delete), so a half-done apply is
 * safe to re-run. `[{kind, id, change: 'add' | 'replace' | 'delete', reason}]`.
 */
export function conflictsOf(base, doc) {
  const out = [];
  for (const { kind, id, entry } of entriesOf(doc)) {
    const current = itemHash(kind, base[ITEM_KINDS[kind]].get(id));
    if (current === entry.base) continue;
    const target = entry.delete ? null : itemHash(kind, { doc: entry.put, source: entry.source });
    if (current === target) continue;
    const change = entry.delete ? 'delete' : entry.base === null ? 'add' : 'replace';
    const reason = current === null
      ? `the base ${kind} '${id}' was deleted after this entry was written`
      : entry.base === null
        ? `the base gained ${kind} '${id}' after this entry was written`
        : `the base ${kind} '${id}' changed after this entry was written`;
    out.push({ kind, id, change, reason });
  }
  return out;
}

/**
 * What `doc` changes in the base now: `{counts: {elements: {added, changed, removed}, views: {…}}, elements: [{id, change}],
 * views: [{id, change}]}`. A put of an item the base has is `changed`, of one it lacks `added`; a delete is `removed`.
 */
export function changesOf(base, doc) {
  const counts = { elements: { added: 0, changed: 0, removed: 0 }, views: { added: 0, changed: 0, removed: 0 } };
  const lists = { elements: [], views: [] };
  for (const { kind, id, entry } of entriesOf(doc)) {
    const key = ITEM_KINDS[kind];
    const change = entry.delete ? 'removed' : base[key].has(id) ? 'changed' : 'added';
    counts[key][change]++;
    lists[key].push({ id, change });
  }
  return { counts, ...lists };
}

/**
 * Sets `doc`'s entry for item `id` to `put` (with `source` for a sketch or canvas), written against `baseItem` (the base
 * model's entry, or undefined). The document is stored unstamped; the entry records the base fingerprint now, so a re-put
 * acknowledges a conflict. Putting the base document back drops the entry. Mutates `doc`.
 */
export function putEntry(doc, kind, id, put, source, baseItem) {
  const d = clone(put);
  if (kind === 'element') unstampElement(d); else unstampView(d, source);
  const base = itemHash(kind, baseItem);
  const map = (doc[ITEM_KINDS[kind]] ??= {});
  if (base !== null && base === itemHash(kind, { doc: d, source })) { delete map[id]; return; }
  map[id] = { base, put: d, ...(kind === 'view' && typeof source === 'string' ? { source } : {}) };
}

/**
 * Deletes item `id` in `doc`, against `baseItem`. Returns 'deleted' (a base item: `{base, delete: true}` is recorded, or
 * re-recorded when the entry already deletes it, which acknowledges a conflict), 'dropped' (an item only the transition
 * added: its entry is removed) or 'unknown' (neither the entry nor the base has it). Mutates `doc`.
 */
export function deleteEntry(doc, kind, id, baseItem) {
  const map = (doc[ITEM_KINDS[kind]] ??= {});
  if (baseItem) { map[id] = { base: itemHash(kind, baseItem), delete: true }; return 'deleted'; }
  const existing = map[id];
  if (existing === undefined || !wellFormed(existing) || existing.delete) return 'unknown';
  delete map[id];
  return 'dropped';
}
