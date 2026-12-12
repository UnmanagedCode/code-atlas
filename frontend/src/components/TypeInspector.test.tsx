import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AnchorStatus, ClassDoc } from '@/lib/types';
import { TypeInspector } from './TypeInspector';

const doc: ClassDoc = {
  id: 'c', title: 'Classes', tier: 'schema', type: 'class',
  types: [{ id: 'order', name: 'Order', kind: 'class', description: 'An order.', anchor: { path: 'src/order.ts', symbol: 'Order' }, members: [{ name: 'total', kind: 'method', signature: 'total(): number' }, { name: 'ship', kind: 'method' }] }, { id: 'money', name: 'Money', kind: 'class' }],
  relations: [{ from: 'order', to: 'money', kind: 'composes' }, { from: 'money', to: 'order', kind: 'uses' }, { from: 'money', to: 'money', kind: 'uses' }],
};
const item = (owner: AnchorStatus['owner'], status: AnchorStatus['status'], extra: Partial<AnchorStatus> = {}): AnchorStatus => ({ ref: 'src/order.ts#Order', owner, status, line: 3, endLine: 9, editorLink: null, reason: null, change: null, ...extra });
const show = (items: AnchorStatus[], anchors: AnchorStatus[] = []) => render(<TypeInspector data={{ type: doc.types[0], doc, items, anchors }} onClose={() => {}} />);

describe('TypeInspector', () => {
  // Invariant: the panel gives the type's own status, each member's status with its reason, and only the relations touching the type
  // (outgoing and incoming).
  it('shows the type, its members with their statuses and the relations it takes part in', () => {
    show([item({ view: 'c', type: 'order' }, 'ok', { approximate: true }), item({ view: 'c', type: 'order', member: 0 }, 'differs', { reason: 'the code returns Money' }), item({ view: 'c', relation: 0 }, 'planned')]);
    expect(screen.getByRole('complementary', { name: 'Type Order' })).toBeTruthy();
    expect(screen.getByText('the code returns Money')).toBeTruthy();
    expect(document.querySelector('[data-member-status="differs"]')?.textContent).toContain('total(): number');
    expect(screen.getAllByText('composes')).toHaveLength(1);
    expect(screen.getAllByText('uses'), 'the incoming relation reads "<from> uses this"').toHaveLength(1);
    expect(screen.getByText('Relations').parentElement!.querySelectorAll('li'), 'the unrelated money-uses-money row is left out').toHaveLength(2);
  });

  // Invariant: a type whose anchor does not resolve (no item, only an anchors entry) still shows that status and its reason in the
  // Code section, never "Not anchored to code".
  it('shows the anchor status of a type without an item', () => {
    show([], [item({ view: 'c', type: 'order' }, 'missing', { reason: 'no file src/order.ts' })]);
    expect(screen.queryByText('Not anchored to code.')).toBeNull();
    expect(document.querySelector('[data-type-code]')?.textContent).toContain('no file src/order.ts');
    expect(screen.getAllByText('missing').length).toBeGreaterThan(0);
  });

  // Invariant: a type with an anchor but neither an item nor an anchor status reads "Not checked yet.", not "Not anchored to code.".
  it('says a type with an anchor and no status is not checked yet', () => {
    show([], []);
    expect(screen.getByText('Not checked yet.')).toBeTruthy();
    expect(screen.queryByText('Not anchored to code.')).toBeNull();
  });

  // Invariant: an item with no line, link or reason adds no empty Code block under its row.
  it('mounts no Code block for an item with nothing to show', () => {
    show([item({ view: 'c', type: 'order', member: 1 }, 'ok', { line: null, endLine: null, editorLink: null, reason: null })]);
    expect(document.querySelector('[data-member-status="ok"]')?.querySelector('.mt-1')).toBeNull();
  });

  // Invariant: the reason shows beside the editor link, for the type's own row and for members, so a `differs` item names what differs.
  it('shows an item’s reason as well as its Open in editor link', () => {
    const link = 'http://cc.internal/#open/file/?path=x';
    show([item({ view: 'c', type: 'order' }, 'differs', { reason: 'kind differs: view class, code struct', editorLink: link }), item({ view: 'c', type: 'order', member: 0 }, 'differs', { reason: 'signature differs: view "total(): number", code "total(): Money"', editorLink: link })]);
    expect(screen.getAllByRole('link', { name: /Open in editor/ })).toHaveLength(2);
    expect(screen.getByText('kind differs: view class, code struct')).toBeTruthy();
    expect(screen.getByText(/signature differs: view "total\(\): number", code "total\(\): Money"/)).toBeTruthy();
  });

  // Invariant: the approximate mark shows on approximate member and relation rows only.
  it('marks approximate relation and member rows, and only those', () => {
    show([item({ view: 'c', type: 'order', member: 1 }, 'ok', { approximate: true }), item({ view: 'c', relation: 0 }, 'unsupported', { approximate: true }), item({ view: 'c', relation: 1 }, 'ok')]);
    expect(document.querySelectorAll('[data-relation-status] [aria-label="approximate"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-member-status] [aria-label="approximate"]')).toHaveLength(1);
    expect(screen.getAllByLabelText('approximate')).toHaveLength(2);
  });
});
