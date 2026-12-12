// Map views: React Flow over an ELK layout (layered, left to right, orthogonal edges). Nodes are the shared
// `.atlas-node` boxes; groups are boundary and layer containers. Not editable: the atlas is written by agents.
import { BaseEdge, EdgeLabelRenderer, Handle, Position, ReactFlow, ReactFlowProvider, useReactFlow, useViewportStore, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react';
import { Loader2, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { NodeBox } from '@/components/NodeBox';
import { StageControls, runsPast, type FocusControl } from '@/components/ZoomStage';
import type { Change, MapDoc } from '@/lib/types';
import { cn, hashString, str } from '@/lib/utils';
import { useReportRender } from '../renderState';
import type { RendererProps } from '../types';
import { layout as runElk } from './elk';
import { focusDoc } from './focus';
import { loadFonts } from '@/lib/measureText';
import { edgeTextMeasurer } from './measure';
import { FOCUS_LABEL_WRAP, FOCUS_LAYOUT_OPTIONS, LABEL_WRAP, LAYOUT_OPTIONS, fromElk, mapNodes, roundedPath, toElkGraph, type LabelWrap, type LaidGroup, type MapLayout } from './toElkGraph';

const cache = new Map<string, MapLayout>();

type ElementData = { ref: string; props: RendererProps; drillTitle: string | null };
type GroupData = { group: LaidGroup };
export type EdgeData = { /** Marker ids that override the map's arrow (the class view's UML ends). */ markerEnd?: string; markerStart?: string; dashed?: boolean; /** Opens when the edge is clicked. */ href?: string | null; change: Change | null; points: [number, number][]; label: string | undefined; technology: string | undefined; box: { x: number; y: number; width: number; height: number; lines: string[] } | null; active: boolean; /** Labels always shown (a focused neighbourhood is small). */ labelsAlways: boolean; /** The label's measured lines, drawn one per row. */ lines: string[] };

function ElementNode({ data }: NodeProps<Node<ElementData>>) {
  const { ref, props, drillTitle } = data;
  return (
    <>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <NodeBox ref_={ref} info={props.ctx.elements[ref]} doc={props.docs.get(ref)} fixed selected={props.selected === ref} drillTitle={drillTitle} onActivate={props.onActivate} change={props.marks?.elements[ref]} />
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </>
  );
}

function GroupNode({ data }: NodeProps<Node<GroupData>>) {
  const g = data.group.group;
  return (
    <div className="atlas-group" data-kind={g.kind} role="group" aria-label={`${str(g.kind)} ${str(g.label) || g.id}`}>
      <span className="atlas-group-label" title={str(g.label) || g.id}>{str(g.label) || g.id}</span>
    </div>
  );
}

/**
 * Below this zoom a label's 12px text is about 7px and the labels of a big map pile up unreadably, so an edge shows its
 * label only while one of its nodes is hovered or selected.
 */
export const EDGE_LABEL_MIN_ZOOM = 0.55;
export const edgeLabelShown = (zoom: number, active: boolean) => active || zoom >= EDGE_LABEL_MIN_ZOOM;

export function AtlasEdge({ id, data }: EdgeProps<Edge<EdgeData>>) {
  // A boolean selector: the edge re-renders when the threshold is crossed, not on every zoom step.
  const shown = useViewportStore((s) => edgeLabelShown(s.transform[2], data?.active ?? false));
  if (!data) return null;
  const box = shown || data.labelsAlways ? data.box : null;
  return (
    <>
      <BaseEdge id={id} path={roundedPath(data.points)} markerEnd={data.markerStart ? data.markerEnd : data.markerEnd ?? `url(#atlas-map-arrow${data.active ? '-active' : data.change ? `-${data.change}` : ''})`} markerStart={data.markerStart} style={data.dashed ? { strokeDasharray: '6 4' } : undefined} interactionWidth={data.href ? 14 : 0} {...{ 'data-change': data.change ?? undefined }} />
      {box && (
        <EdgeLabelRenderer>
          <div data-change={data.change ?? undefined} className={cn('atlas-edge nodrag nopan absolute', data.active && 'is-active')} title={[data.label, data.technology && `[${data.technology}]`].filter(Boolean).join(' ')} style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.width, minHeight: box.height, zIndex: 3 }}>
            {data.lines.map((l, i) => <span key={i} className="block truncate">{l}</span>)}
            {data.technology && <span className="atlas-edge-tech truncate">[{data.technology}]</span>}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

// Not React Flow's own `group` type, which brings its own border and fill.
const nodeTypes = { element: ElementNode, atlasGroup: GroupNode };
const edgeTypes = { atlas: AtlasEdge };

const FIT_PAD = 48;
/** Low enough that a tall map still fits a short stage whole (a 1280×300 window); the zoom controls share it. */
export const MIN_ZOOM = 0.05;

/** A panel (or banner) covering more of the stage than this leaves too little to fit into, so the fit ignores it (a phone, where the Inspector spans the stage). */
const MIN_UNCOVERED = 0.4;

/**
 * The viewport that shows the whole layout centred in the stage minus `cover` px of its right side (a panel over it)
 * and `top` px of its top (a banner over it), never above 100%. The padding is FIT_PAD on a roomy stage and shrinks
 * with a small one, so the map keeps the space.
 */
export function fitted(layout: { width: number; height: number }, cw: number, ch: number, cover = 0, top = 0, minZoom = MIN_ZOOM) {
  const room = cw - cover >= cw * MIN_UNCOVERED ? cw - cover : cw;
  const inset = ch - top >= ch * MIN_UNCOVERED ? top : 0;
  const rh = ch - inset;
  const pad = Math.min(FIT_PAD, Math.max(8, Math.min(room, rh) * 0.08));
  const zoom = Math.max(minZoom, Math.min(1, (room - pad * 2) / layout.width, (rh - pad * 2) / layout.height));
  return { zoom, x: layout.width * zoom > room - pad * 2 ? pad : (room - layout.width * zoom) / 2, y: inset + (layout.height * zoom > rh - pad * 2 ? pad : (rh - layout.height * zoom) / 2) };
}
/** Gap (px) kept between the focus banner and the map under it. */
const BANNER_GAP = 8;
/** Fits `layout` to the stage; a focused map stays clear of the Inspector (over the stage's right side) and of the banner (over its top). */
const fitIn = (layout: { width: number; height: number }, el: HTMLElement, clearOverlays: boolean, minZoom?: number) => {
  const inspector = clearOverlays ? el.closest('.atlas-view-stage')?.querySelector<HTMLElement>('.atlas-inspector') : null;
  const banner = clearOverlays ? el.querySelector<HTMLElement>('.atlas-focus-banner') : null;
  return fitted(layout, el.clientWidth, el.clientHeight, inspector?.offsetWidth ?? 0, banner ? banner.offsetTop + banner.offsetHeight + BANNER_GAP : 0, minZoom);
};

/** Fits on first show and on every resize until the user pans or zooms; the controls (drawn only with `chrome`) zoom or re-fit. */
export function Controls({ layout, box, clearOverlays, focus, chrome, minFitZoom }: { layout: { width: number; height: number }; box: React.RefObject<HTMLDivElement | null>; clearOverlays: boolean; focus: FocusControl | undefined; chrome: boolean; /** The lowest zoom the fit goes to (default `MIN_ZOOM`): a picture that cannot fit above it is cropped and pans. */ minFitZoom?: number }) {
  const rf = useReactFlow();
  const touched = useRef(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      if (touched.current) return;
      const v = fitIn(layout, el, clearOverlays, minFitZoom);
      // For render_view, beside `data-atlas-picture`: the zoom this fit drew at, and whether it could not show the whole map (MIN_ZOOM).
      el.dataset.atlasZoom = String(v.zoom);
      el.toggleAttribute('data-atlas-cropped', runsPast(v.x, v.y, v.zoom, layout.width, layout.height, el.clientWidth, el.clientHeight));
      void rf.setViewport(v);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    const touch = () => { touched.current = true; };
    el.addEventListener('wheel', touch, { passive: true });
    el.addEventListener('pointerdown', touch);
    return () => { ro.disconnect(); el.removeEventListener('wheel', touch); el.removeEventListener('pointerdown', touch); };
  }, [layout, rf, box, clearOverlays, minFitZoom]);
  if (!chrome) return null;
  return (
    <StageControls
      focus={focus}
      onZoomIn={() => { touched.current = true; void rf.zoomIn({ duration: 150 }); }}
      onZoomOut={() => { touched.current = true; void rf.zoomOut({ duration: 150 }); }}
      onFit={() => { touched.current = false; if (box.current) void rf.setViewport(fitIn(layout, box.current, clearOverlays, minFitZoom), { duration: 200 }); }}
    />
  );
}

/** `variant` names how `doc` is laid out (the whole map, or the neighbourhood of one element), so the two never share a cached layout. */
function useLayout(doc: MapDoc, kindOf: (ref: string) => string | undefined, variant: string, options: Record<string, string>, wrap: LabelWrap) {
  const key = `${doc.id}:${variant}:${hashString(JSON.stringify(doc))}:${hashString(mapNodes(doc).map((n) => kindOf(n) ?? '').join(','))}`;
  const [state, setState] = useState<{ key: string; layout?: MapLayout; error?: string }>(() => ({ key, layout: cache.get(key) }));
  useEffect(() => {
    if (cache.has(key)) { setState({ key, layout: cache.get(key) }); return; }
    let live = true;
    setState({ key });
    // Labels are measured in the fonts the map renders with (cc's Geist), so load them first.
    (async () => {
      const { measure, fonts } = edgeTextMeasurer();
      await loadFonts(fonts);
      return runElk(toElkGraph(doc, kindOf, measure, options, wrap));
    })().then(
      (out) => { const l = fromElk(out, doc); cache.set(key, l); if (live) setState({ key, layout: l }); },
      (e: unknown) => { if (live) setState({ key, error: String((e as Error)?.message ?? e) }); },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state.key === key ? state : { key };
}

export default function MapView(props: RendererProps) {
  const doc = props.reply.view as MapDoc;
  // A view whose `nodes` is missing or unusable (it has schema problems) has nothing to lay out.
  if (!mapNodes(doc).length) return <NoNodes {...props} />;
  return <MapCanvas {...props} />;
}

function NoNodes(props: RendererProps) {
  // A valid map with no nodes is drawn as intended (its empty-state message); only one with schema problems is a failure.
  useReportRender(props.onRenderState, props.reply.status.problems.length ? 'error' : 'ready');
  return <EmptyState icon={TriangleAlert} title="This map shows no elements">{props.reply.status.problems.length ? 'Its problems are listed above.' : 'Its nodes list is empty.'}</EmptyState>;
}

function MapCanvas(props: RendererProps) {
  const whole = props.reply.view as MapDoc;
  // Focus applies to a selected element of this map; otherwise the whole map shows.
  const focusRef = props.focus && props.selected && mapNodes(whole).includes(props.selected) ? props.selected : null;
  const doc = useMemo(() => (focusRef ? focusDoc(whole, focusRef) : whole), [whole, focusRef]);
  const kindOf = (ref: string) => props.docs.get(ref)?.kind;
  const { layout, error } = useLayout(doc, kindOf, focusRef ? `focus:${focusRef}` : 'whole', focusRef ? FOCUS_LAYOUT_OPTIONS : LAYOUT_OPTIONS, focusRef ? FOCUS_LABEL_WRAP : LABEL_WRAP);
  const [hovered, setHovered] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // Ready once the fonts are loaded, the ELK layout has rendered and the fit (Controls' effect, a child's, so earlier) has set the viewport.
  useReportRender(props.onRenderState, error ? 'error' : layout ? 'ready' : 'pending');

  const nodes = useMemo<Node[]>(() => {
    if (!layout) return [];
    return [
      ...layout.groups.map((g): Node<GroupData> => ({ id: g.id, type: 'atlasGroup', position: { x: g.x, y: g.y }, width: g.width, height: g.height, style: { width: g.width, height: g.height }, data: { group: g }, zIndex: g.depth, selectable: false, draggable: false, focusable: false })),
      ...layout.nodes.map((n): Node<ElementData> => {
        return { id: n.id, type: 'element', position: { x: n.x, y: n.y }, width: n.width, height: n.height, data: { ref: n.id, props, drillTitle: props.drillTitle(n.id) }, zIndex: 20, selectable: false, draggable: false, focusable: false };
      }),
    ];
  }, [layout, props]);

  const edges = useMemo<Edge[]>(() => {
    if (!layout) return [];
    const focus = new Set([hovered, props.selected].filter(Boolean));
    return layout.edges.map((e): Edge<EdgeData> => {
      const { from, to, label, technology } = e.edge;
      const active = focus.has(from) || focus.has(to);
      const change = props.marks?.edge?.(e.edge) ?? null;
      return { id: e.id, source: from, target: to, type: 'atlas', className: active ? 'is-active' : undefined, zIndex: active ? 15 : 10, data: { change, points: e.points, label: str(label) || undefined, technology: str(technology) || undefined, box: e.label, active, labelsAlways: focusRef !== null, lines: e.label?.lines ?? [] }, selectable: false, focusable: false };
    });
  }, [layout, hovered, props.selected, focusRef, props.marks]);

  if (error) return <EmptyState icon={TriangleAlert} title="This map could not be laid out">{error}</EmptyState>;
  if (!layout) return <div className="atlas-stage flex h-full items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 size-4 animate-spin" />Laying out…</div>;

  return (
    <ReactFlowProvider>
      <div ref={box} className="atlas-map atlas-stage h-full w-full" role="region" aria-label={`${whole.title}: map`} data-atlas-picture={`${Math.ceil(layout.width)}x${Math.ceil(layout.height)}`}>
        <svg width="0" height="0" className="absolute" aria-hidden>
          <defs>
            <marker id="atlas-map-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0.5 L10 5 L0 9.5 Z" style={{ fill: 'var(--atlas-edge)' }} /></marker>
            <marker id="atlas-map-arrow-active" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0.5 L10 5 L0 9.5 Z" style={{ fill: 'var(--primary)' }} /></marker>
            {props.marks && (['added', 'changed', 'removed'] as const).map((c) => (
              <marker key={c} id={`atlas-map-arrow-${c}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0.5 L10 5 L0 9.5 Z" style={{ fill: `var(--atlas-change-${c})` }} /></marker>
            ))}
          </defs>
        </svg>
        {focusRef && (
          <div className="atlas-focus-banner" role="status">
            <span className="min-w-0 truncate">Neighbours of <strong>{props.docs.get(focusRef)?.name ?? focusRef}</strong></span>
            <button type="button" onClick={() => props.onFocusChange(false)}>Show whole map</button>
          </div>
        )}
        <ReactFlow
          key={`${doc.id}:${focusRef ?? ''}`}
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
          onNodeMouseEnter={(_, n) => n.type === 'element' && setHovered(n.id)}
          onNodeMouseLeave={() => setHovered(null)}
          zoomOnDoubleClick={false}
        >
          <Controls layout={layout} box={box} clearOverlays={focusRef !== null} focus={props.focusAvailable ? { active: focusRef !== null, enabled: !!props.selected && mapNodes(whole).includes(props.selected), onToggle: () => props.onFocusChange(focusRef === null) } : undefined} chrome={props.chrome} />
        </ReactFlow>
      </div>
    </ReactFlowProvider>
  );
}
