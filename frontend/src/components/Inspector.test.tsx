import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AnchorStatus, ElementDoc } from '@/lib/types';
import { InspectorBody, anchorRows } from './Inspector';

const doc: ElementDoc = { id: 'api', kind: 'service', name: 'Order API', anchors: [{ path: 'api/server.js', symbol: 'createServer' }, { path: 'api/gone.js', symbol: 'old' }] };
const LINK = 'http://cc.internal/#plugin/code-editor/?ccPath=/srv/shop/api/server.js&ccLine=1&ccEndLine=3';
const statuses: AnchorStatus[] = [
  { ref: 'api/server.js#createServer', owner: { element: 'api' }, status: 'ok', line: 1, endLine: 3, editorLink: LINK, reason: null },
  { ref: 'api/gone.js#old', owner: { element: 'api' }, status: 'missing', line: null, endLine: null, editorLink: null, reason: 'the file does not exist' },
];

describe('Inspector', () => {
  it('a resolved anchor is a link to its editorLink; an unresolved one shows its reason and no link', () => {
    render(<InspectorBody data={{ ref: 'api', doc, status: 'missing', anchors: anchorRows('api', doc, statuses), drill: null, drillTitle: null, shownIn: [] }} onDrill={() => {}} onView={() => {}} />);
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([LINK]);
    expect(screen.getByText('the file does not exist')).toBeTruthy();
  });

  it('an element with a drill offers it', () => {
    const onDrill = vi.fn();
    render(<InspectorBody data={{ ref: 'api', doc, status: 'ok', anchors: [], drill: { project: null, view: 'checkout' }, drillTitle: 'Checkout', shownIn: [] }} onDrill={onDrill} onView={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Open Checkout/ }));
    expect(onDrill).toHaveBeenCalledTimes(1);
  });
});
