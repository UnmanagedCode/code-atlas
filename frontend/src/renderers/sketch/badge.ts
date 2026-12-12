// The stale badge a bound sketch node or edge carries: a foreignObject holding the viewer's status pill.
import type { Status } from '@/lib/types';
import { STATUS_INFO } from '@/theme/status';
import { APPROXIMATE_TITLE } from '@/components/ApproximateMark';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Puts the status pill into `parent`, its top-left corner at (x, y) in the parent's coordinates. */
export function badgeAt(parent: SVGElement, x: number, y: number, status: Status, approximate = false) {
  const fo = document.createElementNS(SVG_NS, 'foreignObject');
  fo.setAttribute('class', 'atlas-sketch-badge');
  fo.setAttribute('x', String(x));
  fo.setAttribute('y', String(y));
  fo.setAttribute('width', '110');
  fo.setAttribute('height', '22');
  const span = document.createElement('span');
  span.className = 'atlas-badge';
  span.dataset.status = status;
  span.textContent = approximate ? `≈ ${STATUS_INFO[status].label}` : STATUS_INFO[status].label;
  if (approximate) span.title = APPROXIMATE_TITLE;
  fo.appendChild(span);
  parent.appendChild(fo);
}

/**
 * The badge on a node's or label's box, over its top right corner; `above` lifts it clear of the box, for a label whose
 * text it would cover. Skipped where the box can't be measured.
 */
export function badgeOnBox(g: SVGGElement, status: Status, above = false, approximate = false) {
  let box: DOMRect | { x: number; y: number; width: number; height: number };
  try { box = (g as SVGGraphicsElement).getBBox(); } catch { return; }
  badgeAt(g, box.x + box.width - 30, box.y - (above ? 24 : 11), status, approximate);
}
