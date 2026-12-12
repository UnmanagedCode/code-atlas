// Class views: React Flow over an ELK layout (layered, top-down: supertypes above subtypes, orthogonal routes). A type is a box
// of its kind, name and member rows; relations end in UML marks. Not editable: the atlas is written by agents.
import { runsPast } from '@/components/ZoomStage';
import { Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, useViewport, type Edge, type Node, type NodeProps } from '@xyflow/react';
import { Loader2, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ApproximateMark } from '@/components/ApproximateMark';
import { ChangeTag } from '@/components/ChangeChip';
import { EmptyState } from '@/components/EmptyState';
import { StatusBadge, StatusDot } from '@/components/StatusBadge';
import { openLink } from '@/lib/activate';
import { loadFonts } from '@/lib/measureText';
import type { Change, ClassDoc, Status } from '@/lib/types';
import { cn, hashString, str } from '@/lib/utils';
import { STATUS_ORDER } from '@shared/anchors/drift.js';
import { AtlasEdge, Controls, MIN_ZOOM, type EdgeData } from '../map/MapView';
import { layout as runElk } from '../map/elk';
import { useReportRender } from '../renderState';
import type { RendererProps } from '../types';
import { itemStatuses } from './itemStatuses';
import { classTextMeasurer } from './measure';
import { RELATION_INFO, markerId, relationMarkers, type RelationEnd } from './relations';
import { CLASS_MIN_FIT_ZOOM, VISIBILITY_GLYPH, classTypes, fromClassElk, toClassElkGraph, typeRows, type ClassLayout, type LaidType, type Row } from './toClassElkGraph';

const cache = new Map<string, ClassLayout>();

/** What an item's status looks like on a row: stale ones are marked, `ok` and the quiet ones are not. */
const LOUD = new Set<Status>(['missing', 'ambiguous', 'differs', 'changed', 'unreachable']);
const worst = (ss: (Status | undefined)[]): Status | undefined => (STATUS_ORDER as readonly Status[]).find((s) => ss.includes(s));

type Statuses = ReturnType<typeof itemStatuses>;

type TypeData = { laid: LaidType; props: RendererProps; statuses: Statuses };

function RowView({ row, typeId, data }: { row: Row; typeId: string; data: TypeData }) {
  const { props, statuses } = data;
  if (row.kind === 'more') {
    const st = worst(row.hidden.map((r) => statuses.members.get(`${typeId}#${r.index}`)?.status));
    const change = worst2(row.hidden.map((r) => props.marks?.members?.[typeId]?.[r.index] ?? null));
    return (
      <div className="atlas-type-row atlas-type-more" data-atlas-status={st && LOUD.has(st) ? st : undefined} data-change={change ?? undefined} title={row.hidden.map((r) => r.text).join('\n')}>
        {change && <ChangeTag change={change} />}
        <span className="atlas-type-text">+{row.hidden.length} more</span>
        {st && LOUD.has(st) && <StatusDot status={st} />}
      </div>
    );
  }
  const { member, index, text } = row;
  const a = statuses.members.get(`${typeId}#${index}`);
  const change = props.marks?.members?.[typeId]?.[index] ?? null;
  const link = a?.editorLink;
  return (
    <div
      className={cn('atlas-type-row', 'is-link')}
      data-atlas-status={a?.status}
      data-change={change ?? undefined}
      data-member-kind={member.kind}
      title={[a?.reason ? `${a.status}: ${a.reason}` : null, text].filter(Boolean).join('\n')}
      onClick={(e) => { e.stopPropagation(); if (link) openLink(link); props.onActivate(typeId); }}
    >
      {change && <ChangeTag change={change} />}
      <span className="atlas-type-vis" title={member.visibility} role={member.visibility ? 'img' : undefined} aria-label={member.visibility}>{VISIBILITY_GLYPH[member.visibility ?? ''] ?? ''}</span>
      <span className="atlas-type-text">{text}</span>
      {a?.approximate && <ApproximateMark />}
      {a && LOUD.has(a.status) && <StatusDot status={a.status} />}
    </div>
  );
}
const worst2 = (cs: (Change | null)[]): Change | null => (['removed', 'changed', 'added'] as const).find((c) => cs.includes(c)) ?? null;

function TypeNode({ data }: NodeProps<Node<TypeData>>) {
  const { laid, props, statuses } = data;
  const t = laid.type;
  const rows = typeRows(t);
  const a = statuses.types.get(t.id);
  const change = props.marks?.types?.[t.id] ?? null;
  const own = a && LOUD.has(a.status) ? a.status : undefined;
  return (
    <div
      className={cn('atlas-type', props.selected === t.id && 'is-selected')}
      data-atlas-type={t.id}
      data-atlas-status={own ?? a?.status}
      data-change={change ?? undefined}
      data-kind={t.kind}
      role="button"
      tabIndex={0}
      aria-label={`${str(t.kind)} ${str(t.name)}`}
      style={{ width: laid.width, height: laid.height }}
      onClick={() => { if (a?.editorLink) openLink(a.editorLink); props.onActivate(t.id); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); props.onActivate(t.id); } }}
    >
      <Handle type="target" position={Position.Top} isConnectable={false} />
      {own && <StatusBadge status={own} />}
      {change && <ChangeTag change={change} />}
      <div className="atlas-type-head">
        <span className="atlas-type-kind">«{str(t.kind)}»{a?.approximate && <> <ApproximateMark /></>}</span>
        <span className="atlas-type-name" title={str(t.name)}>{str(t.name)}</span>
      </div>
      {rows.fields.length > 0 && <div className="atlas-type-compartment">{rows.fields.map((r, i) => <RowView key={i} row={r} typeId={t.id} data={data} />)}</div>}
      {rows.methods.length > 0 && <div className="atlas-type-compartment">{rows.methods.map((r, i) => <RowView key={i} row={r} typeId={t.id} data={data} />)}</div>}
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </div>
  );
}

const nodeTypes = { classType: TypeNode };
const edgeTypes = { atlas: AtlasEdge };

const ENDS: RelationEnd[] = ['triangle', 'diamond', 'diamond-hollow', 'open'];

/** The marker shapes: a hollow triangle, a filled and a hollow diamond, an open arrowhead; each in the edge colour and, in a transition, in each change's. */
function Markers({ marked }: { marked: boolean }) {
  const variants: (Change | null)[] = marked ? [null, 'added', 'changed', 'removed'] : [null];
  return (
    <svg width="0" height="0" className="absolute" aria-hidden>
      <defs>
        {variants.flatMap((c) => ENDS.map((end) => {
          const color = c ? `var(--atlas-change-${c})` : 'var(--atlas-edge)';
          const common = { id: markerId(end, c), orient: 'auto-start-reverse', markerUnits: 'userSpaceOnUse' } as const;
          if (end === 'triangle') return <marker key={common.id} {...common} viewBox="0 0 14 14" refX="13" refY="7" markerWidth="14" markerHeight="14"><path d="M1 1.5 L13 7 L1 12.5 Z" style={{ fill: 'var(--card)', stroke: color }} strokeWidth="1.5" strokeLinejoin="round" /></marker>;
          if (end === 'open') return <marker key={common.id} {...common} viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12"><path d="M1 1.5 L11 6 L1 10.5" fill="none" style={{ stroke: color }} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></marker>;
          // A diamond sits at the `from` end (a start marker, drawn reversed): its far tip (refX) on the line's start, so its body runs along the line, not into the type box.
          return <marker key={common.id} {...common} viewBox="0 0 18 12" refX="17" refY="6" markerWidth="18" markerHeight="12"><path d="M1 6 L9 1.5 L17 6 L9 10.5 Z" style={{ fill: end === 'diamond' ? color : 'var(--card)', stroke: color }} strokeWidth="1.5" strokeLinejoin="round" /></marker>;
        }))}
      </defs>
    </svg>
  );
}

function useClassLayout(doc: ClassDoc) {
  const key = `${doc.id}:${hashString(JSON.stringify([doc.types, doc.relations]))}`;
  const [state, setState] = useState<{ key: string; layout?: ClassLayout; error?: string }>(() => ({ key, layout: cache.get(key) }));
  useEffect(() => {
    if (cache.has(key)) { setState({ key, layout: cache.get(key) }); return; }
    let live = true;
    setState({ key });
    (async () => {
      const { measure, fonts } = classTextMeasurer();
      await loadFonts(fonts);
      return runElk(toClassElkGraph(doc, measure));
    })().then(
      (out) => { const l = fromClassElk(out, doc); cache.set(key, l); if (live) setState({ key, layout: l }); },
      (e: unknown) => { if (live) setState({ key, error: String((e as Error)?.message ?? e) }); },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state.key === key ? state : { key };
}

export default function ClassView(props: RendererProps) {
  const doc = props.reply.view as ClassDoc;
  if (!classTypes(doc).length) return <NoTypes {...props} />;
  return <ClassCanvas {...props} />;
}

function NoTypes(props: RendererProps) {
  useReportRender(props.onRenderState, props.reply.status.problems.length ? 'error' : 'ready');
  return <EmptyState icon={TriangleAlert} title="This class view shows no types">{props.reply.status.problems.length ? 'Its problems are listed above.' : 'Its types list is empty.'}</EmptyState>;
}

/** The overview's size: the SVG xyflow draws and maps pan against, and so the panel's (the stylesheet sets none). */
export const OVERVIEW = { width: 168, height: 104 };

/** The overview shown only while the picture runs past the stage: it says there is more, and pans to it. */
function CropMap({ layout, box }: { layout: ClassLayout; box: React.RefObject<HTMLDivElement | null> }) {
  const { x, y, zoom } = useViewport();
  const w = box.current?.clientWidth;
  const h = box.current?.clientHeight;
  if (!w || !h || !runsPast(x, y, zoom, layout.width, layout.height, w, h)) return null;
  return <MiniMap className="atlas-class-minimap" width={OVERVIEW.width} height={OVERVIEW.height} ariaLabel="Overview: the view runs past the edge, drag to pan" pannable zoomable nodeColor="var(--muted-foreground)" nodeStrokeColor="transparent" nodeBorderRadius={2} maskColor="color-mix(in oklab, var(--background) 70%, transparent)" maskStrokeColor="var(--primary)" maskStrokeWidth={2} />;
}

function ClassCanvas(props: RendererProps) {
  const doc = props.reply.view as ClassDoc;
  const { layout, error } = useClassLayout(doc);
  const [hovered, setHovered] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useReportRender(props.onRenderState, error ? 'error' : layout ? 'ready' : 'pending');
  const statuses = useMemo(() => itemStatuses(props.reply.status.items, props.reply.status.anchors), [props.reply.status.items, props.reply.status.anchors]);

  const nodes = useMemo<Node[]>(() => (layout?.types ?? []).map((t): Node<TypeData> => ({ id: t.id, type: 'classType', position: { x: t.x, y: t.y }, width: t.width, height: t.height, data: { laid: t, props, statuses }, zIndex: 20, selectable: false, draggable: false, focusable: false })), [layout, props, statuses]);

  const edges = useMemo<Edge[]>(() => {
    if (!layout) return [];
    const focus = new Set([hovered, props.selected].filter(Boolean));
    return layout.relations.map((r): Edge<EdgeData> => {
      const { from, to, kind, label } = r.relation;
      const info = RELATION_INFO[kind];
      const active = focus.has(from) || focus.has(to);
      const change = props.marks?.relations?.[r.index] ?? null;
      const a = statuses.relations.get(r.index);
      return {
        id: r.id, source: from, target: to, type: 'atlas', className: active ? 'is-active' : undefined, zIndex: active ? 15 : 10, selectable: false, focusable: false,
        data: { change, points: r.points, label: str(label) || undefined, technology: undefined, box: r.label, active, labelsAlways: false, lines: r.label?.lines ?? [], ...relationMarkers(kind, change), dashed: info.dashed, href: a?.editorLink ?? null },
      };
    });
  }, [layout, hovered, props.selected, props.marks, statuses]);

  if (error) return <EmptyState icon={TriangleAlert} title="This class view could not be laid out">{error}</EmptyState>;
  if (!layout) return <div className="atlas-stage flex h-full items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 size-4 animate-spin" />Laying out…</div>;

  return (
    <ReactFlowProvider>
      <div ref={box} className="atlas-class atlas-stage h-full w-full" role="region" aria-label={`${doc.title}: class view`} data-atlas-picture={`${Math.ceil(layout.width)}x${Math.ceil(layout.height)}`}>
        <Markers marked={!!props.marks} />
        <ReactFlow
          key={doc.id}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          minZoom={MIN_ZOOM}
          maxZoom={2.5}
          proOptions={{ hideAttribution: true }}
          onNodeMouseEnter={(_, n) => setHovered(n.id)}
          onNodeMouseLeave={() => setHovered(null)}
          onEdgeClick={(_, e) => { const href = (e.data as EdgeData | undefined)?.href; if (href) openLink(href); }}
          zoomOnDoubleClick={false}
        >
          <Controls layout={layout} box={box} clearOverlays={false} focus={undefined} chrome={props.chrome} minFitZoom={props.chrome ? CLASS_MIN_FIT_ZOOM : undefined} />
          {props.chrome && <CropMap layout={layout} box={box} />}
        </ReactFlow>
      </div>
    </ReactFlowProvider>
  );
}
