import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AtlasesReply } from '@/lib/types';
import { AppContext } from '@/state/appContext';
import { AtlasStore, type StoreState } from '@/state/atlasStore';
import { Landing } from './Landing';

function renderLanding(atlases: AtlasesReply) {
  const store = new AtlasStore();
  const state: StoreState = { atlases: { status: 'ready', data: atlases }, reads: {}, checks: {}, views: {}, expanded: {} };
  const nav = { route: () => ({}), go: vi.fn() };
  render(<AppContext.Provider value={{ route: {}, target: null, nav, state, store }}><Landing atlases={atlases} /></AppContext.Provider>);
  return { nav };
}

/** The cards' labels: each card's first line. */
const cards = () => within(screen.getByRole('list', { name: 'Atlases' })).getAllByRole('listitem');

describe('Landing', () => {
  // Invariant: a project whose main checkout has no atlas gets one card per listed worktree (label = the worktree,
  // with its project), and no card for the main checkout; a card opens its checkout.
  it('a worktree-only atlas gets a worktree card', () => {
    const { nav } = renderLanding({ projects: [{ name: 'solo', system: 'local', atlas: false, worktrees: ['x', 'y'] }], cross: { available: false, atlas: false } });
    expect(cards()).toHaveLength(2);
    const x = screen.getByRole('button', { name: /^x/ });
    expect(x.textContent).toContain('solo');
    expect(screen.queryByRole('button', { name: /^solo/ })).toBeNull();
    x.click();
    expect(nav.go).toHaveBeenCalledWith({ project: 'solo', worktree: 'x' });
  });

  // Invariant: the cross card is shown exactly when the list says the cross atlas exists.
  it('the cross card follows cross.atlas', () => {
    const shop = { name: 'shop', system: 'local', atlas: true, worktrees: [] };
    renderLanding({ projects: [shop], cross: { available: true, atlas: false } });
    expect(screen.queryByRole('button', { name: /^Cross-project/ })).toBeNull();
    document.body.innerHTML = '';
    renderLanding({ projects: [shop], cross: { available: true, atlas: true } });
    expect(screen.getByRole('button', { name: /^Cross-project/ })).toBeTruthy();
    expect(cards()).toHaveLength(2);
  });

  // Invariant: a list with no atlas at all shows the empty state, even with the cross atlas configured.
  it('no atlases → empty state', () => {
    renderLanding({ projects: [], cross: { available: true, atlas: false } });
    expect(screen.getByRole('heading', { name: 'No atlases yet' })).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Atlases' })).toBeNull();
  });
});
