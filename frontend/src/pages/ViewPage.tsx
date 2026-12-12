import { ChevronDown, FileQuestion, Loader2, OctagonAlert, Shapes, SquareDashed, SquarePlus } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Inspector, anchorRows, type InspectorData } from '@/components/Inspector';
import { TypeInspector } from '@/components/TypeInspector';
import { LegendContent, legendTier, type LegendTier } from '@/components/Legend';
import { StatusBadge } from '@/components/StatusBadge';
import { TierIcon } from '@/components/TierIcon';
import { ViewProblems } from '@/components/ViewProblems';
import { activateElement, drill, select, setFocus, showType } from '@/lib/activate';
import { viewContext } from '@/lib/context';
import { TIER_LABEL, docOnSide, tierKey, viewsShowing } from '@/lib/derive';
import { atlasRoute, replaceRoute, type Route } from '@/lib/route';
import { useTheme } from '@/lib/theme';
import type { AnchorStatus, AtlasReply, Change, CheckReply, ClassDoc, FlowDoc, MapDoc, SequenceDoc, Target, ViewReply } from '@/lib/types';
import { diffClass, diffFlow, diffMap, diffSequence } from '@shared/model/viewDiff.js';
import { CHANGE_INFO } from '@/theme/change';
import { cn, relativeTime, shortDate } from '@/lib/utils';
import { dataKey, viewKey } from '@/state/atlasStore';
import { useApp } from '@/state/appContext';
import { CanvasView } from '@/renderers/canvas/CanvasView';
import { FlowView } from '@/renderers/flow/FlowView';
import { SketchView } from '@/renderers/sketch/SketchView';
import { focusFits } from '@/renderers/map/focus';
import { drawKeyOf, type RenderState } from '@/renderers/renderState';
import type { RendererProps, ViewMarks } from '@/renderers/types';

const MapView = lazy(() => import('@/renderers/map/MapView'));
const ClassView = lazy(() => import('@/renderers/class/ClassView'));
const SequenceView = lazy(() => import('@/renderers/sequence/SequenceView'));

function DockedLegend({ tier, transition }: { tier: LegendTier; transition: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="absolute bottom-3 left-3 z-10 max-w-[calc(100%-5rem)]">
      {open && (
        <div id="atlas-docked-legend" className="mb-2 max-h-[60vh] w-[21rem] max-w-full overflow-y-auto rounded-xl border bg-card p-4 shadow-lg animate-in fade-in-0 slide-in-from-bottom-2">
          <LegendContent tier={tier} transition={transition} />
        </div>
      )}
      <button type="button" aria-expanded={open} aria-controls="atlas-docked-legend" onClick={() => setOpen(!open)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-card px-2.5 text-xs font-medium text-muted-foreground shadow-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <Shapes className="size-3.5" />Legend<ChevronDown className={cn('size-3.5 transition-transform', !open && 'rotate-180')} />
      </button>
    </div>
  );
}

/** The size of the element `ref` names, once measured, and on every resize. A 0×0 measurement is a hidden frame
 *  (cc hides a keep-alive plugin with display:none), not a resize: it keeps the last size, or none before the first. */
function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = el;
      if (width === 0 && height === 0) return;
      setSize({ width, height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** What transition mode draws of a view: the reply of the chosen side, its marks, its change, or which side lacks it. */
interface Side { reply: ViewReply; marks: ViewMarks | null; change: Change | null; absent: 'added' | 'removed' | null }

/**
 * The side of `reply` (a transition-mode `get_view` reply) that `side` names. After: the reply, a map or flow as its
 * diff's union document with marks; before: the base reply (`transition.before`), plain. A view the transition adds has
 * no before; one it removes has no after (its reply is the base one).
 */
export function sideOf(reply: ViewReply, side: 'before' | undefined): Side {
  const t = reply.transition;
  if (!t) return { reply, marks: null, change: null, absent: null };
  if (side === 'before') {
    if (t.change === 'added') return { reply, marks: null, change: t.change, absent: 'added' };
    if (t.change === 'removed' || !t.before) return { reply, marks: null, change: t.change, absent: null };
    return { reply: { ...reply, ...t.before }, marks: null, change: t.change, absent: null };
  }
  if (t.change === 'removed') return { reply, marks: null, change: t.change, absent: 'removed' };
  const doc = reply.view;
  const before = t.before?.view ?? null;
  // Only an added view is diffed against nothing; any other without a readable before is drawn unmarked.
  if (!before && t.change !== 'added') return { reply, marks: null, change: t.change, absent: null };
  if (doc?.tier !== 'schema' || (doc.type !== 'map' && doc.type !== 'flow' && doc.type !== 'class' && doc.type !== 'sequence') || (before && (before.tier !== 'schema' || before.type !== doc.type))) {
    return { reply, marks: null, change: t.change, absent: null };
  }
  // Removed nodes and participants are drawn from their before documents.
  const have = new Set(reply.elements.map((e) => e.id));
  const elements = [...reply.elements, ...(t.before?.elements ?? []).filter((e) => !have.has(e.id))];
  if (doc.type === 'class') {
    const d = diffClass(before as ClassDoc | null, doc);
    // The items' owners index the after document; the merged one has removed members among them.
    const merged = d.doc.types as ClassDoc['types'];
    // Anchors and items alike: both name a member by its index in the after document.
    const remap = (a: AnchorStatus) => {
      if (a.owner.type === undefined || a.owner.member === undefined) return a;
      const was = doc.types.find((x) => x.id === a.owner.type)?.members?.[a.owner.member];
      const at = was ? merged.find((x) => x.id === a.owner.type)?.members?.indexOf(was) ?? -1 : -1;
      return at < 0 ? a : { ...a, owner: { ...a.owner, member: at } };
    };
    const items = reply.status.items?.map(remap);
    const status = { ...reply.status, anchors: reply.status.anchors.map(remap), ...(items ? { items } : {}) };
    return { reply: { ...reply, view: d.doc as ClassDoc, status }, marks: { elements: {}, types: d.types as Record<string, Change | null>, members: d.members as Record<string, (Change | null)[]>, relations: d.relations as (Change | null)[] }, change: t.change, absent: null };
  }
  if (doc.type === 'sequence') {
    const d = diffSequence(before as SequenceDoc | null, doc, t.elements);
    // Anchors and items alike name a message by its index in the after document; the merged one has removed messages among them.
    const mergedOf = new Map<number, number>();
    (d.afterIndex as (number | null)[]).forEach((j, i) => { if (j !== null) mergedOf.set(j, i); });
    const remap = (a: AnchorStatus) => (a.owner.message === undefined || !mergedOf.has(a.owner.message) ? a : { ...a, owner: { ...a.owner, message: mergedOf.get(a.owner.message)! } });
    const items = reply.status.items?.map(remap);
    const status = { ...reply.status, anchors: reply.status.anchors.map(remap), ...(items ? { items } : {}) };
    return { reply: { ...reply, view: d.doc as SequenceDoc, elements, status }, marks: { elements: {}, participants: d.participants as Record<string, Change | null>, messages: d.messages as (Change | null)[] }, change: t.change, absent: null };
  }
  if (doc.type === 'map') {
    const d = diffMap(before as MapDoc | null, doc, t.elements);
    // By edge object: the renderer passes back `doc.edges`' own items, and edges may share from|to|label.
    const byEdge = new Map<object, Change | null>(((d.doc.edges as MapDoc['edges']) ?? []).map((e, i) => [e, d.edges[i] as Change | null]));
    return { reply: { ...reply, view: d.doc as MapDoc, elements }, marks: { elements: d.nodes as Record<string, Change | null>, edge: (e) => byEdge.get(e) ?? null }, change: t.change, absent: null };
  }
  const d = diffFlow(before as FlowDoc | null, doc, t.elements);
  return { reply: { ...reply, view: d.doc as FlowDoc, elements }, marks: { elements: d.participants as Record<string, Change | null>, steps: d.steps as (Change | null)[], afterIndex: d.afterIndex }, change: t.change, absent: null };
}

export function ViewPage({ target, read, viewId }: { target: Target; read: AtlasReply; viewId: string }) {
  const { state, route, nav } = useApp();
  const load = state.views[viewKey(target, viewId, route.transition)];
  const reply = load?.data;
  if (!reply) {
    if (load?.status === 'error') {
      return load.error?.code === 'VIEW_UNKNOWN'
        ? <EmptyState icon={FileQuestion} title={`No view “${viewId}”`}>This atlas has no view with that id. It may have been deleted or renamed.</EmptyState>
        : <EmptyState icon={OctagonAlert} tone="destructive" title="This view could not be loaded">{load.error?.message}</EmptyState>;
    }
    return <div className="flex h-full items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 size-4 animate-spin" />Loading view…</div>;
  }
  const side = route.transition ? sideOf(reply, route.side) : null;
  if (side?.absent) return <AbsentSide absent={side.absent} route={route} go={nav.go} />;
  // A sequence view's class views, from the same picture and side as the view: so a type header never shows the base beside a transition body.
  const classView = (view: string) => ({ doc: docOnSide(state.views[viewKey(target, view, route.transition)]?.data, route.side), title: read.views.find((v) => v.id === view)?.title ?? view });
  return <LoadedView target={target} read={read} check={state.checks[dataKey(target, route.transition)]?.data} reply={side?.reply ?? reply} marks={side?.marks ?? undefined} change={route.side === 'before' ? null : side?.change ?? null} selected={route.el} focus={route.focus === true} render={route.render === true} nav={nav} classView={classView} />;
}

/** A view the chosen side lacks: a transition adds it (no before) or removes it (no after), with a link to the other side. */
function AbsentSide({ absent, route, go }: { absent: 'added' | 'removed'; route: Route; go: (r: Route) => void }) {
  const other: Route = { ...route, side: absent === 'added' ? undefined : 'before' };
  return (
    <EmptyState
      icon={absent === 'added' ? SquarePlus : SquareDashed}
      title={absent === 'added' ? 'Added in this transition' : 'Removed in this transition'}
      action={<button type="button" className="text-sm text-atlas-link hover:underline" onClick={() => go(other)}>{absent === 'added' ? 'Show it after the transition' : 'Show it before the transition'}</button>}
    >
      {absent === 'added' ? 'The atlas has no such view before this transition.' : 'The atlas has no such view after this transition.'}
    </EmptyState>
  );
}

/** `render`: render mode (`render=1`): the stage alone, filling the page, and renderers draw no chrome. */
function LoadedView({ target, read, check, reply, marks, change, selected, focus, render, nav, classView }: { target: Target; read: AtlasReply; check: CheckReply | undefined; reply: ViewReply; marks?: ViewMarks; change: Change | null; selected: string | undefined; focus: boolean; render: boolean; nav: ReturnType<typeof useApp>['nav']; classView: RendererProps['classView'] }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const stage = useSize(stageRef);
  const focusAvailable = !!stage && focusFits(stage);
  // A stage too small for focus (a deep link, or a window resized while focus is on) leaves focus: the route drops it in place.
  const focusRequested = focus;
  useEffect(() => { if (focusRequested && stage && !focusAvailable) replaceRoute({ ...nav.route(), focus: undefined }); }, [focusRequested, stage, focusAvailable, nav]);
  const ctx = useMemo(() => viewContext(reply), [reply]);
  const docs = useMemo(() => new Map(reply.elements.map((e) => [e.id, e])), [reply]);
  const titleOf = (view: string) => read.views.find((v) => v.id === view)?.title ?? view;
  const drillTitle = (ref: string) => {
    const d = ctx.elements[ref]?.drill;
    return d ? (d.project ? `${d.view} in ${d.project}` : titleOf(d.view)) : null;
  };
  const doc = reply.view;
  const summary = read.views.find((v) => v.id === reply.status.id);
  const tier = doc ? tierKey(doc as { tier: string; type?: string }) : tierKey(summary ?? { tier: null });

  // What the renderer last reported, for the view, source and theme it was reported for: a report for another is stale, so the stage reads pending.
  const theme = useTheme();
  const drawKey = useMemo(() => drawKeyOf(reply, theme), [reply, theme]);
  const [reported, setReported] = useState<{ key: string; state: RenderState }>({ key: '', state: 'pending' });
  const onRenderState = useCallback((state: RenderState) => setReported((p) => (p.key === drawKey && p.state === state ? p : { key: drawKey, state })), [drawKey]);
  const renderState: RenderState = !reply.view ? 'error' : reported.key === drawKey ? reported.state : 'pending';

  // The class views a sequence view's type participants name: loaded in the background, never blocking the drawing.
  const { store } = useApp();
  const transition = nav.route().transition;
  const classIds = doc?.tier === 'schema' && doc.type === 'sequence' ? [...new Set(((doc as SequenceDoc).participants ?? []).map((p) => p?.type?.view).filter((v): v is string => typeof v === 'string'))].join('\u0000') : '';
  useEffect(() => { for (const v of classIds ? classIds.split('\u0000') : []) store.preloadView(target, v, transition); }, [store, classIds, target, transition]);

  const props: RendererProps = { reply, onRenderState, ctx, docs, selected, focus: focus && focusAvailable, focusAvailable, onFocusChange: (on) => setFocus(on, nav), onActivate: (ref) => activateElement(ref, ctx, nav), drillTitle, chrome: !render, marks, onShowType: (view, type) => showType(view, type, nav), classView };

  let inspector: InspectorData | null = null;
  if (!render && selected && selected in ctx.elements) {
    const d = docs.get(selected);
    inspector = {
      ref: selected, doc: d, status: ctx.elements[selected].status,
      anchors: anchorRows(selected, d, reply.status.anchors),
      drill: ctx.elements[selected].drill, drillTitle: drillTitle(selected),
      shownIn: viewsShowing(check, selected).filter((id) => id !== reply.status.id).map((id) => ({ id, title: titleOf(id) })),
    };
  }

  const classType = !render && doc?.tier === 'schema' && doc.type === 'class' && selected ? (doc as ClassDoc).types.find((t) => t.id === selected) : undefined;

  const picture = (
    <div ref={stageRef} className={cn('atlas-view-stage relative', render ? 'h-full' : 'min-h-0 flex-1')} data-atlas-render={renderState} data-inspector-open={inspector || classType ? '' : undefined}>
      {!doc ? (
        <div className="h-full overflow-y-auto">
          <EmptyState icon={OctagonAlert} tone="destructive" title="This view can't be read">Its file does not parse or is over its size cap.</EmptyState>
          <ul className="mx-auto max-w-xl space-y-2 px-6 pb-10">
            {reply.status.problems.map((p, i) => <li key={i} className="rounded-lg border bg-card px-3 py-2 text-sm"><code className="mr-2 rounded bg-muted px-1 font-mono text-xs">{p.code}</code>{p.message}<div className="mt-0.5 font-mono text-[11px] text-muted-foreground">{p.file}</div></li>)}
          </ul>
        </div>
      ) : doc.tier === 'schema' && doc.type === 'map' ? (
        <Suspense fallback={<div className="atlas-stage flex h-full items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 size-4 animate-spin" />Loading map…</div>}>
          <MapView {...props} />
        </Suspense>
      ) : doc.tier === 'schema' && doc.type === 'class' ? (
        <Suspense fallback={<div className="atlas-stage flex h-full items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 size-4 animate-spin" />Loading classes…</div>}>
          <ClassView {...props} />
        </Suspense>
      ) : doc.tier === 'schema' && doc.type === 'sequence' ? (
        <Suspense fallback={<div className="atlas-stage flex h-full items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 size-4 animate-spin" />Loading sequence…</div>}>
          <SequenceView {...props} />
        </Suspense>
      ) : doc.tier === 'schema' && doc.type === 'flow' ? (
        <FlowView {...props} />
      ) : doc.tier === 'sketch' ? (
        <SketchView {...props} />
      ) : (
        <CanvasView {...props} target={target} transition={nav.route().transition} side={nav.route().side} />
      )}
      {!render && doc && doc.tier !== 'canvas' && <DockedLegend tier={legendTier(tier)} transition={!!marks} />}
      {classType && <TypeInspector data={{ type: classType, doc: doc as ClassDoc, items: reply.status.items ?? [], anchors: reply.status.anchors }} onClose={() => select(undefined, nav)} />}
      {inspector && (
        <Inspector
          data={inspector}
          onClose={() => select(undefined, nav)}
          onDrill={() => drill(inspector!.ref, ctx, nav)}
          onView={(id) => nav.go({ ...atlasRoute(nav.route()), view: id })}
        />
      )}
    </div>
  );
  if (render) return picture;

  const verified = reply.status.verifiedAt;
  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 border-b bg-background px-5 py-3">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h2 className="min-w-0 truncate text-base font-semibold">{doc?.title ?? summary?.title ?? reply.status.id}</h2>
          <span className="inline-flex items-center gap-1 rounded-md border bg-card px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground"><TierIcon tier={tier} className="size-3" />{TIER_LABEL[tier].one}{doc && 'style' in doc && doc.style === 'swimlane' ? ' · swimlane' : ''}</span>
          <StatusBadge status={reply.status.status} />
          {change && <span className="atlas-change-chip" data-change={change}>{CHANGE_INFO[change].view}</span>}
          <span className="flex-1" />
          <span className="text-xs text-muted-foreground" title={verified ? `${verified.at}${verified.commit ? ` at ${verified.commit}` : ''}${verified.worktree ? `, stamped in worktree ${verified.worktree}` : ''}${verified.dirty ? ', with uncommitted changes in a stamped file' : ''}${reply.status.commitReachable === false ? '. The stamped commit is not reachable from HEAD' : ''}` : undefined}>
            {verified ? <>{reply.status.rearranged ? 'Rearranged since verified' : 'Verified'} {shortDate(verified.at)} <span className="opacity-70">({relativeTime(verified.at)})</span>{verified.commit && <> · <code className={cn('font-mono', reply.status.commitReachable === false && 'opacity-60')}>{verified.commit.slice(0, 7)}</code></>}{verified.worktree && <> · in worktree <code className="font-mono">{verified.worktree}</code></>}{verified.commit && <>{verified.dirty && ' + uncommitted'}{reply.status.commitReachable === false && <span className="opacity-70"> (not on this branch)</span>}</>}</> : 'Never verified'}
          </span>
        </div>
        {doc?.description && <p className="mt-1 line-clamp-2 max-w-4xl text-sm text-muted-foreground">{doc.description}</p>}
      </div>
      {doc && <ViewProblems problems={reply.status.problems} />}
      {picture}
    </div>
  );
}
