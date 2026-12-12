// Main-thread client of the Mermaid parser worker (src/sketch/worker.js).
import { Worker } from 'node:worker_threads';
import { SKETCH_PARSE_BUDGET_MS } from '../limits.js';
import { edgeMappingOk, problem } from '../model/validate.js';
import { EDGE_FAMILIES } from './families.js';
import { matchEdge } from './edges.js';

/**
 * `parse(source, {edges})` resolves `{ok: true, diagramType, family, edges}` (`edges` is Mermaid's edge list when asked for, else []) or `{ok: false, message}`. It rejects when the parser itself fails (a worker
 * crash, error or exit), so a broken parser is never read as a valid sketch. The worker starts on first use.
 */
export function createSketchParser({ workerUrl = new URL('./worker.js', import.meta.url), budgetMs = SKETCH_PARSE_BUDGET_MS } = {}) {
  let worker = null;
  let nextId = 0;
  // id → {source, worker, resolve, reject, timer}: the requests awaiting a reply.
  const pending = new Map();

  // The worker holds the process open only while a parse is awaited. Attaching a `message` listener refs it, so this
  // runs after the listeners are in place and after every settle.
  const idle = (w) => {
    if ([...pending.values()].some((p) => p.worker === w)) w.ref();
    else w.unref();
  };

  const settle = (id, fn) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    clearTimeout(p.timer);
    fn(p);
    idle(p.worker);
  };

  // The parser itself failed: every request on `w` rejects. Events of a worker already replaced are ignored.
  const fail = (w, err) => {
    if (worker !== w) return;
    worker = null;
    w.terminate();
    for (const id of [...pending.keys()]) if (pending.get(id).worker === w) settle(id, (p) => p.reject(err));
  };

  const spawn = () => {
    const w = new Worker(workerUrl);
    w.on('message', (m) => {
      if (worker !== w) return;
      settle(m.id, (p) => (m.crash !== undefined ? p.reject(new Error(`sketch parser worker crashed: ${m.crash}`)) : p.resolve(m.ok ? { ok: true, diagramType: m.diagramType, family: m.family, edges: m.edges } : { ok: false, message: m.message })));
    });
    w.on('error', (e) => fail(w, new Error(`sketch parser worker failed: ${e?.message ?? e}`)));
    w.on('exit', (code) => fail(w, new Error(`sketch parser worker exited with code ${code}`)));
    w.unref();
    return w;
  };

  const dispatch = (id) => {
    const p = pending.get(id);
    worker ??= spawn();
    p.worker = worker;
    p.timer = setTimeout(() => timeout(id), budgetMs);
    idle(worker);
    worker.postMessage({ id, source: p.source, edges: p.edges });
  };

  // Only the timed-out request is a parse failure. Its worker is terminated (a hung parse blocks everything behind it),
  // and the requests that were waiting on it go to a fresh worker, each with a new budget of its own.
  const timeout = (id) => {
    const hung = pending.get(id).worker;
    settle(id, (p) => p.resolve({ ok: false, message: `Mermaid did not finish parsing within ${budgetMs} ms` }));
    if (worker === hung) worker = null;
    hung.terminate();
    for (const [other, p] of [...pending]) {
      if (p.worker !== hung) continue;
      clearTimeout(p.timer);
      dispatch(other);
    }
  };

  return {
    parse(source, { edges = false } = {}) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, { source, edges, worker: null, resolve, reject, timer: null });
        dispatch(id);
      });
    },
  };
}

const defaultParser = createSketchParser();
export const parseSketch = (source, opts) => defaultParser.parse(source, opts);

/** One SKETCH_PARSE_ERROR problem per sketch view whose stored source Mermaid cannot parse. */
export async function sketchProblems(model, memo = null) {
  const sketches = [...model.views.values()].filter((v) => v.doc?.tier === 'sketch' && typeof v.source === 'string');
  // `memo` (a Map a caller keeps for one call) parses each distinct source once across several models of one atlas.
  const parse = (v) => {
    const edges = mapsEdges(v.doc);
    if (!memo) return parseSketch(v.source, { edges });
    const key = `${edges ? 1 : 0}\u0000${v.source}`;
    if (!memo.has(key)) memo.set(key, parseSketch(v.source, { edges }));
    return memo.get(key);
  };
  const results = await Promise.all(sketches.map(parse));
  // Path `$`, not a line: Mermaid's reported line numbers are unreliable, and a problem's identity needs a stable path.
  return sketches.flatMap((v, i) => (results[i].ok
    ? sketchEdgeProblems(v.file, v.doc, v.source, results[i])
    : [problem('SKETCH_PARSE_ERROR', v.sourceFile, '$', results[i].message)]));
}

/** Whether a sketch's JSON maps any edge, which is what makes the parse list Mermaid's edges. */
export const mapsEdges = (doc) => Array.isArray(doc?.edges) && doc.edges.length > 0;

const labelList = (labels) => labels.map((l) => (l === '' ? '(no label)' : `'${l}'`)).join(', ');

/**
 * The problems of a sketch's `edges` against its parsed source (`source` is the Mermaid text, `parsed` a parse that asked for edges):
 * an unsupported diagram, a mapping that picks no edge, several, or an edge another mapping already picked.
 * Mappings that fail the static checks (edgeMappingOk) are skipped: they already have their problem.
 */
export function sketchEdgeProblems(file, doc, source, parsed) {
  if (!parsed.ok || !mapsEdges(doc)) return [];
  if (!EDGE_FAMILIES.includes(parsed.family)) {
    return [problem('SKETCH_EDGE_UNSUPPORTED', file, '$.edges', `edges are anchored only in flowchart (or graph) and stateDiagram sources; this source is a ${parsed.diagramType} diagram`)];
  }
  const out = [];
  const picked = new Map();
  doc.edges.forEach((e, i) => {
    if (!edgeMappingOk(e, source)) return;
    const m = matchEdge(e, parsed.edges);
    const path = `$.edges[${i}]`;
    const pair = `'${e.from}' to '${e.to}'`;
    if (m.none) {
      out.push(problem('SKETCH_EDGE_ABSENT', file, path, `no edge from ${pair}${e.label ? ` labelled '${e.label}'` : ''} in the Mermaid source${(m.labels ?? []).length ? `; the edges from '${e.from}' to '${e.to}' are labelled ${labelList(m.labels)}` : ''}`));
    } else if (m.many) {
      out.push(problem('SKETCH_EDGE_AMBIGUOUS', file, path, e.label === undefined
        ? `${m.many} edges run from ${pair} (labelled ${labelList(m.labels)}): set 'label' to the text of the one you mean`
        : `${m.many} edges from ${pair} are labelled '${e.label}': give them different labels in the Mermaid source`));
    } else if (picked.has(m.id)) {
      out.push(problem('REF_DUPLICATE', file, path, `edges[${i}] picks the same edge as edges[${picked.get(m.id)}]`));
    } else picked.set(m.id, i);
  });
  return out;
}
