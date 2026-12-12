import { afterEach, describe, expect, it, vi } from 'vitest';
import { activateElement, select, setFocus, type Nav } from './activate';
import type { ViewContext } from './context';
import type { Route } from './route';

const LINK = 'http://cc.internal/#open/file/?project=r&path=src%2Fapi.js&line=3';
const ctx: ViewContext = {
  elements: {
    inner: { name: 'Inner', kind: 'service', status: 'ok', drill: { project: null, view: 'deep' }, primary: null },
    far: { name: 'Far', kind: 'service', status: 'ok', drill: { project: 'shop', view: 'deep' }, primary: null },
    code: { name: 'Code', kind: 'module', status: 'ok', drill: null, primary: { ref: 'src/api.js#get', owner: { element: 'code' }, status: 'ok', line: 3, endLine: 4, editorLink: LINK, reason: null, change: null } },
    bare: { name: 'Bare', kind: 'module', status: 'ok', drill: null, primary: null },
  },
  anchors: {},
};

function nav(route: Route) {
  const go = vi.fn();
  return { nav: { route: () => route, go } as Nav, go };
}

describe('activateElement', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('drills within the atlas', () => {
    const { nav: n, go } = nav({ project: 'shop', worktree: 'wt', view: 'top' });
    activateElement('inner', ctx, n);
    expect(go).toHaveBeenCalledWith({ project: 'shop', worktree: 'wt', view: 'deep', trail: [{ atlas: 'p:shop/wt', view: 'top' }] });
  });

  it('a drill does not carry the selection or focus into the drilled route, and extends an existing trail', () => {
    const { nav: n, go } = nav({ project: 'shop', view: 'top', el: 'inner', focus: true, trail: [{ atlas: 'p:shop', view: 'root' }] });
    activateElement('inner', ctx, n);
    expect(go).toHaveBeenCalledWith({ project: 'shop', view: 'deep', trail: [{ atlas: 'p:shop', view: 'root' }, { atlas: 'p:shop', view: 'top' }] });
  });

  it('drills into a project:id element\'s own project', () => {
    const { nav: n, go } = nav({ atlas: 'cross', view: 'land' });
    activateElement('far', ctx, n);
    expect(go).toHaveBeenCalledWith({ project: 'shop', view: 'deep', trail: [{ atlas: 'cross', view: 'land' }] });
  });

  // Invariant: a drill within the atlas keeps its transition mode; one into another atlas leaves it; select keeps it.
  it('a drill keeps transition and side within the atlas and drops them across atlases; select keeps them', () => {
    const inside = nav({ project: 'shop', view: 'top', transition: 't', side: 'before' });
    activateElement('inner', ctx, inside.nav);
    expect(inside.go).toHaveBeenCalledWith({ project: 'shop', transition: 't', side: 'before', view: 'deep', trail: [{ atlas: 'p:shop', view: 'top' }] });
    const across = nav({ atlas: 'cross', view: 'land', transition: 't' });
    activateElement('far', ctx, across.nav);
    expect(across.go).toHaveBeenCalledWith({ project: 'shop', view: 'deep', trail: [{ atlas: 'cross', view: 'land' }] });
    const sel = nav({ project: 'shop', view: 'top', transition: 't', side: 'before' });
    select('bare', sel.nav);
    expect(sel.go).toHaveBeenCalledWith({ project: 'shop', view: 'top', transition: 't', side: 'before', el: 'bare', focus: undefined });
  });

  it('opens the primary anchor through a transient link, then selects the element', () => {
    const clicked: string[] = [];
    document.addEventListener('click', (e) => {
      const a = e.target as HTMLAnchorElement;
      clicked.push(a.href);
      expect(a.isConnected).toBe(true);
      e.preventDefault();
    }, { once: true });
    const { nav: n, go } = nav({ project: 'shop', view: 'top' });
    activateElement('code', ctx, n);
    expect(clicked).toEqual([LINK]);
    expect(document.querySelectorAll('a').length).toBe(0);
    expect(go).toHaveBeenCalledWith({ project: 'shop', view: 'top', el: 'code' });
  });

  it('selects only when there is nothing to open', () => {
    const { nav: n, go } = nav({ project: 'shop', view: 'top' });
    activateElement('bare', ctx, n);
    expect(go).toHaveBeenCalledTimes(1);
    expect(go).toHaveBeenCalledWith({ project: 'shop', view: 'top', el: 'bare' });
  });
});

describe('the trail follows the route', () => {
  it('selecting and toggling focus keep the trail', () => {
    const trail = [{ atlas: 'p:shop', view: 'root' }];
    const { nav: n, go } = nav({ project: 'shop', view: 'top', trail });
    select('code', n);
    expect(go).toHaveBeenLastCalledWith({ project: 'shop', view: 'top', trail, el: 'code', focus: undefined });
    const f = nav({ project: 'shop', view: 'top', el: 'code', trail });
    setFocus(true, f.nav);
    expect(f.go).toHaveBeenLastCalledWith({ project: 'shop', view: 'top', el: 'code', trail, focus: true });
  });
});

describe('focus follows the selection', () => {
  it('selecting another element keeps focus; deselecting drops it', () => {
    const { nav: n, go } = nav({ project: 'shop', view: 'top', el: 'bare', focus: true });
    select('code', n);
    expect(go).toHaveBeenLastCalledWith({ project: 'shop', view: 'top', el: 'code', focus: true });
    select(undefined, n);
    expect(go).toHaveBeenLastCalledWith({ project: 'shop', view: 'top', el: undefined, focus: undefined });
  });

  it('focus can be turned on only for a selected element, and off again', () => {
    const on = nav({ project: 'shop', view: 'top', el: 'bare' });
    setFocus(true, on.nav);
    expect(on.go).toHaveBeenLastCalledWith({ project: 'shop', view: 'top', el: 'bare', focus: true });
    const none = nav({ project: 'shop', view: 'top' });
    setFocus(true, none.nav);
    expect(none.go).toHaveBeenLastCalledWith({ project: 'shop', view: 'top', focus: undefined });
    const off = nav({ project: 'shop', view: 'top', el: 'bare', focus: true });
    setFocus(false, off.nav);
    expect(off.go).toHaveBeenLastCalledWith({ project: 'shop', view: 'top', el: 'bare', focus: undefined });
  });
});
