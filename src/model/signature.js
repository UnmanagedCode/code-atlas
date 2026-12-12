// Member signatures compared as tokens (docs/class-views.md → Signatures). Pure and shared with the viewer: a view's text
// is never compared to the code's character by character, so formatting never reads as a difference.

const WORD = /[\p{L}\p{N}_$#]/u;
const SPACE = /\s/u;
const QUOTES = new Set(['"', "'", '`']);
const CLOSERS = new Set([')', ']', '>', '}']);
/** The words a draft strips from the front of a code signature: visibility, modifier and declaration keywords. */
export const SIGNATURE_PREFIX_WORDS = ['public', 'private', 'protected', 'internal', 'static', 'readonly', 'async', 'abstract', 'final', 'override', 'virtual', 'sealed', 'export', 'default', 'declare', 'pub', 'fn', 'func', 'def', 'function', 'sub'];

/** The raw tokens of `text`: a quoted string (verbatim), a run of word characters, or one other non-space character. */
function rawTokens(text) {
  const out = [];
  const s = String(text ?? '');
  let i = 0;
  while (i < s.length) {
    const ch = [...s.slice(i, i + 2)][0]; // one code point
    if (SPACE.test(ch)) { i += ch.length; continue; }
    if (QUOTES.has(ch)) {
      let j = i + 1;
      while (j < s.length && s[j] !== ch) j += s[j] === '\\' ? 2 : 1;
      if (j < s.length) { out.push(s.slice(i, j + 1)); i = j + 1; continue; }
    }
    if (WORD.test(ch)) {
      let j = i;
      while (j < s.length) {
        const c = [...s.slice(j, j + 2)][0];
        if (!WORD.test(c)) break;
        j += c.length;
      }
      out.push(s.slice(i, j));
      i = j;
      continue;
    }
    out.push(ch);
    i += ch.length;
  }
  return out;
}

/**
 * The tokens of a signature: whitespace dropped, a `,` directly before a closing bracket dropped, and one trailing `{`, `:`,
 * `;`, `=>` or `=` dropped (as facts drops it).
 */
export function signatureTokens(text) {
  const raw = rawTokens(text);
  const out = raw.filter((t, i) => !(t === ',' && CLOSERS.has(raw[i + 1])));
  const n = out.length;
  if (out[n - 2] === '=' && out[n - 1] === '>') return out.slice(0, n - 2);
  if (['{', ':', ';', '='].includes(out[n - 1])) return out.slice(0, n - 1);
  return out;
}

const indexOfRun = (tokens, run) => {
  if (!run.length) return -1;
  for (let i = 0; i + run.length <= tokens.length; i++) if (run.every((t, k) => tokens[i + k] === t)) return i;
  return -1;
};

/** `tokens` split at the first occurrence of `name` (or of it with a `$` or `#` sigil): `{pre, post}`, or null when the name is absent. */
function splitAtName(tokens, name) {
  // A name written with a sigil in the declaration (PHP `$count`) is the same name.
  for (const run of [rawTokens(name), [`$${name}`], [`#${name}`]]) {
    const at = indexOfRun(tokens, run);
    if (at !== -1) return { pre: tokens.slice(0, at), post: tokens.slice(at + run.length) };
  }
  return null;
}

/**
 * Whether the view's signature `view` says what the code's `code` declares for the member `name`. The view may leave out
 * what precedes the name; from the name on every token must match. A signature cut at the facts cap (ending in `…`) on
 * either side matches up to the shorter one. A view signature without the name never matches.
 */
export function signatureMatches(view, code, name) {
  const v = splitAtName(signatureTokens(view), name);
  const c = splitAtName(signatureTokens(code), name);
  if (!v) return false;
  // Facts cut a long signature at the cap; when the cut fell before the name there is nothing to compare, so it matches by name.
  if (!c) return signatureTokens(code).at(-1) === '…';
  if (v.pre.length > c.pre.length || !v.pre.every((t, i) => t === c.pre[c.pre.length - v.pre.length + i])) return false;
  const cutV = v.post[v.post.length - 1] === '…';
  const cutC = c.post[c.post.length - 1] === '…';
  const pv = cutV ? v.post.slice(0, -1) : v.post;
  const pc = cutC ? c.post.slice(0, -1) : c.post;
  if (!cutV && !cutC) return pv.length === pc.length && pv.every((t, i) => t === pc[i]);
  const n = Math.min(pv.length, pc.length);
  for (let i = 0; i < n; i++) {
    const last = i === n - 1;
    // The cut may land inside a word: the cut side's last token is a prefix of the other's.
    const cutSide = (cutV && pv.length === n) || (cutC && pc.length === n);
    if (pv[i] !== pc[i] && !(last && cutSide && (pv[i].startsWith(pc[i]) || pc[i].startsWith(pv[i])))) return false;
  }
  return true;
}

/** A signature in one canonical string, for telling two members apart and for pairing: the tokens joined by one space. */
export const normalizeSignature = (text) => signatureTokens(text).join(' ');

/**
 * The signature a drafted view carries for code signature `code`: a leading run of `SIGNATURE_PREFIX_WORDS` removed (and the
 * parenthesised group right after `pub` or `func`: `pub(crate)`, a Go receiver). Only a prefix goes, so the draft matches its
 * code. A word equal to `name`, or followed by `(` (other than `pub`), is the member's own name and stays. Undefined when `name` is
 * given and the code's text does not contain it (facts cut it before the name): such a signature could never match, so the draft omits it.
 */
export function draftSignature(code, name = undefined) {
  let s = String(code ?? '').trim();
  for (;;) {
    const m = s.match(/^([A-Za-z]+)(?=\s|\()/);
    if (!m || !SIGNATURE_PREFIX_WORDS.includes(m[1]) || m[1] === name) break;
    if (s[m[0].length] === '(' && m[1] !== 'pub') break; // `default(` is a name; only `pub(crate)` carries a group
    s = s.slice(m[0].length).trimStart();
    if ((m[1] === 'pub' || m[1] === 'func') && s.startsWith('(')) {
      let depth = 0;
      let k = 0;
      for (; k < s.length; k++) {
        if (s[k] === '(') depth++;
        else if (s[k] === ')' && --depth === 0) break;
      }
      if (depth !== 0) break;
      s = s.slice(k + 1).trimStart();
    }
  }
  if (name !== undefined && !splitAtName(signatureTokens(s), name)) return undefined;
  return s;
}
