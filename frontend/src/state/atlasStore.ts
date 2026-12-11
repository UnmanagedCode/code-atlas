// The viewer's data: the atlas list, a per-session probe of each atlas (its read), and the current atlas's check and
// view. Nothing polls: a re-check (the button, or a route arriving from cc) reloads what is shown.
import { useSyncExternalStore } from 'react';
import { ApiError, api } from '@/lib/api';
import { targetKey } from '@/lib/route';
import type { AtlasReply, AtlasesReply, CheckReply, Target, ViewReply } from '@/lib/types';

export interface Load<T> { status: 'loading' | 'ready' | 'error'; data?: T; error?: ApiError }

export interface StoreState {
  atlases: Load<AtlasesReply>;
  /** atlas key → its read (the probe). */
  reads: Record<string, Load<AtlasReply>>;
  /** atlas key → its check (drift of every view). */
  checks: Record<string, Load<CheckReply>>;
  /** `<atlas key>#<view id>` → the view. */
  views: Record<string, Load<ViewReply>>;
  /** Projects whose worktree rows are expanded. */
  expanded: Record<string, boolean>;
}

const PROBE_CONCURRENCY = 3;

const asError = (e: unknown): ApiError => (e instanceof ApiError ? e : new ApiError(String((e as Error)?.message ?? e), 0, null));

export const viewKey = (t: Target, view: string) => `${targetKey(t)}#${view}`;

export class AtlasStore {
  private state: StoreState = { atlases: { status: 'loading' }, reads: {}, checks: {}, views: {}, expanded: {} };
  private listeners = new Set<() => void>();
  private updateListeners = new Set<() => void>();
  private queue: Target[] = [];
  private running = 0;
  /** Loads of what the page shows (a read, a view) under way: background probes wait for them. */
  private foreground = 0;
  /** The atlas and view the route names, set by `select` and `ensureView`: a refresh reloads these rather than dropping them. */
  private shown: { t: Target; view?: string } | null = null;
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

  /** Loads the atlas list, then probes every reachable project's main checkout and the cross atlas. */
  async loadAtlases(): Promise<void> {
    const gen = ++this.generation;
    this.set({ atlases: { status: 'loading', data: this.state.atlases.data } });
    try {
      const data = await api.atlases();
      if (gen !== this.generation) return;
      this.set({ atlases: { status: 'ready', data } });
      if (data.cross.available) this.probe({ scope: 'cross' });
      for (const p of data.projects) {
        if (p.unreachable) continue;
        this.probe({ scope: 'project', project: p.name, worktree: null });
        if (this.state.expanded[p.name]) for (const w of p.worktrees) this.probe({ scope: 'project', project: p.name, worktree: w });
      }
    } catch (e) {
      if (gen === this.generation) this.set({ atlases: { status: 'error', error: asError(e), data: this.state.atlases.data } });
    }
  }

  /** Forgets every probe, check and view and reloads the list (the header's Reload atlases). */
  reload(): Promise<void> {
    this.queue = [];
    this.set({ reads: {}, checks: {}, views: {} });
    return this.loadAtlases();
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
      api.atlas(t).then(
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

  /** Selecting an atlas: its read (from the probe cache, else now, ahead of the queue) and, unless `check` is false, its check. */
  select(t: Target, { check = true }: { check?: boolean } = {}): void {
    this.shown = { t };
    const k = targetKey(t);
    if (!this.state.reads[k] || this.state.reads[k].status === 'error') this.loadRead(t);
    if (check && !this.state.checks[k]) this.loadCheck(t);
  }

  /**
   * Reads `t`. A shared atlas (one `.atlas` for every checkout of the project) just changed for all of them, so
   * the project's other cached checkouts that share it are refreshed.
   */
  private loadRead(t: Target): Promise<void> {
    return this.inForeground(async () => {
      const k = targetKey(t);
      const gen = this.generation;
      const ep = this.epochOf(k);
      const live = () => gen === this.generation && ep === this.epochOf(k);
      this.setIn('reads', k, { status: 'loading', data: this.state.reads[k]?.data });
      try {
        const data = await api.atlas(t);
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
   * the others drop their check and views and are re-probed.
   */
  private refreshSiblings(t: Extract<Target, { scope: 'project' }>) {
    const k = targetKey(t);
    for (const [sk, load] of Object.entries(this.state.reads)) {
      const a = load.data?.atlas;
      if (sk === k || !a?.shared || a.scope !== 'project' || a.project !== t.project) continue;
      const sibling: Target = { scope: 'project', project: t.project, worktree: a.worktree };
      this.epochs.set(sk, this.epochOf(sk) + 1);
      if (this.shown && targetKey(this.shown.t) === sk) {
        this.probe(sibling, true);
        void this.loadCheck(sibling);
        if (this.shown.view) void this.loadView(sibling, this.shown.view);
        continue;
      }
      const views = Object.fromEntries(Object.entries(this.state.views).filter(([vk]) => !vk.startsWith(`${sk}#`)));
      const { [sk]: _check, ...checks } = this.state.checks;
      this.set({ checks, views });
      this.probe(sibling, true);
    }
  }

  private async loadCheck(t: Target) {
    const k = targetKey(t);
    const gen = this.generation;
    const ep = this.epochOf(k);
    const live = () => gen === this.generation && ep === this.epochOf(k);
    this.setIn('checks', k, { status: 'loading', data: this.state.checks[k]?.data });
    try {
      const data = await api.check(t);
      if (live()) this.setIn('checks', k, { status: 'ready', data });
    } catch (e) {
      if (live()) this.setIn('checks', k, { status: 'error', error: asError(e), data: this.state.checks[k]?.data });
    }
  }

  /** Loads view `view` of `t` unless it is cached. */
  ensureView(t: Target, view: string): void {
    this.shown = { t, view };
    if (!this.state.views[viewKey(t, view)]) void this.loadView(t, view);
  }

  private loadView(t: Target, view: string): Promise<void> {
    return this.inForeground(async () => {
      const k = viewKey(t, view);
      const gen = this.generation;
      const ep = this.epochOf(targetKey(t));
      const live = () => gen === this.generation && ep === this.epochOf(targetKey(t));
      this.setIn('views', k, { status: 'loading', data: this.state.views[k]?.data });
      try {
        const data = await api.view(t, view);
        if (live()) this.setIn('views', k, { status: 'ready', data });
      } catch (e) {
        if (live()) this.setIn('views', k, { status: 'error', error: asError(e), data: this.state.views[k]?.data });
      }
    });
  }

  /** Reloads the atlas `t` (read and check) and, when given, its view `view`; then tells every onUpdate listener. */
  async recheck(t: Target, view?: string): Promise<void> {
    await Promise.all([this.loadRead(t), this.loadCheck(t), view ? this.loadView(t, view) : null]);
    this.updateListeners.forEach((fn) => fn());
  }
}

export const store = new AtlasStore();

/** The store's state; re-renders on every change. */
export function useStore(s: AtlasStore = store): StoreState {
  return useSyncExternalStore(s.subscribe, s.getState);
}
