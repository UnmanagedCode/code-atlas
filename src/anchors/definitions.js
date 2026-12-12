// Which syntax nodes are definitions and what they are called (docs/anchors.md → Qualified names, docs/languages.md). One
// walk over the tree; the classifier is either a hand-written rule (JavaScript, TypeScript, Python: their scope rules do not
// fit a query) or the family's tree-sitter `definitions` query.
import { SYMBOL_SEGMENT_RE } from '../model/schema.js';
import { DEFINITION_TYPES, FAMILIES, LOCAL_DEFINITION_VALUES } from './languages.js';
import { queryFor } from './parser.js';

/** What a definition is, as `MemberFact.kind` and `TypeFact.kind` say it. */
export const DEFINITION_KINDS = [
  'class', 'interface', 'struct', 'enum', 'trait', 'protocol', 'record', 'union', 'module', 'namespace', 'delegate',
  'type-alias', 'function', 'method', 'constructor', 'field', 'property', 'constant', 'event', 'variable', 'macro',
];
/** The kinds that are types: their definitions own members. */
export const TYPE_KINDS = ['class', 'interface', 'struct', 'enum', 'trait', 'protocol', 'record', 'union', 'module'];
const TYPE_KIND_SET = new Set(TYPE_KINDS);

const NAME_RE = /^#?[A-Za-z_$][\w$]*$/;
const DOTTED_RE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;
const SEGMENT_RE = new RegExp(`^${SYMBOL_SEGMENT_RE.source}$`);

const DECLARATION_WRAPPERS = new Set(['lexical_declaration', 'variable_declaration', 'export_statement']);

const JS_KINDS = {
  function_declaration: 'function', generator_function_declaration: 'function', class_declaration: 'class', abstract_class_declaration: 'class',
  method_definition: 'method', field_definition: 'field', public_field_definition: 'field', interface_declaration: 'interface',
  type_alias_declaration: 'type-alias', enum_declaration: 'enum', internal_module: 'namespace',
};
const PYTHON_KINDS = { class_definition: 'class', function_definition: 'function', assignment: 'variable' };

/** Whether a JS `variable_declarator` sits at the top of a module or a namespace, not inside a function or block. */
function isTopLevel(declarator) {
  let n = declarator.parent;
  while (n && DECLARATION_WRAPPERS.has(n.type)) n = n.parent;
  return n?.type === 'program' || (n?.type === 'statement_block' && n.parent?.type === 'internal_module');
}

/**
 * The name a hand-written-rule definition node contributes, the node whose text is its body, its kind and whether it counts
 * as a definition of its own (`counts`: a block-scoped data local does not, yet still qualifies the definitions nested in
 * it); null when the node is not a definition at all.
 */
function definitionOf(node, family, parentType) {
  const field = (f) => node.childForFieldName(f);
  if (family === 'python') {
    if (node.type === 'assignment') {
      // Module- or class-level only: the nearest enclosing definition is none or a class.
      const left = field('left');
      if (left?.type !== 'identifier' || (parentType && parentType !== 'class_definition')) return null;
      return { name: left.text, nameNode: left, body: node, counts: true, kind: 'variable' };
    }
    const nameNode = field('name');
    const name = nameNode?.text;
    if (!name || !NAME_RE.test(name)) return null;
    const body = node.parent?.type === 'decorated_definition' ? node.parent : node;
    return { name, nameNode, body, counts: true, kind: PYTHON_KINDS[node.type] };
  }
  let nameNode;
  if (node.type === 'field_definition') nameNode = field('property');
  else nameNode = field('name');
  if (!nameNode) return null;
  if (node.type === 'variable_declarator' && nameNode.type !== 'identifier') return null;
  const name = nameNode.text;
  if (node.type === 'internal_module' ? !DOTTED_RE.test(name) : !NAME_RE.test(name)) return null;
  const valueType = field('value')?.type;
  const counts = node.type !== 'variable_declarator' || isTopLevel(node) || LOCAL_DEFINITION_VALUES.includes(valueType);
  let kind = JS_KINDS[node.type];
  if (node.type === 'variable_declarator') kind = valueType === 'class' ? 'class' : LOCAL_DEFINITION_VALUES.includes(valueType) ? 'function' : 'variable';
  return { name, nameNode, body: node, counts, kind };
}

/** `text` without type arguments (`<…>`, `[…]`, balanced). */
function stripTypeArguments(text) {
  let out = '';
  let depth = 0;
  for (const ch of text) {
    if (ch === '<' || ch === '[') depth++;
    else if ((ch === '>' || ch === ']') && depth > 0) depth--;
    else if (depth === 0) out += ch;
  }
  return out;
}

/** The name segments of captured `text` under `entry`'s separators, or null when any is not a valid symbol segment. */
export function nameSegments(text, entry) {
  let t = stripTypeArguments(text);
  if (entry.nameStrip) t = t.replace(new RegExp(entry.nameStrip), '');
  let parts = [t.trim()];
  for (const sep of entry.nameSeparators ?? []) parts = parts.flatMap((p) => p.split(sep));
  parts = parts.filter((p) => p !== '');
  return parts.length && parts.every((p) => SEGMENT_RE.test(p)) ? parts : null;
}

/** The definition and scope nodes the entry's `definitions` query finds, by node id. */
function classifyByQuery(tree, entry, family) {
  const query = queryFor(tree.language, entry.definitions, family);
  const byNode = new Map();
  for (const m of query.matches(tree.rootNode)) {
    let node = null;
    let tag = null;
    const names = [];
    const owners = [];
    for (const c of m.captures) {
      const [head, sub] = c.name.split('.');
      if (head === 'definition' || head === 'prototype' || head === 'scope') { node = c.node; tag = { head, sub }; }
      else if (c.name === 'name') names.push(c.node);
      else if (c.name === 'owner') owners.push(c.node);
    }
    if (!node) continue;
    let rec = byNode.get(node.id);
    if (!rec) byNode.set(node.id, (rec = { ...tag, node, names: [], owners: [], at: m.patternIndex }));
    // Two patterns can classify one node (a `const` field is also a field): the later pattern of the query wins.
    else if (m.patternIndex > rec.at) Object.assign(rec, tag, { at: m.patternIndex });
    for (const n of names) if (!rec.names.some((x) => x.id === n.id)) rec.names.push(n);
    for (const o of owners) if (!rec.owners.some((x) => x.id === o.id)) rec.owners.push(o);
  }
  return byNode;
}

/** The range node of definition node `node`: widened to a wrapper parent, then over contiguous leading siblings. */
function rangeOf(node, entry, commentTypes) {
  let start = node;
  let end = node;
  if (entry.wrappers?.includes(node.parent?.type)) start = end = node.parent;
  if (entry.leadingSiblings) {
    let cand = start.previousSibling;
    let tentative = start;
    while (cand) {
      if (entry.leadingSiblings.includes(cand.type)) tentative = cand;
      else if (!commentTypes.has(cand.type)) break;
      cand = cand.previousSibling;
    }
    start = tentative;
  }
  return { startIndex: start.startIndex, endIndex: end.endIndex, startRow: start.startPosition.row, endRow: end.endPosition.row, node };
}

/**
 * Every definition of `tree` with the nodes behind it, in document order. Each is `{qname, startLine, endLine, startIndex,
 * endIndex, text, kind}` plus `node`, `nameNode`, `container` (the innermost enclosing definition or scope record, or null),
 * `qualifier` (the segments before the name that came from the name itself or an `@owner`: they name its type), `viaOwner`
 * and `prototype`. A scope record (`@scope.*`) is `{scope: true, kind: 'type' | 'trait-impl', qname, node, nameNode}` and is
 * returned in `scopes`. Run before `tree.delete()`.
 */
export function walkDefinitions(tree, family) {
  const entry = FAMILIES[family];
  const rule = entry.definitions === 'js' || entry.definitions === 'python';
  const types = rule ? new Set(DEFINITION_TYPES[family]) : null;
  const byNode = rule ? null : classifyByQuery(tree, entry, family);
  const comments = new Set(entry.comments);
  const opaque = new Set(entry.opaque ?? []);
  const root = tree.rootNode;
  const rootText = root.text;
  const base = root.startIndex;
  const slice = (a, b) => rootText.slice(a - base, b - base);
  const defs = [];
  const scopes = [];
  const stack = [{ node: root, chain: [], parentType: null, container: null }];
  while (stack.length) {
    const { node, chain, parentType, container } = stack.pop();
    let nextChain = chain;
    let nextParent = parentType;
    let nextContainer = container;
    if (rule) {
      if (types.has(node.type)) {
        const def = definitionOf(node, family, parentType);
        if (def) {
          nextChain = [...chain, def.name];
          nextParent = node.type;
          const b = def.body;
          const rec = { qname: nextChain.join('.'), startLine: b.startPosition.row + 1, endLine: b.endPosition.row + 1, startIndex: b.startIndex, endIndex: b.endIndex, text: b.text, kind: def.kind, node, nameNode: def.nameNode, container, qualifier: [], viaOwner: false, prototype: false };
          if (def.counts) defs.push(rec);
          nextContainer = rec; // a data local that does not count still contains what it holds
          if (!def.counts) rec.hidden = true;
        }
      }
    } else {
      const cls = byNode.get(node.id);
      if (cls?.head === 'scope') {
        const segs = cls.names.length ? nameSegments(cls.names[0].text, entry) : null;
        if (segs) {
          nextChain = [...chain, ...segs];
          nextContainer = { scope: true, kind: cls.sub === 'trait-impl' ? 'trait-impl' : 'type', qname: nextChain.join('.'), node, nameNode: cls.names[0], container };
          scopes.push(nextContainer);
        }
      } else if (cls) {
        const ownerSegs = cls.owners.length ? nameSegments(cls.owners[0].text, entry) : [];
        const named = cls.names.map((n) => ({ n, segs: nameSegments(n.text, entry) })).filter((x) => x.segs && ownerSegs);
        if (named.length) {
          const r = rangeOf(node, entry, comments);
          const kind = cls.sub;
          const made = named.map(({ n, segs }) => ({
            qname: [...chain, ...ownerSegs, ...segs].join('.'), startLine: r.startRow + 1, endLine: r.endRow + 1, startIndex: r.startIndex, endIndex: r.endIndex,
            text: slice(r.startIndex, r.endIndex), kind, node, nameNode: n, container, qualifier: [...ownerSegs, ...segs.slice(0, -1)], viaOwner: cls.owners.length > 0, prototype: cls.head === 'prototype',
          }));
          defs.push(...made);
          if (made.length === 1) {
            nextChain = made[0].qname.split('.');
            nextContainer = made[0];
          }
        }
      }
    }
    if (opaque.has(node.type)) continue;
    const kids = node.namedChildren;
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ node: kids[i], chain: nextChain, parentType: nextParent, container: nextContainer });
  }
  // A prototype counts only when no definition of the same name exists in the file.
  const defined = new Set(defs.filter((d) => !d.prototype).map((d) => d.qname));
  const kept = defs.filter((d) => !d.prototype || !defined.has(d.qname));
  return { defs: kept, scopes, isTypeKind: (k) => TYPE_KIND_SET.has(k) };
}

/** Every definition in `tree`: `[{qname, startLine, endLine, startIndex, endIndex, text, kind}]`, lines 1-based, indexes in UTF-16 units, in document order. */
export function definitions(tree, family) {
  return walkDefinitions(tree, family).defs.map(({ qname, startLine, endLine, startIndex, endIndex, text, kind }) => ({ qname, startLine, endLine, startIndex, endIndex, text, kind }));
}
