import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AnchorStatus, ElementDoc } from '@/lib/types';
import { CHANGED_ANCHOR } from '@/test/fixtures';
import { InspectorBody, anchorRows } from './Inspector';

const doc: ElementDoc = { id: 'api', kind: 'service', name: 'Order API', anchors: [{ path: 'api/server.js', symbol: 'createServer' }, { path: 'api/gone.js', symbol: 'old' }] };
const LINK = 'http://cc.internal/#open/file/?project=shop&path=api%2Fserver.js&line=1&endLine=3';
const statuses: AnchorStatus[] = [
  { ref: 'api/server.js#createServer', owner: { element: 'api' }, status: 'ok', line: 1, endLine: 3, editorLink: LINK, reason: null, change: null },
  { ref: 'api/gone.js#old', owner: { element: 'api' }, status: 'missing', line: null, endLine: null, editorLink: null, reason: 'the file does not exist', change: null },
];

describe('Inspector', () => {
  it('a resolved anchor is a link to its editorLink; an unresolved one shows its reason and no link', () => {
    render(<InspectorBody data={{ ref: 'api', doc, status: 'missing', anchors: anchorRows('api', doc, statuses), drill: null, drillTitle: null, shownIn: [] }} onDrill={() => {}} onView={() => {}} />);
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([LINK]);
    expect(screen.getByText('the file does not exist')).toBeTruthy();
  });

  it('a changed anchor shows its size summary beside its editor link, and a diff toggle that reveals the hunk', () => {
    const changed: ElementDoc = { id: 'api', kind: 'service', name: 'Order API', anchors: [{ path: 'src/api.js', symbol: 'listItems' }] };
    render(<InspectorBody data={{ ref: 'api', doc: changed, status: 'changed', anchors: anchorRows('api', changed, [CHANGED_ANCHOR]), drill: null, drillTitle: null, shownIn: [] }} onDrill={() => {}} onView={() => {}} />);
    expect(screen.getByRole('link', { name: /Open in editor/ }).getAttribute('href')).toBe(CHANGED_ANCHOR.editorLink);
    expect(screen.getByText('+1 −0 of 37 lines, in listItems')).toBeTruthy();
    const toggle = screen.getByText('Show diff');
    const details = toggle.closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    fireEvent.click(toggle);
    expect(details.open).toBe(true);
    expect(details.querySelector('pre')?.textContent).toContain('+  audit();');
  });

  it('an anchor without a change has no diff toggle', () => {
    render(<InspectorBody data={{ ref: 'api', doc, status: 'ok', anchors: anchorRows('api', doc, statuses), drill: null, drillTitle: null, shownIn: [] }} onDrill={() => {}} onView={() => {}} />);
    expect(screen.queryByText('Show diff')).toBeNull();
  });

  it('an element with a drill offers it', () => {
    const onDrill = vi.fn();
    render(<InspectorBody data={{ ref: 'api', doc, status: 'ok', anchors: [], drill: { project: null, view: 'checkout' }, drillTitle: 'Checkout', shownIn: [] }} onDrill={onDrill} onView={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Open Checkout/ }));
    expect(onDrill).toHaveBeenCalledTimes(1);
  });

  // Invariant: an anchor read by the text fallback carries the approximate mark; an exact one does not.
  it('marks an approximate anchor with ≈', () => {
    const one = (approximate: boolean) => ({ ref: 'api', doc, status: 'ok' as const, anchors: anchorRows('api', doc, [{ ...statuses[0], approximate }]), drill: null, drillTitle: null, shownIn: [] });
    const { rerender } = render(<InspectorBody data={one(true)} onDrill={() => {}} onView={() => {}} />);
    expect(screen.getAllByLabelText('approximate')).toHaveLength(1);
    rerender(<InspectorBody data={one(false)} onDrill={() => {}} onView={() => {}} />);
    expect(screen.queryByLabelText('approximate')).toBeNull();
  });
});
