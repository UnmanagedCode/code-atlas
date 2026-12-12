import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { viewContext } from '@/lib/context';
import type { AnchorStatus, ElementDoc, FlowDoc, ViewReply } from '@/lib/types';
import { sideOf } from '@/pages/ViewPage';
import type { RendererProps } from '../types';
import { FlowView } from './FlowView';

const ELEMENTS: ElementDoc[] = [{ id: 'u', kind: 'actor', name: 'User' }, { id: 'api', kind: 'service', name: 'API' }, { id: 'db', kind: 'store', name: 'DB' }, { id: 'retry', kind: 'queue', name: 'Retry' }];
const BEFORE: FlowDoc = {
  id: 'pay', title: 'Pay', tier: 'schema', type: 'flow', participants: ['u', 'api', 'db'],
  steps: [{ from: 'u', to: 'api', label: 'pay' }, { from: 'api', to: 'db', label: 'charge' }, { from: 'api', to: 'u', label: 'done', kind: 'reply' }],
  fragments: [{ kind: 'loop', label: 'each try', first: 0, last: 1 }],
};
const AFTER: FlowDoc = {
  ...BEFORE, participants: ['u', 'api', 'retry'],
  // `done` turns from a reply into an async message: an edited (changed) step.
  steps: [{ from: 'u', to: 'api', label: 'pay' }, { from: 'api', to: 'retry', label: 'enqueue', anchor: { path: 'src/retry.js', symbol: 'Retry.run' } }, { from: 'api', to: 'u', label: 'done', kind: 'async' }],
  fragments: [{ kind: 'loop', label: 'each try', first: 0, last: 1 }],
};
const planned: AnchorStatus = { ref: 'src/retry.js#Retry.run', owner: { view: 'pay', step: 1 }, status: 'planned', line: null, endLine: null, editorLink: null, reason: 'no definition named Retry.run', change: null };
const status = (anchors: AnchorStatus[]) => ({ id: 'pay', status: 'unverified' as const, verifiedAt: null, rearranged: false, commitReachable: null, elements: [], anchors, problems: [] });
const REPLY: ViewReply = {
  atlas: { scope: 'project', project: 'shop', worktree: null, root: '/srv/shop', mode: 'in-tree' },
  view: AFTER, source: null, elements: ELEMENTS.filter((e) => e.id !== 'db'), status: status([planned]),
  transition: { id: 'retry', change: 'changed', elements: { retry: 'added' }, before: { view: BEFORE, source: null, elements: ELEMENTS.filter((e) => e.id !== 'retry'), status: status([]) } },
};

function props(reply: ViewReply, marks: RendererProps['marks'], style: 'sequence' | 'swimlane'): RendererProps {
  const r = { ...reply, view: { ...(reply.view as FlowDoc), style } };
  return { reply: r, ctx: viewContext(r), docs: new Map(r.elements.map((e) => [e.id, e])), selected: undefined, focus: false, focusAvailable: true, onFocusChange: vi.fn(), onActivate: vi.fn(), drillTitle: () => null, onRenderState: vi.fn(), chrome: false, marks };
}
const steps = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].map((n) => `${n.textContent?.replace(/^\d*(new|edited|removed)?/, '')}:${n.dataset.change ?? '-'}`);

describe('FlowView in transition mode', () => {
  for (const style of ['sequence', 'swimlane'] as const) {
    // Invariant: each merged step carries its change, the removed one in its before place, and participants are marked.
    it(`${style}: data-change on exactly the diffed steps and participants, the removed step in place`, () => {
      const side = sideOf(REPLY, undefined);
      render(<FlowView {...props(side.reply, side.marks!, style)} />);
      const sel = style === 'sequence' ? '.atlas-flow-label' : '.atlas-flow-card';
      const labels = steps(sel).map((s) => s.replace(/→.*:/, ':'));
      expect(labels).toEqual(['pay:-', 'charge:removed', 'enqueue:added', 'done:changed']);
      const parts = Object.fromEntries([...document.querySelectorAll<HTMLElement>('.atlas-node[data-change]')].map((n) => [n.dataset.atlasEl, n.dataset.change]));
      expect(parts).toEqual({ db: 'removed', retry: 'added' });
    });
  }

  // Invariant: a marked arrow (added, changed or removed) ends in a head marker that exists in the drawing and is painted
  // with its change's token (`--atlas-change-<kind>`); an unmarked arrow's head is painted with no change token.
  it('marked arrows and connectors end in a head painted with their change\'s token', () => {
    const side = sideOf(REPLY, undefined);
    /** Per arrow: its change (or '-') and the change token its head's paint references (or '-'). */
    const heads = () => [...document.querySelectorAll<SVGElement>('[marker-end]')].map((el) => {
      const id = el.getAttribute('marker-end')!.replace(/^url\(#(.*)\)$/, '$1');
      const head = document.getElementById(id);
      expect(head, `marker ${id} exists`).toBeTruthy();
      const paint = head!.querySelector('path')!.getAttribute('style') ?? '';
      const token = /var\(--atlas-change-(\w+)\)/.exec(paint)?.[1] ?? '-';
      return `${el.closest('[data-change]')?.getAttribute('data-change') ?? '-'}>${token}`;
    });
    const { unmount } = render(<FlowView {...props(side.reply, side.marks!, 'sequence')} />);
    expect(heads()).toEqual(['->-', 'removed>removed', 'added>added', 'changed>changed']);
    unmount();
    render(<FlowView {...props(side.reply, side.marks!, 'swimlane')} />);
    expect(heads()).toEqual(['removed>removed', 'removed>removed', '->-']);
  });

  // Invariant: a step's anchor status is found through afterIndex: the planned anchor of after step 1 lands on the merged step 2.
  it('step anchors follow afterIndex, and the fragment spans the ghost inside it', () => {
    const side = sideOf(REPLY, undefined);
    expect(side.marks!.afterIndex).toEqual([0, null, 1, 2]);
    render(<FlowView {...props(side.reply, side.marks!, 'sequence')} />);
    expect(document.querySelector('[data-step="2"] [title^="src/retry.js#Retry.run"]')).toBeTruthy();
    expect(document.querySelector('[data-step="1"] [title]')).toBeNull();
    expect(document.querySelector('[role="group"][aria-label="loop fragment: each try, steps 1–3"]')).toBeTruthy();
  });

  // Invariant: the before side draws the base flow with no marks.
  it('before: no data-change anywhere', () => {
    const side = sideOf(REPLY, 'before');
    render(<FlowView {...props(side.reply, undefined, 'sequence')} />);
    expect(document.querySelectorAll('[data-change]')).toHaveLength(0);
    expect(steps('.atlas-flow-label').map((s) => s.split(':')[0])).toEqual(['pay', 'charge', 'done']);
  });
});
