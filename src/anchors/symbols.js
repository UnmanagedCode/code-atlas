// Definitions and their qualified names in a syntax tree (docs/anchors.md → Qualified names), and the body hash.
import { createHash } from 'node:crypto';
import { COMMENT_TYPES, DEFINITION_TYPES, LOCAL_DEFINITION_VALUES, STRING_TYPES, grammarFor } from './languages.js';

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

/** The string and docstring content ranges of `tree`, `[{start, end}]` in UTF-16 units, in document order. */
export function stringRanges(tree, family) {
  return tree.rootNode.descendantsOfType(STRING_TYPES[family]).map((n) => ({ start: n.startIndex, end: n.endIndex }));
}

/** The comment and string ranges of `tree`, as `normalizeDefinition` takes them. */
export const marksOf = (tree, family) => ({ comments: commentRanges(tree, family), strings: stringRanges(tree, family) });

const within = (ranges, def) => ranges.filter((r) => r.start >= def.startIndex && r.end <= def.endIndex).map((r) => ({ start: r.start - def.startIndex, end: r.end - def.startIndex }));

/** The normalised body of the definition `def` (symbols.js definitions), given the `marks` of its tree. */
export const normalizeDefinition = (def, marks) => normalize(def.text, within(marks.comments, def), def.startLine, within(marks.strings, def));

// Stand-ins while a body is normalised: a cut comment, and a newline that is string content.
const CUT = '\u0000';
const KEEP = '\u0001';
// A cut, its horizontal whitespace on both sides, and any further cuts joined to it by whitespace alone.
const CUT_RUN = /([ \t]*)((?:\u0000[ \t]*)+)/g;

/**
 * `text` as hashed and diffed. `cuts` (comments, relative to `text`) are removed: with the horizontal whitespace around
 * them they become nothing at a line start (the indentation stays) or end, one space where there was whitespace or
 * where two word characters would otherwise join, and nothing else; a comment spanning lines joins its two halves.
 * `keeps` (string content ranges) hold newlines that are content: those lines keep every character and are never
 * dropped. Everywhere else CRLF becomes LF, trailing whitespace is stripped and blank lines are dropped.
 * `rows[i]` is the 1-based source line on which `lines[i]` starts, `firstRow` that of the first line of `text`; `segs[i]`
 * is null, or for a line joined across a multi-line comment the `[{col, row}]` source row of each part (`rowAt`).
 */
export function normalize(text, cuts = [], firstRow = 1, keeps = []) {
  const keepNl = new Set();
  for (const k of keeps) for (let i = text.indexOf('\n', k.start); i !== -1 && i < k.end; i = text.indexOf('\n', i + 1)) keepNl.add(i);
  // A control character already in the source must not pass for a stand-in.
  const seg = (a, b) => text.slice(a, b).replace(/[\u0000\u0001]/g, '�').replace(/\n/g, (_, off) => (keepNl.has(a + off) ? KEEP : '\n'));
  let t = '';
  let at = 0;
  const cutNewlines = [];
  for (const c of cuts) {
    t += seg(at, c.start) + CUT;
    cutNewlines.push((text.slice(c.start, c.end).match(/\n/g) ?? []).length);
    at = c.end;
  }
  t = (t + seg(at, text.length)).replace(/\r\n/g, '\n').replace(/\r\u0001/g, KEEP);

  const lines = [];
  const rows = [];
  const segs = [];
  let row = firstRow;
  let marker = 0;
  const emit = (line, kept) => {
    let out = '';
    let last = 0;
    let at = row; // the source row of the text being copied
    const starts = [{ col: 0, row }];
    CUT_RUN.lastIndex = 0;
    for (let m = CUT_RUN.exec(line); m; m = CUT_RUN.exec(line)) {
      const [run, lead] = m;
      out += line.slice(last, m.index);
      for (let k = (run.match(/\u0000/g) ?? []).length; k > 0; k--) at += cutNewlines[marker++];
      const after = line.slice(m.index + run.length);
      if (m.index === 0) out += lead;
      else if (after !== '') out += /[ \t]/.test(run) || (/[\w$]/.test(line[m.index - 1]) && /^[\w$]/.test(after)) ? ' ' : '';
      last = m.index + run.length;
      if (at !== starts[starts.length - 1].row) starts.push({ col: out.length, row: at });
    }
    out += line.slice(last);
    if (!kept) out = out.replace(/[ \t\r\f\v]+$/, '');
    if (kept || out !== '') { lines.push(out); rows.push(row); segs.push(starts.length > 1 ? starts : null); }
    row = at + 1;
  };
  let start = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== '\n' && t[i] !== KEEP) continue;
    emit(t.slice(start, i), t[i] === KEEP);
    start = i + 1;
  }
  emit(t.slice(start), false);
  return { lines, rows, segs };
}

/** The source row of column `col` of line `i` of a normalised body: a line joined across a multi-line comment spans several rows. */
export function rowAt(body, i, col) {
  let row = body.rows[i];
  for (const s of body.segs?.[i] ?? []) if (s.col <= col) row = s.row;
  return row;
}

/** `text` of a whole file with a grammar, as hashed: only CRLF → LF and no trailing blank lines. Without a parse strings cannot be told from code, so no other whitespace is normalised. */
function exactLines(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return { lines, rows: lines.map((_, i) => i + 1), segs: lines.map(() => null) };
}

/** The normalised lines of a whole file (a file-level anchor): `normalize` for a file with no grammar, else `exactLines`. */
export const fileBody = (text, path) => (grammarFor(path) ? exactLines(text) : normalize(text));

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
