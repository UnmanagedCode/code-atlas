import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtlasReply, AtlasesReply, Target } from '@/lib/types';
import { AtlasStore, viewKey } from './atlasStore';

const main: Target = { scope: 'project', project: 'shop', worktree: null };
const wt: Target = { scope: 'project', project: 'shop', worktree: 'feature-x' };

const LIST: AtlasesReply = {
  projects: [
    { name: 'shop', system: 'local', unreachable: null, worktrees: ['feature-x'] },
    { name: 'billing', system: 'local', unreachable: null, worktrees: [] },
  ],
  cross: { available: false },
};

const reply = (project: string, worktree: string | null, shared: boolean, views = 2): AtlasReply => ({
  atlas: { scope: 'project', project, worktree, root: `/srv/${project}`, mode: shared ? 'out-of-tree' : 'in-tree', shared },
  elements: [],
  views: Array.from({ length: views }, (_, i) => ({ id: `v${i}`, title: `V${i}`, tier: 'schema', type: 'map' })),
  problems: [],
});

/** A fetch answering the REST routes; `hold` names URL fragments whose answers wait until `release()`. */
function fakeApi(opts: { shared: boolean; hold?: string[] }) {
  const calls: string[] = [];
  const held: (() => void)[] = [];
  let views = 2;
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const fetchFn = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (opts.hold?.some((h) => url.includes(h))) await new Promise<void>((r) => held.push(r));
    const q = new URL(url, 'http://x/').searchParams;
    if (url.startsWith('api/atlases')) return json(LIST);
    if (url.startsWith('api/atlas?')) return json(reply(q.get('project')!, q.get('worktree'), opts.shared, views));
    if (url.startsWith('api/view?')) return json({ atlas: reply('shop', null, opts.shared).atlas, view: null, source: null, elements: [], status: { id: q.get('view'), status: 'ok', verifiedAt: null, elements: [], anchors: [], problems: [] } });
    if (url.startsWith('api/check?')) return json({ atlas: reply('shop', null, opts.shared).atlas, valid: true, problems: [], views: [], stamped: null });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { fetchFn, calls, release: () => held.splice(0).forEach((r) => r()), deleteView: () => { views = 1; } };
}

describe('AtlasStore', () => {
  beforeEach(() => vi.useRealTimers());
  afterEach(() => vi.unstubAllGlobals());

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
