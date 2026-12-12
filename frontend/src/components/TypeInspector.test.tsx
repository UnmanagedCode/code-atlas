import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AnchorStatus, ClassDoc } from '@/lib/types';
import { TypeInspector } from './TypeInspector';

const doc: ClassDoc = {
  id: 'c', title: 'Classes', tier: 'schema', type: 'class',
  types: [{ id: 'order', name: 'Order', kind: 'class', description: 'An order.', members: [{ name: 'total', kind: 'method', signature: 'total(): number' }, { name: 'ship', kind: 'method' }] }, { id: 'money', name: 'Money', kind: 'class' }],
  relations: [{ from: 'order', to: 'money', kind: 'composes' }, { from: 'money', to: 'money', kind: 'uses' }],
};
const item = (owner: AnchorStatus['owner'], status: AnchorStatus['status'], extra: Partial<AnchorStatus> = {}): AnchorStatus => ({ ref: 'src/order.ts#Order', owner, status, line: 3, endLine: 9, editorLink: null, reason: null, change: null, ...extra });

describe('TypeInspector', () => {
  // Invariant: the panel gives the type's own status, each member's status with its reason, and only the relations touching the type.
  it('shows the type, its members with their statuses and its own relations', () => {
    const items = [item({ view: 'c', type: 'order' }, 'ok', { approximate: true }), item({ view: 'c', type: 'order', member: 0 }, 'differs', { reason: 'the code returns Money' }), item({ view: 'c', relation: 0 }, 'planned')];
    render(<TypeInspector data={{ type: doc.types[0], doc, items }} onClose={() => {}} />);
    expect(screen.getByRole('complementary', { name: 'Type Order' })).toBeTruthy();
    expect(screen.getByText('the code returns Money')).toBeTruthy();
    expect(document.querySelector('[data-member-status="differs"]')?.textContent).toContain('total(): number');
    expect(screen.getByLabelText('approximate')).toBeTruthy();
    expect(screen.getAllByText('composes')).toHaveLength(1);
    expect(screen.queryByText('uses')).toBeNull();
  });
});
