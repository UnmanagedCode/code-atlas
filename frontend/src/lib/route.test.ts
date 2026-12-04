import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSearch, normalise, normaliseLocation, parseRoute } from './route';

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
});
