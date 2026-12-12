import ELK from 'elkjs/lib/elk.bundled.js';
import { describe, expect, it } from 'vitest';
import type { ClassDoc, ClassMember } from '@/lib/types';
import { HEAD_H, ROW_H, TYPE_MAX_W, TYPE_MIN_W, TYPE_ROWS_MAX, fromClassElk, toClassElkGraph, typeHeight, typeRows, typeWidth, estimateClass } from './toClassElkGraph';

const m = (name: string, kind = 'method', signature?: string): ClassMember => ({ name, kind, signature });
const DOC: ClassDoc = {
  id: 'c', title: 'Classes', tier: 'schema', type: 'class',
  types: [
    { id: 'base', name: 'Base', kind: 'class', members: [m('id', 'field'), m('run')] },
    { id: 'child', name: 'Child', kind: 'class', members: [m('go')] },
    { id: 'user', name: 'User', kind: 'class' },
  ],
  relations: [{ from: 'child', to: 'base', kind: 'inherits' }, { from: 'user', to: 'child', kind: 'uses', label: 'calls go' }, { from: 'user', to: 'ghost', kind: 'uses' }],
};

describe('class layout', () => {
  // Invariant: members split into a fields compartment and a methods compartment, each in document order.
  it('typeRows puts field-like members first and keeps document order inside each compartment', () => {
    const rows = typeRows({ id: 't', name: 'T', kind: 'class', members: [m('a'), m('b', 'field'), m('c'), m('d', 'property')] });
    expect(rows.fields.map((r) => r.kind === 'member' && r.member.name)).toEqual(['b', 'd']);
    expect(rows.methods.map((r) => r.kind === 'member' && r.member.name)).toEqual(['a', 'c']);
  });

  // Invariant: a type shows at most TYPE_ROWS_MAX rows; the rest fold into one `+n more` row that lists what it hides.
  it('folds rows past the cap into one `+n more` row', () => {
    const members = Array.from({ length: TYPE_ROWS_MAX + 6 }, (_, i) => m(`m${i}`));
    const rows = typeRows({ id: 't', name: 'T', kind: 'class', members });
    const all = [...rows.fields, ...rows.methods];
    expect(all).toHaveLength(TYPE_ROWS_MAX);
    const more = all[all.length - 1];
    expect(more.kind === 'more' && more.hidden).toHaveLength(7);
    expect(typeHeight(rows)).toBeGreaterThanOrEqual(HEAD_H + TYPE_ROWS_MAX * ROW_H);
  });

  // Invariant: the width follows the longest row but never leaves TYPE_MIN_W..TYPE_MAX_W.
  it('clamps a type width between the minimum and the maximum', () => {
    const narrow = { id: 't', name: 'T', kind: 'class', members: [m('x')] };
    const wide = { id: 'w', name: 'W', kind: 'class', members: [m('x', 'method', 'x(' + 'argument: string, '.repeat(40) + ')')] };
    expect(typeWidth(narrow, typeRows(narrow), estimateClass)).toBe(TYPE_MIN_W);
    expect(typeWidth(wide, typeRows(wide), estimateClass)).toBe(TYPE_MAX_W);
  });

  // Invariant: a relation to a type the view lacks is dropped, not laid out.
  it('drops relations with an unknown endpoint', () => {
    expect(toClassElkGraph(DOC).edges).toHaveLength(2);
  });

  // Invariant: a supertype is laid out above its subtype, and an inherits line runs from the subtype to the supertype.
  it('puts supertypes above subtypes and runs hierarchy points from subtype to supertype', async () => {
    const out = await new ELK().layout(toClassElkGraph(DOC));
    const laid = fromClassElk(out, DOC);
    const at = (id: string) => laid.types.find((t) => t.id === id)!;
    expect(at('base').y).toBeLessThan(at('child').y);
    const inherits = laid.relations.find((r) => r.relation.kind === 'inherits')!;
    const first = inherits.points[0];
    const last = inherits.points[inherits.points.length - 1];
    expect(first[1]).toBeGreaterThan(last[1]);
  });

  // Invariant: an implemented interface is laid out above its implementer, and the `implements` line runs from the implementer up to the
  // interface, like an inherits line (an interface is a supertype too).
  it('puts an implemented interface above its implementer', async () => {
    const doc: ClassDoc = {
      id: 'c', title: 'C', tier: 'schema', type: 'class',
      types: [{ id: 'impl', name: 'Impl', kind: 'class' }, { id: 'iface', name: 'Iface', kind: 'interface' }],
      relations: [{ from: 'impl', to: 'iface', kind: 'implements' }],
    };
    const laid = fromClassElk(await new ELK().layout(toClassElkGraph(doc)), doc);
    const at = (id: string) => laid.types.find((t) => t.id === id)!;
    expect(at('iface').y).toBeLessThan(at('impl').y);
    const pts = laid.relations[0].points;
    expect(pts[0][1]).toBeGreaterThan(pts[pts.length - 1][1]);
  });
});
