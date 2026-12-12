// The code-facts API (docs/code-facts.md): what a source file declares, read from its syntax tree. Pure: callers read the
// bytes (resolve.js does it through the store's readSources) and pass the text.
import { CALL_RECEIVER_MAX_CHARS, SIGNATURE_MAX_CHARS } from '../limits.js';
import { TYPE_KINDS } from '../model/schema.js';
import { walkDefinitions } from './definitions.js';
import { FAMILIES, TEXT_FALLBACK_EXCLUDED, grammarFor } from './languages.js';
import { parse, queryFor } from './parser.js';
import { commentRanges } from './symbols.js';
import { textFacts } from './textDefinitions.js';
import path from 'node:path';

export { DEFINITION_KINDS, TYPE_KINDS, VISIBILITIES } from '../model/schema.js';

/**
 * `null` means "cannot know" (the language or the text fallback gives no reading, or the concept does not exist there); `[]`
 * means "known none"; a namespace `''` means "known global".
 *
 * @typedef {'public' | 'protected' | 'private' | 'internal' | 'package'} Visibility
 * @typedef {'extends' | 'implements' | 'embeds' | 'mixes-in'} SupertypeRelation
 * @typedef {{name: string, text: string, relation: SupertypeRelation | null, line: number}} SupertypeFact `name` has type arguments stripped, `::` and `\` read as `.`, and no leading separator; `text` is as written, whitespace collapsed
 * @typedef {{callee: string, receiver: string | null, kind: 'call' | 'new', line: number}} CallFact `receiver` null is a bare call
 * @typedef {{source: string, line: number}} ImportFact `source` is the module, namespace or path as written, quotes and `<>` stripped
 * @typedef {{symbol: string, name: string, kind: string | null, visibility: Visibility | null, signature: string | null, line: number, endLine: number, calls: CallFact[] | null}} MemberFact
 * @typedef {{symbol: string, name: string, kind: string | null, declared: boolean, namespace: string | null, line: number | null, endLine: number | null, supertypes: SupertypeFact[] | null, members: MemberFact[] | null}} TypeFact `declared` false: only its members or impls are in this file
 * @typedef {{language: string, approximate: boolean, types: TypeFact[], declarations: MemberFact[], imports: ImportFact[] | null}} CodeFacts `language` is the family id, or `text` for the fallback; `declarations` are the definitions no type owns
 */

const collapse = (s) => s.replace(/\s+/g, ' ').trim();
const cut = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
/** The list at `key` of `map`, created when absent. */
function bucket(map, key) {
  let list = map.get(key);
  if (!list) map.set(key, (list = []));
  return list;
}
const dotted = (s) => s.replace(/^(::|\\)/, '').replace(/::|\\/g, '.');
/** An import source as written, without its quotes; `<…>` goes only when it delimits the whole source (`#include <x>`), never a generic's arguments. */
const unwrapSource = (s) => s.replace(/^(['"`])(.*)\1$/s, '$2').replace(/^<([^<>]*)>$/, '$1').replace(/^['"`]|['"`]$/g, '');
const FIELD_LIKE = new Set(['field', 'constant', 'variable', 'property', 'event']);

/**
 * The facts of `text`, the file at `filePath`, or `{unsupported}` for a file with no symbols.
 * @returns {Promise<CodeFacts | {unsupported: string}>} */
export async function codeFacts(text, filePath, parseOptions = {}) {
  const grammar = grammarFor(filePath);
  if (!grammar) {
    if (TEXT_FALLBACK_EXCLUDED.has(path.posix.extname(filePath).toLowerCase())) return { unsupported: 'no grammar for this file type, so no symbols' };
    return textFacts(text);
  }
  const tree = await parse(text, grammar, parseOptions);
  if (!tree) return { unsupported: 'parsing took longer than PARSE_BUDGET_MS' };
  try {
    return factsOf(tree, grammar);
  } finally {
    tree.delete();
  }
}

/** The facts query of `entry` for the grammar `name`, or '' when it has none. */
const factsQueryOf = (entry, name) => (typeof entry.facts === 'string' ? entry.facts : (entry.facts[name] ?? entry.facts.default ?? ''));

function factsOf(tree, grammar) {
  const entry = FAMILIES[grammar.family];
  const { defs, scopes } = walkDefinitions(tree, grammar.family);
  const root = tree.rootNode;
  const rootText = root.text;
  const base = root.startIndex;
  const slice = (a, b) => rootText.slice(a - base, b - base);
  const source = factsQueryOf(entry, grammar.name);
  const query = source ? queryFor(tree.language, source, grammar.family) : null;
  const names = new Set(query?.captureNames ?? []);
  const has = (n) => names.has(n);

  const recsByNode = new Map();
  for (const d of defs) bucket(recsByNode, d.node.id).push(d);
  const scopeByNode = new Map(scopes.map((s) => [s.node.id, s]));

  // What the facts query captured, keyed by the `@of` node.
  const supertypesOf = new Map();
  const visibilityOf = new Map();
  const sections = [];
  const named = [];
  const calls = [];
  const imports = [];
  const nsBlocks = [];
  const nsStatements = [];
  const memberNodes = [];
  if (query) {
    const seen = new Set();
    for (const m of query.matches(tree.rootNode)) {
      const cap = {};
      for (const c of m.captures) (cap[c.name] ??= []).push(c.node);
      const of = cap.of?.[0];
      for (const key of Object.keys(cap)) {
        if (key === 'supertype' || key.startsWith('supertype.')) {
          if (!of) continue;
          const relation = key === 'supertype' ? null : key.slice('supertype.'.length);
          for (const n of cap[key]) {
            const id = `${of.id}:${n.id}:${relation}`;
            if (seen.has(id)) continue;
            seen.add(id);
            bucket(supertypesOf, of.id).push({ node: n, relation });
          }
        }
      }
      for (const key of Object.keys(cap)) {
        if (!key.startsWith('member.') || key === 'member.name' || !cap['member.name']) continue;
        const id = `m:${cap[key][0].id}`;
        if (seen.has(id)) continue;
        seen.add(id);
        memberNodes.push({ node: cap[key][0], kind: key.slice('member.'.length), nameNode: cap['member.name'][0] });
      }
      if (of && cap.visibility) bucket(visibilityOf, of.id).push(...cap.visibility);
      if (cap['visibility.section']) sections.push(...cap['visibility.section']);
      if (cap['visibility.named'] && cap['visibility.target']) for (const t of cap['visibility.target']) named.push({ at: cap['visibility.named'][0], target: t });
      for (const [key, kind] of [['call', 'call'], ['new', 'new']]) {
        if (!cap[key] || !cap.callee) continue;
        const id = `c:${cap[key][0].id}:${kind}`;
        if (seen.has(id)) continue;
        seen.add(id);
        calls.push({ node: cap[key][0], callee: cap.callee[0], receiver: cap.receiver?.[0] ?? null, kind });
      }
      if (cap.import && cap['import.source']) {
        const id = `i:${cap['import.source'][0].id}`;
        if (!seen.has(id)) { seen.add(id); imports.push({ node: cap.import[0], source: cap['import.source'][0] }); }
      }
      for (const [key, list] of /** @type {Array<[string, object[]]>} */ ([['namespace', nsBlocks], ['namespace.statement', nsStatements]])) {
        if (!cap[key]) continue;
        const nameNode = cap['namespace.name']?.[0];
        const id = `n:${cap[key][0].id}`;
        if (!nameNode || seen.has(id)) continue;
        seen.add(id);
        list.push({ node: cap[key][0], name: dotted(collapse(nameNode.text)) });
      }
    }
  }
  const hasSupertypes = [...names].some((n) => n === 'supertype' || n.startsWith('supertype.'));
  const hasNamespace = has('namespace') || has('namespace.statement');
  const namespaceAt = (node) => {
    const enclosing = nsBlocks.filter((b) => b.node.startIndex <= node.startIndex && node.endIndex <= b.node.endIndex).sort((a, b) => a.node.startIndex - b.node.startIndex);
    if (enclosing.length) return enclosing.map((b) => b.name).join('.');
    const before = nsStatements.filter((s) => s.node.startIndex <= node.startIndex).sort((a, b) => b.node.startIndex - a.node.startIndex);
    return before.length ? before[0].name : '';
  };

  // Type symbols, then who owns what.
  const typeDefs = defs.filter((d) => TYPE_KINDS.includes(d.kind));
  const typeSymbols = new Set(typeDefs.map((d) => d.qname));
  for (const s of scopes) typeSymbols.add(s.qname);
  const ownerOf = (d) => {
    const c = d.container;
    if (c && (c.scope || TYPE_KINDS.includes(c.kind))) return c.qname;
    const qualifier = d.qname.split('.').slice(0, -1).join('.');
    if (d.viaOwner) return qualifier;
    return d.qualifier.length && typeSymbols.has(qualifier) ? qualifier : null;
  };

  const comments = commentRanges(tree, grammar.family);
  const bodyStart = (node) => {
    const body = node.childForFieldName('body') ?? node.childForFieldName('value')?.childForFieldName('body');
    if (body) return body.startIndex;
    if (entry.bodyNodes) for (const ch of node.namedChildren) if (entry.bodyNodes.includes(ch.type)) return ch.startIndex;
    return node.endIndex;
  };
  const signatureOf = (d) => {
    const a = d.node.startIndex;
    const b = bodyStart(d.node);
    let out = '';
    let at = a;
    for (const c of comments) {
      if (c.end <= a || c.start >= b) continue;
      out += slice(at, Math.max(at, c.start));
      at = Math.min(b, c.end);
    }
    out += slice(at, b);
    let sig = collapse(out);
    if (entry.signatureStrip) sig = sig.replace(new RegExp(`(?:${entry.signatureStrip})$`), '');
    return cut(collapse(sig.replace(/\s*(?:=>|[{:;=])$/, '')), SIGNATURE_MAX_CHARS);
  };

  const pairs = (list) => (list ?? []).map(([re, v]) => [new RegExp(re), v]);
  const cfg = entry.visibility;
  const wordsRe = pairs(cfg?.words);
  const sectionRe = pairs(cfg?.sections);
  const nameRe = pairs(cfg?.byName);
  const firstMatch = (re, text) => re.find(([r]) => r.test(text))?.[1] ?? null;
  const sectionVis = sections.map((s) => ({ node: s, parent: s.parent, vis: firstMatch(sectionRe, s.text) })).filter((s) => s.vis);
  const namedVis = new Map();
  if (cfg) {
    const enclosingType = (node) => {
      for (let n = node.parent; n; n = n.parent) { const r = recsByNode.get(n.id)?.[0]; if (r && TYPE_KINDS.includes(r.kind)) return r; }
      return null;
    };
    for (const { at, target } of named) {
      const vis = firstMatch(sectionRe, at.text);
      if (vis) namedVis.set(`${enclosingType(at)?.qname ?? ''}|${target.text.replace(/^:/, '')}`, vis);
    }
  }
  const visibility = (d, owner) => {
    if (!cfg) return null;
    for (const n of (visibilityOf.get(d.node.id) ?? []).sort((x, y) => x.startIndex - y.startIndex)) {
      const v = firstMatch(wordsRe, n.text);
      if (v) return v;
    }
    const name = d.qname.slice(d.qname.lastIndexOf('.') + 1);
    if (namedVis.has(`${owner ?? ''}|${name}`)) return namedVis.get(`${owner ?? ''}|${name}`);
    {
      let n = d.node;
      while (n && n.id !== d.container?.node.id) {
        const here = sectionVis.filter((s) => n.parent && s.parent.id === n.parent.id && s.node.startIndex < n.startIndex);
        if (here.length) return here[here.length - 1].vis;
        n = n.parent;
      }
    }
    const byName = firstMatch(nameRe, name);
    if (byName) return byName;
    const kind = d.container ? d.container.kind : 'top';
    return cfg.defaults?.[kind] ?? cfg.defaults?.['*'] ?? null;
  };

  // Calls go to the innermost definition holding them; a field, a type or no definition drops them.
  const callsByRec = new Map();
  for (const c of calls) {
    let best = null;
    for (const d of defs) {
      if (d.node.startIndex <= c.node.startIndex && c.node.endIndex <= d.node.endIndex && (!best || d.node.endIndex - d.node.startIndex < best.node.endIndex - best.node.startIndex)) best = d;
    }
    if (!best || TYPE_KINDS.includes(best.kind) || FIELD_LIKE.has(best.kind)) continue;
    const receiver = c.receiver ? cut(collapse(c.receiver.text), CALL_RECEIVER_MAX_CHARS) : null;
    bucket(callsByRec, best).push({ callee: collapse(c.callee.text), receiver, kind: c.kind, line: c.node.startPosition.row + 1 });
  }

  const typeFacts = new Map();
  const typeFact = (symbol, node) => {
    let t = typeFacts.get(symbol);
    if (!t) {
      t = { symbol, name: symbol.slice(symbol.lastIndexOf('.') + 1), kind: null, declared: false, namespace: hasNamespace && node ? namespaceAt(node) : hasNamespace ? '' : null, line: null, endLine: null, supertypes: hasSupertypes ? [] : null, members: [] };
      typeFacts.set(symbol, t);
    }
    return t;
  };
  const addSupertypes = (t, node) => {
    for (const s of (supertypesOf.get(node.id) ?? []).sort((a, b) => a.node.startIndex - b.node.startIndex)) {
      const text = collapse(s.node.text);
      const name = dotted(text.replace(/<[^<>]*(?:<[^<>]*>[^<>]*)*>/g, '').replace(/\[[^\]]*\]/g, '')).trim();
      if (t.supertypes && !t.supertypes.some((x) => x.name === name && x.relation === s.relation)) t.supertypes.push({ name, text, relation: s.relation, line: s.node.startPosition.row + 1 });
    }
  };
  for (const d of typeDefs) {
    const t = typeFact(d.qname, d.node);
    if (!t.declared) { t.declared = true; t.kind = d.kind; t.line = d.startLine; t.endLine = d.endLine; t.namespace = hasNamespace ? namespaceAt(d.node) : null; }
    addSupertypes(t, d.node);
  }
  for (const s of scopes) addSupertypes(typeFact(s.qname, s.node), s.node);

  // Members the facts query declares but the definitions rule does not: no anchor targets them, so they carry only a signature and a range.
  const declared = memberNodes.flatMap((m) => {
    let owner = null;
    for (let n = m.node.parent; n && !owner; n = n.parent) { const r = recsByNode.get(n.id)?.[0]; if (r && TYPE_KINDS.includes(r.kind)) owner = r; }
    const body = m.node.parent;
    // Only the owner's own body: a signature inside a nested object type belongs to no member list.
    if (!owner || !body || body.parent?.id !== owner.node.id || !/^[A-Za-z_$#][\w$]*$/.test(m.nameNode.text)) return [];
    return [{ qname: `${owner.qname}.${collapse(m.nameNode.text)}`, kind: m.kind, node: m.node, container: owner, startLine: m.node.startPosition.row + 1, endLine: m.node.endPosition.row + 1, qualifier: [owner.qname], viaOwner: false }];
  });
  const declarations = [];
  for (const d of [...defs, ...declared].sort((a, b) => a.node.startIndex - b.node.startIndex)) {
    if (TYPE_KINDS.includes(d.kind)) continue;
    const owner = ownerOf(d);
    const name = d.qname.slice(d.qname.lastIndexOf('.') + 1);
    let kind = d.kind === 'function' && owner ? 'method' : d.kind;
    const ctor = entry.constructorNames ?? [];
    if (owner && (kind === 'method') && (ctor.includes(name) || (ctor.includes('=owner') && name === owner.slice(owner.lastIndexOf('.') + 1)))) kind = 'constructor';
    const member = { symbol: d.qname, name, kind, visibility: visibility(d, owner), signature: signatureOf(d), line: d.startLine, endLine: d.endLine, calls: has('call') || has('new') ? (callsByRec.get(d) ?? []) : null };
    if (owner) typeFact(owner, d.node).members.push(member);
    else declarations.push(member);
  }
  return {
    language: grammar.family, approximate: false,
    types: [...typeFacts.values()], declarations,
    imports: has('import') ? imports.sort((a, b) => a.node.startIndex - b.node.startIndex).map((i) => ({ source: unwrapSource(i.source.text), line: i.node.startPosition.row + 1 })) : null,
  };
}
