import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RendererProps } from '@/renderers/types';
import { AtlasStore } from '@/state/atlasStore';
import { App } from '../App';
import { fakeFetch } from '../test/fixtures';

// The stage's `data-atlas-render` is what a headless render waits for (docs/architecture.md → The viewer). The renderers
// are stubbed to report only when a test clicks their button, so a marker that is not reset by the page itself shows.
const latest: { report?: RendererProps['onRenderState']; chrome?: boolean } = {};
vi.mock('@/renderers/flow/FlowView', () => ({
  FlowView: (p: RendererProps) => { latest.report = p.onRenderState; latest.chrome = p.chrome; return <button type="button" onClick={() => latest.report?.('ready')}>flow drawn</button>; },
}));
vi.mock('@/renderers/map/MapView', () => ({
  default: (p: RendererProps) => { latest.report = p.onRenderState; latest.chrome = p.chrome; return <button type="button" onClick={() => latest.report?.('ready')}>map drawn</button>; },
}));

const marker = () => document.querySelector<HTMLElement>('.atlas-view-stage')?.getAttribute('data-atlas-render');

describe('the view stage render marker', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fakeFetch());
    history.replaceState(null, '', '/?project=shop&view=flow');
    document.documentElement.classList.remove('dark');
  });
  afterEach(() => { vi.unstubAllGlobals(); document.documentElement.classList.remove('dark'); });

  it('is pending until the renderer reports, then shows what it reported', async () => {
    render(<App store={new AtlasStore()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'flow drawn' }));
    await waitFor(() => expect(marker()).toBe('ready'));
  });

  it('a renderer error report shows as error', async () => {
    render(<App store={new AtlasStore()} />);
    await screen.findByRole('button', { name: 'flow drawn' });
    act(() => latest.report?.('error'));
    expect(marker()).toBe('error');
  });

  it('goes back to pending when the theme flips, until the renderer reports again', async () => {
    render(<App store={new AtlasStore()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'flow drawn' }));
    await waitFor(() => expect(marker()).toBe('ready'));
    await act(async () => { document.documentElement.classList.add('dark'); });
    await waitFor(() => expect(marker()).toBe('pending'));
    fireEvent.click(screen.getByRole('button', { name: 'flow drawn' }));
    await waitFor(() => expect(marker()).toBe('ready'));
  });

  it('goes back to pending on a switch to another view, until that view reports', async () => {
    const user = userEvent.setup();
    render(<App store={new AtlasStore()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'flow drawn' }));
    await waitFor(() => expect(marker()).toBe('ready'));
    await user.click(within(screen.getByRole('navigation', { name: 'Views' })).getByRole('button', { name: /System map/ }));
    await screen.findByRole('button', { name: 'map drawn' });
    expect(marker()).toBe('pending');
    fireEvent.click(screen.getByRole('button', { name: 'map drawn' }));
    await waitFor(() => expect(marker()).toBe('ready'));
  });
});

// Invariant: chrome is dropped only in render mode.
describe('render mode', () => {
  beforeEach(() => { vi.stubGlobal('fetch', fakeFetch()); latest.chrome = undefined; });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('render mode draws the stage alone', async () => {
    history.replaceState(null, '', '/?project=shop&view=flow&render=1');
    render(<App store={new AtlasStore()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'flow drawn' }));
    await waitFor(() => expect(marker()).toBe('ready'));
    expect(screen.queryByRole('button', { name: /Legend/ })).toBeNull();
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Checkout' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Atlases' })).toBeNull();
    expect(latest.chrome).toBe(false);
  });

  it('the interactive page keeps its chrome', async () => {
    history.replaceState(null, '', '/?project=shop&view=flow');
    render(<App store={new AtlasStore()} />);
    await screen.findByRole('button', { name: 'flow drawn' });
    expect(within(document.querySelector<HTMLElement>('.atlas-view-stage')!).getByRole('button', { name: /Legend/ })).toBeTruthy();
    expect(screen.getByRole('banner')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Checkout' })).toBeTruthy();
    expect(latest.chrome).toBe(true);
  });
});

// Invariant: a snapshot page requests only the shown atlas's read and view; without `snapshot` the live page still lists atlases and checks.
describe('snapshot mode', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const frame = () => waitFor(() => expect(document.querySelector('iframe')).not.toBeNull());
  const requested = async (search: string, ready: () => Promise<unknown> = () => screen.findByRole('button', { name: /drawn/ })) => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', fakeFetch({ requests }));
    history.replaceState(null, '', search);
    render(<App store={new AtlasStore()} />);
    await ready();
    await new Promise((r) => setTimeout(r, 50));
    return requests.map((r) => r.split('?')[0]).sort();
  };

  it('a render page requests the atlas read and the view, nothing else', async () => {
    expect(await requested('/?project=shop&view=flow&render=1&snapshot=1')).toEqual(['/api/atlas', '/api/view']);
  });

  // Invariant: a canvas page (snapshot without render, the page chrome kept) loads no more data than a diagram page; its document is the iframe's, not a fetch.
  it('a canvas page, snapshot without render mode, requests the same', async () => {
    expect(await requested('/?project=shop&view=board&snapshot=1', frame)).toEqual(['/api/atlas', '/api/view']);
    expect(document.querySelector('iframe')?.getAttribute('src')).toBe('canvas?project=shop&view=board');
  });

  it('without snapshot the page still lists atlases, probes and checks', async () => {
    const paths = await requested('/?project=shop&view=flow');
    expect(paths).toEqual(expect.arrayContaining(['/api/atlases', '/api/check', '/api/view', '/api/atlas']));
  });
});
