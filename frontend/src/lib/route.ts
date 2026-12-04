// The viewer's state is its own query string (docs/protocol.md → Deep links): `atlas=cross` | `project` [+ `worktree`],
// then `view`, then `el`. Written with pushState (cc's bridge demotes it to replaceState); read on load and on popstate,
// which is how cc's `navigate` arrives. The hash is never touched.
import { useEffect, useSyncExternalStore } from 'react';
import type { Target } from './types';

/** `focus`: the map shows only `el` and its neighbours; it is meaningful (and kept) only with `el`. */
export interface Route { atlas?: 'cross'; project?: string; worktree?: string; view?: string; el?: string; focus?: true }

const val = (p: URLSearchParams, k: string) => {
  const v = p.get(k);
  return v === null || v === '' ? undefined : v;
};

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
  if (view && (r.atlas || r.project)) r.view = view;
  const el = val(p, 'el');
  if (el && (r.atlas || r.project)) r.el = el;
  if (r.el && p.get('focus') === '1') r.focus = true;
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
    if (r.view) p.set('view', r.view);
    if (r.el) p.set('el', r.el);
    if (r.el && r.focus) p.set('focus', '1');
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

/** A stable key for an atlas: `cross`, `p:<project>` or `p:<project>/<worktree>`. */
export function targetKey(t: Target): string {
  return t.scope === 'cross' ? 'cross' : `p:${t.project}${t.worktree ? `/${t.worktree}` : ''}`;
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
