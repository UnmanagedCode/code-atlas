// A view that parses but breaks the schema (missing lists) still renders: a message or what is usable, never a crash.
import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ViewProblems } from '@/components/ViewProblems';
import { viewContext } from '@/lib/context';
import type { Problem, ViewDoc, ViewReply } from '@/lib/types';
import { FlowView } from './flow/FlowView';
import MapView from './map/MapView';
import type { RendererProps } from './types';

const PROBLEM: Problem = { severity: 'error', code: 'FIELD_REQUIRED', file: 'views/v.json', path: '$.nodes', message: 'nodes is required' };

function props(view: unknown, elements: ViewReply['elements'] = []): RendererProps {
  const reply: ViewReply = {
    atlas: { scope: 'project', project: 'shop', worktree: null, root: '/srv/shop', mode: 'in-tree' },
    view: view as ViewDoc, source: null, elements,
    status: { id: 'v', status: 'invalid', verifiedAt: null, rearranged: false, commitReachable: null, elements: elements.map((e) => ({ ref: e.id, status: 'ok' })), anchors: [], problems: [PROBLEM] },
  };
  return { reply, ctx: viewContext(reply), docs: new Map(elements.map((e) => [e.id, e])), selected: undefined, focus: false, focusAvailable: true, onFocusChange: vi.fn(), onActivate: vi.fn(), drillTitle: () => null, onRenderState: vi.fn(), chrome: true };
}

describe('schema-invalid views', () => {
  it('a map with no nodes shows a message instead of crashing', () => {
    render(<MapView {...props({ id: 'v', title: 'Broken map', tier: 'schema', type: 'map' })} />);
    expect(screen.getByRole('heading', { name: 'This map shows no elements' })).toBeTruthy();
  });

  it('a map with no nodes and schema problems reports an error render state', () => {
    const p = props({ id: 'v', title: 'Broken map', tier: 'schema', type: 'map' });
    render(<MapView {...p} />);
    expect(p.onRenderState).toHaveBeenCalledWith('error');
  });

  it('a valid map with no nodes is drawn as intended: its empty state reports ready, like an empty flow', async () => {
    const p = props({ id: 'v', title: 'Empty map', tier: 'schema', type: 'map', nodes: [], edges: [] });
    p.reply.status.problems = [];
    render(<MapView {...p} />);
    expect(screen.getByRole('heading', { name: 'This map shows no elements' })).toBeTruthy();
    await waitFor(() => expect(p.onRenderState).toHaveBeenLastCalledWith('ready'));
  });

  it('a flow with no steps still draws its participants', () => {
    render(<FlowView {...props({ id: 'v', title: 'Broken flow', tier: 'schema', type: 'flow', participants: ['api'] }, [{ id: 'api', kind: 'service', name: 'Order API' }])} />);
    expect(screen.getByRole('region', { name: 'Broken flow: flow' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Order API/ })).toBeTruthy();
  });

  it('a flow with malformed fragments still renders its steps', () => {
    const fragments = [null, { kind: 'opt', label: 'x', first: 4, last: 9 }, { kind: 'loop', first: 0, last: 0 }, { kind: 'alt', label: 'y', first: 0, last: 1, else: 'no' }];
    render(<FlowView {...props({ id: 'v', title: 'Bad fragments', tier: 'schema', type: 'flow', participants: ['api'], steps: [{ from: 'api', to: 'api', label: 'still here' }], fragments }, [{ id: 'api', kind: 'service', name: 'Order API' }])} />);
    expect(screen.getByText('still here')).toBeTruthy();
    expect(screen.queryAllByRole('group', { name: /fragment/ })).toHaveLength(0);
  });

  it('a flow with neither participants nor steps renders an empty stage', () => {
    render(<FlowView {...props({ id: 'v', title: 'Empty flow', tier: 'schema', type: 'flow' })} />);
    expect(screen.getByRole('region', { name: 'Empty flow: flow' })).toBeTruthy();
  });

  it('the view page lists the view\'s problems', () => {
    render(<ViewProblems problems={[PROBLEM]} />);
    const strip = screen.getByRole('region', { name: 'View problems' });
    expect(strip.textContent).toContain('FIELD_REQUIRED');
    expect(strip.textContent).toContain('nodes is required');
  });
});
