import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { atlasRoute, buildSearch, drillTo, normalise, normaliseLocation, parseRoute, parseTargetKey, targetKey, visit, type Route, type Step } from './route';

describe('route', () => {
  it('round-trips the canonical query in canonical order', () => {
    const r = { project: 'shop', worktree: 'feature-x', view: 'system-map', el: 'api' };
    expect(buildSearch(r)).toBe('?project=shop&worktree=feature-x&view=system-map&el=api');
    expect(parseRoute(buildSearch(r))).toEqual(r);
    expect(parseRoute(buildSearch({ atlas: 'cross', view: 'land', el: 'shop:api' }))).toEqual({ atlas: 'cross', view: 'land', el: 'shop:api' });
    expect(buildSearch({})).toBe('');
  });

  it('focus is kept only with el, round-trips through buildSearch', () => {
    expect(buildSearch({ project: 'shop', view: 'm', el: 'api', focus: true })).toBe('?project=shop&view=m&el=api&focus=1');
    expect(parseRoute('?project=shop&view=m&el=api&focus=1')).toEqual({ project: 'shop', view: 'm', el: 'api', focus: true });
    expect(parseRoute('?project=shop&view=m&focus=1')).toEqual({ project: 'shop', view: 'm' });
    expect(buildSearch({ project: 'shop', view: 'm', focus: true })).toBe('?project=shop&view=m');
    expect(parseRoute('?project=shop&el=api&focus=yes').focus).toBeUndefined();
  });

  // Invariant: render mode is URL state named only by `render=1`.
  it('render=1 is render mode, kept only with a view, and round-trips', () => {
    expect(parseRoute('?project=p&view=v&render=1').render).toBe(true);
    expect(parseRoute('?project=p&view=v&render=0').render).toBeUndefined();
    expect(parseRoute('?project=p&view=v&render=true').render).toBeUndefined();
    expect(parseRoute('?project=p&render=1').render).toBeUndefined();
    const s = '?project=p&view=v&el=x&focus=1&render=1';
    expect(buildSearch(parseRoute(s))).toBe(s);
    expect(buildSearch({ project: 'p', render: true })).toBe('?project=p');
  });

  // Invariant: snapshot mode is URL state named only by `snapshot=1`.
  it('snapshot=1 is snapshot mode, kept only with a view, and round-trips', () => {
    expect(parseRoute('?project=p&view=v&snapshot=1').snapshot).toBe(true);
    expect(parseRoute('?project=p&view=v&snapshot=0').snapshot).toBeUndefined();
    expect(parseRoute('?project=p&snapshot=1').snapshot).toBeUndefined();
    const s = '?project=p&view=v&render=1&snapshot=1';
    expect(buildSearch(parseRoute(s))).toBe(s);
    expect(buildSearch({ project: 'p', snapshot: true })).toBe('?project=p');
  });

  // Invariant: transition mode is URL state: transition with an atlas, side=before only with it, in the stated key order, round-tripping.
  it('transition and side parse, build after focus and before render, keep their guards, and round-trip', () => {
    const r: Route = { project: 'shop', view: 'map', el: 'api', focus: true, transition: 'payment-retry', side: 'before', render: true, snapshot: true };
    const q = buildSearch(r);
    expect(q).toBe('?project=shop&view=map&el=api&focus=1&transition=payment-retry&side=before&render=1&snapshot=1');
    expect(parseRoute(q)).toEqual(r);
    expect(buildSearch(parseRoute(q))).toBe(q);
    expect(parseRoute('?project=shop&side=before'), 'side without transition is dropped').toEqual({ project: 'shop' });
    expect(parseRoute('?transition=t'), 'transition without an atlas is dropped').toEqual({});
    expect(parseRoute('?atlas=cross&transition=t&side=after'), 'after is the default and never kept').toEqual({ atlas: 'cross', transition: 't' });
    expect(buildSearch({ project: 'shop', side: 'before' })).toBe('?project=shop');
  });

  // Invariant: lists of an atlas navigate within its transition mode.
  it('atlasRoute keeps the atlas and its transition mode, nothing else', () => {
    expect(atlasRoute({ project: 'shop', worktree: 'w', view: 'map', el: 'api', transition: 't', side: 'before' })).toEqual({ project: 'shop', worktree: 'w', transition: 't', side: 'before' });
    expect(atlasRoute({ atlas: 'cross', view: 'v' })).toEqual({ atlas: 'cross' });
    expect(atlasRoute({})).toEqual({});
  });

  it('percent-encodes values', () => {
    const s = buildSearch({ project: 'a b&c', view: 'v' });
    expect(s).toBe('?project=a+b%26c&view=v');
    expect(parseRoute(s).project).toBe('a b&c');
  });

  it('takes ccProject/ccWorktree unless a canonical project is present, and drops them', () => {
    expect(normalise('?ccProject=shop&ccWorktree=feature-x')).toBe('?project=shop&worktree=feature-x');
    expect(normalise('?ccProject=shop')).toBe('?project=shop');
    expect(normalise('?project=ledger&ccProject=shop&ccWorktree=w&view=v')).toBe('?project=ledger&view=v');
    expect(normalise('?atlas=cross&ccProject=shop')).toBe('?atlas=cross');
    expect(normalise('?project=shop&view=v')).toBeNull();
  });

  describe('in the location', () => {
    let replace: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { replace = vi.spyOn(history, 'replaceState'); });
    afterEach(() => { replace.mockRestore(); history.replaceState(null, '', '/'); });

    it('rewrites cc menu keys with exactly one replaceState', () => {
      history.pushState(null, '', '/?ccProject=shop&ccWorktree=feature-x');
      replace.mockClear();
      normaliseLocation();
      expect(replace).toHaveBeenCalledTimes(1);
      expect(location.search).toBe('?project=shop&worktree=feature-x');
      normaliseLocation();
      expect(replace).toHaveBeenCalledTimes(1);
    });
  });

  describe('trail', () => {
    const step = (view: string, atlas = 'p:shop'): Step => ({ atlas, view });

    it('round-trips ?project=shop&view=c&trail=a&trail=b&el=x&focus=1 byte-identical, in that key order', () => {
      const q = '?project=shop&view=c&trail=a&trail=b&el=x&focus=1';
      const r = parseRoute(q);
      expect(r.trail).toEqual([step('a'), step('b')]);
      expect(buildSearch(r)).toBe(q);
    });

    it('encodes a foreign step as view@targetKey (cross, project, project/worktree) and a same-atlas step bare', () => {
      const r: Route = { project: 'shop', view: 'c', trail: [step('landscape', 'cross'), step('map', 'p:billing'), step('top', 'p:shop/feature-x'), step('own')] };
      const q = buildSearch(r);
      expect(q).toBe('?project=shop&view=c&trail=landscape%40cross&trail=map%40p%3Abilling&trail=top%40p%3Ashop%2Ffeature-x&trail=own');
      expect(parseRoute(q)).toEqual(r);
    });

    it('drops a trail without a view and malformed entries', () => {
      expect(parseRoute('?project=shop&trail=a')).toEqual({ project: 'shop' });
      expect(buildSearch({ project: 'shop', trail: [step('a')] })).toBe('?project=shop');
      expect(parseRoute('?project=shop&view=c&trail=&trail=%40cross&trail=v%40nonsense&trail=ok').trail).toEqual([step('ok')]);
    });

    it('normalises to unique steps that exclude the current view', () => {
      expect(parseRoute('?project=shop&view=a&trail=a&trail=b').trail).toBeUndefined();
      expect(parseRoute('?project=shop&view=c&trail=a&trail=b&trail=a').trail).toEqual([step('a')]);
    });

    it('step identity is (atlas, view): the same view id in two atlases is two steps', () => {
      expect(parseRoute('?project=shop&view=c&trail=map%40p%3Abilling&trail=map').trail).toEqual([step('map', 'p:billing'), step('map')]);
    });

    it('a trail entry whose atlas key has an empty worktree is dropped', () => {
      expect(parseRoute('?project=shop&view=c&trail=x%40p%3Ashop%2F').trail).toBeUndefined();
    });

    it('parseTargetKey inverts targetKey and rejects junk', () => {
      for (const t of [{ scope: 'cross' as const }, { scope: 'project' as const, project: 'shop', worktree: null }, { scope: 'project' as const, project: 'shop', worktree: 'feature-x' }]) {
        expect(parseTargetKey(targetKey(t))).toEqual(t);
      }
      for (const junk of ['', 'nonsense', 'p:', 'p:/wt', 'p:shop/', 'cross2']) expect(parseTargetKey(junk)).toBeNull();
    });

    it('visit appends a new step and cuts back to one already on the path', () => {
      expect(visit([step('a')], step('b'))).toEqual([step('a'), step('b')]);
      expect(visit([step('a'), step('b'), step('c')], step('b'))).toEqual([step('a'), step('b')]);
    });

    describe('drillTo', () => {
      it('appends the current step', () => {
        const to = drillTo({ project: 'shop', view: 'a' }, { project: 'shop', view: 'b' });
        expect(to).toEqual({ project: 'shop', view: 'b', trail: [step('a')] });
        expect(drillTo(to, { project: 'shop', view: 'c' }).trail).toEqual([step('a'), step('b')]);
      });

      it('records the atlas switch: a cross → project drill keeps @cross', () => {
        const to = drillTo({ atlas: 'cross', view: 'land' }, { project: 'shop', view: 'checkout' });
        expect(to.trail).toEqual([step('land', 'cross')]);
        expect(buildSearch(to)).toBe('?project=shop&view=checkout&trail=land%40cross');
      });

      it('a drill into another atlas\'s view of the same id as an ancestor records the source step, not a cut', () => {
        const to = drillTo({ atlas: 'cross', view: 'land', trail: [step('map', 'cross')] }, { project: 'shop', view: 'map' });
        expect(to.trail).toEqual([step('map', 'cross'), step('land', 'cross')]);
      });

      it('drilling to an ancestor cuts the trail there', () => {
        const from: Route = { project: 'shop', view: 'd', trail: [step('a'), step('b'), step('c')] };
        expect(drillTo(from, { project: 'shop', view: 'b' }).trail).toEqual([step('a')]);
        expect(drillTo(from, { project: 'shop', view: 'a' }).trail).toBeUndefined();
      });

      it('a self-drill returns an equal route', () => {
        const from: Route = { project: 'shop', view: 'd', trail: [step('a')] };
        expect(drillTo(from, { project: 'shop', view: 'd' })).toEqual(from);
      });

      it('a route without a view starts no trail', () => {
        expect(drillTo({ project: 'shop' }, { project: 'shop', view: 'a' })).toEqual({ project: 'shop', view: 'a' });
      });

      it('stays bounded: 100 alternating A↔B drills keep the trail unique, ≤ 1 long, without the current view', () => {
        let r: Route = { project: 'shop', view: 'A' };
        for (let i = 0; i < 100; i++) {
          r = drillTo(r, { project: 'shop', view: i % 2 ? 'A' : 'B' });
          const t = r.trail ?? [];
          expect(t.length).toBeLessThanOrEqual(1);
          expect(new Set(t.map((s) => `${s.atlas}#${s.view}`)).size).toBe(t.length);
          expect(t.some((s) => s.view === r.view)).toBe(false);
        }
      });
    });
  });
});
