import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { viewContext } from '@/lib/context';
import type { SketchDoc, ViewDoc, ViewReply } from '@/lib/types';
import type { RendererProps } from '../types';
import { SketchView } from './SketchView';

// Mermaid is stubbed: what is under test is when the sketch reports its render state, not Mermaid's drawing.
const mermaid = vi.hoisted(() => ({ initialize: vi.fn(), parse: vi.fn(), render: vi.fn() }));
vi.mock('mermaid', () => ({ default: mermaid }));

const SVG = '<svg viewBox="0 0 100 50"><g/></svg>';
function props(source: string, onRenderState = vi.fn(), chrome = true): RendererProps {
  const reply: ViewReply = {
    atlas: { scope: 'project', project: 'shop', worktree: null, root: '/srv/shop', mode: 'in-tree' },
    view: { id: 'sk', title: 'Sketch', tier: 'sketch', nodes: {} } as ViewDoc, source, elements: [],
    status: { id: 'sk', status: 'ok', verifiedAt: null, rearranged: false, commitReachable: null, elements: [], anchors: [], problems: [] },
  };
  return { reply, ctx: viewContext(reply), docs: new Map(), selected: undefined, focus: false, focusAvailable: false, onFocusChange: vi.fn(), onActivate: vi.fn(), drillTitle: () => null, onRenderState, chrome };
}

describe('SketchView render state', () => {
  beforeEach(() => {
    mermaid.parse.mockResolvedValue({ diagramType: 'flowchart-v2' });
    mermaid.render.mockResolvedValue({ svg: SVG });
  });
  afterEach(() => { vi.clearAllMocks(); Reflect.deleteProperty(document, 'fonts'); });

  it('is pending while Mermaid draws, then ready once the SVG is in', async () => {
    const p = props('flowchart LR\n  A --> B');
    render(<SketchView {...p} />);
    expect(p.onRenderState).toHaveBeenLastCalledWith('pending');
    await waitFor(() => expect(p.onRenderState).toHaveBeenLastCalledWith('ready'));
  });

  it('reports error when Mermaid cannot render the source, and shows its message', async () => {
    mermaid.parse.mockRejectedValue(new Error('Parse error on line 2'));
    const p = props('flowchart LR\n  A -->');
    render(<SketchView {...p} />);
    await waitFor(() => expect(p.onRenderState).toHaveBeenLastCalledWith('error'));
    expect(screen.getByText(/Parse error on line 2/)).toBeTruthy();
  });

  it('is pending again for a changed source until the new drawing is in, not ready on the old SVG', async () => {
    const report = vi.fn();
    const { rerender } = render(<SketchView {...props('flowchart LR\n  A --> B', report)} />);
    await waitFor(() => expect(report).toHaveBeenLastCalledWith('ready'));
    let finish!: (v: { svg: string }) => void;
    mermaid.render.mockReturnValue(new Promise((r) => { finish = r; }));
    rerender(<SketchView {...props('flowchart LR\n  A --> C', report)} />);
    await waitFor(() => expect(report).toHaveBeenLastCalledWith('pending'));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(report).toHaveBeenLastCalledWith('pending');
    await act(async () => finish({ svg: SVG }));
    await waitFor(() => expect(report).toHaveBeenLastCalledWith('ready'));
  });

  it('loads the label font before it asks Mermaid to draw', async () => {
    let loaded!: () => void;
    const load = vi.fn(() => new Promise<void>((r) => { loaded = r; }));
    Object.defineProperty(document, 'fonts', { value: { load, ready: Promise.resolve() }, configurable: true });
    const p = props('flowchart LR\n  A --> B');
    render(<SketchView {...p} />);
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(load.mock.calls[0]).toEqual([expect.stringContaining('Geist Variable')]);
    expect(mermaid.render).not.toHaveBeenCalled();
    loaded();
    await waitFor(() => expect(mermaid.render).toHaveBeenCalled());
  });
});

// Invariant: a sketch render carries no overlays: no zoom controls and no "Links aren't supported" notice without chrome.
describe('SketchView chrome', () => {
  beforeEach(() => {
    mermaid.parse.mockResolvedValue({ diagramType: 'pie' });
    mermaid.render.mockResolvedValue({ svg: SVG });
  });
  afterEach(() => { vi.clearAllMocks(); });

  const unsupportedWithNodes = (chrome: boolean) => {
    const p = props('pie\n  "A" : 1', vi.fn(), chrome);
    (p.reply.view as SketchDoc).nodes = { A: { element: 'api' } };
    return p;
  };

  it('draws neither the zoom controls nor the notice without chrome', async () => {
    const p = unsupportedWithNodes(false);
    render(<SketchView {...p} />);
    await waitFor(() => expect(p.onRenderState).toHaveBeenLastCalledWith('ready'));
    expect(screen.queryByRole('group', { name: 'Zoom' })).toBeNull();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('draws both with chrome', async () => {
    const p = unsupportedWithNodes(true);
    render(<SketchView {...p} />);
    await waitFor(() => expect(p.onRenderState).toHaveBeenLastCalledWith('ready'));
    expect(screen.getByRole('group', { name: 'Zoom' })).toBeTruthy();
    expect(screen.getByRole('note').textContent).toMatch(/pie/);
  });
});
