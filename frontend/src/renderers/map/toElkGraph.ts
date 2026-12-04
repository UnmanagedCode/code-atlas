// A map view as an ELK graph, and ELK's answer as absolute boxes and polylines. Pure; the layout itself runs in a worker.
import type { ElkExtendedEdge, ElkLabel, ElkNode } from 'elkjs/lib/elk-api.js';
import type { Group, MapDoc } from '@/lib/types';

export const NODE_W = 224;
export const NODE_H = 60;
export const STORE_H = 80;
export const GROUP_PREFIX = 'group:';

/** Fixed, so the same view always lays out the same. Top-down: architecture maps are deep chains, which a wide screen fits better stacked. */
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
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.layered.mergeEdges': 'false',
};
export const GROUP_PADDING = '[top=36,left=20,bottom=20,right=20]';

const LABEL_FONT_W = 6.9;
const LABEL_MAX_W = 220;

/** The size an edge label pill takes: one line for the label, a second for the technology. */
export function labelSize(label: string | undefined, technology: string | undefined): { width: number; height: number } {
  const longest = Math.max((label ?? '').length, technology ? technology.length + 2 : 0);
  return { width: Math.min(LABEL_MAX_W, Math.ceil(longest * LABEL_FONT_W) + 18), height: label && technology ? 36 : 22 };
}

export function toElkGraph(doc: MapDoc, kindOf: (ref: string) => string | undefined): ElkNode {
  const nodes = doc.nodes ?? [];
  const leaf = (ref: string): ElkNode => ({ id: ref, width: NODE_W, height: kindOf(ref) === 'store' ? STORE_H : NODE_H });
  const grouped = new Set<string>();
  const group = (g: Group): ElkNode => {
    const members = (g.members ?? []).filter((m) => nodes.includes(m));
    members.forEach((m) => grouped.add(m));
    return {
      id: `${GROUP_PREFIX}${g.id}`,
      layoutOptions: { 'elk.padding': GROUP_PADDING },
      children: [...members.map(leaf), ...(g.groups ?? []).map(group)],
    };
  };
  const groups = (doc.groups ?? []).map(group);
  const edges: ElkExtendedEdge[] = (doc.edges ?? [])
    .filter((e) => nodes.includes(e.from) && nodes.includes(e.to))
    .map((e, i) => ({
      id: `e${i}`,
      sources: [e.from],
      targets: [e.to],
      // ELK skips a label with empty text, so a technology-only edge names its technology.
      ...(e.label || e.technology ? { labels: [{ id: `e${i}-label`, text: e.label || e.technology || '', ...labelSize(e.label, e.technology) }] } : {}),
    }));
  return {
    id: 'root',
    layoutOptions: LAYOUT_OPTIONS,
    children: [...nodes.filter((n) => !grouped.has(n)).map(leaf), ...groups],
    edges,
  };
}

export interface LaidNode { id: string; x: number; y: number; width: number; height: number }
export interface LaidGroup extends LaidNode { group: Group; depth: number }
export interface LaidEdge { id: string; from: string; to: string; points: [number, number][]; label: { x: number; y: number; width: number; height: number } | null; index: number }
export interface MapLayout { nodes: LaidNode[]; groups: LaidGroup[]; edges: LaidEdge[]; width: number; height: number }

/** ELK's laid-out graph as absolute coordinates. Edge sections are relative to the edge's `container`. */
export function fromElk(root: ElkNode, doc: MapDoc): MapLayout {
  const groupsById = new Map<string, Group>();
  const walkGroups = (gs: Group[] | undefined) => gs?.forEach((g) => { groupsById.set(`${GROUP_PREFIX}${g.id}`, g); walkGroups(g.groups); });
  walkGroups(doc.groups);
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
  const docEdges = (doc.edges ?? []).filter((e) => doc.nodes.includes(e.from) && doc.nodes.includes(e.to));
  const edges: LaidEdge[] = ((root.edges ?? []) as ElkExtendedEdge[]).map((e) => {
    const index = Number(e.id.slice(1));
    const [ox, oy] = offset.get(e.container ?? 'root') ?? [0, 0];
    const points: [number, number][] = [];
    for (const s of e.sections ?? []) {
      points.push([ox + s.startPoint.x, oy + s.startPoint.y]);
      for (const b of s.bendPoints ?? []) points.push([ox + b.x, oy + b.y]);
      points.push([ox + s.endPoint.x, oy + s.endPoint.y]);
    }
    const l = (e.labels as ElkLabel[] | undefined)?.[0];
    return {
      id: e.id, index, from: docEdges[index].from, to: docEdges[index].to, points: orthogonal(points),
      label: l ? { x: ox + (l.x ?? 0), y: oy + (l.y ?? 0), width: l.width ?? 0, height: l.height ?? 0 } : null,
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
