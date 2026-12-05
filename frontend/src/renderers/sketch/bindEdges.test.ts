import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '@/lib/context';
import type { AnchorStatus, SketchEdge } from '@/lib/types';
import { bindEdges } from './bindEdges';

// A canned Mermaid-shaped SVG: edge paths carry data-edge and data-id; a labelled edge also has g.edgeLabel > g.label.
const SVG = `<svg><g class="edgePaths">
  <path data-edge="true" data-id="e1" d="M0,0 L10,0"></path>
  <path data-edge="true" data-id="e2" d="M0,5 L10,5"></path>
  <path data-edge="true" data-id="dup" d="M0,9 L10,9"></path>
  <path data-edge="true" data-id="dup" d="M0,9 L10,9"></path>
</g><g class="edgeLabels"><g class="edgeLabel"><g class="label" data-id="e1"><text>go</text></g></g></g></svg>`;
const EDGES = [
  { id: 'e1', from: 'A', to: 'B', label: 'go' },
  { id: 'e2', from: 'B', to: 'C', label: '' },
  { id: 'dup', from: 'C', to: 'D', label: '' },
  { id: 'gone', from: 'D', to: 'E', label: '' },
  { id: 'm1', from: 'E', to: 'F', label: 'x' },
  { id: 'm2', from: 'E', to: 'F', label: 'y' },
];
const anchor = (path: string, status: AnchorStatus['status'] = 'ok'): { a: SketchEdge['anchor']; s: AnchorStatus } => ({
  a: { path, symbol: 's' },
  s: { ref: `${path}#s`, owner: { view: 'v', edge: 0 }, status, line: 1, endLine: 2, editorLink: `cc://open/${path}`, reason: null, change: null },
});

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement('div');
  root.innerHTML = SVG;
});

function bind(mappings: SketchEdge[], statuses: AnchorStatus[] = [], onAnchor = vi.fn()) {
  const ctx: ViewContext = { elements: {}, anchors: Object.fromEntries(statuses.map((s) => [s.ref, s])) };
  return { bound: bindEdges(root, { edges: EDGES, mappings, ctx, onAnchor }), onAnchor };
}

describe('bindEdges', () => {
  it('a mapped edge becomes one link named "<from> → <to> (<label>): <anchor>: open in the code editor"', () => {
    const x = anchor('a.js');
    const y = anchor('b.js');
    const { bound } = bind([{ from: 'A', to: 'B', label: 'go', anchor: x.a }, { from: 'B', to: 'C', anchor: y.a }], [x.s, y.s]);
    expect([...bound]).toEqual([[0, 1], [1, 1]]);
    const links = [...root.querySelectorAll('[role="link"]')];
    expect(links.map((l) => l.getAttribute('aria-label'))).toEqual([
      'A → B (go): a.js#s: open in the code editor',
      'B → C: b.js#s: open in the code editor',
    ]);
    expect(links[0].querySelector('path[data-id="e1"]')).toBeTruthy();
    expect(links[0].querySelector('.atlas-sketch-edge-hit')).toBeTruthy();
  });

  it('click and Enter on the edge, and a click on its label, open the anchor’s editor link', () => {
    const x = anchor('a.js');
    const { onAnchor } = bind([{ from: 'A', to: 'B', anchor: x.a }], [x.s]);
    const link = root.querySelector('[role="link"]')!;
    link.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    root.querySelector('g.edgeLabel')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onAnchor.mock.calls).toEqual([['cc://open/a.js'], ['cc://open/a.js'], ['cc://open/a.js']]);
  });

  it('an unmatched, ambiguous or unrendered edge, or an id rendered twice, binds nothing', () => {
    const x = anchor('a.js');
    const { bound } = bind([
      { from: 'A', to: 'B', label: 'other', anchor: x.a }, // no such label
      { from: 'E', to: 'F', anchor: x.a }, // two edges, no label
      { from: 'D', to: 'E', anchor: x.a }, // listed but never drawn
      { from: 'C', to: 'D', anchor: x.a }, // its id is drawn twice
    ], [x.s]);
    expect(bound.size).toBe(0);
    expect(root.querySelectorAll('[role="link"]').length).toBe(0);
  });

  it('a stale anchor marks the edge with its status', () => {
    const x = anchor('a.js', 'changed');
    bind([{ from: 'A', to: 'B', label: 'go', anchor: x.a }], [x.s]);
    expect(root.querySelector('[role="link"]')!.getAttribute('data-atlas-status')).toBe('changed');
    expect(root.querySelector('g.edgeLabel')!.getAttribute('data-atlas-status')).toBe('changed');
  });
});
