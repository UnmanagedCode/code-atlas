import { describe, expect, it } from 'vitest';
import type { ViewSummary } from './types';
import type { AnchorOwner, Status } from './types';
import { TIER_LABEL, TIER_ORDER, groupViews, onePerConcept, tierKey } from './derive';

describe('view grouping by tier', () => {
  // Invariant: a schema view of type class is its own tier key `class`, apart from map and flow; sketches and canvases keep theirs; the
  // class group sits between flows and sketches and is labelled Classes.
  it('keys a schema class view as class and orders the tiers map, flow, class, sketch, canvas', () => {
    expect(tierKey({ tier: 'schema', type: 'class' })).toBe('class');
    expect(tierKey({ tier: 'schema', type: 'map' })).toBe('map');
    expect(tierKey({ tier: 'schema', type: 'flow' })).toBe('flow');
    expect(tierKey({ tier: 'sketch' })).toBe('sketch');
    expect(tierKey({ tier: null })).toBe('unreadable');
    expect([...TIER_ORDER]).toEqual(['map', 'flow', 'class', 'sketch', 'canvas']);
    expect(TIER_LABEL.class.many).toBe('Classes');
  });

  it('groups views by tier in that order, class views together', () => {
    const v = (id: string, tier: string, type?: string): ViewSummary => ({ id, title: id, tier, ...(type ? { type } : {}) } as ViewSummary);
    const groups = groupViews([v('s', 'sketch'), v('c1', 'schema', 'class'), v('m', 'schema', 'map'), v('c2', 'schema', 'class'), v('f', 'schema', 'flow')]);
    expect(groups.map(([k, vs]) => [k, vs.map((x) => x.id)])).toEqual([['map', ['m']], ['flow', ['f']], ['class', ['c1', 'c2']], ['sketch', ['s']]]);
  });
});

describe('onePerConcept', () => {
  const e = (ref: string, owner: AnchorOwner, status: Status) => ({ ref, owner, status });
  // Invariant: an anchor and an item of one class concept (same view, type, member or relation) are one entry holding the worse status,
  // in the place of the first; two concepts, and every non-class owner (even two anchors of one element), stay as they are.
  it('lists a class concept once with the worse status and leaves other owners alone', () => {
    const list = [
      e('a', { view: 'c', type: 'order' }, 'ok'), e('el1', { element: 'x' }, 'ok'), e('el2', { element: 'x' }, 'ok'),
      e('b', { view: 'c', type: 'order', member: 1 }, 'planned'), e('a2', { view: 'c', type: 'order' }, 'missing'),
      e('b2', { view: 'c', type: 'order', member: 1 }, 'ok'), e('r', { view: 'c', relation: 0 }, 'differs'), e('r2', { view: 'c', relation: 0 }, 'differs'),
    ];
    expect(onePerConcept(list).map((x) => [x.ref, x.status])).toEqual([['a2', 'missing'], ['el1', 'ok'], ['el2', 'ok'], ['b', 'planned'], ['r', 'differs']]);
  });

  // Invariant: when an anchor and an item of one relation tie on status, the entry that carries the label wins (the anchor of a relation has
  // none), whichever comes first, so the Build list never falls back to the raw ref for a hand-anchored relation.
  it('keeps the labelled entry of a relation when anchor and item tie', () => {
    const anchor = { ref: 'src/a.ts#A', owner: { view: 'c', relation: 0 } as AnchorOwner, status: 'planned' as Status };
    const item = { ...anchor, label: 'A — uses B' };
    expect(onePerConcept([anchor, item]).map((x) => (x as { label?: string }).label)).toEqual(['A — uses B']);
    expect(onePerConcept([item, anchor]).map((x) => (x as { label?: string }).label)).toEqual(['A — uses B']);
  });
});
