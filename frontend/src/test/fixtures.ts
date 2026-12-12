import type { AnchorStatus, AtlasReply, AtlasesReply, CheckReply, ViewReply } from '@/lib/types';

const info = (project: string, mode: 'in-tree' | 'absent' = 'in-tree') => ({ scope: 'project' as const, project, worktree: null, root: `/srv/${project}`, mode });

export const ATLASES: AtlasesReply = {
  projects: [
    { name: 'shop', system: 'local', unreachable: null, worktrees: ['feature-x'] },
    { name: 'billing', system: 'local', unreachable: null, worktrees: [] },
  ],
  cross: { available: false },
};

export const SHOP: AtlasReply = {
  atlas: info('shop'),
  elements: [{ id: 'api', kind: 'service', name: 'Order API' }, { id: 'db', kind: 'store', name: 'Orders DB' }],
  views: [{ id: 'map', title: 'System map', tier: 'schema', type: 'map' }, { id: 'flow', title: 'Checkout', tier: 'schema', type: 'flow' }],
  problems: [{ severity: 'warning', code: 'FILE_UNEXPECTED', file: 'views/old.mmd', path: '$', message: 'ignored' }],
  transitions: [],
};

/** An anchor whose code changed since the stamp: it resolves (so it has an editor link) and carries the size of the change. */
export const CHANGED_ANCHOR: AnchorStatus = {
  ref: 'src/api.js#listItems', owner: { element: 'api' }, status: 'changed', line: 4, endLine: 40,
  editorLink: 'http://cc.internal/#open/file/?project=shop&path=src%2Fapi.js&line=4&endLine=40',
  reason: '+1 −0 of 37 lines, in listItems',
  change: { added: 1, removed: 0, lines: 37, in: ['listItems'], diff: '@@ -10,2 +10,3 @@\n   a();\n+  audit();\n   b();', truncated: false },
};

export const SHOP_CHECK: CheckReply = {
  atlas: info('shop'), valid: true, problems: SHOP.problems, stamped: null,
  views: [
    { id: 'map', status: 'changed', verifiedAt: null, rearranged: false, commitReachable: null, elements: [{ ref: 'api', status: 'changed' }], anchors: [CHANGED_ANCHOR], problems: [] },
    { id: 'flow', status: 'ok', verifiedAt: null, rearranged: false, commitReachable: null, elements: [{ ref: 'api', status: 'ok' }], anchors: [], problems: [] },
  ],
};

/** The checkout flow, stamped from worktree `wip` over an uncommitted edit at a commit a rebase has since orphaned. */
export const SHOP_FLOW: ViewReply = {
  atlas: info('shop'),
  view: { id: 'flow', title: 'Checkout', tier: 'schema', type: 'flow', participants: ['api', 'db'], steps: [] },
  source: null,
  elements: SHOP.elements,
  status: {
    id: 'flow', status: 'changed', verifiedAt: { commit: '53d601e9a1b2c3d4e5f60718293a4b5c6d7e8f90', at: '2026-01-02T03:04:05.000Z', dirty: true, worktree: 'wip' }, rearranged: false, commitReachable: false,
    elements: [{ ref: 'api', status: 'changed' }, { ref: 'db', status: 'ok' }], anchors: [CHANGED_ANCHOR], problems: [],
  },
};

/** The checkout flow rewritten after its stamp: stamped, but unverified because it was rearranged. */
export const SHOP_REARRANGED: ViewReply = {
  ...SHOP_FLOW,
  status: { ...SHOP_FLOW.status, status: 'unverified', rearranged: true, verifiedAt: { commit: null, at: '2026-01-02T03:04:05.000Z' }, commitReachable: null, elements: [], anchors: [] },
};

/** The shop's `board` view: a canvas (its HTML is served by the backend's `/canvas` route, not by `api/view`). */
export const SHOP_CANVAS_VIEW: ViewReply = {
  atlas: SHOP.atlas,
  view: { id: 'board', title: 'Board', tier: 'canvas' },
  source: '<p>board</p>',
  elements: [],
  status: { id: 'board', status: 'ok', verifiedAt: null, rearranged: false, commitReachable: null, elements: [], anchors: [], problems: [] },
};

export const BILLING: AtlasReply = { atlas: info('billing', 'absent'), elements: [], views: [], problems: [], transitions: [] };

/** The shop's `map` view: api → db, plus an unconnected queue. */
export const SHOP_MAP_VIEW: ViewReply = {
  atlas: SHOP.atlas,
  view: { id: 'map', title: 'System map', tier: 'schema', type: 'map', nodes: ['api', 'db', 'queue'], edges: [{ from: 'api', to: 'db', label: 'reads' }] },
  source: null,
  elements: [...SHOP.elements, { id: 'queue', kind: 'queue', name: 'Order queue' }],
  status: { id: 'map', status: 'ok', verifiedAt: null, rearranged: false, commitReachable: null, elements: [], anchors: [], problems: [] },
};

/** A fetch that answers the REST routes from the fixtures; with `listPending`, `api/atlases` never answers; `requests` collects each request's path and query. */
export function fakeFetch({ listPending = false, requests }: { listPending?: boolean; requests?: string[] } = {}): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://x/');
    requests?.push(`${url.pathname}${url.search}`);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const project = url.searchParams.get('project');
    if (url.pathname === '/api/atlases') return listPending ? new Promise<Response>(() => {}) : json(ATLASES);
    if (url.pathname === '/api/view' && url.searchParams.get('view') === 'map') return json(SHOP_MAP_VIEW);
    if (url.pathname === '/api/atlas') return json(project === 'billing' ? BILLING : SHOP);
    if (url.pathname === '/api/check') return json(SHOP_CHECK);
    if (url.pathname === '/api/view' && url.searchParams.get('view') === 'board') return json(SHOP_CANVAS_VIEW);
    if (url.pathname === '/api/view' && url.searchParams.get('view') === 'flow') return json(SHOP_FLOW);
    if (url.pathname === '/api/view' && url.searchParams.get('view') === 'moved') return json(SHOP_REARRANGED);
    return json({ error: 'not found', code: 'VIEW_UNKNOWN' }, 404);
  }) as typeof fetch;
}
