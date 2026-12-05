// Worker thread: parses Mermaid sources with the viewer's Mermaid. Mermaid's sanitizer (DOMPurify) builds itself from
// `window` at import, so a DOM is set up first; it lives in this thread only, never on the backend's main thread.
import { parentPort } from 'node:worker_threads';
import { Window } from 'happy-dom';
import { MERMAID_CONFIG } from './config.js';
import { diagramEdges } from './edges.js';
import { familyOf } from './families.js';

globalThis.window = new Window();
const mermaid = (await import('mermaid')).default;
mermaid.initialize(MERMAID_CONFIG);

parentPort.on('message', async ({ id, source, edges }) => {
  try {
    const r = await mermaid.parse(source);
    const diagramType = r ? r.diagramType : null;
    // The edge list is read only when asked: a change in Mermaid's internals then breaks only the views that map edges.
    const listed = edges ? await diagramEdges(mermaid, source) : { family: familyOf(diagramType ?? ''), edges: [] };
    parentPort.postMessage({ id, ok: true, diagramType, family: listed.family, edges: listed.edges });
  } catch (e) {
    // A TypeError or ReferenceError is the parser failing on its own, not a defect in the agent's source.
    if (e instanceof TypeError || e instanceof ReferenceError) parentPort.postMessage({ id, crash: e.message });
    else parentPort.postMessage({ id, ok: false, message: e instanceof Error ? e.message : String(e) });
  }
});
