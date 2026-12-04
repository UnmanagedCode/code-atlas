// A line diff of two normalised bodies (docs/anchors.md → What changed). Pure: no I/O, no parsing.
import { CHANGE_DIFF_LINES_MAX } from '../limits.js';

/**
 * The edit script from `a` to `b` (arrays of lines): `{added, removed, ops}`, `ops` being one `{t, ai, bi}` per line in
 * order, `t` ' ' (kept), '-' (only in `a`, at index `ai`) or '+' (only in `b`, at index `bi`). The common prefix and
 * suffix are trimmed, then the middle gets a longest-common-subsequence diff; a middle with a side over
 * CHANGE_DIFF_LINES_MAX lines is counted wholesale (all removed, then all added).
 */
export function diffLines(a, b) {
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++;
  let ea = a.length;
  let eb = b.length;
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const ops = [];
  for (let i = 0; i < lo; i++) ops.push({ t: ' ', ai: i, bi: i });
  const n = ea - lo;
  const m = eb - lo;
  const del = (i) => ops.push({ t: '-', ai: i, bi: -1 });
  const add = (j) => ops.push({ t: '+', ai: -1, bi: j });
  if (n > CHANGE_DIFF_LINES_MAX || m > CHANGE_DIFF_LINES_MAX) {
    for (let i = lo; i < ea; i++) del(i);
    for (let j = lo; j < eb; j++) add(j);
  } else {
    // lcs[i][j] = LCS length of a[lo+i..ea) and b[lo+j..eb), flattened.
    const w = m + 1;
    const lcs = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] = a[lo + i] === b[lo + j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[lo + i] === b[lo + j]) { ops.push({ t: ' ', ai: lo + i, bi: lo + j }); i++; j++; }
      else if (i < n && (j === m || lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) { del(lo + i); i++; } // deletions first, as unified diffs print them
      else { add(lo + j); j++; }
    }
  }
  for (let i = ea, j = eb; i < a.length; i++, j++) ops.push({ t: ' ', ai: i, bi: j });
  return { added: ops.filter((o) => o.t === '+').length, removed: ops.filter((o) => o.t === '-').length, ops };
}

/**
 * Unified-diff hunks of `ops` over `a` and `b`, `context` kept lines around each change. `aRows` and `bRows` give the
 * source line number of each line, so a hunk header (`@@ -start,count +start,count @@`) names real lines of each side.
 */
export function unifiedHunks(ops, a, b, aRows, bRows, context = 2) {
  const keep = new Array(ops.length).fill(false);
  ops.forEach((o, i) => {
    if (o.t === ' ') return;
    for (let k = Math.max(0, i - context); k <= Math.min(ops.length - 1, i + context); k++) keep[k] = true;
  });
  const out = [];
  let i = 0;
  while (i < ops.length) {
    if (!keep[i]) { i++; continue; }
    let end = i;
    while (end < ops.length && keep[end]) end++;
    const hunk = ops.slice(i, end);
    const as = hunk.filter((o) => o.t !== '+');
    const bs = hunk.filter((o) => o.t !== '-');
    const start = (side, rows, field, before) => (side.length ? rows[side[0][field]] : (before > 0 ? rows[before - 1] : 0));
    const prevA = i === 0 ? 0 : ops.slice(0, i).filter((o) => o.t !== '+').length;
    const prevB = i === 0 ? 0 : ops.slice(0, i).filter((o) => o.t !== '-').length;
    out.push(`@@ -${start(as, aRows, 'ai', prevA)},${as.length} +${start(bs, bRows, 'bi', prevB)},${bs.length} @@`);
    for (const o of hunk) out.push(o.t === '+' ? `+${b[o.bi]}` : o.t === '-' ? `-${a[o.ai]}` : ` ${a[o.ai]}`);
    i = end;
  }
  return out.join('\n');
}
