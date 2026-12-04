// Anchor locations → what the code says now (docs/anchors.md). Reads each source once per call, one batch per target.
import { Refusal } from '../refusals.js';
import { grammarFor } from './languages.js';
import { parse } from './parser.js';
import { nearDefinitions } from './suggest.js';
import { bodyHash, definitions } from './symbols.js';

const FILE_STATES = {
  missing: ['missing', 'no such file'],
  outside: ['missing', 'the path leads outside the checkout'],
  'not-file': ['missing', 'not a regular file'],
  'too-large': ['unsupported', 'the file is larger than SOURCE_MAX_BYTES'],
};

/**
 * Resolves `locations`, a Map from key to `{source, path, symbol?}` where `source` names the checkout to read
 * ('self' or a project name). `readSources(source, paths)` → `{root, results}` (execStore.js readSources).
 * Returns a Map from key to `{state: 'resolved', hash, line, endLine, root}` or `{state, reason}`, state being one of
 * missing | ambiguous | unreachable | unsupported.
 */
export async function resolveLocations(locations, readSources, parseOptions = {}) {
  const out = new Map();
  const bySource = new Map();
  for (const [key, loc] of locations) {
    if (!bySource.has(loc.source)) bySource.set(loc.source, new Map());
    const byPath = bySource.get(loc.source);
    if (!byPath.has(loc.path)) byPath.set(loc.path, []);
    byPath.get(loc.path).push([key, loc]);
  }
  for (const [source, byPath] of bySource) {
    let read;
    try {
      read = await readSources(source, [...byPath.keys()]);
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      for (const locs of byPath.values()) for (const [key] of locs) out.set(key, { state: 'unreachable', reason: e.message });
      continue;
    }
    for (const [p, locs] of byPath) {
      const r = read.results.get(p);
      if (r.status !== 'ok') {
        const [state, reason] = FILE_STATES[r.status];
        for (const [key] of locs) out.set(key, { state, reason });
        continue;
      }
      const text = r.bytes.toString('utf8');
      let defs = null;
      let defsWhy = null;
      for (const [key, loc] of locs) {
        if (!loc.symbol) {
          out.set(key, { state: 'resolved', hash: bodyHash(text), line: 1, endLine: null, root: read.root });
          continue;
        }
        if (!defs && !defsWhy) {
          const grammar = grammarFor(p);
          if (!grammar) defsWhy = `no grammar for this file type, so no symbols`;
          else {
            const tree = await parse(text, grammar, parseOptions);
            if (!tree) defsWhy = 'parsing took longer than PARSE_BUDGET_MS';
            else {
              defs = definitions(tree, grammar.family);
              tree.delete();
            }
          }
        }
        if (defsWhy) { out.set(key, { state: 'unsupported', reason: defsWhy }); continue; }
        const hits = defs.filter((d) => d.qname === loc.symbol);
        if (hits.length === 0) {
          const near = nearDefinitions(defs.map((d) => d.qname), loc.symbol);
          out.set(key, { state: 'missing', reason: `no definition named ${loc.symbol}${near.length ? `; did you mean ${near.join(', ')}?` : ''}` });
        }
        else if (hits.length > 1) out.set(key, { state: 'ambiguous', reason: `${hits.length} definitions named ${loc.symbol} (lines ${hits.map((h) => h.startLine).join(', ')})` });
        else out.set(key, { state: 'resolved', hash: bodyHash(hits[0].text), line: hits[0].startLine, endLine: hits[0].endLine, root: read.root });
      }
    }
  }
  return out;
}
