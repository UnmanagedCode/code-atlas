// Main-thread client of the Mermaid parser worker (src/sketch/worker.js).
import { Worker } from 'node:worker_threads';
import { SKETCH_PARSE_BUDGET_MS } from '../limits.js';
import { problem } from '../model/validate.js';

/**
 * `parse(source)` resolves `{ok: true}` or `{ok: false, message}`. It rejects when the parser itself fails (a worker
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
      settle(m.id, (p) => (m.crash !== undefined ? p.reject(new Error(`sketch parser worker crashed: ${m.crash}`)) : p.resolve(m.ok ? { ok: true } : { ok: false, message: m.message })));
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
    worker.postMessage({ id, source: p.source });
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
    parse(source) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, { source, worker: null, resolve, reject, timer: null });
        dispatch(id);
      });
    },
  };
}

const defaultParser = createSketchParser();
export const parseSketch = (source) => defaultParser.parse(source);

/** One SKETCH_PARSE_ERROR problem per sketch view whose stored source Mermaid cannot parse. */
export async function sketchProblems(model) {
  const sketches = [...model.views.values()].filter((v) => v.doc?.tier === 'sketch' && typeof v.source === 'string');
  const results = await Promise.all(sketches.map((v) => parseSketch(v.source)));
  // Path `$`, not a line: Mermaid's reported line numbers are unreliable, and a problem's identity needs a stable path.
  return sketches.flatMap((v, i) => (results[i].ok ? [] : [problem('SKETCH_PARSE_ERROR', v.sourceFile, '$', results[i].message)]));
}
