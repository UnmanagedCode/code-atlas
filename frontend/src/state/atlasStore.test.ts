import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtlasReply, AtlasesReply, Target } from '@/lib/types';
import { AtlasStore, dataKey, viewKey } from './atlasStore';

const main: Target = { scope: 'project', project: 'shop', worktree: null };
const wt: Target = { scope: 'project', project: 'shop', worktree: 'feature-x' };

const LIST: AtlasesReply = {
  projects: [
    { name: 'shop', system: 'local', atlas: true, worktrees: ['feature-x'] },
    { name: 'billing', system: 'local', atlas: true, worktrees: [] },
  ],
  cross: { available: false, atlas: false },
};

const reply = (project: string, worktree: string | null, shared: boolean, views = 2): AtlasReply => ({
  atlas: { scope: 'project', project, worktree, root: `/srv/${project}`, mode: shared ? 'out-of-tree' : 'in-tree', shared },
  elements: [],
  views: Array.from({ length: views }, (_, i) => ({ id: `v${i}`, title: `V${i}`, tier: 'schema', type: 'map' })),
  problems: [],
  transitions: [],
});

/** A fetch answering the REST routes; `hold` names URL fragments whose answers wait until `release()`. */
function fakeApi(opts: { shared: boolean; hold?: string[]; list?: AtlasesReply }) {
  const calls: string[] = [];
  const held: { url: string; resolve: () => void }[] = [];
  /** One-shot holds: the next request each predicate matches waits for `release`. */
  const once: ((url: string) => boolean)[] = [];
  /** One-shot failures: the next request each predicate matches answers 502. */
  const failing: ((url: string) => boolean)[] = [];
  let views = 2;
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const fetchFn = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const onceAt = once.findIndex((m) => m(url));
    if (onceAt >= 0) once.splice(onceAt, 1);
    if (onceAt >= 0 || opts.hold?.some((h) => url.includes(h))) await new Promise<void>((resolve) => held.push({ url, resolve }));
    const failAt = failing.findIndex((m) => m(url));
    if (failAt >= 0) { failing.splice(failAt, 1); return new Response(JSON.stringify({ error: 'bad gateway', code: 'SYSTEM_UNREACHABLE' }), { status: 502, headers: { 'content-type': 'application/json' } }); }
    const q = new URL(url, 'http://x/').searchParams;
    if (url.startsWith('api/atlases')) return json(opts.list ?? LIST);
    if (url.startsWith('api/atlas?')) return json(reply(q.get('project')!, q.get('worktree'), opts.shared, views));
    if (url.startsWith('api/view?')) return json({ atlas: reply('shop', null, opts.shared).atlas, view: null, source: null, elements: [], status: { id: q.get('view'), status: 'ok', verifiedAt: null, elements: [], anchors: [], problems: [] } });
    if (url.startsWith('api/check?')) return json({ atlas: reply('shop', null, opts.shared).atlas, valid: true, problems: [], views: [], stamped: null });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return {
    fetchFn, calls,
    failOnce: (match: (url: string) => boolean) => { failing.push(match); },
    holdOnce: (match: (url: string) => boolean) => { once.push(match); },
    /** Releases the held requests whose URL contains `fragment` (all when omitted). */
    release: (fragment = '') => { for (const h of held.filter((x) => x.url.includes(fragment))) { held.splice(held.indexOf(h), 1); h.resolve(); } },
    deleteView: () => { views = 1; },
  };
}

describe('AtlasStore', () => {
  beforeEach(() => vi.useRealTimers());
  afterEach(() => vi.unstubAllGlobals());

  // Invariant: the list's own flags decide what is probed: a main checkout only when it has an atlas, the cross atlas
  // only when it exists, and a project whose main has none has its listed worktrees probed (their landing cards' counts).
  it('loadAtlases probes only listed atlas checkouts', async () => {
    const list: AtlasesReply = {
      projects: [
        { name: 'shop', system: 'local', atlas: true, worktrees: ['feature-x'] },
        { name: 'solo', system: 'local', atlas: false, worktrees: ['x'] },
      ],
      cross: { available: true, atlas: false },
    };
    const api = fakeApi({ shared: false, list });
    vi.stubGlobal('fetch', api.fetchFn);
    const store = new AtlasStore();
    await store.loadAtlases();
    await vi.waitFor(() => expect(Object.values(store.getState().reads).every((r) => r.status === 'ready')).toBe(true));
    expect(api.calls.filter((c) => c.startsWith('api/atlas?')).sort()).toEqual(['api/atlas?project=shop', 'api/atlas?project=solo&worktree=x']);
  });

  // Invariant: Reload atlases drops every cache and loads again what the page shows: the shown read (a transition's
  // after picture included, which no probe fetches), its check and its view, so the page never waits on a dropped load.
  it("reload re-fetches the shown transition's read, check and view, not only the probes", async () => {
    const api = fakeApi({ shared: false });
    vi.stubGlobal('fetch', api.fetchFn);
    const store = new AtlasStore();
    await store.loadAtlases();
    store.select(main, { transition: 'retry' });
    store.ensureView(main, 'v0', 'retry');
    const ready = () => {
      const s = store.getState();
      return [s.reads[dataKey(main, 'retry')]?.status, s.checks[dataKey(main, 'retry')]?.status, s.views[viewKey(main, 'v0', 'retry')]?.status];
    };
    await vi.waitFor(() => expect(ready()).toEqual(['ready', 'ready', 'ready']));
    const before = api.calls.length;
    await store.reload();
    await vi.waitFor(() => expect(ready()).toEqual(['ready', 'ready', 'ready']));
    const again = api.calls.slice(before);
    expect(again.filter((c) => c.includes('transition=retry')).map((c) => c.split('?')[0]).sort()).toEqual(['api/atlas', 'api/check', 'api/view']);
  });

  // Invariant: a reload in a snapshot (no check requested) does not start a check.
  it('reload keeps a snapshot without a check', async () => {
    const api = fakeApi({ shared: false });
    vi.stubGlobal('fetch', api.fetchFn);
    const store = new AtlasStore();
    store.select(main, { check: false });
    await vi.waitFor(() => expect(store.getState().reads[dataKey(main)]?.status).toBe('ready'));
    await store.reload();
    await vi.waitFor(() => expect(store.getState().reads[dataKey(main)]?.status).toBe('ready'));
    expect(api.calls.some((c) => c.startsWith('api/check?'))).toBe(false);
  });

  it("background probes wait until the shown atlas's read and view settle", async () => {
    const api = fakeApi({ shared: false, hold: ['api/atlas?project=shop', 'api/view?'] });
    vi.stubGlobal('fetch', api.fetchFn);
    const store = new AtlasStore();
    store.select(main);
    store.ensureView(main, 'v0');
    await store.loadAtlases();
    // The list is in, but the shown atlas's read and view are still pending: no other project is probed yet.
    await vi.waitFor(() => expect(api.calls.some((c) => c.startsWith('api/view?'))).toBe(true));
    expect(api.calls.filter((c) => c.startsWith('api/atlas?'))).toEqual(['api/atlas?project=shop']);
    api.release();
    await vi.waitFor(() => expect(api.calls).toContain('api/atlas?project=billing'));
  });

  it('rechecking a shared atlas re-reads every cached checkout of that project that shares it', async () => {
    const api = fakeApi({ shared: true });
    vi.stubGlobal('fetch', api.fetchFn);
    const store = new AtlasStore();
    store.setExpanded('shop', true);
    await store.loadAtlases();
    await vi.waitFor(() => expect(store.getState().reads['p:shop/feature-x']?.data?.views).toHaveLength(2));
    store.ensureView(wt, 'v0');
    await vi.waitFor(() => expect(store.getState().views[viewKey(wt, 'v0')]?.status).toBe('ready'));
    // The app's path: the route moves to main (select + ensureView), then Re-check reloads it with its view.
    store.select(main);
    store.ensureView(main, 'v0');
    await vi.waitFor(() => expect(store.getState().views[viewKey(main, 'v0')]?.status).toBe('ready'));
    // A view is deleted through the main checkout: the sibling's count and cached view must not stay behind.
    api.deleteView();
    await store.recheck(main, 'v0');
    await vi.waitFor(() => expect(store.getState().reads['p:shop/feature-x'].data?.views).toHaveLength(1));
    expect(store.getState().views[viewKey(wt, 'v0')]).toBeUndefined();
  });

  it("a view or check of a dropped sibling still in flight is not cached when it lands", async () => {
    const api = fakeApi({ shared: true, hold: ['api/view?project=shop&worktree=feature-x', 'api/check?project=shop&worktree=feature-x'] });
    vi.stubGlobal('fetch', api.fetchFn);
    const store = new AtlasStore();
    store.setExpanded('shop', true);
    await store.loadAtlases();
    await vi.waitFor(() => expect(store.getState().reads['p:shop/feature-x']?.data).toBeDefined());
    // The worktree's view and check are requested and still in flight when the project's main atlas is re-checked.
    store.select(wt);
    store.ensureView(wt, 'v0');
    await vi.waitFor(() => expect(api.calls).toContain('api/view?project=shop&worktree=feature-x&view=v0'));
    store.select(main);
    store.ensureView(main, 'v0');
    await vi.waitFor(() => expect(store.getState().views[viewKey(main, 'v0')]?.status).toBe('ready'));
    const done = store.recheck(main, 'v0');
    await vi.waitFor(() => expect(store.getState().reads['p:shop/feature-x'].status).toBe('loading'));
    api.release();
    await done;
    await vi.waitFor(() => expect(store.getState().reads['p:shop/feature-x'].status).toBe('ready'));
    expect(store.getState().views[viewKey(wt, 'v0')]).toBeUndefined();
    expect(store.getState().checks['p:shop/feature-x']).toBeUndefined();
  });

  describe('when the route moves to a sibling while a shared recheck is in flight', () => {
    const wtView = (v: string) => `api/view?project=shop&worktree=feature-x&view=${v}`;
    const setup = async () => {
      const api = fakeApi({ shared: true });
      vi.stubGlobal('fetch', api.fetchFn);
      const store = new AtlasStore();
      store.setExpanded('shop', true);
      await store.loadAtlases();
      await vi.waitFor(() => expect(store.getState().reads['p:shop/feature-x']?.data).toBeDefined());
      store.select(main);
      return { api, store };
    };

    it("the shown checkout's cached view and check settle after a shared sibling recheck", async () => {
      const { api, store } = await setup();
      store.select(wt);
      store.ensureView(wt, 'v0');
      await vi.waitFor(() => expect(store.getState().views[viewKey(wt, 'v0')]?.status).toBe('ready'));
      store.select(main);
      // Re-check main; its read is still in flight when the route moves to the worktree, whose view is cached.
      api.holdOnce((u) => u === 'api/atlas?project=shop');
      const recheck = store.recheck(main);
      await vi.waitFor(() => expect(api.calls.filter((c) => c === 'api/atlas?project=shop').length).toBeGreaterThan(1));
      store.select(wt);
      store.ensureView(wt, 'v0');
      api.release('api/atlas?project=shop');
      await recheck;
      await vi.waitFor(() => expect(api.calls.filter((c) => c === wtView('v0')).length).toBe(2));
      await vi.waitFor(() => expect(store.getState().views[viewKey(wt, 'v0')]?.status).toBe('ready'));
      expect(store.getState().checks['p:shop/feature-x']?.data).toBeDefined();
    });

    it("the shown checkout's view still in flight settles, from a fresh request, after a shared sibling recheck", async () => {
      const { api, store } = await setup();
      api.holdOnce((u) => u === 'api/atlas?project=shop');
      const recheck = store.recheck(main);
      await vi.waitFor(() => expect(api.calls.filter((c) => c === 'api/atlas?project=shop').length).toBeGreaterThan(1));
      api.holdOnce((u) => u === wtView('v1'));
      store.select(wt);
      store.ensureView(wt, 'v1');
      await vi.waitFor(() => expect(api.calls).toContain(wtView('v1')));
      api.release('api/atlas?project=shop');
      await recheck;
      // The pre-recheck answer lands after the drop and is discarded; a second request supplies the view.
      api.release(wtView('v1'));
      await vi.waitFor(() => expect(api.calls.filter((c) => c === wtView('v1')).length).toBe(2));
      await vi.waitFor(() => expect(store.getState().views[viewKey(wt, 'v1')]?.status).toBe('ready'));
    });
  });

  // Invariant: a transition's after picture is cached apart from the base: its own read, check and views, requested with `transition`.
  it('transition caches are keyed apart from the base, and requested with transition', async () => {
    const api = fakeApi({ shared: false });
    vi.stubGlobal('fetch', api.fetchFn);
    const store = new AtlasStore();
    store.select(main);
    store.ensureView(main, 'v0');
    await vi.waitFor(() => expect(store.getState().views[viewKey(main, 'v0')]?.status).toBe('ready'));
    store.select(main, { transition: 'retry' });
    store.ensureView(main, 'v0', 'retry');
    expect(dataKey(main, 'retry')).toBe('p:shop~retry');
    await vi.waitFor(() => expect(store.getState().views[viewKey(main, 'v0', 'retry')]?.status).toBe('ready'));
    await vi.waitFor(() => expect(store.getState().checks['p:shop~retry']?.status).toBe('ready'));
    expect(store.getState().reads['p:shop~retry']?.status).toBe('ready');
    expect(store.getState().reads['p:shop']?.status).toBe('ready');
    expect(api.calls).toEqual(expect.arrayContaining(['api/atlas?project=shop&transition=retry', 'api/check?project=shop&transition=retry', 'api/view?project=shop&view=v0&transition=retry']));
    expect(api.calls.filter((c) => c === 'api/view?project=shop&view=v0')).toHaveLength(1);
  });

  // Invariant: a shared sibling's refresh drops every transition-keyed entry of that sibling, so no stale after picture survives.
  it('rechecking a shared atlas drops the transition entries of its siblings', async () => {
    const api = fakeApi({ shared: true });
    vi.stubGlobal('fetch', api.fetchFn);
    const store = new AtlasStore();
    store.setExpanded('shop', true);
    await store.loadAtlases();
    await vi.waitFor(() => expect(store.getState().reads['p:shop/feature-x']?.data).toBeDefined());
    store.select(wt, { transition: 'retry' });
    store.ensureView(wt, 'v0', 'retry');
    await vi.waitFor(() => expect(store.getState().views[viewKey(wt, 'v0', 'retry')]?.status).toBe('ready'));
    await vi.waitFor(() => expect(store.getState().checks['p:shop/feature-x~retry']?.status).toBe('ready'));
    store.select(main);
    await store.recheck(main);
    const keys = (rec: Record<string, unknown>) => Object.keys(rec).filter((k) => k.startsWith('p:shop/feature-x~'));
    expect([keys(store.getState().reads), keys(store.getState().checks), keys(store.getState().views)]).toEqual([[], [], []]);
  });

  it('a failed background re-read never removes a read the page already has', async () => {
    const api = fakeApi({ shared: true });
    vi.stubGlobal('fetch', api.fetchFn);
    const store = new AtlasStore();
    store.setExpanded('shop', true);
    await store.loadAtlases();
    await vi.waitFor(() => expect(store.getState().reads['p:shop/feature-x']?.data).toBeDefined());
    store.select(wt);
    // Re-checking main forces the worktree's re-read, which hits a transient 502.
    api.failOnce((u) => u === 'api/atlas?project=shop&worktree=feature-x');
    await store.recheck(main);
    await vi.waitFor(() => expect(store.getState().reads['p:shop/feature-x'].status).toBe('error'));
    expect(store.getState().reads['p:shop/feature-x'].data?.views).toHaveLength(2);
  });

  it('rechecking an unshared atlas leaves sibling reads alone', async () => {
    const api = fakeApi({ shared: false });
    vi.stubGlobal('fetch', api.fetchFn);
    const store = new AtlasStore();
    store.setExpanded('shop', true);
    await store.loadAtlases();
    store.select(main);
    await vi.waitFor(() => expect(store.getState().reads['p:shop/feature-x']?.data?.views).toHaveLength(2));
    const before = api.calls.filter((c) => c.includes('worktree=feature-x')).length;
    api.deleteView();
    await store.recheck(main);
    expect(api.calls.filter((c) => c.includes('worktree=feature-x')).length).toBe(before);
    expect(store.getState().reads['p:shop/feature-x'].data?.views).toHaveLength(2);
  });
});
