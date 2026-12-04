import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtlasStore } from '@/state/atlasStore';
import { App } from './App';
import { fakeFetch } from './test/fixtures';

// The real layout runs ELK in a web worker, which a test DOM has no Worker for: run the same ELK in-process.
vi.mock('@/renderers/map/elk', async () => {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  const elk = new ELK();
  return { layout: (g: Parameters<typeof elk.layout>[0]) => elk.layout(g) };
});

const nodes = () => [...document.querySelectorAll('.react-flow__node-element')].map((n) => n.getAttribute('data-id')).sort();

describe('map focus, rendered', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fakeFetch());
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    history.replaceState(null, '', '/?project=shop&view=map&el=api');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('the banner and the Focus toggle change what the map renders, in both directions, and so does Back', async () => {
    const user = userEvent.setup();
    render(<App store={new AtlasStore()} />);
    await waitFor(() => expect(nodes()).toEqual(['api', 'db', 'queue']));
    expect(screen.queryByRole('status')).toBeNull();

    // On: only the selected node and its neighbour render, under a banner.
    await user.click(screen.getByRole('button', { name: 'Focus on neighbours' }));
    expect(location.search).toContain('focus=1');
    await waitFor(() => expect(nodes()).toEqual(['api', 'db']));
    expect(screen.getByRole('status').textContent).toContain('Neighbours of');

    // Off, through the banner: the whole map is back and the banner is gone.
    await user.click(screen.getByRole('button', { name: 'Show whole map' }));
    expect(location.search).not.toContain('focus');
    await waitFor(() => expect(nodes()).toEqual(['api', 'db', 'queue']));
    expect(screen.queryByRole('status')).toBeNull();

    // On again, then off through the toggle.
    await user.click(screen.getByRole('button', { name: 'Focus on neighbours' }));
    await waitFor(() => expect(nodes()).toEqual(['api', 'db']));
    await user.click(screen.getByRole('button', { name: 'Focus on neighbours' }));
    await waitFor(() => expect(nodes()).toEqual(['api', 'db', 'queue']));

    // Back (a popstate to the focused URL) focuses again.
    await act(async () => {
      history.replaceState(null, '', '/?project=shop&view=map&el=api&focus=1');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(nodes()).toEqual(['api', 'db']));
  });
});
