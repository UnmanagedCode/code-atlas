// Click-through for a rendered sketch's edges: every edge the view's `edges` table maps becomes a link (an arrow or a
// transition opening the code that performs it), outlined by status and badged when stale. The edge is found by the id
// Mermaid's own edge list gives it (`matchEdge`), never by parsing rendered strings, and is bound only when exactly one
// drawn path carries that id.
import { formatAnchor } from '@shared/model/anchorString.js';
import { matchEdge } from '@shared/sketch/edges.js';
import type { ViewContext } from '@/lib/context';
import type { SketchEdge, Status } from '@/lib/types';
import { isStale } from '@/theme/status';
import { badgeAt, badgeOnBox } from './badge';

export interface EdgeDeps {
  /** Mermaid's edge list for the source (`diagramEdges`). */
  edges: { id: string; from: string; to: string; label: string }[];
  mappings: SketchEdge[];
  ctx: ViewContext;
  onAnchor: (href: string) => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Binds the mapped edges under `root`; returns how many rendered edges each mapping index bound to. */
export function bindEdges(root: Element, deps: EdgeDeps): Map<number, number> {
  const bound = new Map<number, number>();
  deps.mappings.forEach((m, i) => {
    if (!m.anchor || typeof m.anchor !== 'object') return;
    const hit = matchEdge(m, deps.edges);
    if (hit.id === undefined) return;
    const id = CSS.escape(hit.id);
    const paths = root.querySelectorAll<SVGPathElement>(`path[data-edge="true"][data-id="${id}"]`);
    if (paths.length !== 1) return;
    const path = paths[0];
    const a = deps.ctx.anchors[formatAnchor(m.anchor)];
    const status: Status | undefined = a?.status;
    const activate = () => { if (a?.editorLink) deps.onAnchor(a.editorLink); };

    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'atlas-link atlas-sketch-edge');
    g.dataset.atlasEdge = String(i);
    if (status) g.dataset.atlasStatus = status;
    g.setAttribute('role', 'link');
    g.setAttribute('tabindex', '0');
    g.setAttribute('aria-label', `${m.from} → ${m.to}${m.label ? ` (${m.label})` : ''}: ${formatAnchor(m.anchor)}: open in the code editor`);
    g.addEventListener('click', (e) => { e.stopPropagation(); activate(); });
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); activate(); } });
    path.parentNode?.insertBefore(g, path);
    g.appendChild(path);
    // A wide transparent stroke over the arrow, so a thin line is easy to hit.
    const hitPath = document.createElementNS(SVG_NS, 'path');
    hitPath.setAttribute('class', 'atlas-sketch-edge-hit');
    hitPath.setAttribute('d', path.getAttribute('d') ?? '');
    hitPath.setAttribute('aria-hidden', 'true');
    g.appendChild(hitPath);
    bound.set(i, 1);

    // Only a labelled edge draws a label; clicking it opens the same code.
    const labelBox = root.querySelector(`g.label[data-id="${id}"]`)?.closest<SVGGElement>('g.edgeLabel') ?? null;
    if (labelBox) {
      labelBox.classList.add('atlas-sketch-edge-label');
      labelBox.dataset.atlasEdge = String(i);
      if (status) labelBox.dataset.atlasStatus = status;
      labelBox.addEventListener('click', (e) => { e.stopPropagation(); activate(); });
    }
    if (status && isStale(status)) {
      if (labelBox) badgeOnBox(labelBox, status, true, a?.approximate === true);
      else {
        try {
          const len = path.getTotalLength();
          const mid = path.getPointAtLength(len / 2);
          badgeAt(g, mid.x - 30, mid.y - 11, status, a?.approximate === true);
        } catch { /* a path the browser can't measure gets no badge, as a node whose box it can't measure */ }
      }
    }
  });
  return bound;
}
