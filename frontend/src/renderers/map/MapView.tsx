// Map views: React Flow over an ELK layout (layered, left to right, orthogonal edges). Nodes are the shared
// `.atlas-node` boxes; groups are boundary and layer containers. Not editable: the atlas is written by agents.
import { BaseEdge, EdgeLabelRenderer, Handle, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react';
import { Loader2, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { NodeBox } from '@/components/NodeBox';
import { StageControls } from '@/components/ZoomStage';
import type { MapDoc } from '@/lib/types';
import { cn, hashString, str } from '@/lib/utils';
import type { RendererProps } from '../types';
import { layout as runElk } from './elk';
import { edgeTextMeasurer } from './measure';
import { fromElk, mapNodes, roundedPath, toElkGraph, type LaidGroup, type MapLayout } from './toElkGraph';

const cache = new Map<string, MapLayout>();

type ElementData = { ref: string; props: RendererProps; drillTitle: string | null };
type GroupData = { group: LaidGroup };
type EdgeData = { points: [number, number][]; label: string | undefined; technology: string | undefined; box: MapLayout['edges'][number]['label']; active: boolean };

function ElementNode({ data }: NodeProps<Node<ElementData>>) {
  const { ref, props, drillTitle } = data;
  return (
    <>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <NodeBox ref_={ref} info={props.ctx.elements[ref]} doc={props.docs.get(ref)} fixed selected={props.selected === ref} drillTitle={drillTitle} onActivate={props.onActivate} />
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

function AtlasEdge({ id, data }: EdgeProps<Edge<EdgeData>>) {
  if (!data) return null;
  const { box } = data;
  return (
    <>
      <BaseEdge id={id} path={roundedPath(data.points)} markerEnd={`url(#atlas-map-arrow${data.active ? '-active' : ''})`} />
      {box && (
        <EdgeLabelRenderer>
          <div className={cn('atlas-edge nodrag nopan absolute', data.active && 'is-active')} title={[data.label, data.technology && `[${data.technology}]`].filter(Boolean).join(' ')} style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.width, minHeight: box.height, zIndex: 3 }}>
            {data.label && <span className="block truncate">{data.label}</span>}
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

/**
 * The viewport that shows the whole layout centred, never above 100%. The padding is FIT_PAD on a roomy stage and
 * shrinks with a small one, so the map keeps the space.
 */
export function fitted(layout: { width: number; height: number }, cw: number, ch: number) {
  const pad = Math.min(FIT_PAD, Math.max(8, Math.min(cw, ch) * 0.08));
  const zoom = Math.max(MIN_ZOOM, Math.min(1, (cw - pad * 2) / layout.width, (ch - pad * 2) / layout.height));
  return { zoom, x: (cw - layout.width * zoom) / 2, y: layout.height * zoom > ch - pad * 2 ? pad : (ch - layout.height * zoom) / 2 };
}
const fitIn = (layout: MapLayout, el: HTMLElement) => fitted(layout, el.clientWidth, el.clientHeight);

/** Fits on first show and on every resize until the user pans or zooms; the controls zoom or re-fit. */
function Controls({ layout, box }: { layout: MapLayout; box: React.RefObject<HTMLDivElement | null> }) {
  const rf = useReactFlow();
  const touched = useRef(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => { if (!touched.current) void rf.setViewport(fitIn(layout, el)); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    const touch = () => { touched.current = true; };
    el.addEventListener('wheel', touch, { passive: true });
    el.addEventListener('pointerdown', touch);
    return () => { ro.disconnect(); el.removeEventListener('wheel', touch); el.removeEventListener('pointerdown', touch); };
  }, [layout, rf, box]);
  return (
    <StageControls
      onZoomIn={() => { touched.current = true; void rf.zoomIn({ duration: 150 }); }}
      onZoomOut={() => { touched.current = true; void rf.zoomOut({ duration: 150 }); }}
      onFit={() => { touched.current = false; if (box.current) void rf.setViewport(fitIn(layout, box.current), { duration: 200 }); }}
    />
  );
}

function useLayout(doc: MapDoc, kindOf: (ref: string) => string | undefined) {
  const key = `${doc.id}:${hashString(JSON.stringify(doc))}:${hashString(mapNodes(doc).map((n) => kindOf(n) ?? '').join(','))}`;
  const [state, setState] = useState<{ key: string; layout?: MapLayout; error?: string }>(() => ({ key, layout: cache.get(key) }));
  useEffect(() => {
    if (cache.has(key)) { setState({ key, layout: cache.get(key) }); return; }
    let live = true;
    setState({ key });
    // Labels are measured in the fonts the map renders with, so wait for them (cc's Geist) first.
    (async () => {
      await document.fonts?.ready;
      return runElk(toElkGraph(doc, kindOf, edgeTextMeasurer().measure));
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
  if (!mapNodes(doc).length) return <EmptyState icon={TriangleAlert} title="This map shows no elements">{props.reply.status.problems.length ? 'Its problems are listed above.' : 'Its nodes list is empty.'}</EmptyState>;
  return <MapCanvas {...props} />;
}

function MapCanvas(props: RendererProps) {
  const doc = props.reply.view as MapDoc;
  const kindOf = (ref: string) => props.docs.get(ref)?.kind;
  const { layout, error } = useLayout(doc, kindOf);
  const [hovered, setHovered] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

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
      return { id: e.id, source: from, target: to, type: 'atlas', className: active ? 'is-active' : undefined, zIndex: active ? 15 : 10, data: { points: e.points, label: str(label) || undefined, technology: str(technology) || undefined, box: e.label, active }, selectable: false, focusable: false };
    });
  }, [layout, hovered, props.selected]);

  if (error) return <EmptyState icon={TriangleAlert} title="This map could not be laid out">{error}</EmptyState>;
  if (!layout) return <div className="atlas-stage flex h-full items-center justify-center text-sm text-muted-foreground"><Loader2 className="mr-2 size-4 animate-spin" />Laying out…</div>;

  return (
    <ReactFlowProvider>
      <div ref={box} className="atlas-map atlas-stage h-full w-full" role="region" aria-label={`${doc.title}: map`}>
        <svg width="0" height="0" className="absolute" aria-hidden>
          <defs>
            <marker id="atlas-map-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0.5 L10 5 L0 9.5 Z" style={{ fill: 'var(--atlas-edge)' }} /></marker>
            <marker id="atlas-map-arrow-active" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0.5 L10 5 L0 9.5 Z" style={{ fill: 'var(--primary)' }} /></marker>
          </defs>
        </svg>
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
          onNodeMouseEnter={(_, n) => n.type === 'element' && setHovered(n.id)}
          onNodeMouseLeave={() => setHovered(null)}
          zoomOnDoubleClick={false}
        >
          <Controls layout={layout} box={box} />
        </ReactFlow>
      </div>
    </ReactFlowProvider>
  );
}
