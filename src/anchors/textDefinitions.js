// The grammar-free fallback: definitions found in the text of a code file no grammar covers (docs/languages.md → Text fallback).
// Approximate by design: a declaration keyword, a name, and an extent read from braces or indentation.
import { SIGNATURE_MAX_CHARS } from '../limits.js';
import { SYMBOL_SEGMENT_RE } from '../model/schema.js';
import { TYPE_KINDS } from './definitions.js';

/** Declaration keyword → kind. `extension` is a scope (a type's members declared elsewhere), not a definition. */
export const TEXT_KEYWORDS = {
  class: 'class', object: 'class', record: 'class', interface: 'interface', struct: 'struct', enum: 'enum', protocol: 'protocol', trait: 'trait',
  extension: 'extension', module: 'module', namespace: 'namespace',
  fun: 'function', func: 'function', fn: 'function', def: 'function', function: 'function', sub: 'function', proc: 'function',
  val: 'variable', var: 'variable', let: 'variable', const: 'variable', type: 'type-alias', typealias: 'type-alias',
};
// Keywords that routinely precede another keyword (`enum class`, `fun interface`): such a keyword is a modifier of the next
// declaration, not a name, but only when a name follows it (`fun record(x: Int)` declares `record`).
const KEYWORD_AS_NAME = ['class', 'interface', 'struct', 'object', 'enum', 'fun', 'func', 'fn', 'def', 'function', 'protocol', 'trait', 'record'];

/**
 * A declaration in masked text: keyword (1), optional generics, optional Kotlin receiver `Type.` (2), name (3). The name is
 * a symbol segment, and the keyword stands alone (not after a word character, `.` or `$`).
 */
export const TEXT_DECLARATION_RE = new RegExp(
  `(?<![\\w$.])(${Object.keys(TEXT_KEYWORDS).join('|')})[ \\t]+(?:<[^\\n]*?>[ \\t]*)?(?:([A-Za-z_][\\w$]*)(?:<[^\\n]*?>)?\\.)?(?!(?:${KEYWORD_AS_NAME.join('|')})\\b[ \\t]+[A-Za-z_])(${SYMBOL_SEGMENT_RE.source})`,
  'g',
);

/**
 * `text` with the content of strings, line comments and block comments replaced by spaces, newlines and offsets kept:
 * `"…"` and single-line `'…'` (closed on their own line), `"""…"""`, `//…`, `/*…*\/`. Nested block comments and `#` comments are not handled.
 */
export function maskText(text) {
  const out = text.split('');
  const n = text.length;
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' '; };
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') {
      let e = text.indexOf('\n', i);
      if (e < 0) e = n;
      blank(i, e);
      i = e;
    } else if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      blank(i, end);
      i = end;
    } else if (c === '"' && text.startsWith('"""', i)) {
      const e = text.indexOf('"""', i + 3);
      blank(i + 3, e < 0 ? n : e);
      i = e < 0 ? n : e + 3;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && text[j] !== '\n' && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
      if (text[j] === c) { blank(i + 1, j); i = j + 1; } else i++;
    } else i++;
  }
  return out.join('');
}

/** The index just after the `}` matching the `{` at `open` in masked text (the end of the text when unmatched). */
function braceEnd(masked, open) {
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    if (masked[i] === '{') depth++;
    else if (masked[i] === '}' && --depth === 0) return i + 1;
  }
  return masked.length;
}

const indentOf = (masked, lineStart) => {
  let w = 0;
  for (let i = lineStart; masked[i] === ' ' || masked[i] === '\t'; i++) w += masked[i] === '\t' ? 4 : 1;
  return w;
};
const trimEnd = (masked, end, floor) => {
  let e = end;
  while (e > floor && /\s/.test(masked[e - 1])) e--;
  return e;
};

/** Where the declaration `d` ends (an index into `masked`): its braces, else its deeper-indented lines, else its own line. */
function extentEnd(masked, d) {
  const n = masked.length;
  let depth = 0;
  let i = d.nameEnd;
  for (; i < n; i++) {
    const c = masked[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0 && c === '{') return braceEnd(masked, i);
    else if (depth === 0 && c === ';') return i + 1;
    else if (depth === 0 && c === '\n') break;
  }
  const lineEnd = trimEnd(masked, i, d.nameEnd);
  const declIndent = indentOf(masked, d.lineStart);
  let end = lineEnd;
  let first = true;
  for (let p = i + 1; p < n;) {
    let q = masked.indexOf('\n', p);
    if (q < 0) q = n;
    // Comments are masked, so a blank or comment-only line is skipped: `first` is the first line with code.
    if (masked.slice(p, q).trim() !== '') {
      const open = p + (masked.slice(p, q).length - masked.slice(p, q).trimStart().length);
      if (first && masked[open] === '{') return braceEnd(masked, open);
      if (indentOf(masked, p) <= declIndent) break;
      end = trimEnd(masked, q, p);
      first = false;
    }
    p = q + 1;
  }
  return end;
}

/**
 * Every declaration of `text` as `{qname, startLine, endLine, startIndex, endIndex, text, kind}` plus `segs`, `owner` (the
 * qualified name of the type it belongs to, or null), `visibility` and `signature`; and the `scopes` (`extension X`) that
 * qualified what they hold. Lines are 1-based, indexes UTF-16 units, document order.
 */
export function scanText(text) {
  const masked = maskText(text);
  const lineStarts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  const rowOf = (offset) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };
  const defs = [];
  const scopes = [];
  const stack = [];
  // A keyword inside parentheses is a parameter (`class Store(val name: String)`), not a declaration.
  let scanned = 0;
  let parens = 0;
  for (const m of masked.matchAll(TEXT_DECLARATION_RE)) {
    for (; scanned < m.index; scanned++) {
      const c = masked[scanned];
      if (c === '(' || c === '[') parens++;
      else if (c === ')' || c === ']') parens = Math.max(0, parens - 1);
    }
    if (parens > 0) continue;
    const kwOffset = m.index;
    // `enum class X` (Kotlin): the `class` that follows an `enum` modifier on the same line declares an enum.
    const kind = TEXT_KEYWORDS[m[1]] === 'class' && /\benum[ \t]+$/.test(masked.slice(masked.lastIndexOf('\n', kwOffset - 1) + 1, kwOffset)) ? 'enum' : TEXT_KEYWORDS[m[1]];
    const nameEnd = m.index + m[0].length;
    let name = m[3];
    if (kind !== 'function') name = name.replace(/[?!=]$/, '');
    while (stack.length && stack[stack.length - 1].end <= kwOffset) stack.pop();
    const container = stack.length && stack[stack.length - 1].nameEnd <= kwOffset ? stack[stack.length - 1] : null;
    if (kind === 'variable' && container && !(TYPE_KINDS.includes(container.kind) || ['extension', 'namespace', 'module'].includes(container.kind))) continue;
    const lineStart = masked.lastIndexOf('\n', kwOffset - 1) + 1;
    const d = { kind, kwOffset, nameEnd, lineStart, name, receiver: m[2] ?? null, container };
    d.end = extentEnd(masked, d);
    const base = container ? container.segs : [];
    d.segs = kind === 'extension' ? [...base, name] : [...base, ...(d.receiver ? [d.receiver] : []), name];
    stack.push(d);
    if (kind === 'extension') { scopes.push(d); continue; }
    d.qname = d.segs.join('.');
    d.startIndex = lineStart;
    d.endIndex = d.end;
    d.startLine = rowOf(lineStart);
    d.endLine = rowOf(Math.max(lineStart, d.end - 1));
    d.text = text.slice(lineStart, d.end);
    d.owner = d.receiver ? d.segs.slice(0, -1).join('.') : container && (TYPE_KINDS.includes(container.kind) || container.kind === 'extension') ? container.segs.join('.') : null;
    const prefix = text.slice(lineStart, kwOffset);
    d.visibility = /\b(public|private|protected|internal)\b/.exec(prefix)?.[1] ?? null;
    // The header runs to the first `{` or the end of the declaration's line; a brace inside a string or comment does not end it.
    let headerEnd = masked.indexOf('\n', d.nameEnd);
    if (headerEnd < 0) headerEnd = masked.length;
    const brace = masked.indexOf('{', lineStart);
    if (brace >= 0 && brace < headerEnd) headerEnd = brace;
    const sig = text.slice(lineStart, headerEnd).replace(/\s+/g, ' ').trim();
    d.signature = sig.length > SIGNATURE_MAX_CHARS ? `${sig.slice(0, SIGNATURE_MAX_CHARS - 1)}…` : sig;
    defs.push(d);
  }
  return { defs, scopes };
}

/** The definitions of `text` in the shape `definitions.js` produces. */
export function textDefinitions(text) {
  return scanText(text).defs.map(({ qname, startLine, endLine, startIndex, endIndex, text: body, kind }) => ({ qname, startLine, endLine, startIndex, endIndex, text: body, kind }));
}

/** The degraded code facts of `text` (docs/code-facts.md → Text fallback): types and members, explicit visibility, a header signature; nothing else is known. */
export function textFacts(text) {
  const { defs, scopes } = scanText(text);
  const types = new Map();
  const typeOf = (symbol) => {
    let t = types.get(symbol);
    if (!t) {
      t = { symbol, name: symbol.slice(symbol.lastIndexOf('.') + 1), kind: null, declared: false, namespace: null, line: null, endLine: null, supertypes: null, members: [] };
      types.set(symbol, t);
    }
    return t;
  };
  for (const d of defs) {
    if (!TYPE_KINDS.includes(d.kind)) continue;
    const t = typeOf(d.qname);
    if (!t.declared) Object.assign(t, { declared: true, kind: d.kind, line: d.startLine, endLine: d.endLine });
  }
  for (const s of scopes) typeOf(s.segs.join('.'));
  const declarations = [];
  for (const d of defs) {
    if (TYPE_KINDS.includes(d.kind)) continue;
    const member = { symbol: d.qname, name: d.segs[d.segs.length - 1], kind: d.owner && d.kind === 'function' ? 'method' : d.kind, visibility: d.visibility, signature: d.signature, line: d.startLine, endLine: d.endLine, calls: null };
    if (d.owner) typeOf(d.owner).members.push(member);
    else declarations.push(member);
  }
  return { language: 'text', approximate: true, types: [...types.values()], declarations, imports: null };
}
