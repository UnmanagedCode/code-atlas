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

  /** Queues a read of `t` unless one is cached or under way. */
  probe(t: Target): void {
    if (this.state.reads[targetKey(t)]) return;
    this.setIn('reads', targetKey(t), { status: 'loading' });
    this.queue.push(t);
    this.pump();
  }

  private pump() {
    while (this.running < PROBE_CONCURRENCY && this.queue.length) {
      const t = this.queue.shift()!;
      this.running++;
      const gen = this.generation;
      api.atlas(t).then(
        (data) => { if (gen === this.generation) this.setIn('reads', targetKey(t), { status: 'ready', data }); },
        (e) => { if (gen === this.generation) this.setIn('reads', targetKey(t), { status: 'error', error: asError(e) }); },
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

  /** Selecting an atlas: its read (from the probe cache, else now, ahead of the queue) and its check. */
  select(t: Target): void {
    const k = targetKey(t);
    if (!this.state.reads[k] || this.state.reads[k].status === 'error') this.loadRead(t);
    if (!this.state.checks[k]) this.loadCheck(t);
  }

  private async loadRead(t: Target) {
    const k = targetKey(t);
    const gen = this.generation;
    this.setIn('reads', k, { status: 'loading', data: this.state.reads[k]?.data });
    try {
      const data = await api.atlas(t);
      if (gen === this.generation) this.setIn('reads', k, { status: 'ready', data });
    } catch (e) {
      if (gen === this.generation) this.setIn('reads', k, { status: 'error', error: asError(e), data: this.state.reads[k]?.data });
    }
  }

  private async loadCheck(t: Target) {
    const k = targetKey(t);
    const gen = this.generation;
    this.setIn('checks', k, { status: 'loading', data: this.state.checks[k]?.data });
    try {
      const data = await api.check(t);
      if (gen === this.generation) this.setIn('checks', k, { status: 'ready', data });
    } catch (e) {
      if (gen === this.generation) this.setIn('checks', k, { status: 'error', error: asError(e), data: this.state.checks[k]?.data });
    }
  }

  /** Loads view `view` of `t` unless it is cached. */
  ensureView(t: Target, view: string): void {
    if (!this.state.views[viewKey(t, view)]) void this.loadView(t, view);
  }

  private async loadView(t: Target, view: string) {
    const k = viewKey(t, view);
    const gen = this.generation;
    this.setIn('views', k, { status: 'loading', data: this.state.views[k]?.data });
    try {
      const data = await api.view(t, view);
      if (gen === this.generation) this.setIn('views', k, { status: 'ready', data });
    } catch (e) {
      if (gen === this.generation) this.setIn('views', k, { status: 'error', error: asError(e), data: this.state.views[k]?.data });
    }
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
