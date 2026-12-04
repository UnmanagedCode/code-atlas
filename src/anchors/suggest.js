// Did-you-mean for a symbol no definition matches (docs/anchors.md → Statuses). Suggestions never resolve an anchor.
import { SUGGESTIONS_MAX, SUGGEST_EDITS_MAX } from '../limits.js';

const lastSegment = (q) => q.slice(q.lastIndexOf('.') + 1);
const segments = (q) => q.split('.').length;

/** Levenshtein distance of `a` and `b` when at most `max`, else null. Banded, with early exit. */
function editsWithin(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array(b.length + 1).fill(max + 1);
    if (i <= max) cur[0] = i;
    let rowMin = cur[0];
    for (let j = Math.max(1, i - max); j <= Math.min(b.length, i + max); j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return null;
    prev = cur;
  }
  return prev[b.length] <= max ? prev[b.length] : null;
}

/**
 * Up to SUGGESTIONS_MAX of the qualified names `qnames` near `symbol`: same tail first (fewer segments first), then
 * a case-only difference, then spelling within SUGGEST_EDITS_MAX edits (nearest first). Document order breaks ties.
 */
export function nearDefinitions(qnames, symbol) {
  const names = [...new Set(qnames)];
  const tail = names
    .map((q, i) => [q, i, q.endsWith(`.${symbol}`) ? 0 : lastSegment(q) === lastSegment(symbol) ? 1 : 2])
    .filter(([, , t]) => t < 2)
    .sort((x, y) => x[2] - y[2] || segments(x[0]) - segments(y[0]) || x[1] - y[1])
    .map(([q]) => q);
  const lower = symbol.toLowerCase();
  const sameCase = names.filter((q) => q.toLowerCase() === lower || lastSegment(q).toLowerCase() === lastSegment(lower));
  const spelled = names
    .map((q, i) => [q, i, editsWithin(q, symbol, SUGGEST_EDITS_MAX)])
    .filter(([, , d]) => d !== null)
    .sort((x, y) => x[2] - y[2] || x[1] - y[1])
    .map(([q]) => q);
  return [...new Set([...tail, ...sameCase, ...spelled])].slice(0, SUGGESTIONS_MAX);
}
