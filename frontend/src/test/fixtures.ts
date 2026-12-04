import type { AtlasReply, AtlasesReply, CheckReply } from '@/lib/types';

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
};

export const SHOP_CHECK: CheckReply = {
  atlas: info('shop'), valid: true, problems: SHOP.problems, stamped: null,
  views: [
    { id: 'map', status: 'changed', verifiedAt: null, elements: [{ ref: 'api', status: 'changed' }], anchors: [], problems: [] },
    { id: 'flow', status: 'ok', verifiedAt: null, elements: [{ ref: 'api', status: 'ok' }], anchors: [], problems: [] },
  ],
};

export const BILLING: AtlasReply = { atlas: info('billing', 'absent'), elements: [], views: [], problems: [] };

/** A fetch that answers the REST routes from the fixtures. */
export function fakeFetch(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://x/');
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const project = url.searchParams.get('project');
    if (url.pathname === '/api/atlases') return json(ATLASES);
    if (url.pathname === '/api/atlas') return json(project === 'billing' ? BILLING : SHOP);
    if (url.pathname === '/api/check') return json(SHOP_CHECK);
    return json({ error: 'not found', code: 'VIEW_UNKNOWN' }, 404);
  }) as typeof fetch;
}
