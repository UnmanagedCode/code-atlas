// Definitions and their qualified names in a syntax tree (docs/anchors.md → Qualified names), and the body hash.
import { createHash } from 'node:crypto';
import { COMMENT_TYPES, DEFINITION_TYPES, LOCAL_DEFINITION_VALUES } from './languages.js';

const NAME_RE = /^#?[A-Za-z_$][\w$]*$/;
const DOTTED_RE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;

const DECLARATION_WRAPPERS = new Set(['lexical_declaration', 'variable_declaration', 'export_statement']);

/** Whether a JS `variable_declarator` sits at the top of a module or a namespace, not inside a function or block. */
function isTopLevel(declarator) {
  let n = declarator.parent;
  while (n && DECLARATION_WRAPPERS.has(n.type)) n = n.parent;
  return n?.type === 'program' || (n?.type === 'statement_block' && n.parent?.type === 'internal_module');
}

/**
 * The name a definition node contributes, the node whose text is its body, and whether it counts as a definition of its
 * own (`counts`: a block-scoped data local does not, yet still qualifies the definitions nested in it); null when the
 * node is not a definition at all.
 */
function definitionOf(node, family, parentType) {
  const field = (f) => node.childForFieldName(f);
  if (family === 'python') {
    if (node.type === 'assignment') {
      // Module- or class-level only: the nearest enclosing definition is none or a class.
      const left = field('left');
      if (left?.type !== 'identifier' || (parentType && parentType !== 'class_definition')) return null;
      return { name: left.text, body: node, counts: true };
    }
    const name = field('name')?.text;
    if (!name || !NAME_RE.test(name)) return null;
    const body = node.parent?.type === 'decorated_definition' ? node.parent : node;
    return { name, body, counts: true };
  }
  let nameNode;
  if (node.type === 'field_definition') nameNode = field('property');
  else nameNode = field('name');
  if (!nameNode) return null;
  if (node.type === 'variable_declarator' && nameNode.type !== 'identifier') return null;
  const name = nameNode.text;
  if (node.type === 'internal_module' ? !DOTTED_RE.test(name) : !NAME_RE.test(name)) return null;
  const counts = node.type !== 'variable_declarator' || isTopLevel(node) || LOCAL_DEFINITION_VALUES.includes(field('value')?.type);
  return { name, body: node, counts };
}

/** Every definition in `tree`: `[{qname, startLine, endLine, startIndex, endIndex, text}]`, lines 1-based, indexes in UTF-16 units, in document order. */
export function definitions(tree, family) {
  const types = new Set(DEFINITION_TYPES[family]);
  const out = [];
  const stack = [{ node: tree.rootNode, chain: [], parentType: null }];
  while (stack.length) {
    const { node, chain, parentType } = stack.pop();
    let nextChain = chain;
    let nextParent = parentType;
    if (types.has(node.type)) {
      const def = definitionOf(node, family, parentType);
      if (def) {
        nextChain = [...chain, def.name];
        nextParent = node.type;
        const b = def.body;
        if (def.counts) out.push({ qname: nextChain.join('.'), startLine: b.startPosition.row + 1, endLine: b.endPosition.row + 1, startIndex: b.startIndex, endIndex: b.endIndex, text: b.text });
      }
    }
    const kids = node.namedChildren;
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ node: kids[i], chain: nextChain, parentType: nextParent });
  }
  return out;
}

/**
 * The comment ranges of `tree`, `[{start, end}]` in UTF-16 units, in document order. A JSX expression holding nothing but
 * a comment (`{/* x *\/}`) counts as the comment, so it leaves no empty `{}` behind.
 */
export function commentRanges(tree, family) {
  return tree.rootNode.descendantsOfType(COMMENT_TYPES[family]).map((n) => {
    const whole = n.parent?.type === 'jsx_expression' && n.parent.namedChildCount === 1 ? n.parent : n;
    return { start: whole.startIndex, end: whole.endIndex };
  });
}

/** The comments inside the definition `def` (symbols.js definitions), as cuts relative to its text. */
export const cutsWithin = (ranges, def) => ranges.filter((r) => r.start >= def.startIndex && r.end <= def.endIndex).map((r) => ({ start: r.start - def.startIndex, end: r.end - def.startIndex }));

/**
 * `text` as hashed and diffed: each cut (a comment, relative to `text`) replaced by the newlines it held, CRLF → LF,
 * trailing whitespace stripped, blank lines dropped. `rows[i]` is the 1-based source line of `lines[i]`, `firstRow` that
 * of the first line of `text`.
 */
export function normalize(text, cuts = [], firstRow = 1) {
  let t = '';
  let at = 0;
  for (const c of cuts) {
    t += text.slice(at, c.start) + text.slice(c.start, c.end).replace(/[^\n]/g, '');
    at = c.end;
  }
  t = (t + text.slice(at)).replace(/\r\n/g, '\n');
  const lines = [];
  const rows = [];
  t.split('\n').forEach((l, i) => {
    const line = l.replace(/[ \t\r\f\v]+$/, '');
    if (line === '') return;
    lines.push(line);
    rows.push(firstRow + i);
  });
  return { lines, rows };
}

/** The current-scheme hash of normalised `lines`: the `v2:` marker and 16 hex characters of their sha256. */
export const bodyHash = (lines) => `v2:${createHash('sha256').update(lines.join('\n'), 'utf8').digest('hex').slice(0, 16)}`;

/**
 * The old-scheme hash of `text`: sha256 after CRLF → LF and per-line trailing-whitespace strip, comments and blank lines
 * kept. The only old-scheme code: it is computed solely for an anchor whose stored hash lacks the `v2:` marker
 * (docs/anchors.md → Old-scheme hashes).
 */
export function legacyBodyHash(text) {
  const norm = text.replace(/\r\n/g, '\n').split('\n').map((l) => l.replace(/[ \t\r\f\v]+$/, '')).join('\n');
  return createHash('sha256').update(norm, 'utf8').digest('hex').slice(0, 16);
}
