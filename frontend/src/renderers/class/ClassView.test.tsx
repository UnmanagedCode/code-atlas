import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { viewContext } from '@/lib/context';
import type { AnchorStatus, ClassDoc, ViewReply } from '@/lib/types';
import { sideOf } from '@/pages/ViewPage';
import type { RendererProps } from '../types';
import { openLink } from '@/lib/activate';
import ClassView from './ClassView';
import { TYPE_ROWS_MAX } from './toClassElkGraph';

vi.mock('@/lib/activate', async (orig) => ({ ...(await orig<typeof import('@/lib/activate')>()), openLink: vi.fn() }));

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

  // Invariant: a drifted member row (missing) carries a drift dot named by its status; a planned row, still to build, carries none.
  it('a missing row shows a drift dot labelled missing and a planned row none', async () => {
    const items = [item({ view: 'classes', type: 'order', member: 0 }, 'missing'), item({ view: 'classes', type: 'order', member: 1 }, 'planned')];
    render(<ClassView {...props({ atlas, view: BEFORE, source: null, elements: [], status: status(items) })} />);
    await waitFor(() => expect(boxes()).toHaveLength(2));
    const dotOf = (s: string) => document.querySelector(`.atlas-type-row[data-atlas-status="${s}"] .atlas-dot`);
    expect(dotOf('missing')?.getAttribute('aria-label')).toBe('missing');
    expect(dotOf('planned')).toBeNull();
  });

  // Invariant: a type whose anchor does not resolve has no item (as the backend reports it): its badge comes from the view's anchors entry
  // with owner {view, type}; a clean type shows none; the worse of anchor and item wins.
  it('badges a type from its anchor status when it has no item, and leaves a clean one bare', async () => {
    const anchors = [item({ view: 'classes', type: 'order' }, 'missing', { ref: 'src/gone.ts#Order' }), item({ view: 'classes', type: 'legacy' }, 'ok')];
    render(<ClassView {...props({ atlas, view: BEFORE, source: null, elements: [], status: { ...status([]), anchors } })} />);
    await waitFor(() => expect(boxes()).toHaveLength(2));
    expect(boxes()[0].dataset.atlasStatus).toBe('missing');
    expect(boxes()[0].querySelector(':scope > .atlas-badge')?.getAttribute('data-status')).toBe('missing');
    expect(boxes()[1].querySelector(':scope > .atlas-badge')).toBeNull();
  });

  it('shows the worse of a type’s anchor and its item', async () => {
    const anchors = [item({ view: 'classes', type: 'order' }, 'ok')];
    render(<ClassView {...props({ atlas, view: BEFORE, source: null, elements: [], status: { ...status([item({ view: 'classes', type: 'order' }, 'differs')]), anchors } })} />);
    await waitFor(() => expect(boxes()).toHaveLength(2));
    expect(boxes()[0].dataset.atlasStatus).toBe('differs');
  });

  // Invariant: a click activates the type by its id.
  it('activates a type by id on click', async () => {
    const p = props({ atlas, view: BEFORE, source: null, elements: [], status: status([]) });
    render(<ClassView {...p} />);
    await waitFor(() => expect(boxes()).toHaveLength(2));
    boxes()[1].click();
    expect(p.onActivate).toHaveBeenCalledWith('legacy');
  });

  // Invariant: a header click and a row click each open the clicked item's own editor link (once) and select the type; a row without a link only selects.
  it('opens the item’s link and selects the type on a header click and on a row click', async () => {
    vi.mocked(openLink).mockClear();
    const items = [item({ view: 'classes', type: 'order' }, 'ok', { editorLink: 'cc://type' }), item({ view: 'classes', type: 'order', member: 0 }, 'ok', { editorLink: 'cc://total' })];
    const p = props({ atlas, view: BEFORE, source: null, elements: [], status: status(items) });
    render(<ClassView {...p} />);
    await waitFor(() => expect(boxes()).toHaveLength(2));
    boxes()[0].querySelector<HTMLElement>('.atlas-type-head')!.click();
    expect(vi.mocked(openLink).mock.calls).toEqual([['cc://type']]);
    expect(p.onActivate).toHaveBeenLastCalledWith('order');
    vi.mocked(openLink).mockClear();
    const rows = boxes()[0].querySelectorAll<HTMLElement>('.atlas-type-row');
    rows[0].click();
    expect(vi.mocked(openLink).mock.calls, 'exactly the row’s link, not the type’s as well').toEqual([['cc://total']]);
    expect(p.onActivate).toHaveBeenLastCalledWith('order');
    vi.mocked(openLink).mockClear();
    rows[1].click();
    expect(openLink).not.toHaveBeenCalled();
    expect(p.onActivate).toHaveBeenLastCalledWith('order');
  });

  // Invariant: the kind reads as «kind»; a visibility glyph names its visibility; the approximate mark is on approximate rows and the
  // type header only.
  it('writes the kind as «kind», titles each visibility glyph and marks only approximate items', async () => {
    const items = [item({ view: 'classes', type: 'order' }, 'ok', { approximate: true }), item({ view: 'classes', type: 'order', member: 1 }, 'ok', { approximate: true })];
    render(<ClassView {...props({ atlas, view: { ...BEFORE, types: [{ ...BEFORE.types[0], members: [{ name: 'a', kind: 'method', visibility: 'internal' }, { name: 'b', kind: 'method', visibility: 'package' }] }, BEFORE.types[1]] }, source: null, elements: [], status: status(items) })} />);
    await waitFor(() => expect(boxes()).toHaveLength(2));
    expect(boxes()[0].querySelector('.atlas-type-kind')?.textContent).toContain('«class»');
    const vis = [...boxes()[0].querySelectorAll('.atlas-type-vis')];
    expect(vis.map((v) => v.getAttribute('title'))).toEqual(['internal', 'package']);
    const marked = [...boxes()[0].querySelectorAll('.atlas-type-row')].map((r) => !!r.querySelector('.atlas-approximate'));
    expect(marked).toEqual([false, true]);
    expect(boxes()[0].querySelector('.atlas-type-head .atlas-approximate')).not.toBeNull();
    expect(boxes()[1].querySelector('.atlas-approximate'), 'an exact type has no mark').toBeNull();
  });

  // Invariant: the `+n more` row carries the worst status and the change of the rows it hides.
  it('aggregates the status and change of the hidden rows into `+n more`', async () => {
    const members = Array.from({ length: TYPE_ROWS_MAX + 3 }, (_, i) => ({ name: `m${i}`, kind: 'method' }));
    const doc: ClassDoc = { ...BEFORE, types: [{ id: 'big', name: 'Big', kind: 'class', members }], relations: [] };
    const hidden = TYPE_ROWS_MAX - 1;
    const marks = { elements: {}, types: { big: 'changed' as const }, members: { big: members.map((_, i) => (i === hidden + 1 ? ('added' as const) : null)) } };
    render(<ClassView {...props({ atlas, view: doc, source: null, elements: [], status: status([item({ view: 'classes', type: 'big', member: hidden + 2 }, 'differs')]) }, marks)} />);
    await waitFor(() => expect(boxes()).toHaveLength(1));
    const more = boxes()[0].querySelector<HTMLElement>('.atlas-type-more')!;
    expect(more.textContent).toContain('+4 more');
    expect([more.dataset.atlasStatus, more.dataset.change]).toEqual(['differs', 'added']);
    // What the reader sees: the tag and the status dot inside the row, not only the data attributes.
    expect(more.querySelector('.atlas-change-tag')?.textContent).toBe('new');
    expect(more.querySelector('.atlas-dot')?.getAttribute('aria-label')).toBe('differs');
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
    // each marked row also says it in words, not by colour alone
    const tags = [...document.querySelectorAll('[data-atlas-type="order"] .atlas-type-row')].map((r) => r.querySelector('.atlas-change-tag')?.textContent);
    expect(tags).toEqual(['edited', 'removed', 'new']);
    // a planned row shows no drift mark; a drifted one does
    const dotOf = (status: string) => document.querySelector(`[data-atlas-type="order"] .atlas-type-row[data-atlas-status="${status}"] .atlas-dot`);
    expect(dotOf('planned')).toBeNull();
    expect(dotOf('differs')?.getAttribute('aria-label')).toBe('differs');
  });
});
