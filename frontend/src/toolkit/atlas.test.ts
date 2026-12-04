import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CodeAtlasHost } from '@/lib/host';
import type { ViewContext } from '@/lib/context';
import { initToolkit } from './atlas';

const LINK = 'http://cc.internal/#plugin/code-editor/?ccPath=/r/src/a%23b.js&ccLine=1';
const ctx: ViewContext = {
  elements: {
    svc: { name: 'Svc', kind: 'service', status: 'changed', drill: null, primary: { ref: 'src/svc.js#run', owner: { element: 'svc' }, status: 'changed', line: 1, endLine: 2, editorLink: 'http://cc.internal/#plugin/code-editor/?ccPath=/r/src/svc.js&ccLine=1', reason: null, change: null } },
    deep: { name: 'Deep', kind: 'module', status: 'ok', drill: { project: null, view: 'inner' }, primary: null },
  },
  anchors: { 'src/a%23b.js#f': { ref: 'src/a%23b.js#f', owner: { view: 'cv' }, status: 'missing', line: null, endLine: null, editorLink: LINK, reason: null, change: null } },
};

function fakeHost(c: ViewContext = ctx) {
  const listeners = new Set<() => void>();
  const host = {
    context: vi.fn(() => c),
    open: vi.fn(),
    drill: vi.fn(),
    onUpdate: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
  } satisfies CodeAtlasHost;
  return { host, fire: () => listeners.forEach((l) => l()) };
}

describe('canvas toolkit', () => {
  beforeEach(() => {
    history.replaceState(null, '', '/canvas?project=shop&view=cv');
    document.body.innerHTML = '<div id="e" data-atlas-el="svc">Svc</div><div id="d" data-atlas-el="deep">Deep</div><a id="a" data-atlas-anchor="src/a%23b.js#f">a</a><span id="x" data-atlas-el="nope">x</span>';
  });
  afterEach(() => { document.body.innerHTML = ''; delete window.atlas; });

  it('decorates elements and anchors: link class, status, a badge only when stale', () => {
    const { host } = fakeHost();
    initToolkit({ host, parentRoot: null });
    expect(host.context).toHaveBeenCalledWith('cv');
    const e = document.getElementById('e')!;
    expect(e.classList.contains('atlas-link')).toBe(true);
    expect(e.dataset.atlasStatus).toBe('changed');
    expect(e.querySelector('.atlas-badge')?.textContent).toBe('changed');
    expect(document.getElementById('d')!.dataset.atlasStatus).toBe('ok');
    expect(document.getElementById('d')!.querySelector('.atlas-badge')).toBeNull();
    expect(document.getElementById('a')!.dataset.atlasStatus).toBe('missing');
    expect(document.getElementById('a')!.querySelector('.atlas-badge')?.textContent).toBe('missing');
    expect(document.getElementById('x')!.hasAttribute('data-atlas-status')).toBe(false);
  });

  it('clicks follow the activation rule: drill, else open the primary anchor; anchors open their link', () => {
    const { host } = fakeHost();
    initToolkit({ host, parentRoot: null });
    document.getElementById('d')!.click();
    expect(host.drill).toHaveBeenCalledWith('deep');
    document.getElementById('e')!.click();
    expect(host.open).toHaveBeenCalledWith(ctx.elements.svc.primary!.editorLink);
    document.getElementById('a')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(host.open).toHaveBeenLastCalledWith(LINK);
  });

  it('a non-normalised anchor attribute resolves to the same anchor', () => {
    document.body.innerHTML = '<a id="n" data-atlas-anchor="src/a%23b.js#f">n</a>';
    const { host } = fakeHost();
    initToolkit({ host, parentRoot: null });
    expect(document.getElementById('n')!.dataset.atlasStatus).toBe('missing');
  });

  it('exposes window.atlas and re-decorates on update', () => {
    let c = ctx;
    const { host, fire } = fakeHost();
    host.context.mockImplementation(() => c);
    initToolkit({ host, parentRoot: null });
    expect(Object.keys(window.atlas!).sort()).toEqual(['anchors', 'drill', 'elements', 'onUpdate', 'open']);
    expect(window.atlas!.elements.svc.status).toBe('changed');
    c = { ...ctx, elements: { ...ctx.elements, svc: { ...ctx.elements.svc, status: 'ok' } } };
    const seen = vi.fn();
    window.atlas!.onUpdate(seen);
    fire();
    expect(seen).toHaveBeenCalled();
    expect(document.getElementById('e')!.dataset.atlasStatus).toBe('ok');
    expect(document.getElementById('e')!.querySelector('.atlas-badge')).toBeNull();
  });

  it('standalone: decorates nothing, every call is a no-op, nothing throws', () => {
    const api = initToolkit({ host: null, parentRoot: null });
    expect(document.getElementById('e')!.classList.contains('atlas-link')).toBe(false);
    expect(() => { api.open('x'); api.drill('svc'); api.onUpdate(() => {})(); document.getElementById('e')!.click(); }).not.toThrow();
    expect(window.atlas).toBe(api);
  });

  it('mirrors the parent\'s dark class', async () => {
    const parentRoot = document.createElement('html');
    const { host } = fakeHost();
    initToolkit({ host, parentRoot });
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    parentRoot.classList.add('dark');
    await new Promise((r) => setTimeout(r, 0));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    parentRoot.classList.remove('dark');
    await new Promise((r) => setTimeout(r, 0));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});
