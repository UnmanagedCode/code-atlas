// Element activation: the one click rule map nodes, flow participants, sketch nodes and canvas elements share
// (docs/canvas.md → Toolkit behaviour): drill if the element has a drill view, else open its primary anchor, else
// just select it.
import type { ViewContext } from './context';
import { atlasRoute, drillTo } from './route';
import type { Route } from './route';

export interface Nav {
  /** The current route. */
  route: () => Route;
  /** Navigates (pushState). */
  go: (r: Route) => void;
}

/**
 * Opens `href` (a `cc.internal` file link (`#open/file/`)) the way a link click does: cc's plugin bridge claims plain clicks on
 * `cc.internal` links, whatever their target. `_blank` keeps the viewer when no bridge is there (standalone).
 */
export function openLink(href: string): void {
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.hidden = true;
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
  }
}

/**
 * Navigates to `ref`'s drill view, switching to its project's main checkout for a `<project>:<id>` element; the view left
 * joins the trail. A drill within the atlas keeps its transition mode; one into another atlas leaves it. False when it has none.
 */
export function drill(ref: string, ctx: ViewContext, nav: Nav): boolean {
  const d = ctx.elements[ref]?.drill;
  if (!d) return false;
  const from = nav.route();
  nav.go(drillTo(from, d.project ? { project: d.project, view: d.view } : { ...atlasRoute(from), view: d.view }));
  return true;
}

/** Selects `ref` in the current view (the Inspector shows it). Focus follows the selection: kept on another element, dropped with none. */
export function select(ref: string | undefined, nav: Nav): void {
  const r = nav.route();
  nav.go({ ...r, el: ref, focus: ref ? r.focus : undefined });
}

/** Turns the map's neighbourhood focus on (for the selected element) or off. */
export function setFocus(on: boolean, nav: Nav): void {
  const r = nav.route();
  nav.go({ ...r, focus: on && r.el ? true : undefined });
}

export function activateElement(ref: string, ctx: ViewContext, nav: Nav): void {
  if (drill(ref, ctx, nav)) return;
  const link = ctx.elements[ref]?.primary?.editorLink;
  if (link) openLink(link);
  select(ref, nav);
}

/** Shows type `type` in class view `view` (a sequence view's type participant): a drill, so the view left joins the trail; the type is selected. */
export function showType(view: string, type: string, nav: Nav): void {
  const from = nav.route();
  nav.go(drillTo(from, { ...atlasRoute(from), view, el: type }));
}
