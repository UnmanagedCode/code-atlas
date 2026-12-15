// The viewer's data: the atlas list, a per-session probe of each atlas (its read), and the current atlas's check and
// view. Nothing polls: a re-check (the button, or a route arriving from cc) reloads what is shown. A transition's after
// picture is cached apart from the base, under `dataKey` (`<atlas key>~<transition>`); epochs stay per atlas.
import { useSyncExternalStore } from 'react';
import { ApiError, api } from '@/lib/api';
import { targetKey } from '@/lib/route';
import type { AtlasReply, AtlasesReply, CheckReply, Target, ViewReply } from '@/lib/types';

export interface Load<T> { status: 'loading' | 'ready' | 'error'; data?: T; error?: ApiError }

export interface StoreState {
  atlases: Load<AtlasesReply>;
  /** data key (`dataKey`) → its read (the probe, for an atlas key). */
  reads: Record<string, Load<AtlasReply>>;
  /** data key → its check (drift of every view; a transition's conformance). */
  checks: Record<string, Load<CheckReply>>;
  /** `<data key>#<view id>` → the view. */
  views: Record<string, Load<ViewReply>>;
  /** Projects whose worktree rows are expanded. */
  expanded: Record<string, boolean>;
}

const PROBE_CONCURRENCY = 3;

const asError = (e: unknown): ApiError => (e instanceof ApiError ? e : new ApiError(String((e as Error)?.message ?? e), 0, null));

/** The cache key of `t`'s data: its atlas key, or `<atlas key>~<transition>` for a transition's after picture. */
export const dataKey = (t: Target, transition?: string) => (transition ? `${targetKey(t)}~${transition}` : targetKey(t));
export const viewKey = (t: Target, view: string, transition?: string) => `${dataKey(t, transition)}#${view}`;

export class AtlasStore {
  private state: StoreState = { atlases: { status: 'loading' }, reads: {}, checks: {}, views: {}, expanded: {} };
  private listeners = new Set<() => void>();
  private updateListeners = new Set<() => void>();
  private queue: Target[] = [];
  private running = 0;
  /** Loads of what the page shows (a read, a view) under way: background probes wait for them. */
  private foreground = 0;
  /** The atlas and view the route names, set by `select` and `ensureView`: a refresh reloads these rather than dropping them. */
  private shown: { t: Target; view?: string; transition?: string; check: boolean } | null = null;
  /** atlas key → how many times its cached data was dropped: a load that began before a drop must not write back what it fetched. */
  private epochs = new Map<string, number>();
  private generation = 0;

  getState = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  /** `fn` runs after every re-check (the canvas host's onUpdate). */
  onUpdate = (fn: () => void) => {
    this.updateListeners.add(fn);
    return () => this.updateListeners.delete(fn);
  };

  private epochOf = (k: string) => this.epochs.get(k) ?? 0;

  private set(patch: Partial<StoreState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }
  private setIn<K extends 'reads' | 'checks' | 'views'>(key: K, k: string, v: StoreState[K][string]) {
    this.set({ [key]: { ...this.state[key], [k]: v } } as Partial<StoreState>);
  }

  /**
   * Loads the atlas list, then probes what it lists: the cross atlas when it exists, each main checkout that has an
   * atlas, and the worktrees of a project whose main has none (their landing cards) or whose row is expanded.
   */
  async loadAtlases(): Promise<void> {
    const gen = ++this.generation;
    this.set({ atlases: { status: 'loading', data: this.state.atlases.data } });
    try {
      const data = await api.atlases();
      if (gen !== this.generation) return;
      this.set({ atlases: { status: 'ready', data } });
      if (data.cross.atlas) this.probe({ scope: 'cross' });
      for (const p of data.projects) {
        if (p.atlas) this.probe({ scope: 'project', project: p.name, worktree: null });
        if (!p.atlas || this.state.expanded[p.name]) for (const w of p.worktrees) this.probe({ scope: 'project', project: p.name, worktree: w });
      }
    } catch (e) {
      if (gen === this.generation) this.set({ atlases: { status: 'error', error: asError(e), data: this.state.atlases.data } });
    }
  }

  /**
   * Forgets every probe, check and view and reloads the list (the header's Reload atlases), and what the page shows: its
   * read (a transition's after picture is never probed), its check when it asked for one, and its view.
   */
  reload(): Promise<void> {
    this.queue = [];
    this.set({ reads: {}, checks: {}, views: {} });
    // The list first: it starts a new generation, which the loads below must belong to.
    const list = this.loadAtlases();
    const shown = this.shown;
    if (shown) {
      void this.loadRead(shown.t, shown.transition);
      if (shown.check) void this.loadCheck(shown.t, shown.transition);
      if (shown.view) void this.loadView(shown.t, shown.view, shown.transition);
    }
    return list;
  }

  /** Queues a read of `t` unless one is cached or under way (`force`: even then, keeping the cached data until the new read lands). */
  probe(t: Target, force = false): void {
    const cached = this.state.reads[targetKey(t)];
    if (cached && !force) return;
    this.setIn('reads', targetKey(t), { status: 'loading', data: cached?.data });
    this.queue.push(t);
    this.pump();
  }

  /** Runs a load of what the page shows; no background probe starts until every such load has settled. */
  private async inForeground<T>(load: () => Promise<T>): Promise<T> {
    this.foreground++;
    try {
      return await load();
    } finally {
      this.foreground--;
      this.pump();
    }
  }

  private pump() {
    if (this.foreground > 0) return;
    while (this.running < PROBE_CONCURRENCY && this.queue.length) {
      const t = this.queue.shift()!;
      this.running++;
      const gen = this.generation;
      const k = targetKey(t);
      const ep = this.epochOf(k);
      const live = () => gen === this.generation && ep === this.epochOf(k);
      api.atlas(t, undefined).then(
        (data) => { if (live()) this.setIn('reads', k, { status: 'ready', data }); },
        (e) => { if (live()) this.setIn('reads', k, { status: 'error', error: asError(e), data: this.state.reads[k]?.data }); },
      ).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  /** Expands (or collapses) a project row; expanding probes its worktrees. */
  setExpanded(project: string, open: boolean): void {
    this.set({ expanded: { ...this.state.expanded, [project]: open } });
    if (!open) return;
    const row = this.state.atlases.data?.projects.find((p) => p.name === project);
    for (const w of row?.worktrees ?? []) this.probe({ scope: 'project', project, worktree: w });
  }

  /**
   * Selecting an atlas: its read (from the probe cache, else now, ahead of the queue) and, unless `check` is false, its
   * check. With `transition`, those of its after picture, and the base read is probed too (the titles of removed views).
   */
  select(t: Target, { check = true, transition }: { check?: boolean; transition?: string } = {}): void {
    this.shown = { t, transition, check };
    const k = dataKey(t, transition);
    if (!this.state.reads[k] || this.state.reads[k].status === 'error') this.loadRead(t, transition);
    if (check && !this.state.checks[k]) this.loadCheck(t, transition);
    if (transition && check) this.probe(t);
  }

  /**
   * Reads `t`. A shared atlas (one `.atlas` for every checkout of the project) just changed for all of them, so
   * the project's other cached checkouts that share it are refreshed.
   */
  private loadRead(t: Target, transition?: string): Promise<void> {
    return this.inForeground(async () => {
      const k = dataKey(t, transition);
      const gen = this.generation;
      const ep = this.epochOf(targetKey(t));
      const live = () => gen === this.generation && ep === this.epochOf(targetKey(t));
      this.setIn('reads', k, { status: 'loading', data: this.state.reads[k]?.data });
      try {
        const data = await api.atlas(t, transition);
        if (!live()) return;
        this.setIn('reads', k, { status: 'ready', data });
        if (t.scope === 'project' && data.atlas.shared) this.refreshSiblings(t);
      } catch (e) {
        if (live()) this.setIn('reads', k, { status: 'error', error: asError(e), data: this.state.reads[k]?.data });
      }
    });
  }

  /**
   * Brings the other cached checkouts of `t`'s project that share its atlas up to date. Their epoch is bumped first, so
   * a load of theirs still in flight is discarded rather than cached. The one the route shows (the route can have moved
   * here while `t`'s read was in flight) is reloaded in place, read, check and view, keeping what it shows meanwhile;
   * the others drop their check and views and are re-probed. Every transition-keyed entry of a sibling is dropped.
   */
  private refreshSiblings(t: Extract<Target, { scope: 'project' }>) {
    const k = targetKey(t);
    for (const [sk, load] of Object.entries(this.state.reads)) {
      const a = load.data?.atlas;
      if (sk === k || !a?.shared || a.scope !== 'project' || a.project !== t.project) continue;
      const sibling: Target = { scope: 'project', project: t.project, worktree: a.worktree };
      this.epochs.set(sk, this.epochOf(sk) + 1);
      const shown = this.shown && targetKey(this.shown.t) === sk ? this.shown : null;
      // The sibling's transition entries, except the one it shows (reloaded in place below).
      const keep = shown?.transition ? dataKey(sibling, shown.transition) : null;
      const transitionKey = (key: string) => key.startsWith(`${sk}~`) && !(keep && (key === keep || key.startsWith(`${keep}#`)));
      const drop = <T,>(rec: Record<string, T>, also: (key: string) => boolean) => Object.fromEntries(Object.entries(rec).filter(([key]) => !transitionKey(key) && !also(key)));
      if (shown) {
        this.set({ reads: drop(this.state.reads, () => false), checks: drop(this.state.checks, () => false), views: drop(this.state.views, () => false) });
        this.probe(sibling, true);
        if (shown.transition) void this.loadRead(sibling, shown.transition);
        void this.loadCheck(sibling, shown.transition);
        if (shown.view) void this.loadView(sibling, shown.view, shown.transition);
        continue;
      }
      this.set({ reads: drop(this.state.reads, () => false), checks: drop(this.state.checks, (key) => key === sk), views: drop(this.state.views, (key) => key.startsWith(`${sk}#`)) });
      this.probe(sibling, true);
    }
  }

  private async loadCheck(t: Target, transition?: string) {
    const k = dataKey(t, transition);
    const gen = this.generation;
    const ep = this.epochOf(targetKey(t));
    const live = () => gen === this.generation && ep === this.epochOf(targetKey(t));
    this.setIn('checks', k, { status: 'loading', data: this.state.checks[k]?.data });
    try {
      const data = await api.check(t, transition);
      if (live()) this.setIn('checks', k, { status: 'ready', data });
    } catch (e) {
      if (live()) this.setIn('checks', k, { status: 'error', error: asError(e), data: this.state.checks[k]?.data });
    }
  }

  /** Loads view `view` of `t` (of its transition's after picture, with `transition`) unless it is cached. */
  ensureView(t: Target, view: string, transition?: string): void {
    this.shown = { t, view, transition, check: this.shown?.check ?? true };
    if (!this.state.views[viewKey(t, view, transition)]) void this.loadView(t, view, transition);
  }

  /** Loads view `view` of `t` into the cache unless it is cached, without making it the shown view: a view another one draws from (a sequence view's class views). */
  preloadView(t: Target, view: string, transition?: string): void {
    if (!this.state.views[viewKey(t, view, transition)]) void this.loadView(t, view, transition);
  }

  private loadView(t: Target, view: string, transition?: string): Promise<void> {
    return this.inForeground(async () => {
      const k = viewKey(t, view, transition);
      const gen = this.generation;
      const ep = this.epochOf(targetKey(t));
      const live = () => gen === this.generation && ep === this.epochOf(targetKey(t));
      this.setIn('views', k, { status: 'loading', data: this.state.views[k]?.data });
      try {
        const data = await api.view(t, view, transition);
        if (live()) this.setIn('views', k, { status: 'ready', data });
      } catch (e) {
        if (live()) this.setIn('views', k, { status: 'error', error: asError(e), data: this.state.views[k]?.data });
      }
    });
  }

  /** Reloads the atlas `t` (read and check; of its transition's after picture, with `transition`) and, when given, its view `view`; then tells every onUpdate listener. */
  async recheck(t: Target, view?: string, transition?: string): Promise<void> {
    await Promise.all([this.loadRead(t, transition), this.loadCheck(t, transition), view ? this.loadView(t, view, transition) : null]);
    this.updateListeners.forEach((fn) => fn());
  }
}

export const store = new AtlasStore();

/** The store's state; re-renders on every change. */
export function useStore(s: AtlasStore = store): StoreState {
  return useSyncExternalStore(s.subscribe, s.getState);
}
