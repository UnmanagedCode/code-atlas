import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { viewContext } from '@/lib/context';
import type { ElementDoc, MapDoc, ViewReply } from '@/lib/types';
import { sideOf } from '@/pages/ViewPage';
import type { RendererProps } from '../types';
import MapView from './MapView';

// ELK's bundled build runs in-process; the viewer's worker build needs a browser.
vi.mock('./elk', async () => {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  const elk = new ELK();
  return { layout: (g: Parameters<typeof elk.layout>[0]) => elk.layout(g) };
});

const ELEMENTS: ElementDoc[] = [
  { id: 'api', kind: 'service', name: 'Order API' }, { id: 'db', kind: 'store', name: 'Orders DB' },
  { id: 'cache', kind: 'store', name: 'Cache' }, { id: 'retry', kind: 'queue', name: 'Retry queue' },
];
const BEFORE: MapDoc = { id: 'map', title: 'System map', tier: 'schema', type: 'map', nodes: ['api', 'db', 'cache'], edges: [{ from: 'api', to: 'db', label: 'reads' }, { from: 'api', to: 'cache' }] };
const AFTER: MapDoc = { ...BEFORE, nodes: ['api', 'db', 'retry'], edges: [{ from: 'api', to: 'db', label: 'reads' }, { from: 'api', to: 'retry', label: 'enqueues' }] };
const status = (id: string) => ({ id, status: 'ok' as const, verifiedAt: null, rearranged: false, commitReachable: null, elements: [], anchors: [], problems: [] });
const REPLY: ViewReply = {
  atlas: { scope: 'project', project: 'shop', worktree: null, root: '/srv/shop', mode: 'in-tree' },
  view: AFTER, source: null, elements: ELEMENTS.filter((e) => e.id !== 'cache'), status: status('map'),
  transition: { id: 'retry', change: 'changed', elements: { api: 'changed', retry: 'added' }, before: { view: BEFORE, source: null, elements: ELEMENTS.filter((e) => e.id !== 'retry'), status: status('map') } },
};

function props(reply: ViewReply, marks: RendererProps['marks']): RendererProps {
  return { reply, ctx: viewContext(reply), docs: new Map(reply.elements.map((e) => [e.id, e])), selected: undefined, focus: false, focusAvailable: true, onFocusChange: vi.fn(), onActivate: vi.fn(), drillTitle: () => null, onRenderState: vi.fn(), chrome: false, marks };
}

const marked = (sel: string) => Object.fromEntries([...document.querySelectorAll<HTMLElement>(`${sel}[data-change]`)].map((n) => [n.dataset.atlasEl ?? n.textContent ?? '', n.dataset.change]));

describe('MapView in transition mode', () => {
  // Invariant: the after side marks exactly the nodes and edges the diff changes, and draws the removed ones as ghosts.
  it('after: data-change on exactly the diffed nodes and edge labels, the removed node drawn with its name', async () => {
    const side = sideOf(REPLY, undefined);
    render(<MapView {...props(side.reply, side.marks!)} />);
    await waitFor(() => expect(document.querySelectorAll('.atlas-node').length).toBe(4));
    expect(marked('.atlas-node')).toEqual({ api: 'changed', retry: 'added', cache: 'removed' });
    const ghost = document.querySelector<HTMLElement>('.atlas-node[data-atlas-el="cache"]')!;
    expect(ghost.textContent).toContain('Cache');
    expect(ghost.querySelector('.atlas-change-tag')?.textContent).toBe('removed');
    expect(document.querySelector('.atlas-node[data-atlas-el="api"] .atlas-change-tag')?.textContent, 'the changed kind reads "edited"').toBe('edited');
    expect(document.querySelectorAll('.atlas-node:not([data-change])')).toHaveLength(1);
  });

  // Invariant: every edge of either side has its mark: unchanged, added, removed (React Flow draws edges only in a browser: the harness checks them drawn).
  it('after: the edge marks cover both sides, by from|to|label', () => {
    const side = sideOf(REPLY, undefined);
    const edges = (side.reply.view as MapDoc).edges!;
    expect(edges.map((e) => `${e.from}>${e.to}=${side.marks!.edge!(e)}`)).toEqual(['api>db=null', 'api>retry=added', 'api>cache=removed']);
  });

  // Invariant: edges sharing from|to|label each carry their own mark, not the first one's.
  it('after: repeated edge keys are marked per edge', () => {
    const ab = (technology: string) => ({ from: 'api', to: 'db', label: 'reads', technology });
    const reply: ViewReply = { ...REPLY, view: { ...AFTER, edges: [ab('grpc')] }, transition: { ...REPLY.transition!, before: { ...REPLY.transition!.before!, view: { ...BEFORE, edges: [ab('http'), ab('grpc')] } } } };
    const side = sideOf(reply, undefined);
    const edges = (side.reply.view as MapDoc).edges!;
    expect(edges.map((e) => `${e.technology}=${side.marks!.edge!(e)}`)).toEqual(['grpc=null', 'http=removed']);
  });

  // Invariant: only an added view is diffed against nothing; a changed view whose base could not be read (before null)
  // draws its after picture unmarked rather than calling every node new.
  it('after: a missing before marks all for an added view, nothing for a changed one', () => {
    const added = sideOf({ ...REPLY, transition: { ...REPLY.transition!, change: 'added', before: null } }, undefined);
    expect(Object.values(added.marks!.elements)).toEqual(['added', 'added', 'added']);
    const unreadable = sideOf({ ...REPLY, transition: { ...REPLY.transition!, change: 'changed', before: null } }, undefined);
    expect(unreadable.marks).toBeNull();
    expect(unreadable.reply.view).toBe(AFTER);
    expect(unreadable.change).toBe('changed');
  });

  // Invariant: the before side carries no marks at all.
  it('before: the base map, with no data-change anywhere', async () => {
    const side = sideOf(REPLY, 'before');
    expect(side.marks).toBeNull();
    render(<MapView {...props(side.reply, undefined)} />);
    await waitFor(() => expect(document.querySelectorAll('.atlas-node').length).toBe(3));
    expect(document.querySelectorAll('[data-change]')).toHaveLength(0);
  });
});
