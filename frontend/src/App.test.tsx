import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtlasStore } from '@/state/atlasStore';
import { App } from './App';
import type { AtlasesReply } from '@/lib/types';
import { BILLING, SHOP, fakeFetch } from './test/fixtures';

describe('App', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fakeFetch());
    history.replaceState(null, '', '/');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is titled Code Atlas and lists the atlases', async () => {
    render(<App store={new AtlasStore()} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Code Atlas');
    const tree = await screen.findByRole('tree', { name: 'Atlases' });
    expect(within(tree).getByRole('button', { name: /^shop/ })).toBeTruthy();
    expect(within(tree).getByRole('button', { name: /Cross-project/ })).toHaveProperty('disabled', true);
  });

  it('selecting an atlas shows its views, elements, problems and drift with counts', async () => {
    const user = userEvent.setup();
    render(<App store={new AtlasStore()} />);
    await user.click(await within(await screen.findByRole('tree')).findByRole('button', { name: /^shop/ }));
    expect(location.search).toBe('?project=shop');
    const tabs = await screen.findByRole('tablist', { name: 'Atlas contents' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent)).toEqual(['Views', 'Elements', 'Problems1', 'Drift1']);
    const views = screen.getByRole('navigation', { name: 'Views' });
    expect(within(views).getByRole('button', { name: /System map/ })).toBeTruthy();
    expect(within(views).getByRole('button', { name: /Checkout/ })).toBeTruthy();
  });

  it('the drift tab shows the reason of a changed anchor even though it resolves (and so has an editor link)', async () => {
    const user = userEvent.setup();
    render(<App store={new AtlasStore()} />);
    await user.click(await within(await screen.findByRole('tree')).findByRole('button', { name: /^shop/ }));
    await user.click(await screen.findByRole('tab', { name: /Drift/ }));
    expect(await screen.findByText(/\+1 −0 of 37 lines, in listItems/)).toBeTruthy();
  });

  it('the view page header says when the stamp was over uncommitted changes and its commit is not on this branch', async () => {
    history.replaceState(null, '', '/?project=shop&view=flow');
    render(<App store={new AtlasStore()} />);
    const verified = await screen.findByText(/Verified/);
    expect(verified.textContent).toContain('53d601e');
    expect(verified.textContent).toContain('+ uncommitted');
    expect(verified.textContent).toContain('(not on this branch)');
    expect(verified.getAttribute('title')).toContain('not reachable from HEAD');
  });

  it('the view page header names the worktree that stamped a shared atlas', async () => {
    history.replaceState(null, '', '/?project=shop&view=flow');
    render(<App store={new AtlasStore()} />);
    const verified = await screen.findByText(/Verified/);
    expect(verified.textContent).toContain('in worktree wip');
    expect(verified.getAttribute('title')).toContain('stamped in worktree wip');
  });

  it('the view page header says a stamped view was rearranged since, instead of calling it verified', async () => {
    history.replaceState(null, '', '/?project=shop&view=moved');
    render(<App store={new AtlasStore()} />);
    expect((await screen.findByText(/Rearranged since verified/)).textContent).toContain('Rearranged since verified');
    expect(screen.queryByText(/^Verified/)).toBeNull();
  });

  it('a project without an atlas shows its empty state', async () => {
    history.replaceState(null, '', '/?project=billing');
    render(<App store={new AtlasStore()} />);
    expect(await screen.findByRole('heading', { name: 'No atlas in billing yet' })).toBeTruthy();
  });

  it('a route arriving from cc re-checks the atlas it names', async () => {
    const store = new AtlasStore();
    const recheck = vi.spyOn(store, 'recheck');
    render(<App store={store} />);
    await screen.findByRole('tree');
    await act(async () => {
      history.replaceState(null, '', '/?project=shop&view=map');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(recheck).toHaveBeenCalledWith({ scope: 'project', project: 'shop', worktree: null }, 'map', undefined));
  });

  it('a deep link renders its view while api/atlases is still pending', async () => {
    vi.stubGlobal('fetch', fakeFetch({ listPending: true }));
    history.replaceState(null, '', '/?project=shop&view=flow');
    render(<App store={new AtlasStore()} />);
    expect(await screen.findByRole('region', { name: 'Checkout: flow' })).toBeTruthy();
    expect(screen.queryByText('Loading atlases…')).toBeNull();
  });

  // Invariant: the landing's first painted list is the reply's set, never an unfiltered intermediate: while the list
  // is pending nothing is listed, and the probes landing later (one answering absent) never add or remove a card or row.
  it("the landing shows only the reply's atlases from its first painted list", async () => {
    const list: AtlasesReply = {
      projects: [
        { name: 'billing', system: 'local', atlas: true, worktrees: [] },
        { name: 'shop', system: 'local', atlas: true, worktrees: [] },
        { name: 'solo', system: 'local', atlas: false, worktrees: ['x'] },
      ],
      cross: { available: false, atlas: false },
    };
    const held: Record<string, (() => void)[]> = { list: [], reads: [] };
    const hold = (key: string) => new Promise<void>((resolve) => { held[key].push(resolve); });
    /** Answers every held request of `key` until none arrives any more. */
    const releaseAll = async (key: string) => {
      while (held[key].length) await act(async () => held[key].splice(0).forEach((r) => r()));
    };
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    vi.stubGlobal('fetch', (async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://x/');
      if (url.pathname === '/api/atlases') { await hold('list'); return json(list); }
      if (url.pathname === '/api/atlas') { await hold('reads'); return json(url.searchParams.get('project') === 'billing' ? BILLING : SHOP); }
      return json({ error: 'not found', code: 'VIEW_UNKNOWN' }, 404);
    }) as typeof fetch);
    render(<App store={new AtlasStore()} />);
    expect(await screen.findByText('Loading atlases…')).toBeTruthy();
    expect(screen.queryByRole('tree')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Atlases' })).toBeNull();
    const shown = () => ({
      cards: within(screen.getByRole('list', { name: 'Atlases' })).getAllByRole('button').map((b) => b.textContent!.match(/^(billing|shop|solo|x)/)?.[0]),
      rows: within(screen.getByRole('tree', { name: 'Atlases' })).getAllByRole('button').map((b) => b.textContent!.match(/^(Cross-project|billing|shop|solo|x)/)?.[0]).filter(Boolean),
    });
    await waitFor(() => expect(held.list).toHaveLength(1));
    await releaseAll('list');
    await screen.findByRole('heading', { name: 'Pick an atlas' });
    const first = shown();
    expect(first.cards).toEqual(['billing', 'shop', 'x']);
    expect(first.rows).toEqual(['Cross-project', 'billing', 'shop', 'solo']);
    await waitFor(() => expect(held.reads).toHaveLength(3)); // billing, shop and solo/x: the listed checkouts' probes
    await releaseAll('reads');
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Atlases' })).getByRole('button', { name: /^billing/ }).textContent).toContain('0 views'));
    expect(shown()).toEqual(first);
  });

  // Invariant: inside an atlas the header offers a way back to the landing (an empty query); the landing itself has none.
  it('inside an atlas, All projects returns to the landing', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '/?project=shop&view=flow');
    render(<App store={new AtlasStore()} />);
    await screen.findByRole('region', { name: 'Checkout: flow' });
    await user.click(screen.getByRole('button', { name: 'All projects' }));
    expect(location.search).toBe('');
    expect(await screen.findByRole('heading', { name: 'Pick an atlas' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'All projects' })).toBeNull();
  });

  // Invariant: leaving a checkout out of the list never blocks it: a deep link to it still reads it and shows the read's
  // own outcome (here its machine is down).
  it('a deep link to a checkout the list omits still opens', async () => {
    const listed = fakeFetch();
    vi.stubGlobal('fetch', (async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://x/');
      if (url.searchParams.get('project') === 'down') return new Response(JSON.stringify({ error: 'the System of down is unreachable (SYSTEM_UNREACHABLE)', code: 'SYSTEM_UNREACHABLE' }), { status: 502, headers: { 'content-type': 'application/json' } });
      return listed(input);
    }) as typeof fetch);
    history.replaceState(null, '', '/?project=down');
    render(<App store={new AtlasStore()} />);
    expect(await screen.findByRole('heading', { name: "down's machine can't be reached" })).toBeTruthy();
  });
});
