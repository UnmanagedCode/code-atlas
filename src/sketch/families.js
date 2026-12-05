// The Mermaid diagram families a sketch can link into. Shared by the backend (src/sketch) and the viewer
// (frontend/src/renderers/sketch), so both agree on which diagram types their node and edge links cover.

/** The supported family of Mermaid's `diagramType` (from mermaid.parse), or null when click-through is not supported. */
/** @param {string} diagramType @returns {'flowchart' | 'state' | 'class' | 'er' | null} */
export function familyOf(diagramType) {
  if (/^(flowchart|graph)/.test(diagramType)) return 'flowchart';
  if (/^state/.test(diagramType)) return 'state';
  if (/^class/.test(diagramType)) return 'class';
  if (/^er(Diagram)?$/.test(diagramType)) return 'er';
  return null;
}

/** The families whose edges a sketch can anchor. */
export const EDGE_FAMILIES = ['flowchart', 'state'];
