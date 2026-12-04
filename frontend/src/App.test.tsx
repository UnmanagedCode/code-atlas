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
    await waitFor(() => expect(recheck).toHaveBeenCalledWith({ scope: 'project', project: 'shop', worktree: null }, 'map'));
  });
});
