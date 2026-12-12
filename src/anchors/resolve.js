// Anchor locations → what the code says now (docs/anchors.md). Reads each source once per call, one batch per target.
import { createHash } from 'node:crypto';
import { Refusal } from '../refusals.js';
import { readDefinitions } from './read.js';
import { nearDefinitions } from './suggest.js';
import { bodyHash, fileBody, legacyBodyHash, normalizeDefinition, textHash } from './symbols.js';

// `absent` marks a missing that names nothing yet (no file, no definition), which a transition may read as `planned`.
const FILE_STATES = {
  missing: ['missing', 'no such file', true],
  outside: ['missing', 'the path leads outside the checkout'],
  'not-file': ['missing', 'not a regular file'],
  'too-large': ['unsupported', 'the file is larger than SOURCE_MAX_BYTES'],
};

/** The git blob id of `bytes`: what `git hash-object` prints for a file with these bytes. */
export const blobId = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/**
 * Resolves `locations`, a Map from key to `{source, path, symbol?, legacy?}` where `source` names the checkout to read
 * ('self' or a project name) and `legacy` asks for the old-scheme hash too (the stored hash is an old-scheme one). `readSources(source, paths)` → `{root, results}` (execStore.js readSources).
 * Returns a Map from key to `{state: 'resolved', hash, legacyHash?, line, endLine, lineCount?, blob, body, members, approximate?}` or
 * `{state, reason, absent?, approximate?}`, state being one of missing | ambiguous | unreachable | unsupported; `absent` is true on a
 * `missing` whose file does not exist or has no definition of that name (not one leading outside the checkout or to a non-file). `blob` is the file's git blob
 * id, `body` its normalised `{lines, rows}` (symbols.js normalize), `members` the definitions nested in the hit
 * (`[{qname, startLine, endLine}]`); all three feed the change description (change.js) and are never emitted. `approximate` is
 * true on every symbol location read by the grammar-free text fallback (textDefinitions.js): its hash is a `t1:` one.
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
        const [state, reason, absent] = FILE_STATES[r.status];
        for (const [key] of locs) out.set(key, { state, reason, ...(absent ? { absent } : {}) });
        continue;
      }
      const text = r.bytes.toString('utf8');
      const blob = blobId(r.bytes);
      let defs = null;
      let marks = null;
      let approximate = false;
      let defsWhy = null;
      for (const [key, loc] of locs) {
        if (!loc.symbol) {
          const body = fileBody(text, p);
          out.set(key, { state: 'resolved', hash: bodyHash(body.lines), ...(loc.legacy ? { legacyHash: legacyBodyHash(text) } : {}), line: 1, endLine: null, lineCount: (text.match(/\n/g) ?? []).length + (text === '' || text.endsWith('\n') ? 0 : 1), blob, body, members: [] });
          continue;
        }
        if (!defs && !defsWhy) {
          const read = await readDefinitions(text, p, parseOptions);
          if (read.why) defsWhy = read.why;
          else ({ defs, marks, approximate } = read);
        }
        if (defsWhy) { out.set(key, { state: 'unsupported', reason: defsWhy }); continue; }
        const mark = approximate ? { approximate: true } : {};
        const hits = defs.filter((d) => d.qname === loc.symbol);
        if (hits.length === 0) {
          const near = nearDefinitions(defs.map((d) => d.qname), loc.symbol);
          out.set(key, { state: 'missing', absent: true, reason: `${approximate ? `no declaration named ${loc.symbol} found by text match` : `no definition named ${loc.symbol}`}${near.length ? `; did you mean ${near.join(', ')}?` : ''}`, ...mark });
        }
        else if (hits.length > 1) out.set(key, { state: 'ambiguous', reason: `${hits.length} definitions named ${loc.symbol} (lines ${hits.map((h) => h.startLine).join(', ')})`, ...mark });
        else {
          const hit = hits[0];
          const body = normalizeDefinition(hit, marks);
          const members = defs.filter((d) => d.qname.startsWith(`${loc.symbol}.`)).map((d) => ({ qname: d.qname, startLine: d.startLine, endLine: d.endLine }));
          out.set(key, { state: 'resolved', hash: approximate ? textHash(body.lines) : bodyHash(body.lines), ...(loc.legacy ? { legacyHash: legacyBodyHash(hit.text) } : {}), line: hit.startLine, endLine: hit.endLine, blob, body, members, ...mark });
        }
      }
    }
  }
  return out;
}
