import { describe, expect, it } from 'vitest';
import type { ViewSummary } from './types';
import { TIER_LABEL, TIER_ORDER, groupViews, tierKey } from './derive';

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
