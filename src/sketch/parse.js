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
  const pending = new Map();

  // The worker holds the process open only while a parse is awaited. Attaching a `message` listener refs it, so this
  // runs after the listeners are in place and after every settle.
  const idle = (w) => {
    if ([...pending.values()].some((p) => p.worker === w)) w.ref();
    else w.unref();
  };

  const drop = (w, err) => {
    if (worker === w) worker = null;
    w.terminate();
    for (const [id, p] of [...pending]) {
      if (p.worker !== w) continue;
      pending.delete(id);
      clearTimeout(p.timer);
      err ? p.reject(err) : p.resolve({ ok: false, message: p.timeoutMessage });
    }
  };

  const settle = (id, w, fn) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    clearTimeout(p.timer);
    fn(p);
    idle(w);
  };

  const spawn = () => {
    const w = new Worker(workerUrl);
    w.on('message', (m) => {
      settle(m.id, w, (p) => (m.crash !== undefined ? p.reject(new Error(`sketch parser worker crashed: ${m.crash}`)) : p.resolve(m.ok ? { ok: true } : { ok: false, message: m.message })));
    });
    w.on('error', (e) => drop(w, new Error(`sketch parser worker failed: ${e?.message ?? e}`)));
    w.on('exit', (code) => drop(w, new Error(`sketch parser worker exited with code ${code}`)));
    w.unref();
    return w;
  };

  return {
    parse(source) {
      worker ??= spawn();
      const w = worker;
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timeoutMessage = `Mermaid did not finish parsing within ${budgetMs} ms`;
        // A timed-out worker is terminated: the one that hung cannot serve the next call.
        const timer = setTimeout(() => {
          settle(id, w, (p) => p.resolve({ ok: false, message: timeoutMessage }));
          drop(w, new Error('sketch parser worker terminated'));
        }, budgetMs);
        pending.set(id, { worker: w, resolve, reject, timer, timeoutMessage });
        idle(w);
        w.postMessage({ id, source });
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
