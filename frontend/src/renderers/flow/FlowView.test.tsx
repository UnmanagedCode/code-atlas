import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { viewContext } from '@/lib/context';
import type { Fragment, ViewDoc, ViewReply } from '@/lib/types';
import type { RendererProps } from '../types';
import { FlowView } from './FlowView';

const ELSE_LABEL = 'declined by the issuer, or the processor did not answer before the request timed out, so try again';
const FRAGMENTS: Fragment[] = [
  { kind: 'loop', label: 'until done', first: 0, last: 2 },
  { kind: 'alt', label: 'ok', first: 1, last: 2, else: [{ at: 2, label: ELSE_LABEL }] },
];

function props(style: 'sequence' | 'swimlane', chrome = true): RendererProps {
  const view = {
    id: 'v', title: 'Flow', tier: 'schema', type: 'flow', style, participants: ['a', 'b'], fragments: FRAGMENTS,
    steps: [{ from: 'a', to: 'b', label: 'one' }, { from: 'b', to: 'a', label: 'two' }, { from: 'a', to: 'b', label: 'three' }],
  } as ViewDoc;
  const elements = [{ id: 'a', kind: 'service', name: 'A' }, { id: 'b', kind: 'store', name: 'B' }];
  const reply: ViewReply = {
    atlas: { scope: 'project', project: 'shop', worktree: null, root: '/srv/shop', mode: 'in-tree' }, view, source: null, elements,
    status: { id: 'v', status: 'ok', verifiedAt: null, rearranged: false, commitReachable: null, elements: [], anchors: [], problems: [] },
  };
  return { reply, ctx: viewContext(reply), docs: new Map(elements.map((e) => [e.id, e])), selected: undefined, focus: false, focusAvailable: true, onFocusChange: vi.fn(), onActivate: vi.fn(), drillTitle: () => null, onRenderState: vi.fn(), chrome };
}

describe('FlowView fragments', () => {
  it('sequence: a long else guard is one line element per wrapped line, in order, rejoining to the label', () => {
    render(<FlowView {...props('sequence')} />);
    const lines = [...screen.getByTitle(ELSE_LABEL).children].map((e) => e.textContent ?? '');
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ')).toBe(`[${ELSE_LABEL}]`);
  });

  for (const style of ['sequence', 'swimlane'] as const) {
    it(`${style}: each fragment renders a group named "<kind> fragment: <label>, steps a–b"`, () => {
      render(<FlowView {...props(style)} />);
      expect(screen.getByRole('group', { name: 'loop fragment: until done, steps 1–3' })).toBeTruthy();
      expect(screen.getByRole('group', { name: 'alt fragment: ok, steps 2–3' })).toBeTruthy();
    });
  }
});

describe('FlowView fonts', () => {
  afterEach(() => { Reflect.deleteProperty(document, 'fonts'); });

  it('loads the label font before measuring, and still lays the flow out when it fails to load', async () => {
    const load = vi.fn(() => Promise.reject(new Error('network')));
    Object.defineProperty(document, 'fonts', { value: { load, ready: Promise.resolve() }, configurable: true });
    render(<FlowView {...props('sequence')} />);
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(screen.getByRole('group', { name: 'loop fragment: until done, steps 1–3' })).toBeTruthy();
    // The measured layout replaces the first one: still drawn, not blank.
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByRole('group', { name: 'alt fragment: ok, steps 2–3' })).toBeTruthy();
  });
});

describe('FlowView render state', () => {
  afterEach(() => { Reflect.deleteProperty(document, 'fonts'); });

  it('is pending while the label font loads and ready once the flow is laid out in it', async () => {
    let loaded!: () => void;
    const load = vi.fn(() => new Promise<void>((r) => { loaded = r; }));
    Object.defineProperty(document, 'fonts', { value: { load, ready: Promise.resolve() }, configurable: true });
    const p = props('sequence');
    render(<FlowView {...p} />);
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(p.onRenderState).toHaveBeenLastCalledWith('pending');
    expect(p.onRenderState).not.toHaveBeenCalledWith('ready');
    loaded();
    await waitFor(() => expect(p.onRenderState).toHaveBeenLastCalledWith('ready'));
  });
});

describe('FlowView chrome and picture', () => {
  // Invariant: a headless render (chrome false) draws no zoom controls; the interactive viewer does.
  it('zoom controls follow chrome', () => {
    const { unmount } = render(<FlowView {...props('sequence', false)} />);
    expect(screen.queryByRole('group', { name: 'Zoom' })).toBeNull();
    unmount();
    render(<FlowView {...props('sequence', true)} />);
    expect(screen.getByRole('group', { name: 'Zoom' })).toBeTruthy();
  });

  // Invariant: diagrams publish their natural size, the contract the backend sizes the image from.
  it('the stage advertises its picture size', () => {
    render(<FlowView {...props('swimlane', false)} />);
    const stage = screen.getByRole('region', { name: 'Flow: flow' });
    const picture = stage.firstElementChild as HTMLElement;
    expect(stage.getAttribute('data-atlas-picture')).toBe(`${Math.ceil(parseFloat(picture.style.width))}x${Math.ceil(parseFloat(picture.style.height))}`);
    expect(stage.getAttribute('data-atlas-picture')).toMatch(/^[1-9]\d*x[1-9]\d*$/);
  });
});
