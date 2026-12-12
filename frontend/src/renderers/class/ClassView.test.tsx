import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { viewContext } from '@/lib/context';
import type { AnchorStatus, ClassDoc, ViewReply } from '@/lib/types';
import { sideOf } from '@/pages/ViewPage';
import type { RendererProps } from '../types';
import ClassView from './ClassView';

// ELK's bundled build runs in-process; the viewer's worker build needs a browser.
vi.mock('../map/elk', async () => {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  const elk = new ELK();
  return { layout: (g: Parameters<typeof elk.layout>[0]) => elk.layout(g) };
});

const BEFORE: ClassDoc = {
  id: 'classes', title: 'Order classes', tier: 'schema', type: 'class',
  types: [
    { id: 'order', name: 'Order', kind: 'class', members: [{ name: 'total', kind: 'method', signature: 'total(): number', visibility: 'public' }, { name: 'gone', kind: 'method' }] },
    { id: 'legacy', name: 'Legacy', kind: 'class' },
  ],
  relations: [{ from: 'order', to: 'legacy', kind: 'uses' }],
};
const AFTER: ClassDoc = {
  ...BEFORE,
  types: [
    { id: 'order', name: 'Order', kind: 'class', members: [{ name: 'total', kind: 'method', signature: 'total(): Money', visibility: 'public' }, { name: 'ship', kind: 'method' }] },
    { id: 'money', name: 'Money', kind: 'class' },
  ],
  relations: [{ from: 'order', to: 'money', kind: 'composes' }],
};
const item = (owner: AnchorStatus['owner'], status: AnchorStatus['status'], extra: Partial<AnchorStatus> = {}): AnchorStatus => ({ ref: 'src/order.ts#Order', owner, status, line: 1, endLine: 2, editorLink: null, reason: null, change: null, ...extra });
const status = (items: AnchorStatus[]) => ({ id: 'classes', status: 'ok' as const, verifiedAt: null, rearranged: false, commitReachable: null, elements: [], anchors: [], items, problems: [] });
const atlas = { scope: 'project' as const, project: 'shop', worktree: null, root: '/srv/shop', mode: 'in-tree' as const };

function props(reply: ViewReply, marks?: RendererProps['marks'], selected?: string): RendererProps {
  return { reply, ctx: viewContext(reply), docs: new Map(), selected, focus: false, focusAvailable: false, onFocusChange: vi.fn(), onActivate: vi.fn(), drillTitle: () => null, onRenderState: vi.fn(), chrome: false, marks };
}
const boxes = () => [...document.querySelectorAll<HTMLElement>('.atlas-type')];

describe('ClassView', () => {
  // Invariant: every type of the view is a box carrying its name, and each member a row carrying its own item status.
  it('draws a box per type and a row per member, each row with its status', async () => {
    const items = [item({ view: 'classes', type: 'order' }, 'ok'), item({ view: 'classes', type: 'order', member: 0 }, 'differs', { reason: 'signature differs' }), item({ view: 'classes', type: 'order', member: 1 }, 'planned', { approximate: true })];
    const reply: ViewReply = { atlas, view: BEFORE, source: null, elements: [], status: status(items) };
    render(<ClassView {...props(reply)} />);
    await waitFor(() => expect(boxes()).toHaveLength(2));
    expect(boxes().map((b) => b.dataset.atlasType)).toEqual(['order', 'legacy']);
    const rows = [...document.querySelectorAll<HTMLElement>('.atlas-type-row')];
    expect(rows.map((r) => r.dataset.atlasStatus)).toEqual(['differs', 'planned']);
    expect(rows[0].textContent).toContain('total(): number');
    expect(rows[1].querySelector('[aria-label="approximate"]'), 'the approximate mark rides the row').not.toBeNull();
  });

  // Invariant: a type's own stale status shows as a badge on the box; a clean one shows none.
  it('badges a stale type and leaves a clean one bare', async () => {
    const items = [item({ view: 'classes', type: 'order' }, 'missing'), item({ view: 'classes', type: 'legacy' }, 'ok')];
    render(<ClassView {...props({ atlas, view: BEFORE, source: null, elements: [], status: status(items) })} />);
    await waitFor(() => expect(boxes()).toHaveLength(2));
    expect(boxes()[0].querySelector(':scope > .atlas-badge')?.getAttribute('data-status')).toBe('missing');
    expect(boxes()[1].querySelector(':scope > .atlas-badge')).toBeNull();
  });

  // Invariant: a click activates the type by its id.
  it('activates a type by id on click', async () => {
    const p = props({ atlas, view: BEFORE, source: null, elements: [], status: status([]) });
    render(<ClassView {...p} />);
    await waitFor(() => expect(boxes()).toHaveLength(2));
    boxes()[1].click();
    expect(p.onActivate).toHaveBeenCalledWith('legacy');
  });

  // Invariant: ready is reported once the layout has drawn.
  it('reports ready after the layout', async () => {
    const p = props({ atlas, view: BEFORE, source: null, elements: [], status: status([]) });
    render(<ClassView {...p} />);
    await waitFor(() => expect(p.onRenderState).toHaveBeenCalledWith('ready'));
  });

  // Invariant: the after side marks exactly the diffed types, members and relations, drawing the removed ones in place;
  // the items' member owners follow the merged document so a status stays on its own row.
  it('in a transition marks types, members and relations, and keeps each row’s status', async () => {
    const reply: ViewReply = {
      atlas, view: AFTER, source: null, elements: [],
      status: status([item({ view: 'classes', type: 'order', member: 0 }, 'differs'), item({ view: 'classes', type: 'order', member: 1 }, 'planned')]),
      transition: { id: 'tr', change: 'changed', elements: {}, before: { view: BEFORE, source: null, elements: [], status: status([]) } },
    };
    const side = sideOf(reply, undefined);
    expect(side.marks?.relations).toEqual(['added', 'removed']);
    render(<ClassView {...props(side.reply, side.marks!)} />);
    await waitFor(() => expect(boxes()).toHaveLength(3));
    const change = Object.fromEntries(boxes().map((b) => [b.dataset.atlasType, b.dataset.change]));
    expect(change).toEqual({ order: 'changed', money: 'added', legacy: 'removed' });
    const rows = [...document.querySelectorAll<HTMLElement>('[data-atlas-type="order"] .atlas-type-row')].map((r) => [r.querySelector('.atlas-type-text')?.textContent, r.dataset.change, r.dataset.atlasStatus]);
    expect(rows).toEqual([['total(): Money', 'changed', 'differs'], ['gone', 'removed', undefined], ['ship', 'added', 'planned']]);
  });
});
