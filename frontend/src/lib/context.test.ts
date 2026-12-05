import { describe, expect, it } from 'vitest';
import { viewContext } from './context';
import type { AnchorStatus, ViewReply } from './types';

const anchor = (ref: string, owner: AnchorStatus['owner'], status: AnchorStatus['status'] = 'ok'): AnchorStatus => ({ ref, owner, status, line: 1, endLine: 2, editorLink: `http://cc.internal/#open/file/?project=r&path=${encodeURIComponent(ref.split('#')[0])}&line=1`, reason: null, change: null });

const reply = (scope: 'project' | 'cross', elements: ViewReply['elements'], statusElements: ViewReply['status']['elements'], anchors: AnchorStatus[]): ViewReply => ({
  atlas: { scope, project: scope === 'cross' ? null : 'shop', worktree: null, root: '/r', mode: 'in-tree' },
  view: { id: 'v', title: 'V', tier: 'schema', type: 'map', nodes: statusElements.map((e) => e.ref) },
  source: null,
  elements,
  status: { id: 'v', status: 'ok', verifiedAt: null, rearranged: false, commitReachable: null, elements: statusElements, anchors, problems: [] },
});

describe('viewContext', () => {
  it('takes the element\'s first anchor as primary and keys anchors by ref', () => {
    const a1 = anchor('src/api.js#get', { element: 'api' }, 'changed');
    const a2 = anchor('src/api.js#put', { element: 'api' });
    const own = anchor('src/x.js#run', { view: 'v', step: 0 });
    const ctx = viewContext(reply('project', [{ id: 'api', kind: 'service', name: 'API', drill: 'inner' }], [{ ref: 'api', status: 'changed' }], [a1, a2, own]));
    expect(ctx.elements.api).toEqual({ name: 'API', kind: 'service', status: 'changed', drill: { project: null, view: 'inner' }, primary: a1 });
    expect(Object.keys(ctx.anchors)).toEqual(['src/api.js#get', 'src/api.js#put', 'src/x.js#run']);
  });

  it('a project:id element drills into its own project; a missing element has no primary', () => {
    const a = anchor('@shop/src/api.js#get', { element: 'shop:api' });
    const ctx = viewContext(reply('cross', [{ id: 'shop:api', kind: 'service', name: 'API', drill: 'inner', anchors: [{ project: 'shop', path: 'src/api.js', symbol: 'get' }] }], [{ ref: 'shop:api', status: 'ok' }, { ref: 'gone', status: 'missing' }], [a]));
    expect(ctx.elements['shop:api'].drill).toEqual({ project: 'shop', view: 'inner' });
    expect(ctx.elements['shop:api'].primary).toBe(a);
    expect(ctx.elements.gone).toEqual({ name: 'gone', kind: null, status: 'missing', drill: null, primary: null });
  });
});
