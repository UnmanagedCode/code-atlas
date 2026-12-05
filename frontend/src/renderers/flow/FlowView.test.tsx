import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { viewContext } from '@/lib/context';
import type { Fragment, ViewDoc, ViewReply } from '@/lib/types';
import type { RendererProps } from '../types';
import { FlowView } from './FlowView';

const ELSE_LABEL = 'declined by the issuer, or the processor did not answer before the request timed out, so try again';
const FRAGMENTS: Fragment[] = [
  { kind: 'loop', label: 'until done', first: 0, last: 2 },
  { kind: 'alt', label: 'ok', first: 1, last: 2, else: [{ at: 2, label: ELSE_LABEL }] },
];

function props(style: 'sequence' | 'swimlane'): RendererProps {
  const view = {
    id: 'v', title: 'Flow', tier: 'schema', type: 'flow', style, participants: ['a', 'b'], fragments: FRAGMENTS,
    steps: [{ from: 'a', to: 'b', label: 'one' }, { from: 'b', to: 'a', label: 'two' }, { from: 'a', to: 'b', label: 'three' }],
  } as ViewDoc;
  const elements = [{ id: 'a', kind: 'service', name: 'A' }, { id: 'b', kind: 'store', name: 'B' }];
  const reply: ViewReply = {
    atlas: { scope: 'project', project: 'shop', worktree: null, root: '/srv/shop', mode: 'in-tree' }, view, source: null, elements,
    status: { id: 'v', status: 'ok', verifiedAt: null, rearranged: false, commitReachable: null, elements: [], anchors: [], problems: [] },
  };
  return { reply, ctx: viewContext(reply), docs: new Map(elements.map((e) => [e.id, e])), selected: undefined, focus: false, focusAvailable: true, onFocusChange: vi.fn(), onActivate: vi.fn(), drillTitle: () => null };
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
