import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { viewContext } from '@/lib/context';
import type { AnchorStatus, ClassDoc, SequenceDoc, ViewReply } from '@/lib/types';
import type { RendererProps } from '../types';
import SequenceView from './SequenceView';

// Invariant (C11 click-through and per-message status): one header per participant, the element one opening the Inspector, the type
// one linking to its type's code and showing it in its class view, the actor one linking nowhere; a message label links to its caller,
// carries the worse of its anchor's and its item's status, marks approximate results, says its kind (sync when unkinded), and fragments
// are named groups.

const LINK = (path: string) => `http://cc.internal/#open/file/?project=shop&path=${path}`;
const st = (owner: AnchorStatus['owner'], status: AnchorStatus['status'], extra: Partial<AnchorStatus> = {}): AnchorStatus => ({ ref: 'src/c.ts#Checkout.pay', owner, status, line: 3, endLine: 9, editorLink: LINK('src/c.ts'), reason: null, change: null, ...extra });

const VIEW: SequenceDoc = {
  id: 'seq', title: 'Checkout calls', tier: 'schema', type: 'sequence',
  participants: [{ id: 'shopper', name: 'Shopper' }, { id: 'api', element: 'api' }, { id: 'gw', type: { view: 'cls', type: 'gateway' } }],
  messages: [
    { from: 'shopper', to: 'api', label: 'checkout' },
    { from: 'api', to: 'gw', label: 'charge it', call: 'charge', anchor: { path: 'src/c.ts', symbol: 'Checkout.pay' } },
    { from: 'api', to: 'gw', label: 'notify', kind: 'async', call: 'send', anchor: { path: 'lib/n.kt', symbol: 'N.send' } },
    { from: 'gw', to: 'api', label: 'receipt', kind: 'return' },
  ],
  fragments: [{ kind: 'opt', label: 'card', first: 1, last: 3 }],
};
const CLASS: ClassDoc = { id: 'cls', title: 'Payment classes', tier: 'schema', type: 'class', types: [{ id: 'gateway', name: 'Gateway', kind: 'struct' }] };

function props(over: Partial<RendererProps> = {}): RendererProps {
  const elements = [{ id: 'api', kind: 'service', name: 'API' }];
  const reply: ViewReply = {
    atlas: { scope: 'project', project: 'shop', worktree: null, root: '/srv/shop', mode: 'in-tree' }, view: VIEW, source: null, elements,
    status: {
      id: 'seq', status: 'differs', verifiedAt: null, rearranged: false, commitReachable: null, elements: [{ ref: 'api', status: 'ok' }], problems: [],
      anchors: [st({ view: 'seq', message: 1 }, 'ok'), st({ view: 'seq', message: 2 }, 'ok', { ref: 'lib/n.kt#N.send', editorLink: LINK('lib/n.kt'), approximate: true }), st({ view: 'seq', participant: 'gw' }, 'ok', { ref: 'lib/gw.go#Gateway', editorLink: LINK('lib/gw.go') })],
      items: [st({ view: 'seq', message: 1 }, 'differs', { reason: 'Checkout.pay does not call charge (it calls audit)', label: 'api → gw: charge' }), st({ view: 'seq', message: 2 }, 'unsupported', { ref: 'lib/n.kt#N.send', approximate: true, reason: 'calls are not known in a file read by text match' })],
    },
  };
  return {
    reply, ctx: viewContext(reply), docs: new Map(elements.map((e) => [e.id, e])), selected: undefined, focus: false, focusAvailable: true, onFocusChange: vi.fn(),
    onActivate: vi.fn(), drillTitle: () => null, onRenderState: vi.fn(), chrome: true, onShowType: vi.fn(), classView: () => ({ doc: CLASS, title: CLASS.title }), ...over,
  };
}
const label = (text: string) => screen.getByText(text).closest('[data-atlas-status],[data-message-kind]') as HTMLElement;

describe('SequenceView', () => {
  it('draws one header per participant: the element opens the Inspector, the type links to its code and shows in its class view, the actor links nowhere', () => {
    const p = props();
    const { container } = render(<SequenceView {...p} />);
    expect([...container.querySelectorAll('[data-participant]')].map((e) => e.getAttribute('data-participant'))).toEqual(['shopper', 'api', 'gw']);
    fireEvent.click(screen.getByRole('link', { name: /^API/ }));
    expect(p.onActivate).toHaveBeenCalledWith('api');
    const type = container.querySelector('[data-participant="gw"]')!;
    expect(type.textContent).toContain('«struct»');
    expect(screen.getByRole('link', { name: 'Gateway' }).getAttribute('href')).toBe(LINK('lib/gw.go'));
    fireEvent.click(screen.getByRole('button', { name: 'Show in Payment classes' }));
    expect(p.onShowType).toHaveBeenCalledWith('cls', 'gateway');
    const actor = container.querySelector('[data-participant="shopper"]')!;
    expect(actor.textContent).toBe('Shopper');
    expect(actor.querySelector('a')).toBeNull();
  });

  it('a message label links to its caller and carries the worse of anchor and item; approximate is marked; returns say their kind', () => {
    render(<SequenceView {...props()} />);
    const charge = label('charge it');
    expect(charge.getAttribute('href')).toBe(LINK('src/c.ts'));
    expect(charge.getAttribute('data-atlas-status')).toBe('differs');
    expect(charge.getAttribute('title')).toMatch(/does not call charge/);
    expect(charge.parentElement!.querySelector('.atlas-badge[data-status="differs"]')).not.toBeNull();
    const notify = label('notify');
    expect(notify.getAttribute('data-atlas-status')).toBe('unsupported');
    expect(notify.parentElement!.querySelector('[aria-label="approximate"]')).not.toBeNull();
    expect(notify.getAttribute('data-message-kind')).toBe('async');
    expect(label('receipt').getAttribute('data-message-kind')).toBe('return');
    expect(label('checkout').getAttribute('href')).toBeNull();
    expect(label('checkout').getAttribute('data-message-kind')).toBe('sync');
    expect(screen.getByRole('group', { name: 'opt fragment: card, messages 2–4' })).toBeTruthy();
  });

  // Invariant: a row reserves the height its label was drawn at (a badge that wrapped below the text included), in layout px whatever
  // the zoom it was measured at, before the view reports ready; a label drawn as tall as its lines moves nothing.
  it('a label drawn taller than its lines is reserved: its row and those after move down by the difference, then the view is ready', async () => {
    const rows = (c: HTMLElement) => [...c.querySelectorAll('.atlas-flow-num-badge')].map((r) => Number(r.getAttribute('y')));
    const settle = async (p: RendererProps) => waitFor(() => expect(p.onRenderState).toHaveBeenLastCalledWith('ready'));
    const plain = props();
    const before = render(<SequenceView {...plain} />);
    await settle(plain);
    const ys = rows(before.container);
    before.unmount();
    // The picture is drawn at half its size (each box's screen width is half its layout width); "charge it" (row 2) is drawn DRAWN
    // layout px tall, every other label as tall as its lines: on screen, each is half that.
    const K = 0.5;
    const DRAWN = 40;
    const LINES = 19;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const h = K * (this.matches('.atlas-flow-label[data-step="1"]') ? DRAWN : this.matches('.atlas-flow-label') ? LINES : 0);
      return { x: 0, y: 0, top: 0, left: 0, bottom: h, right: 0, width: K * (parseFloat(this.style.width) || 0), height: h, toJSON: () => ({}) } as DOMRect;
    });
    try {
      const p = props();
      const { container } = render(<SequenceView {...p} />);
      await settle(p);
      const moved = rows(container).map((y, i) => y - ys[i]);
      expect(moved[0]).toBe(0);
      for (const d of moved.slice(1)) expect(d).toBeCloseTo(DRAWN - LINES);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('before the class view loads, a type header shows «type» and the type id', () => {
    const { container } = render(<SequenceView {...props({ classView: () => ({ doc: null, title: 'cls' }) })} />);
    const type = container.querySelector('[data-participant="gw"]')!;
    expect(type.textContent).toContain('«type»');
    expect(type.textContent).toContain('gateway');
  });
});
