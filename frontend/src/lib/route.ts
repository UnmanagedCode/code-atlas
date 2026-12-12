// The viewer's state is its own query string (docs/protocol.md → Deep links): `atlas=cross` | `project` [+ `worktree`],
// then `view`, then the drill `trail` (one param per ancestor), then `el`, then `focus`, then `transition`, then `side`, then
// `render`, then `snapshot`. Written with pushState (cc's bridge demotes it to replaceState); read on load and on popstate,
// which is how cc's `navigate` arrives. The hash is never touched.
import { useEffect, useSyncExternalStore } from 'react';
import type { Target } from './types';

/** A view in an atlas (`atlas` is a `targetKey`): one level of the drill trail. */
export interface Step { atlas: string; view: string }

/**
 * `focus`: the map shows only `el` and its neighbours; it is meaningful (and kept) only with `el`.
 * `trail`: the drill ancestors of `view`, root first; unique, never containing the current view, kept only with `view`.
 * `render`: headless render mode (`render=1`, set only by render_view): the page draws the view's stage alone; kept only with `view`.
 * `snapshot`: (`snapshot=1`, set only by render_view): the page's data is the render's own read, so it loads only the shown atlas's read and view (no atlas list, probes or check); kept only with `view`.
 * `transition`: transition mode: the atlas's transition with this id, shown as its after picture; kept with an atlas.
 * `side`: `before` shows the base picture of the transition's views; kept only with `transition` (after, the default, is never written).
 */
export interface Route { atlas?: 'cross'; project?: string; worktree?: string; view?: string; trail?: Step[]; el?: string; focus?: true; transition?: string; side?: 'before'; render?: true; snapshot?: true }

const val = (p: URLSearchParams, k: string) => {
  const v = p.get(k);
  return v === null || v === '' ? undefined : v;
};

/** `path` with `s` visited: a step already on the path cuts the path back to it, else `s` is appended. */
export function visit(path: Step[], s: Step): Step[] {
  const i = path.findIndex((x) => x.atlas === s.atlas && x.view === s.view);
  return i < 0 ? [...path, s] : path.slice(0, i + 1);
}

/** The inverse of `targetKey`; null for anything it does not produce. */
export function parseTargetKey(key: string): Target | null {
  if (key === 'cross') return { scope: 'cross' };
  if (!key.startsWith('p:')) return null;
  const rest = key.slice(2);
  const slash = rest.indexOf('/');
  const project = slash < 0 ? rest : rest.slice(0, slash);
  const worktree = slash < 0 ? null : rest.slice(slash + 1);
  if (!project || worktree === '') return null;
  return { scope: 'project', project, worktree };
}

/** The route a query string names; unknown keys and an `atlas` other than `cross` are ignored. */
export function parseRoute(search: string): Route {
  const p = new URLSearchParams(search);
  const r: Route = {};
  if (p.get('atlas') === 'cross') r.atlas = 'cross';
  else {
    const project = val(p, 'project');
    if (project) {
      r.project = project;
      const worktree = val(p, 'worktree');
      if (worktree) r.worktree = worktree;
    }
  }
  const view = val(p, 'view');
  if (view && (r.atlas || r.project)) {
    r.view = view;
    const own = targetKey(targetOf(r)!);
    let path: Step[] = [];
    for (const entry of p.getAll('trail')) {
      const at = entry.indexOf('@');
      const v = at < 0 ? entry : entry.slice(0, at);
      const key = at < 0 ? own : entry.slice(at + 1);
      if (v && parseTargetKey(key)) path = visit(path, { atlas: key, view: v });
    }
    const trail = visit(path, { atlas: own, view }).slice(0, -1);
    if (trail.length) r.trail = trail;
  }
  const el = val(p, 'el');
  if (el && (r.atlas || r.project)) r.el = el;
  if (r.el && p.get('focus') === '1') r.focus = true;
  const transition = val(p, 'transition');
  if (transition && (r.atlas || r.project)) r.transition = transition;
  if (r.transition && p.get('side') === 'before') r.side = 'before';
  if (r.view && p.get('render') === '1') r.render = true;
  if (r.view && p.get('snapshot') === '1') r.snapshot = true;
  return r;
}

/** The canonical query string for `r` (`?…`, or '' for the landing page). */
export function buildSearch(r: Route): string {
  const p = new URLSearchParams();
  if (r.atlas === 'cross') p.set('atlas', 'cross');
  else if (r.project) {
    p.set('project', r.project);
    if (r.worktree) p.set('worktree', r.worktree);
  }
  if (r.atlas || r.project) {
    if (r.view) {
      p.set('view', r.view);
      const own = targetKey(targetOf(r)!);
      for (const t of r.trail ?? []) p.append('trail', t.atlas === own ? t.view : `${t.view}@${t.atlas}`);
    }
    if (r.el) p.set('el', r.el);
    if (r.el && r.focus) p.set('focus', '1');
    if (r.transition) p.set('transition', r.transition);
    if (r.transition && r.side === 'before') p.set('side', 'before');
    if (r.view && r.render) p.set('render', '1');
    if (r.view && r.snapshot) p.set('snapshot', '1');
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/**
 * The canonical search for `search` when it carries cc's menu keys (`ccProject`, `ccWorktree`), else null. Those are
 * taken as `project`/`worktree` unless the query already names a canonical `project`.
 */
export function normalise(search: string): string | null {
  const p = new URLSearchParams(search);
  if (!p.has('ccProject') && !p.has('ccWorktree')) return null;
  const r = parseRoute(search);
  if (!r.atlas && !r.project) {
    const project = val(p, 'ccProject');
    if (project) {
      r.project = project;
      const worktree = val(p, 'ccWorktree');
      if (worktree) r.worktree = worktree;
      return buildSearch({ ...r, view: val(p, 'view'), el: val(p, 'el') });
    }
  }
  return buildSearch(r);
}

/** The atlas a route names, or null on the landing page. */
export function targetOf(r: Route): Target | null {
  if (r.atlas === 'cross') return { scope: 'cross' };
  if (r.project) return { scope: 'project', project: r.project, worktree: r.worktree ?? null };
  return null;
}

/** The route fields that name `t` (no view, no element). */
export function routeOf(t: Target): Route {
  return t.scope === 'cross' ? { atlas: 'cross' } : { project: t.project, ...(t.worktree ? { worktree: t.worktree } : {}) };
}

/** The route fields that name `r`'s atlas and its transition mode (`transition`, `side`): where a list of the atlas's views or elements navigates. */
export function atlasRoute(r: Route): Route {
  const t = targetOf(r);
  if (!t) return {};
  return { ...routeOf(t), ...(r.transition ? { transition: r.transition, ...(r.side ? { side: r.side } : {}) } : {}) };
}

/** A stable key for an atlas: `cross`, `p:<project>` or `p:<project>/<worktree>`. */
export function targetKey(t: Target): string {
  return t.scope === 'cross' ? 'cross' : `p:${t.project}${t.worktree ? `/${t.worktree}` : ''}`;
}

/** `to`, reached by drilling from `from`: its trail is `from`'s plus `from`'s own view, cut back if `to` is an ancestor. */
export function drillTo(from: Route, to: Route): Route {
  const f = targetOf(from);
  const t = targetOf(to);
  if (!f || !t || !from.view || !to.view) return to;
  const path = [...(from.trail ?? []), { atlas: targetKey(f), view: from.view }];
  const trail = visit(path, { atlas: targetKey(t), view: to.view }).slice(0, -1);
  return trail.length ? { ...to, trail } : to;
}

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const urlFor = (r: Route) => buildSearch(r) || location.pathname;

/** Navigates to `r`: one pushState (cc's bridge makes it a replace). */
export function navigate(r: Route): void {
  if (buildSearch(r) === location.search) return;
  history.pushState(null, '', urlFor(r));
  emit();
}

/** Replaces the current history entry with `r` (no new entry: Back must not return to a route the viewer just left). */
export function replaceRoute(r: Route): void {
  if (buildSearch(r) === location.search) return;
  history.replaceState(null, '', urlFor(r));
  emit();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener('popstate', onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('popstate', onChange);
  };
}

/** Rewrites cc's menu keys into the canonical query in place: exactly one replaceState, and only when needed. */
export function normaliseLocation(): void {
  const next = normalise(location.search);
  if (next !== null) history.replaceState(null, '', next || location.pathname);
}

/**
 * The current route; re-renders on navigate and popstate. On load and on every popstate the location is normalised,
 * and `onArrive` runs (a route arriving from outside: cc's navigate, Back).
 */
export function useRoute(onArrive?: () => void): Route {
  useEffect(() => {
    normaliseLocation();
    const pop = () => {
      normaliseLocation();
      onArrive?.();
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, [onArrive]);
  const search = useSyncExternalStore(subscribe, () => location.search);
  return parseRoute(normalise(search) ?? search);
}
