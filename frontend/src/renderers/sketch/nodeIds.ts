// How Mermaid's rendered node ids map back to the ids in the source, per supported diagram type (pinned in
// docs/canvas.md and checked against the real Mermaid by the harness's sketch-ids scenario). Each pattern is anchored at
// the end, so the per-render prefix Mermaid adds is tolerated; Mermaid ids hold no '-' (MERMAID_ID_RE), so the capture is exact.

const ID = '([A-Za-z_][A-Za-z0-9_]*)';

/** Supported family → the rendered-id pattern. */
export const NODE_ID_PATTERNS = {
  flowchart: new RegExp(`(?:^|-)flowchart-${ID}-\\d+$`),
  state: new RegExp(`(?:^|-)state-${ID}-\\d+$`),
  class: new RegExp(`(?:^|-)classId-${ID}-\\d+$`),
  er: new RegExp(`(?:^|-)entity-${ID}-\\d+$`),
} as const;

export type Family = keyof typeof NODE_ID_PATTERNS;

/** The supported family of Mermaid's `diagramType` (from mermaid.parse), or null when click-through is not supported. */
export function familyOf(diagramType: string): Family | null {
  if (/^(flowchart|graph)/.test(diagramType)) return 'flowchart';
  if (/^state/.test(diagramType)) return 'state';
  if (/^class/.test(diagramType)) return 'class';
  if (/^er(Diagram)?$/.test(diagramType)) return 'er';
  return null;
}

/** The Mermaid node id a rendered element id stands for, or null. */
export function mermaidIdOf(family: Family, renderedId: string): string | null {
  return NODE_ID_PATTERNS[family].exec(renderedId)?.[1] ?? null;
}
