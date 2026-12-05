// The header breadcrumb: the atlas, the drill trail, the current view; and how a long one collapses.
import { parseTargetKey, routeOf, targetKey, targetOf, type Route } from './route';
import type { Target } from './types';

/** Levels shown after the `…` menu, besides the current view. */
export const TRAIL_TAIL = 3;

/** `to` is where a click goes; the current crumb has none. `lead` crumbs (the atlas, its project) never collapse. */
export interface TrailCrumb { label: string; to?: Route; lead?: true }

export interface CrumbLabels {
  atlas: (t: Target) => string;
  view: (t: Target, view: string) => string;
  element: (ref: string) => string;
}

export function crumbsFor(route: Route, labels: CrumbLabels): TrailCrumb[] {
  const current = targetOf(route);
  if (!current) return [];
  const trail = route.trail ?? [];
  const steps = trail.map((s) => ({ ...s, t: parseTargetKey(s.atlas) ?? current }));
  const root = steps[0]?.t ?? current;
  const out: TrailCrumb[] = [];
  if (root.scope === 'project' && root.worktree) out.push({ label: root.project, to: { project: root.project }, lead: true });
  out.push({ label: labels.atlas(root), to: routeOf(root), lead: true });
  let at = root;
  steps.forEach((s, i) => {
    if (targetKey(s.t) !== targetKey(at)) {
      out.push({ label: labels.atlas(s.t), to: routeOf(s.t) });
      at = s.t;
    }
    out.push({ label: labels.view(s.t, s.view), to: { ...routeOf(s.t), view: s.view, ...(i ? { trail: trail.slice(0, i) } : {}) } });
  });
  if (targetKey(current) !== targetKey(at)) out.push({ label: labels.atlas(current), to: routeOf(current) });
  if (route.view) out.push({ label: labels.view(current, route.view) });
  else if (route.el) out.push({ label: labels.element(route.el) });
  return out;
}

/**
 * Splits crumbs for display: the lead crumbs, the older levels the `…` menu holds, and the last `TRAIL_TAIL` levels plus
 * the current one. The menu appears only when it would hide at least two levels.
 */
export function collapseCrumbs<T extends { lead?: true }>(crumbs: T[]): { lead: T[]; hidden: T[]; tail: T[] } {
  const lead = crumbs.filter((c) => c.lead);
  const rest = crumbs.filter((c) => !c.lead);
  if (rest.length - 1 - TRAIL_TAIL < 2) return { lead, hidden: [], tail: rest };
  const cut = rest.length - 1 - TRAIL_TAIL;
  return { lead, hidden: rest.slice(0, cut), tail: rest.slice(cut) };
}
