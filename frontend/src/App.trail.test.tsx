import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtlasStore } from '@/state/atlasStore';
import { App } from './App';
import type { AtlasReply } from '@/lib/types';
import { fakeFetch, SHOP } from './test/fixtures';

// The real layout runs ELK in a web worker a test DOM lacks: the trail needs no map, so a view page just has to mount.
vi.mock('@/renderers/map/elk', async () => {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  const elk = new ELK();
  return { layout: (g: Parameters<typeof elk.layout>[0]) => elk.layout(g) };
});

const crumbs = () => within(screen.getByRole('navigation', { name: 'Breadcrumb' }));
const labels = () => crumbs().getAllByRole('listitem').map((li) => li.textContent);

describe('the drill trail in the breadcrumb', () => {
  beforeEach(() => { vi.stubGlobal('fetch', fakeFetch()); });
  afterEach(() => { vi.unstubAllGlobals(); history.replaceState(null, '', '/'); });

  it('a deep link shows atlas › trail › current, the current crumb is the page; a click returns to that level', async () => {
    history.replaceState(null, '', '/?project=shop&view=flow&trail=map');
    const user = userEvent.setup();
    const { unmount } = render(<App store={new AtlasStore()} />);
    await waitFor(() => expect(labels()).toEqual(['shop', 'System map', 'Checkout']));
    expect(crumbs().getByText('Checkout').getAttribute('aria-current')).toBe('page');
    // A refresh (a fresh mount on the same location) shows the same crumbs.
    unmount();
    render(<App store={new AtlasStore()} />);
    await waitFor(() => expect(labels()).toEqual(['shop', 'System map', 'Checkout']));
    await user.click(crumbs().getByRole('button', { name: 'System map' }));
    expect(location.search).toBe('?project=shop&view=map');
  });

  it('the atlas crumb drops the trail', async () => {
    history.replaceState(null, '', '/?project=shop&view=flow&trail=map');
    const user = userEvent.setup();
    render(<App store={new AtlasStore()} />);
    await user.click(await crumbs().findByRole('button', { name: 'shop' }));
    expect(location.search).toBe('?project=shop');
  });

  it('a long trail collapses older levels into a menu in order, and choosing one cuts the trail there', async () => {
    history.replaceState(null, '', '/?project=shop&view=flow&trail=l1&trail=l2&trail=l3&trail=l4&trail=l5&trail=l6');
    const user = userEvent.setup();
    render(<App store={new AtlasStore()} />);
    const menu = await crumbs().findByRole('button', { name: 'Show 3 hidden levels' });
    expect(labels()).toEqual(['shop', '', 'l4', 'l5', 'l6', 'Checkout']);
    await user.click(menu);
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['l1', 'l2', 'l3']);
    await user.click(screen.getByRole('menuitem', { name: 'l2' }));
    expect(location.search).toBe('?project=shop&view=l2&trail=l1');
  });

  it('a step in an atlas that cannot be read falls back to its view id, and its atlas crumb opens that atlas', async () => {
    const ok = fakeFetch();
    vi.stubGlobal('fetch', (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://x/');
      if (url.searchParams.get('atlas') === 'cross') return new Response(JSON.stringify({ error: 'down', code: 'SYSTEM_UNREACHABLE' }), { status: 502, headers: { 'content-type': 'application/json' } });
      return ok(input, init);
    }) as typeof fetch);
    history.replaceState(null, '', '/?project=shop&view=flow&trail=landscape%40cross');
    const user = userEvent.setup();
    render(<App store={new AtlasStore()} />);
    await waitFor(() => expect(labels()).toEqual(['Cross-project', 'landscape', 'shop', 'Checkout']));
    await user.click(crumbs().getByRole('button', { name: 'landscape' }));
    expect(location.search).toBe('?atlas=cross&view=landscape');
  });

  it('the atlas overview\'s only crumb is the current page, not a button', async () => {
    history.replaceState(null, '', '/?project=shop');
    render(<App store={new AtlasStore()} />);
    await waitFor(() => expect(labels()).toEqual(['shop']));
    expect(crumbs().getByText('shop').getAttribute('aria-current')).toBe('page');
    expect(crumbs().queryByRole('button')).toBeNull();
  });

  it('a readable foreign atlas titles its crumb from the probe\'s read, not the view id', async () => {
    const ok = fakeFetch();
    const cross = { ...SHOP, atlas: { ...SHOP.atlas, scope: 'cross', project: undefined }, views: [{ id: 'landscape', title: 'The Landscape', tier: 'schema', type: 'map' }] } as unknown as AtlasReply;
    vi.stubGlobal('fetch', (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://x/');
      if (url.pathname === '/api/atlas' && url.searchParams.get('atlas') === 'cross') return new Response(JSON.stringify(cross), { status: 200, headers: { 'content-type': 'application/json' } });
      return ok(input, init);
    }) as typeof fetch);
    history.replaceState(null, '', '/?project=shop&view=flow&trail=landscape%40cross');
    render(<App store={new AtlasStore()} />);
    await waitFor(() => expect(labels()).toEqual(['Cross-project', 'The Landscape', 'shop', 'Checkout']));
  });
});
