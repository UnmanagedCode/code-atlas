// A map view as an ELK graph, and ELK's answer as absolute boxes and polylines. Pure; the layout itself runs in a worker.
import type { ElkExtendedEdge, ElkLabel, ElkNode } from 'elkjs/lib/elk-api.js';
import { str } from '@/lib/utils';
import { wrapLabel } from './labelWrap';
import type { Edge, Group, MapDoc } from '@/lib/types';

export const NODE_W = 224;
export const NODE_H = 60;
export const STORE_H = 80;
export const GROUP_PREFIX = 'group:';

/**
 * Fixed, so the same view always lays out the same. Top-down: architecture maps are deep chains, which a wide screen
 * fits better stacked. The crossing-reduction and `mergeEdges` settings are the set that left the fewest crossings on
 * a 26-node, 36-edge map (see docs/architecture.md → Map layout).
 */
export const LAYOUT_OPTIONS: Record<string, string> = {
  'elk.algorithm': 'layered',
  'elk.direction': 'DOWN',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.randomSeed': '1',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.spacing.nodeNode': '48',
  'elk.layered.spacing.nodeNodeBetweenLayers': '36',
  'elk.layered.spacing.edgeNodeBetweenLayers': '16',
  'elk.spacing.componentComponent': '64',
  'elk.spacing.edgeLabel': '4',
  'elk.edgeLabels.placement': 'CENTER',
  'elk.layered.considerModelOrder.strategy': 'NONE',
  'elk.layered.thoroughness': '50',
  'elk.layered.crossingMinimization.greedySwitch.type': 'TWO_SIDED',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.layered.mergeEdges': 'true',
};
/** A node and its neighbours are shallow and wide (nodes are 224×60): stacked down the page they fit a stage far better than spread across one row. */
export const FOCUS_LAYOUT_OPTIONS: Record<string, string> = { ...LAYOUT_OPTIONS, 'elk.direction': 'RIGHT' };
export const GROUP_PADDING = '[top=36,left=20,bottom=20,right=20]';

/** The width in px of an edge label's text: `line` is the label line or the technology line (`[tech]`). */
export type TextWidth = (text: string, line: 'label' | 'tech') => number;

/** A safe guess when nothing can be measured (tests, no DOM): wider than any UI font's average 12px glyph. */
export const estimateWidth: TextWidth = (text) => text.length * 7.6;

export const LABEL_MAX_W = 220;
/** The pill's horizontal padding and border (`.atlas-edge`), plus slack for sub-pixel rounding. */
export const LABEL_CHROME_W = 7 * 2 + 1 * 2 + 4;

/** A focused neighbourhood wraps its edge labels at this width (px, chrome included): its few edges can afford the lines, and narrow label channels let the layout fit the stage. */
export const FOCUS_LABEL_MAX_W = 120;
/** The whole map's labels take at most this many lines; the last one ellipsizes. */
export const LABEL_MAX_LINES = 2;
/** Pixel heights of a label line and a technology line: `.atlas-edge` and `.atlas-edge-tech` set the same line-heights. */
export const LABEL_LINE_H = 16;
export const TECH_LINE_H = 14;
export const LABEL_PAD_H = 6;

/** How labels wrap: at `maxW` px (chrome included) into at most `maxLines` lines. */
export interface LabelWrap { maxW: number; maxLines: number }
export const LABEL_WRAP: LabelWrap = { maxW: LABEL_MAX_W, maxLines: LABEL_MAX_LINES };
export const FOCUS_LABEL_WRAP: LabelWrap = { maxW: FOCUS_LABEL_MAX_W, maxLines: Infinity };

/**
 * The size an edge label pill takes, and the lines it was sized for (`wrapLabel`): the label wraps to at most
 * `wrap.maxLines` lines (the whole map: two, the last ellipsized), with a further line for the technology. The map
 * draws exactly these lines, so what ELK reserves is what renders.
 */
export function labelSize(label: string | undefined, technology: string | undefined, measure: TextWidth = estimateWidth, wrap: LabelWrap = LABEL_WRAP): { width: number; height: number; lines: string[] } {
  // A schema-invalid view can hold a non-string label or technology: it lays out as none.
  label = str(label);
  technology = str(technology);
  const { lines, clamped } = wrapLabel(label, wrap.maxW - LABEL_CHROME_W, (s) => measure(s, 'label'), wrap.maxLines);
  const text = Math.max(0, ...lines.map((l) => measure(l, 'label')), technology ? measure(`[${technology}]`, 'tech') : 0);
  return {
    width: clamped ? wrap.maxW : Math.min(wrap.maxW, Math.ceil(text + LABEL_CHROME_W)),
    height: LABEL_PAD_H + Math.max(1, lines.length) * LABEL_LINE_H + (label && technology ? TECH_LINE_H : 0),
    lines,
  };
}

/** An ELK label that also carries the lines it was sized for, which ELK passes through to the layout. */
export type WrappedLabel = ElkLabel & { lines: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = <T,>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);

/** The map's node refs, or none when the stored view lacks a usable `nodes` list (a view with schema problems). */
export const mapNodes = (doc: MapDoc): string[] => [...new Set(list(doc.nodes).filter((n): n is string => typeof n === 'string'))];

/**
 * The edge for ELK edge id `e<n>`: `n` is the edge's index in the stored `edges` list, so a dropped edge (an endpoint
 * that is not a node) never shifts the others.
 */
export const edgeIdOf = (index: number) => `e${index}`;
export const edgeIndexOf = (id: string) => Number(id.slice(1));

export function toElkGraph(doc: MapDoc, kindOf: (ref: string) => string | undefined, measure: TextWidth = estimateWidth, options: Record<string, string> = LAYOUT_OPTIONS, wrap: LabelWrap = LABEL_WRAP): ElkNode {
  const nodes = mapNodes(doc);
  const leaf = (ref: string): ElkNode => ({ id: ref, width: NODE_W, height: kindOf(ref) === 'store' ? STORE_H : NODE_H });
  const grouped = new Set<string>();
  const group = (g: Group): ElkNode => {
    // A node joins at most one group, once: a repeat (in this group or an earlier one) would be a duplicate ELK id.
    const members = list(g.members).filter((m) => {
      if (!nodes.includes(m) || grouped.has(m)) return false;
      grouped.add(m);
      return true;
    });
    return {
      id: `${GROUP_PREFIX}${g.id}`,
      layoutOptions: { 'elk.padding': GROUP_PADDING },
      children: [...members.map(leaf), ...list(g.groups).filter(isObj).map(group)],
    };
  };
  const groups = list(doc.groups).filter(isObj).map(group);
  const edges: ElkExtendedEdge[] = list(doc.edges)
    .map((e, i) => [e, i] as const)
    .filter(([e]) => isObj(e) && nodes.includes(e.from) && nodes.includes(e.to))
    .map(([e, i]) => ({
      id: edgeIdOf(i),
      sources: [e.from],
      targets: [e.to],
      // ELK skips a label with empty text, so a technology-only edge names its technology.
      ...(str(e.label) || str(e.technology) ? { labels: [{ id: `${edgeIdOf(i)}-label`, text: str(e.label) || str(e.technology), ...labelSize(e.label, e.technology, measure, wrap) } satisfies WrappedLabel] } : {}),
    }));
  return {
    id: 'root',
    layoutOptions: options,
    children: [...nodes.filter((n) => !grouped.has(n)).map(leaf), ...groups],
    edges,
  };
}

export interface LaidNode { id: string; x: number; y: number; width: number; height: number }
export interface LaidGroup extends LaidNode { group: Group; depth: number }
/** `edge` is the stored edge this one draws. */
export interface LaidEdge { id: string; edge: Edge; points: [number, number][]; label: { x: number; y: number; width: number; height: number; lines: string[] } | null }
export interface MapLayout { nodes: LaidNode[]; groups: LaidGroup[]; edges: LaidEdge[]; width: number; height: number }

/** ELK's laid-out graph as absolute coordinates. Edge sections are relative to the edge's `container`. */
export function fromElk(root: ElkNode, doc: MapDoc): MapLayout {
  const groupsById = new Map<string, Group>();
  const walkGroups = (gs: Group[] | undefined) => gs?.forEach((g) => { groupsById.set(`${GROUP_PREFIX}${g.id}`, g); walkGroups(list(g.groups).filter(isObj)); });
  walkGroups(list(doc.groups).filter(isObj));
  const offset = new Map<string, [number, number]>([['root', [0, 0]]]);
  const nodes: LaidNode[] = [];
  const groups: LaidGroup[] = [];
  const walk = (n: ElkNode, ox: number, oy: number, depth: number) => {
    for (const c of n.children ?? []) {
      const x = ox + (c.x ?? 0);
      const y = oy + (c.y ?? 0);
      offset.set(c.id, [x, y]);
      const box = { id: c.id, x, y, width: c.width ?? 0, height: c.height ?? 0 };
      const g = groupsById.get(c.id);
      if (g) groups.push({ ...box, group: g, depth });
      else nodes.push(box);
      walk(c, x, y, depth + 1);
    }
  };
  walk(root, 0, 0, 0);
  const edges: LaidEdge[] = ((root.edges ?? []) as ElkExtendedEdge[]).map((e) => {
    const edge = list(doc.edges)[edgeIndexOf(e.id)];
    const [ox, oy] = offset.get(e.container ?? 'root') ?? [0, 0];
    const points: [number, number][] = [];
    for (const s of e.sections ?? []) {
      points.push([ox + s.startPoint.x, oy + s.startPoint.y]);
      for (const b of s.bendPoints ?? []) points.push([ox + b.x, oy + b.y]);
      points.push([ox + s.endPoint.x, oy + s.endPoint.y]);
    }
    const l = (e.labels as WrappedLabel[] | undefined)?.[0];
    return {
      id: e.id, edge, points: orthogonal(points),
      label: l ? { x: ox + (l.x ?? 0), y: oy + (l.y ?? 0), width: l.width ?? 0, height: l.height ?? 0, lines: l.lines ?? [] } : null,
    };
  });
  return { nodes, groups, edges, width: root.width ?? 0, height: root.height ?? 0 };
}

/**
 * `points` with every diagonal segment replaced by a vertical-horizontal-vertical dog-leg (ELK occasionally returns one
 * for an edge that crosses a group boundary), and repeated points dropped.
 */
export function orthogonal(points: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (prev && prev[0] === p[0] && prev[1] === p[1]) continue;
    if (prev && prev[0] !== p[0] && prev[1] !== p[1]) {
      const midY = (prev[1] + p[1]) / 2;
      if (Math.abs(prev[0] - p[0]) < 1) out[out.length - 1] = [p[0], prev[1]];
      else out.push([prev[0], midY], [p[0], midY]);
    }
    out.push(p);
  }
  return out;
}

/** An orthogonal polyline with rounded corners (radius `r`, shrunk on short segments). */
export function roundedPath(points: [number, number][], r = 6): string {
  if (!points.length) return '';
  let d = `M${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1];
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    const rin = Math.min(r, Math.hypot(x - px, y - py) / 2);
    const rout = Math.min(r, Math.hypot(nx - x, ny - y) / 2);
    const ax = x - Math.sign(x - px) * rin;
    const ay = y - Math.sign(y - py) * rin;
    const bx = x + Math.sign(nx - x) * rout;
    const by = y + Math.sign(ny - y) * rout;
    d += ` L${ax} ${ay} Q${x} ${y} ${bx} ${by}`;
  }
  const last = points[points.length - 1];
  return `${d} L${last[0]} ${last[1]}`;
}
