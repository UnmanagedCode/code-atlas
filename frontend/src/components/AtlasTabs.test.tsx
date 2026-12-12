import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AnchorOwner, AnchorStatus, AtlasReply, CheckReply, Conformance, ConformanceItem, Target } from '@/lib/types';
import { AppContext, type AppCtx } from '@/state/appContext';
import { SHOP } from '@/test/fixtures';
import { AtlasTabs } from './AtlasTabs';
import { TransitionBar } from './TransitionBar';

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

  // Invariant: a class view's stale items (not only its anchors) appear in the Drift list, named by owner, each with the approximate
  // mark when read by text; a calm item (planned, ok) does not.
  it('the drift tab lists a class view’s stale items with their owner and the approximate mark', () => {
    const ctx = { route: {}, target, nav: { go: () => {} }, state: {}, store: {} } as unknown as AppCtx;
    const it = (owner: AnchorOwner, status: AnchorStatus['status'], extra: Partial<AnchorStatus> = {}): AnchorStatus => ({ ref: 'src/order.ts#Order.total', owner, status, line: 1, endLine: 2, editorLink: null, reason: null, change: null, ...extra });
    const drifted: CheckReply = {
      ...check, valid: true,
      views: [{
        id: 'cls', status: 'differs', verifiedAt: null, rearranged: false, commitReachable: null, elements: [], problems: [], anchors: [],
        items: [it({ view: 'cls', type: 'order', member: 2 }, 'differs', { reason: 'signature differs' }), it({ view: 'cls', relation: 0 }, 'missing', { approximate: true }), it({ view: 'cls', type: 'order' }, 'planned'), it({ view: 'cls', type: 'money' }, 'ok')],
      }],
    };
    render(<AppContext.Provider value={ctx}><TooltipProvider><AtlasTabs target={target} read={{ ...read, views: [{ id: 'cls', title: 'Order model', tier: 'schema', type: 'class' }] }} check={drifted} tab="drift" onTab={() => {}} /></TooltipProvider></AppContext.Provider>);
    expect(screen.getByText(/member 2 of type order in cls/)).toBeTruthy();
    expect(screen.getByText(/relation 0 of cls/)).toBeTruthy();
    expect(screen.queryByText(/type money of cls/), 'an ok item is not drift').toBeNull();
    expect(screen.getAllByLabelText('approximate')).toHaveLength(1);
  });

  // Invariant: in transition mode the Build tab counts class items with the anchors ("… and class-view items"), lists the ones still to
  // build or diverged with their owner and reason, and marks an approximate one.
  it('the Build tab counts class items with the anchors and lists the open ones', () => {
    const ctx = { route: {}, target, nav: { go: () => {} }, state: {}, store: {} } as unknown as AppCtx;
    const row = (ref: string, owner: AnchorOwner, status: ConformanceItem['status'], verdict: ConformanceItem['verdict'], extra: Partial<ConformanceItem> = {}): ConformanceItem => ({ ref, owner, status, verdict, reason: null, ...extra });
    const transition: Conformance = {
      id: 't', counts: { resolved: 1, pending: 1, diverged: 1, unknown: 0 }, conflicts: [], notices: [],
      anchors: [row('src/a.ts#A', { element: 'a' }, 'ok', 'resolved')],
      items: [row('src/inv.ts#Invoice', { view: 'cls', type: 'invoice' }, 'planned', 'pending', { reason: 'not built yet' }), row('src/o.ts#Order.total', { view: 'cls', type: 'order', member: 1 }, 'differs', 'diverged', { reason: 'signature differs', approximate: true })],
    };
    const after: AtlasReply = { ...read, transition: { id: 't', title: 'T', description: null, changes: null, conflicts: 0, valid: true, links: null, entries: { elements: [], views: [] }, problems: [] } };
    render(<AppContext.Provider value={ctx}><TooltipProvider><AtlasTabs target={target} read={after} check={{ ...check, transition }} tab="drift" onTab={() => {}} /></TooltipProvider></AppContext.Provider>);
    expect(screen.getByText(/1 of 3 anchors and class concepts built/)).toBeTruthy();
    expect(screen.getByText(/type invoice of cls/)).toBeTruthy();
    expect(screen.getByText(/member 1 of type order in cls/)).toBeTruthy();
    expect(screen.getByText(/not built yet/)).toBeTruthy();
    expect(screen.getAllByLabelText('approximate')).toHaveLength(1);
  });

  // Invariant: the Build tab lists each class concept once: an anchor and an item of one type are a single entry (the worse verdict's), and
  // the count line counts concepts, not entries.
  it('the Build tab shows a class concept once when it is both an anchor and an item', () => {
    const ctx = { route: {}, target, nav: { go: () => {} }, state: {}, store: {} } as unknown as AppCtx;
    const row = (ref: string, owner: AnchorOwner, status: ConformanceItem['status'], verdict: ConformanceItem['verdict'], reason: string | null = null): ConformanceItem => ({ ref, owner, status, verdict, reason });
    const owner = { view: 'cls', type: 'invoice' };
    const transition: Conformance = {
      id: 't', counts: { resolved: 0, pending: 2, diverged: 0, unknown: 0 }, conflicts: [], notices: [],
      anchors: [row('src/inv.ts#Invoice', owner, 'planned', 'pending', 'not built yet')],
      items: [row('src/inv.ts#Invoice', owner, 'planned', 'pending', 'not built yet')],
    };
    const after: AtlasReply = { ...read, transition: { id: 't', title: 'T', description: null, changes: null, conflicts: 0, valid: true, links: null, entries: { elements: [], views: [] }, problems: [] } };
    render(<AppContext.Provider value={ctx}><TooltipProvider><AtlasTabs target={target} read={after} check={{ ...check, transition }} tab="drift" onTab={() => {}} /></TooltipProvider></AppContext.Provider>);
    expect(screen.getAllByText(/type invoice of cls/)).toHaveLength(1);
    expect(screen.getByText(/0 of 1 anchor or class concept built.*1 to build/)).toBeTruthy();
  });

  // Invariant: the tab badge, the transition bar's chips and the Build panel are one count, over the concepts (an anchor and an item of
  // one type are one), not the protocol's `counts` (anchors plus items); a class relation entry reads `From — kind To`, not its from-type's ref.
  it('the Build badge, the bar and the panel agree on one deduplicated count, and a relation is labelled', () => {
    const ctx = { route: {}, target, nav: { go: () => {} }, state: {}, store: {} } as unknown as AppCtx;
    const row = (ref: string, owner: AnchorOwner, status: ConformanceItem['status'], verdict: ConformanceItem['verdict'], extra: Partial<ConformanceItem> = {}): ConformanceItem => ({ ref, owner, status, verdict, reason: null, ...extra });
    const invoice = { view: 'cls', type: 'invoice' };
    const transition: Conformance = {
      id: 't', counts: { resolved: 1, pending: 3, diverged: 1, unknown: 0 }, conflicts: [], notices: [],
      anchors: [row('src/a.ts#A', { element: 'a' }, 'ok', 'resolved'), row('src/inv.ts#Invoice', invoice, 'planned', 'pending')],
      items: [row('src/inv.ts#Invoice', invoice, 'planned', 'pending'), row('src/o.ts#Order.total', { view: 'cls', type: 'order', member: 1 }, 'differs', 'diverged'), row('src/inv.ts#Invoice', { view: 'cls', relation: 0 }, 'planned', 'pending', { label: 'Invoice — uses Order' })],
    };
    const after: AtlasReply = { ...read, transition: { id: 't', title: 'T', description: null, changes: null, conflicts: 0, valid: true, links: null, entries: { elements: [], views: [] }, problems: [] } };
    render(<AppContext.Provider value={ctx}><TooltipProvider><TransitionBar id="t" detail={undefined} conformance={transition} /><AtlasTabs target={target} read={after} check={{ ...check, transition }} tab="drift" onTab={() => {}} /></TooltipProvider></AppContext.Provider>);
    expect(screen.getByRole('tab', { name: /Build/ }).textContent).toContain('3');
    expect(screen.getByLabelText(/conformance:/).getAttribute('aria-label')).toBe('conformance: 1 resolved, 2 pending, 1 diverged');
    const chips = [...document.querySelectorAll('.atlas-verdict-chip')].map((c) => c.textContent);
    expect(chips, 'the visible chips').toEqual(['1 built', '2 to build', '1 diverged']);
    expect(screen.getByText(/1 of 4 anchors and class concepts built.*2 to build, 1 diverged/)).toBeTruthy();
    expect(screen.getByText('Invoice — uses Order')).toBeTruthy();
  });

  // Invariant: a conflict counts in the Build badge with the to-build and diverged entries, and shows as its own chip.
  it('the Build badge counts a conflict', () => {
    const ctx = { route: {}, target, nav: { go: () => {} }, state: {}, store: {} } as unknown as AppCtx;
    const transition: Conformance = {
      id: 't', counts: { resolved: 0, pending: 1, diverged: 0, unknown: 0 }, notices: [],
      conflicts: [{ kind: 'element', id: 'x', change: 'replace', reason: 'moved' }],
      anchors: [{ ref: 'src/a.ts#A', owner: { element: 'a' }, status: 'planned', verdict: 'pending', reason: null }],
    };
    const after: AtlasReply = { ...read, transition: { id: 't', title: 'T', description: null, changes: null, conflicts: 1, valid: true, links: null, entries: { elements: [], views: [] }, problems: [] } };
    render(<AppContext.Provider value={ctx}><TooltipProvider><TransitionBar id="t" detail={undefined} conformance={transition} /><AtlasTabs target={target} read={after} check={{ ...check, transition }} tab="drift" onTab={() => {}} /></TooltipProvider></AppContext.Provider>);
    expect(screen.getByRole('tab', { name: /Build/ }).textContent).toContain('2');
    expect([...document.querySelectorAll('.atlas-verdict-chip')].map((c) => c.textContent)).toContain('1 conflict');
  });

  // Invariant: a transition without class items keeps the plain anchors wording and never mentions class concepts.
  it('a transition without class items says anchors, not class concepts', () => {
    const ctx = { route: {}, target, nav: { go: () => {} }, state: {}, store: {} } as unknown as AppCtx;
    const transition: Conformance = {
      id: 't', counts: { resolved: 1, pending: 1, diverged: 0, unknown: 0 }, conflicts: [], notices: [],
      anchors: [{ ref: 'src/a.ts#A', owner: { element: 'a' }, status: 'ok', verdict: 'resolved', reason: null }, { ref: 'src/b.ts#B', owner: { element: 'b' }, status: 'planned', verdict: 'pending', reason: null }],
    };
    const after: AtlasReply = { ...read, transition: { id: 't', title: 'T', description: null, changes: null, conflicts: 0, valid: true, links: null, entries: { elements: [], views: [] }, problems: [] } };
    render(<AppContext.Provider value={ctx}><TooltipProvider><AtlasTabs target={target} read={after} check={{ ...check, transition }} tab="drift" onTab={() => {}} /></TooltipProvider></AppContext.Provider>);
    const line = screen.getByText(/built as the transition shows them/).textContent!;
    expect(line).toMatch(/^1 of 2 anchors built as the transition shows them, 1 to build\.$/);
    expect(line).not.toMatch(/class/);
  });
});
