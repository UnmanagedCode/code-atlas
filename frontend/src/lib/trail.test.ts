import { describe, expect, it } from 'vitest';
import { crumbsFor, collapseCrumbs, TRAIL_TAIL } from './trail';
import type { Route, Step } from './route';
import type { Target } from './types';

const labels = {
  atlas: (t: Target) => (t.scope === 'cross' ? 'Cross-project' : t.worktree ?? t.project),
  view: (_t: Target, v: string) => `View ${v}`,
  element: (ref: string) => `Element ${ref}`,
};
const step = (view: string, atlas = 'p:shop'): Step => ({ atlas, view });
const names = (r: Route) => crumbsFor(r, labels).map((c) => c.label);

describe('crumbsFor', () => {
  it('without a trail is the atlas and the current view', () => {
    expect(names({ project: 'shop', view: 'c' })).toEqual(['shop', 'View c']);
    expect(names({})).toEqual([]);
  });

  it('a worktree atlas leads with its project', () => {
    const c = crumbsFor({ project: 'shop', worktree: 'wt', view: 'c' }, labels);
    expect(c.map((x) => x.label)).toEqual(['shop', 'wt', 'View c']);
    expect(c[0].to).toEqual({ project: 'shop' });
    expect(c[0].lead && c[1].lead).toBe(true);
  });

  it('lists a same-atlas trail in order; each crumb returns to its view with the trail cut before it', () => {
    const c = crumbsFor({ project: 'shop', view: 'c', trail: [step('a'), step('b')] }, labels);
    expect(c.map((x) => x.label)).toEqual(['shop', 'View a', 'View b', 'View c']);
    expect(c[0].to).toEqual({ project: 'shop' });
    expect(c[1].to).toEqual({ project: 'shop', view: 'a' });
    expect(c[2].to).toEqual({ project: 'shop', view: 'b', trail: [step('a')] });
    expect(c[3].to).toBeUndefined();
  });

  it('a cross-atlas switch inserts the new atlas crumb, which opens that atlas overview', () => {
    const c = crumbsFor({ project: 'shop', view: 'checkout', trail: [step('landscape', 'cross')] }, labels);
    expect(c.map((x) => x.label)).toEqual(['Cross-project', 'View landscape', 'shop', 'View checkout']);
    expect(c[0].to).toEqual({ atlas: 'cross' });
    expect(c[1].to).toEqual({ atlas: 'cross', view: 'landscape' });
    expect(c[2].to).toEqual({ project: 'shop' });
  });

  it('an atlas switch between two steps inserts that atlas crumb, which opens its overview', () => {
    const c = crumbsFor({ project: 'shop', view: 'deeper', trail: [step('landscape', 'cross'), step('checkout')] }, labels);
    expect(c.map((x) => x.label)).toEqual(['Cross-project', 'View landscape', 'shop', 'View checkout', 'View deeper']);
    expect(c[2].to).toEqual({ project: 'shop' });
    expect(c[3].to).toEqual({ project: 'shop', view: 'checkout', trail: [step('landscape', 'cross')] });
  });

  it('the element page is the atlas and the element', () => {
    expect(names({ project: 'shop', el: 'api' })).toEqual(['shop', 'Element api']);
  });
});

describe('collapseCrumbs', () => {
  type C = { label: string; lead?: true };
  const make = (n: number): C[] => [{ label: 'atlas', lead: true }, ...Array.from({ length: n }, (_, i): C => ({ label: `v${i}` }))];
  const l = (xs: C[]) => xs.map((x) => x.label);

  it('hides nothing with up to TRAIL_TAIL ancestors, nor when it would hide a single crumb', () => {
    expect(collapseCrumbs(make(1 + TRAIL_TAIL)).hidden).toEqual([]);
    expect(collapseCrumbs(make(2 + TRAIL_TAIL)).hidden).toEqual([]);
    const all = collapseCrumbs(make(2 + TRAIL_TAIL));
    expect(l(all.tail)).toEqual(['v0', 'v1', 'v2', 'v3', 'v4']);
  });

  it('exactly two hidden crumbs still get the menu, holding those two', () => {
    const c = collapseCrumbs(make(3 + TRAIL_TAIL));
    expect(l(c.hidden)).toEqual(['v0', 'v1']);
    expect(l(c.tail)).toEqual(['v2', 'v3', 'v4', 'v5']);
  });

  it('a long list keeps the lead, hides the oldest in order, and shows the last TRAIL_TAIL plus the current', () => {
    const c = collapseCrumbs(make(9));
    expect(l(c.lead)).toEqual(['atlas']);
    expect(l(c.hidden)).toEqual(['v0', 'v1', 'v2', 'v3', 'v4']);
    expect(l(c.tail)).toEqual(['v5', 'v6', 'v7', 'v8'].slice(-(TRAIL_TAIL + 1)));
    expect(c.tail).toHaveLength(TRAIL_TAIL + 1);
  });
});
