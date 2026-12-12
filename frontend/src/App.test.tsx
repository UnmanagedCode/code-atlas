import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtlasStore } from '@/state/atlasStore';
import { App } from './App';
import { fakeFetch } from './test/fixtures';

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
});
