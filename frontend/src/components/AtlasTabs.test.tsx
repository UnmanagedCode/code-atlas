import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AtlasReply, CheckReply, Target } from '@/lib/types';
import { AppContext, type AppCtx } from '@/state/appContext';
import { SHOP } from '@/test/fixtures';
import { AtlasTabs } from './AtlasTabs';

const target: Target = { scope: 'project', project: 'shop', worktree: null };
const read: AtlasReply = {
  ...SHOP,
  views: [{ id: 'sk', title: 'Broken sketch', tier: 'sketch' }, { id: 'map', title: 'Draft map', tier: 'schema', type: 'map' }],
  problems: [],
};
const check: CheckReply = {
  atlas: SHOP.atlas, valid: false, problems: [], stamped: null,
  views: [
    { id: 'sk', status: 'invalid', verifiedAt: null, rearranged: false, commitReachable: null, elements: [], anchors: [], problems: [{ severity: 'error', code: 'SKETCH_PARSE_ERROR', file: 'views/sk.mmd', path: '$', message: 'Parse error' }] },
    { id: 'map', status: 'unverified', verifiedAt: null, rearranged: false, commitReachable: null, elements: [], anchors: [], problems: [] },
  ],
};

describe('AtlasTabs', () => {
  it('the Views list shows each view’s check status, invalid and unverified included', () => {
    const ctx = { route: {}, target, nav: { go: () => {} }, state: {}, store: {} } as unknown as AppCtx;
    render(<AppContext.Provider value={ctx}><TooltipProvider><AtlasTabs target={target} read={read} check={check} tab="views" onTab={() => {}} /></TooltipProvider></AppContext.Provider>);
    const row = (title: string) => within(screen.getByRole('button', { name: new RegExp(title) }));
    expect(row('Broken sketch').getByRole('img', { name: 'invalid' })).toBeTruthy();
    expect(row('Draft map').getByRole('img', { name: 'unverified' })).toBeTruthy();
  });

  it('the drift tab names an edge anchor’s owner as an edge, not a canvas link', () => {
    const ctx = { route: {}, target, nav: { go: () => {} }, state: {}, store: {} } as unknown as AppCtx;
    const drifted: CheckReply = {
      ...check, valid: true,
      views: [{
        id: 'sk', status: 'changed', verifiedAt: null, rearranged: false, commitReachable: null, elements: [], problems: [],
        anchors: [{ ref: 'src/pay.js#charge', owner: { view: 'sk', edge: 1 }, status: 'changed', line: 1, endLine: 2, editorLink: null, reason: null, change: null }],
      }],
    };
    render(<AppContext.Provider value={ctx}><TooltipProvider><AtlasTabs target={target} read={read} check={drifted} tab="drift" onTab={() => {}} /></TooltipProvider></AppContext.Provider>);
    expect(screen.getByText(/· edge 2/)).toBeTruthy();
    expect(screen.queryByText(/canvas link/)).toBeNull();
  });
});
