// The Mermaid settings that change what parses. The viewer (frontend/src/renderers/sketch/SketchView.tsx) and the
// backend's parser worker (src/sketch/worker.js) both read this, so a source the backend accepts is one the viewer parses.
/** @type {import('mermaid').MermaidConfig} */
export const MERMAID_CONFIG = { startOnLoad: false, securityLevel: 'loose', flowchart: { htmlLabels: true } };
