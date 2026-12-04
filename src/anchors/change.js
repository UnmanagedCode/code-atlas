// What changed in a `changed` anchor since its stamp (docs/anchors.md → What changed): the stamped file is read back from
// git by the blob id the stamp recorded, parsed like the current one, and the two normalised bodies are diffed.
import { CHANGE_DIFF_BYTES_MAX, CHANGE_MEMBERS_MAX } from '../limits.js';
import { Refusal } from '../refusals.js';
import { grammarFor } from './languages.js';
import { diffLines, unifiedHunks } from './lineDiff.js';
import { parse } from './parser.js';
import { commentRanges, cutsWithin, definitions, normalize } from './symbols.js';

const unknown = (why) => ({ why: `size unknown: ${why}` });

/** The text of `diff` cut to CHANGE_DIFF_BYTES_MAX bytes at a line boundary: `{diff, truncated}`. */
function capDiff(diff) {
  if (Buffer.byteLength(diff) <= CHANGE_DIFF_BYTES_MAX) return { diff, truncated: false };
  let out = '';
  for (const line of diff.split('\n')) {
    const next = out === '' ? line : `${out}\n${line}`;
    if (Buffer.byteLength(next) > CHANGE_DIFF_BYTES_MAX) break;
    out = next;
  }
  return { diff: out, truncated: true };
}

/** The normalised body of the stamped file's anchored symbol (or whole file), or `{why}`. */
async function stampedBody(bytes, path, symbol, parseOptions) {
  const text = bytes.toString('utf8');
  if (!symbol) return { body: normalize(text) };
  const grammar = grammarFor(path);
  if (!grammar) return unknown('no grammar for this file type');
  const tree = await parse(text, grammar, parseOptions);
  if (!tree) return unknown('parsing the stamped file took longer than PARSE_BUDGET_MS');
  const defs = definitions(tree, grammar.family);
  const ranges = commentRanges(tree, grammar.family);
  tree.delete();
  const hits = defs.filter((d) => d.qname === symbol);
  if (hits.length !== 1) return unknown(hits.length ? `the stamped file has ${hits.length} definitions named ${symbol}` : `the stamped file has no definition named ${symbol}`);
  return { body: normalize(hits[0].text, cutsWithin(ranges, hits[0]), hits[0].startLine) };
}

/** The innermost of `members` (and `symbol` itself) holding source line `row`. */
function innermost(row, members, symbol) {
  let best = null;
  for (const m of members) if (m.startLine <= row && row <= m.endLine && (!best || m.endLine - m.startLine <= best.endLine - best.startLine)) best = m;
  return best ? best.qname : symbol;
}

/** `{change}` for one changed anchor: its stamped bytes against its current resolved location `now` (resolve.js). */
async function describeOne(item, bytes, parseOptions) {
  const old = await stampedBody(bytes, item.path, item.symbol, parseOptions);
  if (old.why) return old;
  const now = item.now;
  const { added, removed, ops } = diffLines(old.body.lines, now.body.lines);
  const touched = new Set();
  let nextKept = 0; // the current-side line a deletion sits before
  for (const o of ops) {
    if (o.t !== '-') nextKept = o.bi + 1;
    if (o.t === ' ') continue;
    const bi = o.t === '+' ? o.bi : Math.min(nextKept, now.body.lines.length - 1);
    if (bi >= 0 && item.symbol) touched.add(innermost(now.body.rows[bi], now.members, item.symbol));
  }
  const { diff, truncated } = capDiff(unifiedHunks(ops, old.body.lines, now.body.lines, old.body.rows, now.body.rows));
  return {
    change: {
      added, removed,
      lines: now.endLine ? now.endLine - now.line + 1 : (now.body.rows.at(-1) ?? 0),
      in: [...touched].slice(0, CHANGE_MEMBERS_MAX),
      diff, truncated,
    },
  };
}

/**
 * Describes the change of each item `{key, source, path, symbol, blob, now}`, `now` being the item's resolved location.
 * `readBlobs(source, blobIds)` → `{results: Map<blobId, result>}` (execStore.js readBlobs). Returns a Map from key to
 * `{change: {added, removed, lines, in, diff, truncated}}` or `{why}` (the reason the size is unknown).
 */
export async function describeChanges(items, readBlobs, parseOptions = {}) {
  const out = new Map();
  const bySource = new Map();
  for (const it of items) {
    if (!it.blob) { out.set(it.key, unknown('the stamp predates blob ids')); continue; }
    if (!bySource.has(it.source)) bySource.set(it.source, []);
    bySource.get(it.source).push(it);
  }
  for (const [source, list] of bySource) {
    let results;
    try {
      ({ results } = await readBlobs(source, [...new Set(list.map((i) => i.blob))]));
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      for (const it of list) out.set(it.key, unknown(e.message));
      continue;
    }
    for (const it of list) {
      const r = results.get(it.blob);
      if (r.status === 'ok') out.set(it.key, await describeOne(it, r.bytes, parseOptions));
      else if (r.status === 'too-large') out.set(it.key, unknown('the stamped file is larger than SOURCE_MAX_BYTES'));
      else out.set(it.key, unknown('the stamped file is not in git'));
    }
  }
  return out;
}
