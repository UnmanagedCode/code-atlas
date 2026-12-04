import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtlasStore } from '@/state/atlasStore';
import { App } from './App';
import { FOCUS_MIN_STAGE } from '@/renderers/map/focus';
import { fakeFetch } from './test/fixtures';

// The real layout runs ELK in a web worker, which a test DOM has no Worker for: run the same ELK in-process.
vi.mock('@/renderers/map/elk', async () => {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  const elk = new ELK();
  return { layout: (g: Parameters<typeof elk.layout>[0]) => elk.layout(g) };
});

const nodes = () => [...document.querySelectorAll('.react-flow__node-element')].map((n) => n.getAttribute('data-id')).sort();

// A test DOM has no layout: the stage's size is whatever the test sets, and a resize is announced to every observer.
let stage = { width: 0, height: 0 };
const observers = new Map<() => void, Element>();
const resizeTo = async (width: number, height: number) => {
  stage = { width, height };
  await act(async () => { observers.forEach((el, cb) => { if (el.classList.contains('atlas-view-stage')) cb(); }); });
};
const ROOMY = { width: FOCUS_MIN_STAGE.width + 100, height: FOCUS_MIN_STAGE.height + 100 };
const CRAMPED = { width: FOCUS_MIN_STAGE.width - 1, height: FOCUS_MIN_STAGE.height + 100 };

describe('map focus, rendered', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fakeFetch());
    stage = ROOMY;
    observers.clear();
    vi.stubGlobal('ResizeObserver', class { constructor(private cb: () => void) {} observe(el: Element) { observers.set(this.cb, el); } unobserve() {} disconnect() { observers.delete(this.cb); } });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => stage.width);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => stage.height);
    history.replaceState(null, '', '/?project=shop&view=map&el=api');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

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

  it('on a stage below the minimum the Focus control is hidden', async () => {
    stage = CRAMPED;
    render(<App store={new AtlasStore()} />);
    await waitFor(() => expect(nodes()).toEqual(['api', 'db', 'queue']));
    expect(screen.getByRole('group', { name: 'Zoom' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Focus on neighbours' })).toBeNull();
  });

  it('a focus=1 link on a stage below the minimum is ignored: the whole map renders and focus leaves the URL', async () => {
    stage = CRAMPED;
    history.replaceState(null, '', '/?project=shop&view=map&el=api&focus=1');
    render(<App store={new AtlasStore()} />);
    await waitFor(() => expect(nodes()).toEqual(['api', 'db', 'queue']));
    expect(screen.queryByRole('status')).toBeNull();
    await waitFor(() => expect(location.search).not.toContain('focus'));
    expect(location.search).toContain('el=api');
  });

  it('shrinking the stage below the minimum while focus is on exits focus cleanly, and growing it back does not re-enter', async () => {
    history.replaceState(null, '', '/?project=shop&view=map&el=api&focus=1');
    render(<App store={new AtlasStore()} />);
    await waitFor(() => expect(nodes()).toEqual(['api', 'db']));
    expect(screen.getByRole('status')).toBeTruthy();
    await resizeTo(CRAMPED.width, CRAMPED.height);
    await waitFor(() => expect(nodes()).toEqual(['api', 'db', 'queue']));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Focus on neighbours' })).toBeNull();
    expect(location.search).not.toContain('focus');
    await resizeTo(ROOMY.width, ROOMY.height);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Focus on neighbours' })).toBeTruthy());
    expect(nodes()).toEqual(['api', 'db', 'queue']);
  });
});
