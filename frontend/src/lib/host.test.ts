import { afterEach, describe, expect, it, vi } from 'vitest';
import { AtlasStore } from '@/state/atlasStore';
import { EMPTY_CONTEXT, type ViewContext } from './context';
import { installHost } from './host';

const ctx: ViewContext = { elements: { a: { name: 'A', kind: 'service', status: 'ok', drill: { project: null, view: 'deep' }, primary: null } }, anchors: {} };

describe('codeAtlasHost', () => {
  afterEach(() => vi.restoreAllMocks());

  it('exposes exactly context, open, drill and onUpdate', () => {
    const remove = installHost({ current: () => null, nav: { route: () => ({}), go: vi.fn() }, subscribe: () => () => {} });
    expect(Object.keys(window.codeAtlasHost!).sort()).toEqual(['context', 'drill', 'onUpdate', 'open']);
    remove();
    expect(window.codeAtlasHost).toBeUndefined();
  });

  it('answers the current view\'s context and nothing for another id; drills through nav', () => {
    const go = vi.fn();
    const remove = installHost({ current: () => ({ viewId: 'v', ctx }), nav: { route: () => ({ project: 'shop', view: 'v' }), go }, subscribe: () => () => {} });
    expect(window.codeAtlasHost!.context('v')).toBe(ctx);
    expect(window.codeAtlasHost!.context('other')).toBe(EMPTY_CONTEXT);
    window.codeAtlasHost!.drill('a');
    expect(go).toHaveBeenCalledWith({ project: 'shop', view: 'deep', trail: [{ atlas: 'p:shop', view: 'v' }] });
    remove();
  });

  it('onUpdate fires after a re-check and stops after unsubscribe', async () => {
    const store = new AtlasStore();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({}), { status: 200 }));
    const remove = installHost({ current: () => null, nav: { route: () => ({}), go: vi.fn() }, subscribe: store.onUpdate });
    const fn = vi.fn();
    const off = window.codeAtlasHost!.onUpdate(fn);
    await store.recheck({ scope: 'project', project: 'shop', worktree: null }, 'v');
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    await store.recheck({ scope: 'project', project: 'shop', worktree: null }, 'v');
    expect(fn).toHaveBeenCalledTimes(1);
    remove();
  });
});
