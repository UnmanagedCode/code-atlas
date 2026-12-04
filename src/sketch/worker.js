// Worker thread: parses Mermaid sources with the viewer's Mermaid. Mermaid's sanitizer (DOMPurify) builds itself from
// `window` at import, so a DOM is set up first; it lives in this thread only, never on the backend's main thread.
import { parentPort } from 'node:worker_threads';
import { Window } from 'happy-dom';
import { MERMAID_CONFIG } from './config.js';

globalThis.window = new Window();
const mermaid = (await import('mermaid')).default;
mermaid.initialize(MERMAID_CONFIG);

parentPort.on('message', async ({ id, source }) => {
  try {
    const r = await mermaid.parse(source);
    parentPort.postMessage({ id, ok: true, diagramType: r ? r.diagramType : null });
  } catch (e) {
    // A TypeError or ReferenceError is the parser failing on its own, not a defect in the agent's source.
    if (e instanceof TypeError || e instanceof ReferenceError) parentPort.postMessage({ id, crash: e.message });
    else parentPort.postMessage({ id, ok: false, message: e instanceof Error ? e.message : String(e) });
  }
});
