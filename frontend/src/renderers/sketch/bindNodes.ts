// Click-through for a rendered sketch: every node the view's `nodes` table maps becomes a link (an element drills or
// opens its code; an anchor opens its code), tinted by kind and badged when stale. Nothing else in the SVG is bound.
import { formatAnchor } from '@shared/model/anchorString.js';
import type { ViewContext } from '@/lib/context';
import type { Anchor, ElementDoc, Status } from '@/lib/types';
import { isStale, STATUS_INFO } from '@/theme/status';
import { mermaidIdOf, type Family } from './nodeIds';

export interface BindDeps {
  family: Family;
  nodes: Record<string, { element?: string; anchor?: Anchor }>;
  ctx: ViewContext;
  docs: Map<string, ElementDoc>;
  onElement: (ref: string) => void;
  onAnchor: (href: string) => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function badge(g: SVGGElement, status: Status) {
  let box: DOMRect | { x: number; y: number; width: number; height: number };
  try { box = (g as SVGGraphicsElement).getBBox(); } catch { return; }
  const fo = document.createElementNS(SVG_NS, 'foreignObject');
  fo.setAttribute('class', 'atlas-sketch-badge');
  fo.setAttribute('x', String(box.x + box.width - 30));
  fo.setAttribute('y', String(box.y - 11));
  fo.setAttribute('width', '110');
  fo.setAttribute('height', '22');
  const span = document.createElement('span');
  span.className = 'atlas-badge';
  span.dataset.status = status;
  span.textContent = STATUS_INFO[status].label;
  fo.appendChild(span);
  g.appendChild(fo);
}

/** Binds the mapped nodes under `root`; returns how many rendered nodes each mapped id bound to. */
export function bindNodes(root: Element, deps: BindDeps): Map<string, number> {
  const bound = new Map<string, number>();
  for (const g of root.querySelectorAll<SVGGElement>('g[id]')) {
    const mid = mermaidIdOf(deps.family, g.id);
    const m = mid ? deps.nodes[mid] : undefined;
    if (!mid || !m) continue;
    bound.set(mid, (bound.get(mid) ?? 0) + 1);
    let status: Status | undefined;
    let label: string;
    let activate: () => void;
    if (m.element) {
      const ref = m.element;
      const info = deps.ctx.elements[ref];
      const doc = deps.docs.get(ref);
      status = info?.status;
      label = `${doc?.name ?? ref}${info?.drill ? ': opens a deeper view' : ''}`;
      if (doc?.kind) g.dataset.kind = doc.kind;
      activate = () => deps.onElement(ref);
    } else if (m.anchor) {
      const a = deps.ctx.anchors[formatAnchor(m.anchor)];
      status = a?.status;
      label = `${formatAnchor(m.anchor)}: open in the code editor`;
      activate = () => { if (a?.editorLink) deps.onAnchor(a.editorLink); };
    } else continue;
    g.classList.add('atlas-link');
    if (status) g.dataset.atlasStatus = status;
    g.setAttribute('role', 'link');
    g.setAttribute('tabindex', '0');
    g.setAttribute('aria-label', label);
    g.addEventListener('click', (e) => { e.stopPropagation(); activate(); });
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); activate(); } });
    if (status && isStale(status)) badge(g, status);
  }
  return bound;
}
