import { describe, expect, it } from 'vitest';
import type { ElkNode } from 'elkjs/lib/elk-api.js';
import type { MapDoc } from '@/lib/types';
import { FOCUS_LABEL_MAX_W, GROUP_PREFIX, LABEL_CHROME_W, LABEL_MAX_W, LAYOUT_OPTIONS, NODE_H, STORE_H, fromElk, labelSize, orthogonal, toElkGraph } from './toElkGraph';

const map: MapDoc = {
  id: 'm', title: 'M', tier: 'schema', type: 'map', nodes: ['ui', 'api', 'db', 'ext'],
  groups: [{ id: 'sys', label: 'System', kind: 'boundary', members: ['api'], groups: [{ id: 'data', label: 'Data', kind: 'layer', members: ['db'] }] }],
  edges: [{ from: 'ui', to: 'api', label: 'calls', technology: 'HTTPS' }, { from: 'api', to: 'db' }, { from: 'api', to: 'ext' }],
};
const kinds: Record<string, string> = { ui: 'ui', api: 'service', db: 'store', ext: 'external' };

const ids = (n: ElkNode): string[] => [n.id, ...(n.children ?? []).flatMap(ids)];

describe('toElkGraph', () => {
  const g = toElkGraph(map, (r) => kinds[r]);

  it('nests groups as compound nodes and keeps ungrouped nodes at the root', () => {
    expect(g.children!.map((c) => c.id)).toEqual(['ui', 'ext', `${GROUP_PREFIX}sys`]);
    const sys = g.children!.find((c) => c.id === `${GROUP_PREFIX}sys`)!;
    expect(sys.children!.map((c) => c.id)).toEqual(['api', `${GROUP_PREFIX}data`]);
    expect(sys.children![1].children!.map((c) => c.id)).toEqual(['db']);
  });

  it('every edge endpoint is a node of the graph; labelled edges carry a sized label', () => {
    const all = new Set(ids(g));
    for (const e of g.edges ?? []) for (const id of [...(e as { sources: string[] }).sources, ...(e as { targets: string[] }).targets]) expect(all.has(id)).toBe(true);
    const labelled = (g.edges as { labels?: { width: number; height: number }[] }[])[0].labels![0];
    expect(labelled.width).toBeGreaterThan(0);
    expect(labelled.height).toBeGreaterThan(20);
  });

  it('sizes stores taller and fixes the layout options', () => {
    const leaf = (id: string, n: ElkNode = g): ElkNode | undefined => (n.id === id ? n : (n.children ?? []).map((c) => leaf(id, c)).find(Boolean));
    expect(leaf('db')!.height).toBe(STORE_H);
    expect(leaf('ui')!.height).toBe(NODE_H);
    expect(g.layoutOptions).toEqual(LAYOUT_OPTIONS);
    expect(LAYOUT_OPTIONS['elk.randomSeed']).toBe('1');
  });

  it('fromElk makes nested coordinates absolute and offsets edges by their container', () => {
    const laid: ElkNode = {
      id: 'root', width: 500, height: 300,
      children: [{ id: `${GROUP_PREFIX}sys`, x: 100, y: 50, width: 300, height: 200, children: [{ id: 'api', x: 20, y: 40, width: 208, height: 64 }] }, { id: 'ui', x: 0, y: 0, width: 208, height: 64 }],
      edges: [{ id: 'e0', sources: ['ui'], targets: ['api'], container: `${GROUP_PREFIX}sys`, sections: [{ id: 's', startPoint: { x: -10, y: 0 }, endPoint: { x: 20, y: 72 }, bendPoints: [{ x: -10, y: 72 }] }] } as never],
    };
    const out = fromElk(laid, { ...map, nodes: ['ui', 'api'], groups: [{ id: 'sys', label: 'System', kind: 'boundary', members: ['api'] }], edges: [{ from: 'ui', to: 'api' }] });
    expect(out.nodes.find((n) => n.id === 'api')).toMatchObject({ x: 120, y: 90 });
    expect(out.groups[0]).toMatchObject({ x: 100, y: 50, depth: 0 });
    expect(out.edges[0].points).toEqual([[90, 50], [90, 122], [120, 122]]);
  });

  it('orthogonal replaces a diagonal segment with a vertical-horizontal-vertical dog-leg', () => {
    expect(orthogonal([[0, 0], [40, 100], [40, 100], [80, 100]])).toEqual([[0, 0], [0, 50], [40, 50], [40, 100], [80, 100]]);
    for (const [a, b] of orthogonal([[0, 0], [40, 100]]).map((p, i, all) => [p, all[i + 1]]).slice(0, -1)) expect(a[0] === b[0] || a[1] === b[1]).toBe(true);
  });

  it('an edge dropped for a non-node endpoint does not shift the edges after it', () => {
    const doc: MapDoc = { id: 'm', title: 'M', tier: 'schema', type: 'map', nodes: ['ui', 'api'], edges: [{ from: 'ghost', to: 'api' }, { from: 'ui', to: 'api', label: 'POST' }] };
    const g = toElkGraph(doc, () => undefined);
    expect(g.edges!.map((e) => e.id)).toEqual(['e1']);
    const laid: ElkNode = { ...g, edges: [{ ...(g.edges![0] as object), sections: [{ id: 's', startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 50 } }] } as never] };
    expect(fromElk(laid, doc).edges[0].edge).toBe(doc.edges![1]);
  });

  it('a map without usable lists lays out nothing instead of throwing', () => {
    const broken = { id: 'm', title: 'M', tier: 'schema', type: 'map', groups: [null], edges: [null, { from: 'a' }] } as unknown as MapDoc;
    const g = toElkGraph(broken, () => undefined);
    expect(g.children).toEqual([]);
    expect(g.edges).toEqual([]);
  });

  it('a member repeated within one group appears once', () => {
    const doc: MapDoc = { id: 'm', title: 'M', tier: 'schema', type: 'map', nodes: ['a', 'b'], groups: [{ id: 'g', label: 'G', kind: 'boundary', members: ['a', 'a', 'b'] }] };
    expect(ids(toElkGraph(doc, () => undefined)).filter((id) => id === 'a')).toEqual(['a']);
  });

  it('sizes a label from the measured text plus the pill chrome, capped', () => {
    const measure = (t: string) => t.length * 10;
    expect(labelSize('consumes', undefined, measure)).toEqual({ width: 80 + LABEL_CHROME_W, height: 22 });
    expect(labelSize('a', 'HTTPS', measure).width).toBe(70 + LABEL_CHROME_W);
    expect(labelSize('x'.repeat(100), undefined, measure).width).toBe(LABEL_MAX_W);
  });

  it('a label wrapped at a width never exceeds it and grows taller with every extra line', () => {
    const measure = (t: string) => t.length * 8;
    const one = labelSize('consumes', undefined, measure, FOCUS_LABEL_MAX_W);
    const many = labelSize('assembles the system prompt from project conventions', undefined, measure, FOCUS_LABEL_MAX_W);
    expect(one.width).toBeLessThanOrEqual(FOCUS_LABEL_MAX_W);
    expect(many.width).toBeLessThanOrEqual(FOCUS_LABEL_MAX_W);
    expect(many.height).toBeGreaterThan(one.height);
  });
});
