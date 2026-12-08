import { fireEvent, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { viewContext } from '@/lib/context';
import type { ViewDoc, ViewReply } from '@/lib/types';
import type { RendererProps } from '../types';
import { CanvasView } from './CanvasView';

function props(source: string, onRenderState = vi.fn()): RendererProps {
  const reply: ViewReply = {
    atlas: { scope: 'project', project: 'shop', worktree: null, root: '/srv/shop', mode: 'in-tree' },
    view: { id: 'cv', title: 'Canvas', tier: 'canvas' } as ViewDoc, source, elements: [],
    status: { id: 'cv', status: 'ok', verifiedAt: null, rearranged: false, commitReachable: null, elements: [], anchors: [], problems: [] },
  };
  return { reply, ctx: viewContext(reply), docs: new Map(), selected: undefined, focus: false, focusAvailable: false, onFocusChange: vi.fn(), onActivate: vi.fn(), drillTitle: () => null, onRenderState, chrome: true };
}
const target = { scope: 'project', project: 'shop', worktree: null } as const;

describe('CanvasView render state', () => {
  it('is pending until the frame loads, then ready', async () => {
    const report = vi.fn();
    const { container } = render(<CanvasView {...props('<p>x</p>', report)} target={target} />);
    expect(report).toHaveBeenLastCalledWith('pending');
    fireEvent.load(container.querySelector('iframe')!);
    await waitFor(() => expect(report).toHaveBeenLastCalledWith('ready'));
  });

  it('is pending again while the reloaded frame of a changed source loads', async () => {
    const report = vi.fn();
    const { container, rerender } = render(<CanvasView {...props('<p>x</p>', report)} target={target} />);
    fireEvent.load(container.querySelector('iframe')!);
    await waitFor(() => expect(report).toHaveBeenLastCalledWith('ready'));
    rerender(<CanvasView {...props('<p>y</p>', report)} target={target} />);
    await waitFor(() => expect(report).toHaveBeenLastCalledWith('pending'));
    fireEvent.load(container.querySelector('iframe')!);
    await waitFor(() => expect(report).toHaveBeenLastCalledWith('ready'));
  });
});
