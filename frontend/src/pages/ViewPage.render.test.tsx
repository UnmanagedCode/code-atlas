import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtlasStore } from '@/state/atlasStore';
import { App } from '../App';
import { fakeFetch } from '../test/fixtures';

// The stage's `data-atlas-render` is what a headless render waits for (docs/architecture.md → The viewer).
const stage = () => document.querySelector<HTMLElement>('.atlas-view-stage');

describe('the view stage render marker', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fakeFetch());
    history.replaceState(null, '', '/');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('a flow stage is pending, then ready once drawn', async () => {
    history.replaceState(null, '', '/?project=shop&view=flow');
    render(<App store={new AtlasStore()} />);
    await waitFor(() => expect(stage()).toBeTruthy());
    await waitFor(() => expect(stage()!.getAttribute('data-atlas-render')).toBe('ready'));
  });

  it('switching to another view resets the marker to pending until that view reports', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '/?project=shop&view=flow');
    render(<App store={new AtlasStore()} />);
    await waitFor(() => expect(stage()?.getAttribute('data-atlas-render')).toBe('ready'));
    // Freeze animation frames so the next view cannot report ready before the assertion.
    vi.stubGlobal('requestAnimationFrame', () => 1);
    await user.click(within(screen.getByRole('navigation', { name: 'Views' })).getByRole('button', { name: /System map/ }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'System map', level: 2 })).toBeTruthy());
    expect(stage()!.getAttribute('data-atlas-render')).toBe('pending');
    await act(async () => {});
  });
});
