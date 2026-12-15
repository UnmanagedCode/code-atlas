import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtlasReply, CheckReply, ClassDoc, MapDoc, SequenceDoc, ViewReply } from '@/lib/types';
import type { RendererProps } from '@/renderers/types';
import { AtlasStore } from '@/state/atlasStore';
import { SHOP, SHOP_CHECK, SHOP_MAP_VIEW } from '@/test/fixtures';
import { LegendContent } from '@/components/Legend';
import { App } from '../App';

// The map renderer is stubbed to show what it was given: its nodes, and the marks per node.
vi.mock('@/renderers/map/MapView', () => ({
  default: (p: RendererProps) => <ul aria-label="drawn">{(p.reply.view as MapDoc).nodes.map((n) => <li key={n} data-change={p.marks?.elements[n] ?? undefined}>{n}</li>)}</ul>,
}));

// The class renderer is stubbed likewise: each type and member row with the change the page marked it with, and the status each row got.
vi.mock('@/renderers/class/ClassView', () => ({
  default: (p: RendererProps) => (
    <ul aria-label="classes">
      {(p.reply.view as ClassDoc).types.map((t) => (
        <li key={t.id} data-change={p.marks?.types?.[t.id] ?? undefined}>{t.id}
          <ul>{(t.members ?? []).map((m, i) => <li key={i} data-change={p.marks?.members?.[t.id]?.[i] ?? undefined} data-status={p.reply.status.items?.find((a) => a.owner.type === t.id && a.owner.member === i)?.status} data-anchor-status={p.reply.status.anchors.find((a) => a.owner.type === t.id && a.owner.member === i)?.status}>{m.name}</li>)}</ul>
        </li>
      ))}
      <li data-relations>{(p.marks?.relations ?? []).map((c) => c ?? '-').join(',')}</li>
    </ul>
  ),
}));

// The sequence renderer is stubbed likewise: each participant with its mark and what its header reads (an element's name from the
// page's element documents, a type's kind from the class view the page hands over), each message with its mark and statuses.
vi.mock('@/renderers/sequence/SequenceView', () => ({
  default: (p: RendererProps) => {
    const doc = p.reply.view as SequenceDoc;
    return (
      <div>
        <ul aria-label="participants">{doc.participants.map((x) => <li key={x.id} data-change={p.marks?.participants?.[x.id] ?? undefined} data-header={x.element ? p.docs.get(x.element)?.name : x.type ? ((p.classView?.(x.type.view)?.doc as ClassDoc | null)?.types.find((t) => t.id === x.type!.type)?.kind ?? 'type') : undefined}>{x.id}</li>)}</ul>
        <ul aria-label="messages">
          {doc.messages.map((m, i) => <li key={i} data-change={p.marks?.messages?.[i] ?? undefined} data-status={p.reply.status.items?.find((a) => a.owner.message === i)?.status} data-anchor-status={p.reply.status.anchors.find((a) => a.owner.message === i)?.status}>{m.label}</li>)}
        </ul>
      </div>
    );
  },
}));

const T = 'payment-retry';
const AFTER_MAP: MapDoc = { ...(SHOP_MAP_VIEW.view as MapDoc), nodes: ['api', 'db', 'retry'] };
const ADDED: ViewReply = { ...SHOP_MAP_VIEW, view: { id: 'retries', title: 'Retries', tier: 'schema', type: 'map', nodes: ['retry'] }, status: { ...SHOP_MAP_VIEW.status, id: 'retries' }, transition: { id: T, change: 'added', elements: {}, before: null } };
const REMOVED: ViewReply = { ...SHOP_MAP_VIEW, transition: { id: T, change: 'removed', elements: {}, before: null } };
const CHANGED: ViewReply = {
  ...SHOP_MAP_VIEW, view: AFTER_MAP, elements: [...SHOP_MAP_VIEW.elements, { id: 'retry', kind: 'queue', name: 'Retry queue' }],
  transition: { id: T, change: 'changed', elements: { retry: 'added' }, before: { view: SHOP_MAP_VIEW.view, source: null, elements: SHOP_MAP_VIEW.elements, status: SHOP_MAP_VIEW.status } },
};
const SUMMARY = { id: T, title: 'Retry failed payments', description: 'Failed charges go to a queue.', changes: { elements: { added: 1, changed: 0, removed: 0 }, views: { added: 1, changed: 1, removed: 1 } }, conflicts: 0, valid: true };
const BASE: AtlasReply = { ...SHOP, transitions: [SUMMARY] };
// The transition edits `map`, adds `retries` and removes `flow` (Checkout), which the after read therefore lacks.
const AFTER_READ: AtlasReply = { ...BASE, views: [...SHOP.views.filter((v) => v.id !== 'flow'), { id: 'retries', title: 'Retries', tier: 'schema', type: 'map' }], transition: { ...SUMMARY, links: null, entries: { elements: [{ id: 'retry', change: 'added' }], views: [{ id: 'map', change: 'changed' }, { id: 'retries', change: 'added' }, { id: 'flow', change: 'removed' }] }, problems: [] } };
const CONFORMANCE: CheckReply = {
  ...SHOP_CHECK,
  transition: { id: T, counts: { resolved: 2, pending: 1, diverged: 0, unknown: 0 }, anchors: [{ ref: 'src/retry.js#Retry.run', owner: { element: 'retry' }, status: 'planned', verdict: 'pending', reason: 'no file src/retry.js' }, { ref: 'src/api.js#Api', owner: { element: 'api' }, status: 'ok', verdict: 'resolved', reason: null }, { ref: 'src/db.js#Db', owner: { element: 'db' }, status: 'ok', verdict: 'resolved', reason: null }], conflicts: [], notices: [] },
};

function transitionFetch(views: Record<string, ViewReply>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://x/');
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const inT = url.searchParams.get('transition') === T;
    if (url.pathname === '/api/atlases') return json({ projects: [{ name: 'shop', system: 'local', atlas: true, worktrees: [] }], cross: { available: false, atlas: false } });
    if (url.pathname === '/api/atlas') return json(inT ? AFTER_READ : BASE);
    if (url.pathname === '/api/check') return json(inT ? CONFORMANCE : SHOP_CHECK);
    if (url.pathname === '/api/view') return json(inT ? views[url.searchParams.get('view')!] : SHOP_MAP_VIEW);
    return json({ error: 'not found', code: 'VIEW_UNKNOWN' }, 404);
  }) as typeof fetch;
}

const drawn = () => [...within(screen.getByRole('list', { name: 'drawn' })).getAllByRole('listitem')].map((li) => `${li.textContent}${li.dataset.change ? `:${li.dataset.change}` : ''}`);

describe('ViewPage in transition mode', () => {
  beforeEach(() => vi.stubGlobal('fetch', transitionFetch({ map: CHANGED, retries: ADDED, gone: REMOVED })));
  afterEach(() => vi.unstubAllGlobals());

  // Invariant: the Picture toggle switches the drawn reply between the after picture (marked) and the base (plain), through the route.
  it('the Before | After toggle switches the side drawn and writes side=before', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', `/?project=shop&view=map&transition=${T}`);
    render(<App store={new AtlasStore()} />);
    await waitFor(() => expect(drawn()).toEqual(['api', 'db', 'retry:added', 'queue:removed']));
    expect(screen.getByText('Edited in this transition'), 'the changed kind is shown as edited').toBeTruthy();
    const picture = screen.getByRole('radiogroup', { name: 'Picture' });
    await user.click(within(picture).getByRole('radio', { name: 'Before' }));
    expect(location.search).toBe(`?project=shop&view=map&transition=${T}&side=before`);
    await waitFor(() => expect(drawn()).toEqual(['api', 'db', 'queue']));
    await user.click(within(picture).getByRole('radio', { name: 'After' }));
    expect(location.search).toBe(`?project=shop&view=map&transition=${T}`);
    await waitFor(() => expect(drawn()).toContain('retry:added'));
  });

  // Invariant: a view one side lacks shows that side's empty state, with a way to the other side.
  it('an added view has no before, a removed view has no after: each says so and links to the other side', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', `/?project=shop&view=retries&transition=${T}&side=before`);
    const { unmount } = render(<App store={new AtlasStore()} />);
    expect(await screen.findByRole('heading', { name: 'Added in this transition' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show it after the transition' }));
    await waitFor(() => expect(drawn(), 'an added view is all new').toEqual(['retry:added']));
    unmount();
    history.replaceState(null, '', `/?project=shop&view=gone&transition=${T}`);
    render(<App store={new AtlasStore()} />);
    expect(await screen.findByRole('heading', { name: 'Removed in this transition' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show it before the transition' }));
    expect(location.search).toBe(`?project=shop&view=gone&transition=${T}&side=before`);
  });

  // Invariant: the bar shows the transition's title, its change counts and the conformance counts from the transition's check; Exit leaves transition mode.
  it('the transition bar shows title, change and conformance counts; Exit leaves transition mode', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', `/?project=shop&view=map&transition=${T}`);
    render(<App store={new AtlasStore()} />);
    const bar = await screen.findByRole('region', { name: 'Transition' });
    await waitFor(() => expect(within(bar).getByTitle(/^Retry failed payments: /)).toBeTruthy());
    expect(within(bar).getByLabelText(/^views: /).getAttribute('aria-label')!.replace('views: ', '').split(', ').sort()).toEqual(['1 added', '1 edited', '1 removed']);
    expect(within(bar).getByTitle('1 edited view')).toBeTruthy();
    await waitFor(() => expect(within(bar).getByLabelText('conformance: 2 resolved, 1 pending, 0 diverged')).toBeTruthy());
    await user.click(within(bar).getByRole('button', { name: 'Exit' }));
    expect(location.search).toBe('?project=shop&view=map');
    expect(screen.queryByRole('region', { name: 'Transition' })).toBeNull();
  });

  // Invariant: the Views tab lists the atlas's transitions (no tab of their own, so the tab row fits the sidebar) and a row
  // enters one; in transition mode the Drift tab becomes Build (conformance) and lists what is still to build.
  it('the Views tab lists the transitions and enters one; the Build tab lists pending anchors', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '/?project=shop&view=map');
    render(<App store={new AtlasStore()} />);
    const tabs = await screen.findByRole('tablist', { name: 'Atlas contents' });
    expect(within(tabs).getAllByRole('tab').map((t) => t.textContent?.replace(/\d+$/, ''))).toEqual(['Views', 'Elements', 'Problems', 'Drift']);
    const list = await screen.findByRole('navigation', { name: 'Transitions' });
    await user.click(within(list).getByRole('button', { name: /Retry failed payments/ }));
    expect(location.search).toBe(`?project=shop&view=map&transition=${T}`);
    await user.click(await screen.findByRole('tab', { name: /^Build/ }));
    expect(await screen.findByText('src/retry.js#Retry.run')).toBeTruthy();
    expect(screen.getByText('To build')).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: /Views/ }));
    const views = screen.getByRole('navigation', { name: 'Views' });
    expect(within(views).getByRole('button', { name: /Retries/ }).textContent).toContain('new');
  });

  // Invariant: in transition mode the Views list also shows each view the transition removes (absent from the after
  // read), titled from the base read and tagged removed.
  it('the Views list shows a removed view with its removed tag', async () => {
    history.replaceState(null, '', `/?project=shop&view=map&transition=${T}`);
    render(<App store={new AtlasStore()} />);
    const views = await screen.findByRole('navigation', { name: 'Views' });
    const gone = await within(views).findByRole('button', { name: /Checkout/ });
    expect(gone.querySelector('.atlas-change-tag')?.textContent).toBe('removed');
    expect(within(views).getByRole('button', { name: /System map/ }).querySelector('.atlas-change-tag')?.textContent).toBe('edited');
  });

  // Invariant: the Legend explains each change kind with the label the marks show: the changed kind as edited.
  it('the Legend names the change kinds new, edited and removed', () => {
    render(<LegendContent transition />);
    const tags = [...document.querySelectorAll<HTMLElement>('.atlas-change-tag')].map((t) => `${t.dataset.change}:${t.textContent}`);
    expect(tags.sort()).toEqual(['added:new', 'changed:edited', 'removed:removed']);
    expect(screen.getByText('Edited by the transition')).toBeTruthy();
  });

  // Invariant: a class view in transition mode draws the diff's union document (an added type, a removed member and relation in place),
  // marks types, members and relations from it, and keeps each item's status on its own row after the removed rows shift the indexes.
  it('a class view is drawn as its diff, marks per type, member and relation, items re-indexed to the merged members', async () => {
    const before: ClassDoc = { id: 'classes', title: 'Classes', tier: 'schema', type: 'class', types: [{ id: 'order', name: 'Order', kind: 'class', members: [{ name: 'gone', kind: 'method' }, { name: 'total', kind: 'method' }] }], relations: [{ from: 'order', to: 'order', kind: 'uses' }] };
    const after: ClassDoc = { ...before, types: [{ id: 'order', name: 'Order', kind: 'class', members: [{ name: 'total', kind: 'method' }, { name: 'ship', kind: 'method' }] }, { id: 'invoice', name: 'Invoice', kind: 'class' }], relations: [] };
    const item = (member: number, status: 'differs' | 'planned') => ({ ref: 'x', owner: { view: 'classes', type: 'order', member }, status, line: null, endLine: null, editorLink: null, reason: null, change: null });
    const status = (items: ReturnType<typeof item>[]) => ({ ...SHOP_MAP_VIEW.status, id: 'classes', items });
    const reply: ViewReply = { ...SHOP_MAP_VIEW, view: after, elements: [], status: status([item(0, 'differs'), item(1, 'planned')]), transition: { id: T, change: 'changed', elements: {}, before: { view: before, source: null, elements: [], status: status([]) } } };
    vi.stubGlobal('fetch', transitionFetch({ classes: reply }));
    history.replaceState(null, '', `/?project=shop&view=classes&transition=${T}`);
    render(<App store={new AtlasStore()} />);
    const list = await screen.findByRole('list', { name: 'classes' });
    const rows = [...list.querySelectorAll('li[data-change], li[data-status]')].map((li) => `${li.firstChild?.textContent}:${(li as HTMLElement).dataset.change ?? ''}:${(li as HTMLElement).dataset.status ?? ''}`);
    expect(rows).toEqual(['order:changed:', 'gone:removed:', 'total::differs', 'ship:added:planned', 'invoice:added:']);
    expect(list.querySelector('[data-relations]')?.textContent).toBe('removed');
  });

  // Invariant: a member anchor's status (`status.anchors`, which has no item when it does not resolve) lands on the member it names after
  // the removed rows shift the indexes, exactly as an item's does: the anchor of `ship` never shows on `total`.
  it('anchor statuses are re-indexed to the merged members like items', async () => {
    const before: ClassDoc = { id: 'classes', title: 'Classes', tier: 'schema', type: 'class', types: [{ id: 'order', name: 'Order', kind: 'class', members: [{ name: 'gone', kind: 'method' }, { name: 'total', kind: 'method' }] }], relations: [] };
    const after: ClassDoc = { ...before, types: [{ id: 'order', name: 'Order', kind: 'class', members: [{ name: 'total', kind: 'method' }, { name: 'ship', kind: 'method' }] }] };
    const anchor = { ref: 'x', owner: { view: 'classes', type: 'order', member: 1 }, status: 'planned' as const, line: null, endLine: null, editorLink: null, reason: 'no definition named Order.ship', change: null };
    const reply: ViewReply = { ...SHOP_MAP_VIEW, view: after, elements: [], status: { ...SHOP_MAP_VIEW.status, id: 'classes', anchors: [anchor] }, transition: { id: T, change: 'changed', elements: {}, before: { view: before, source: null, elements: [], status: { ...SHOP_MAP_VIEW.status, id: 'classes' } } } };
    vi.stubGlobal('fetch', transitionFetch({ classes: reply }));
    history.replaceState(null, '', `/?project=shop&view=classes&transition=${T}`);
    render(<App store={new AtlasStore()} />);
    const list = await screen.findByRole('list', { name: 'classes' });
    const rows = [...list.querySelectorAll('ul ul > li')].map((li) => `${li.firstChild?.textContent}:${(li as HTMLElement).dataset.anchorStatus ?? ''}`);
    expect(rows).toEqual(['gone:', 'total:', 'ship:planned']);
  });

  // Invariant: a sequence view in transition mode draws the diff's union document (a removed message as a ghost in place, an added one
  // and a participant marked), keeps each message's item and anchor status on its own message after the ghost shifts the indexes, and
  // the before side draws the base unmarked.
  it('a sequence view is drawn as its diff, marks per participant and message, statuses re-indexed past a removed message; before is plain', async () => {
    const user = userEvent.setup();
    const before: SequenceDoc = { id: 'calls', title: 'Calls', tier: 'schema', type: 'sequence', participants: [{ id: 'api', name: 'API' }, { id: 'db', name: 'DB' }, { id: 'retry', element: 'retry' }], messages: [{ from: 'api', to: 'db', label: 'gone' }, { from: 'api', to: 'db', label: 'save', call: 'save' }] };
    const after: SequenceDoc = { ...before, participants: [{ id: 'api', name: 'API' }, { id: 'db', name: 'DB' }, { id: 'mq', name: 'Queue' }], messages: [{ from: 'api', to: 'db', label: 'save', call: 'store' }, { from: 'api', to: 'mq', label: 'publish', call: 'publish', kind: 'async' }] };
    const st = (message: number, status: 'differs' | 'planned' | 'ok') => ({ ref: 'src/api.ts#Api.run', owner: { view: 'calls', message }, status, line: null, endLine: null, editorLink: null, reason: null, change: null });
    const status = { ...SHOP_MAP_VIEW.status, id: 'calls', anchors: [st(0, 'ok'), st(1, 'ok')], items: [st(0, 'differs'), st(1, 'planned')] };
    const reply: ViewReply = { ...SHOP_MAP_VIEW, view: after, elements: [], status, transition: { id: T, change: 'changed', elements: {}, before: { view: before, source: null, elements: [{ id: 'retry', kind: 'queue', name: 'Retry queue' }], status: { ...SHOP_MAP_VIEW.status, id: 'calls' } } } };
    vi.stubGlobal('fetch', transitionFetch({ calls: reply }));
    history.replaceState(null, '', `/?project=shop&view=calls&transition=${T}`);
    render(<App store={new AtlasStore()} />);
    const messages = await screen.findByRole('list', { name: 'messages' });
    const rows = () => [...screen.getByRole('list', { name: 'messages' }).querySelectorAll('li')].map((li) => `${li.textContent}:${li.dataset.change ?? ''}:${li.dataset.status ?? ''}:${li.dataset.anchorStatus ?? ''}`);
    expect(messages).toBeTruthy();
    expect(rows()).toEqual(['gone:removed::', 'save:changed:differs:ok', 'publish:added:planned:ok']);
    // The removed element participant is drawn in place, its header still reading its element (from the before side's documents).
    expect([...screen.getByRole('list', { name: 'participants' }).querySelectorAll('li')].map((li) => `${li.textContent}:${li.dataset.change ?? ''}:${li.dataset.header ?? ''}`)).toEqual(['api::', 'db::', 'retry:removed:Retry queue', 'mq:added:']);
    await user.click(within(screen.getByRole('radiogroup', { name: 'Picture' })).getByRole('radio', { name: 'Before' }));
    await waitFor(() => expect(rows()).toEqual(['gone:::', 'save:::']));
    expect([...screen.getByRole('list', { name: 'participants' }).querySelectorAll('li')].map((li) => `${li.dataset.change ?? ''}:${li.dataset.header ?? ''}`)).toEqual([':', ':', ':Retry queue']);
  });

  // Invariant: a type participant's header reads its class view on the side drawn: after shows the transition's kind, before the base's,
  // never the base kind beside a transition body (ViewPage feeds route.side into docOnSide for classView).
  it('a type header reads the class view of the side drawn: after the transition\'s kind, before the base\'s', async () => {
    const user = userEvent.setup();
    const clsAfter: ClassDoc = { id: 'cls', title: 'Classes', tier: 'schema', type: 'class', types: [{ id: 'gateway', name: 'Gateway', kind: 'struct' }] };
    const clsBefore: ClassDoc = { ...clsAfter, types: [{ id: 'gateway', name: 'Gateway', kind: 'interface' }] };
    const seq: SequenceDoc = { id: 'calls', title: 'Calls', tier: 'schema', type: 'sequence', participants: [{ id: 'gw', type: { view: 'cls', type: 'gateway' } }], messages: [{ from: 'gw', to: 'gw', label: 'ping' }] };
    const status = (id: string) => ({ ...SHOP_MAP_VIEW.status, id });
    const calls: ViewReply = { ...SHOP_MAP_VIEW, view: seq, elements: [], status: status('calls'), transition: { id: T, change: 'changed', elements: {}, before: { view: seq, source: null, elements: [], status: status('calls') } } };
    const cls: ViewReply = { ...SHOP_MAP_VIEW, view: clsAfter, elements: [], status: status('cls'), transition: { id: T, change: 'changed', elements: {}, before: { view: clsBefore, source: null, elements: [], status: status('cls') } } };
    vi.stubGlobal('fetch', transitionFetch({ calls, cls }));
    history.replaceState(null, '', `/?project=shop&view=calls&transition=${T}`);
    render(<App store={new AtlasStore()} />);
    const header = () => screen.getByRole('list', { name: 'participants' }).querySelector('li')?.dataset.header;
    await waitFor(() => expect(header()).toBe('struct'));
    await user.click(within(screen.getByRole('radiogroup', { name: 'Picture' })).getByRole('radio', { name: 'Before' }));
    await waitFor(() => expect(header()).toBe('interface'));
  });
});
