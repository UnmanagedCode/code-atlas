// Drafts a class view from code facts (docs/class-views.md → The draft tool). Pure: facts in, a view document and notes out. Every
// relation it writes is one classCheck.js accepts, so a draft of unchanged code checks with no missing, differs or diverged item.
// Cross-file halves of a partial type (a family with `partialTypes`) are joined into one type.
import { FAMILIES } from './anchors/languages.js';
import { mentions, relationTarget } from './anchors/classCheck.js';
import { ID_MAX } from './limits.js';
import { TYPE_KINDS } from './model/schema.js';
import { draftSignature, normalizeSignature } from './model/signature.js';

const FIELDISH = new Set(['field', 'property', 'constant', 'event']);
const SUPER_KIND = { extends: 'inherits', implements: 'implements', 'mixes-in': 'implements', embeds: 'composes' };
const INTERFACE_LIKE = new Set(['interface', 'protocol', 'trait']);
const lastSegment = (s) => String(s).split(/\.|::/).pop();

/** The id a type symbol drafts to: lowercase, every run of other characters one `-`, a `t-` prefix when it would not start with a letter. */
export function draftTypeId(symbol) {
  let id = symbol.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!/^[a-z]/.test(id)) id = `t-${id}`.replace(/-+$/, '');
  return id.slice(0, ID_MAX).replace(/-+$/, '') || 't';
}

/**
 * @param {{view: string, title: string, files: Array<{path: string, facts: any}>, types?: string[], ambiguous?: Set<string>}} input `files` in the order drafted;
 *   `ambiguous` holds `<path>\0<symbol>` of every symbol with more than one definition (an anchor there reads ambiguous, so the draft leaves it off)
 * @returns {{view: any, notes: string[]}}
 */
export function draftClassView({ view, title, files, types: keep, ambiguous = new Set() }) {
  const notes = [];
  const wanted = keep ? new Set(keep) : null;
  const drafted = []; // {id, symbol, name, kind, path, approximate, tfs: [{tf, path}], members: []}
  const ids = new Set();
  const bySymbol = new Map();
  const partials = new Map();
  for (const { path, facts } of files) {
    for (const tf of facts.types) {
      if (!tf.declared || (wanted && !wanted.has(tf.symbol))) continue;
      const partKey = FAMILIES[facts.language]?.partialTypes ? `${facts.language}\u0000${tf.namespace}\u0000${tf.symbol}` : null;
      const home = partKey && partials.get(partKey);
      if (home) { home.tfs.push({ tf, path, own: false }); continue; }
      let id = draftTypeId(tf.symbol);
      for (let n = 2; ids.has(id); n++) id = `${draftTypeId(tf.symbol).slice(0, ID_MAX - String(n).length - 1)}-${n}`;
      ids.add(id);
      const t = { id, symbol: tf.symbol, name: tf.name, kind: tf.kind, path, approximate: facts.approximate === true, tfs: [{ tf, path, own: true }], members: [] };
      if (ambiguous.has(`${path}\u0000${tf.symbol}`)) { t.unanchored = true; notes.push(`${tf.symbol} in ${path} has more than one definition: drafted without an anchor, so it is not checked`); }
      drafted.push(t);
      if (partKey) partials.set(partKey, t);
      if (!bySymbol.has(tf.symbol)) bySymbol.set(tf.symbol, t);
    }
  }
  // A type whose members or impls are in another file: those members join their declared type with their own anchors.
  for (const { path, facts } of files) {
    for (const tf of facts.types) {
      if (tf.declared) continue;
      const home = bySymbol.get(tf.symbol);
      if (!home) {
        if (!wanted) notes.push(`${tf.symbol} in ${path} has members but no declaration in the drafted files: left out`);
        continue;
      }
      if (tf.members?.length) home.tfs.push({ tf, path, own: false });
    }
  }

  for (const t of drafted) {
    const seen = new Map();
    for (const { tf, path, own } of t.tfs) {
      for (const m of tf.members ?? []) {
        if (TYPE_KINDS.includes(m.kind)) continue;
        if (!m.kind) { notes.push(`${t.symbol}.${m.name} has no known kind: left out`); continue; }
        /** @type {{name: string, kind: string, visibility?: string, signature?: string, anchor?: {path: string, symbol: string}}} */
        const member = {
          name: m.name, kind: m.kind,
          ...(m.visibility ? { visibility: m.visibility } : {}),
          ...(m.signature && !t.approximate && draftSignature(m.signature, m.name) ? { signature: draftSignature(m.signature, m.name) } : {}),
        };
        if (!own) {
          if (ambiguous.has(`${path}\u0000${m.symbol}`)) notes.push(`${m.symbol} has more than one definition in ${path}: drafted without an anchor, so it reads missing from the type's own file`);
          else member.anchor = { path, symbol: m.symbol };
        }
        const key = `${member.name}\u0000${normalizeSignature(member.signature)}`;
        if (seen.has(key)) { notes.push(`${t.symbol}: ${member.name} appears more than once and the view cannot tell the copies apart: kept the first`); continue; }
        seen.set(key, true);
        t.members.push(member);
      }
    }
  }

  // Relations, only between drafted types and never from approximate facts.
  const relations = [];
  const pairs = new Set();
  const keys = new Set();
  const addRelation = (from, to, kind) => {
    const key = `${from.id}|${to.id}|${kind}`;
    if (keys.has(key) || from === to) return false;
    keys.add(key);
    pairs.add(`${from.id}|${to.id}`);
    relations.push({ from: from.id, to: to.id, kind });
    return true;
  };
  const byTarget = new Map();
  for (const t of drafted) {
    const name = relationTarget({ anchor: { symbol: t.symbol } });
    byTarget.set(name, [...(byTarget.get(name) ?? []), t]);
  }
  const named = [];
  for (const t of drafted) {
    if (t.approximate) continue;
    // Only the halves check reads: the type anchor's file and the files of member anchors.
    const read = new Set([t.path, ...t.members.flatMap((m) => (m.anchor ? [m.anchor.path] : []))]);
    const halves = t.tfs.filter(({ path }) => read.has(path));
    for (const { tf, path } of t.tfs) if (!read.has(path) && (tf.supertypes?.length || tf.members?.length)) notes.push(`${t.symbol} in ${path} has no drafted member, and check reads only the files of the type's and its members' anchors: its supertypes and members give no relation`);
    const members = halves.flatMap(({ tf }) => tf.members ?? []);
    const sups = halves.flatMap(({ tf }) => tf.supertypes ?? []);
    for (const s of sups) {
      const matches = byTarget.get(lastSegment(s.name)) ?? [];
      if (!matches.length) continue;
      if (matches.length > 1) { notes.push(`${t.symbol} names supertype ${s.name}, which ${matches.length} drafted types share: relation left out`); continue; }
      const to = matches[0];
      const kind = s.relation ? SUPER_KIND[s.relation] : INTERFACE_LIKE.has(to.kind) ? 'implements' : 'inherits';
      addRelation(t, to, kind);
    }
    named.push({ t, members });
  }
  const mentioned = (text, t) => (byTarget.size ? [...byTarget].filter(([name, list]) => list.length === 1 && mentions(text, name)).map(([, list]) => list[0]).filter((x) => x !== t) : []);
  for (const { t, members } of named) {
    for (const m of members) if (FIELDISH.has(m.kind)) for (const to of mentioned(m.signature, t)) addRelation(t, to, 'composes');
  }
  for (const { t, members } of named) {
    for (const m of members) {
      const texts = [m.signature, ...(m.calls ?? []).flatMap((c) => [c.callee, c.receiver])];
      for (const text of texts) for (const to of mentioned(text, t)) if (!pairs.has(`${t.id}|${to.id}`)) addRelation(t, to, 'uses');
    }
  }

  return {
    notes,
    view: {
      id: view, title, tier: 'schema', type: 'class',
      types: drafted.map((t) => ({ id: t.id, name: t.name, kind: t.kind, ...(t.unanchored ? {} : { anchor: { path: t.path, symbol: t.symbol } }), members: t.members })),
      relations,
    },
  };
}
