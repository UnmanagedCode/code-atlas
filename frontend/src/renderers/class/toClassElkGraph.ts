// A class view as an ELK graph, and ELK's answer as absolute boxes and polylines. Pure; the layout itself runs in the map's worker.
// A type is one node sized from its rows: a header, then up to two compartments (fields, then constructors and methods).
import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api.js';
import type { ClassDoc, ClassMember, ClassRelation, ClassType } from '@/lib/types';
import { str } from '@/lib/utils';
import { estimateWidth, labelSize, orthogonal, type TextWidth, type WrappedLabel } from '../map/toElkGraph';

export const TYPE_MIN_W = 200;
export const TYPE_MAX_W = 400;
/** A type shows at most this many rows; the rest fold into a final `+n more` row. */
export const TYPE_ROWS_MAX = 24;
/** A member row's text size (px): `.atlas-type-row`. */
export const ROW_FONT_PX = 11.5;
/** The smallest zoom the interactive fit goes down to: member rows stay at 10 px or more on screen. A bigger picture is cropped at fit and pans. */
export const CLASS_MIN_FIT_ZOOM = 10 / ROW_FONT_PX;
export const HEAD_H = 50;
export const ROW_H = 20;
/** The vertical padding of a compartment, its hairline included. */
export const COMPARTMENT_PAD = 9;
/** The horizontal room a row spends outside its text: padding, the visibility glyph, a badge and the approximate mark. */
export const ROW_CHROME_W = 20 + 16 + 60;
export const HEAD_CHROME_W = 20 + 84;

/** Top-down: supertypes sit above their subtypes. Layered with orthogonal routes; spacings are for tall nodes. */
export const CLASS_LAYOUT_OPTIONS: Record<string, string> = {
  'elk.algorithm': 'layered',
  'elk.direction': 'DOWN',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.randomSeed': '1',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.spacing.nodeNode': '56',
  'elk.layered.spacing.nodeNodeBetweenLayers': '84',
  'elk.layered.spacing.edgeNodeBetweenLayers': '24',
  'elk.layered.spacing.edgeEdgeBetweenLayers': '14',
  'elk.spacing.componentComponent': '72',
  // Components pack to a landscape stage, so a wide model is not one tall column at a small zoom.
  'elk.aspectRatio': '1.8',
  'elk.spacing.edgeLabel': '4',
  'elk.edgeLabels.placement': 'CENTER',
  'elk.layered.considerModelOrder.strategy': 'NONE',
  'elk.layered.thoroughness': '30',
  'elk.layered.crossingMinimization.greedySwitch.type': 'TWO_SIDED',
  'elk.layered.mergeEdges': 'false',
};

/** The widths a layout needs, each in the font its text renders in: a member row (mono), a type's name, and an edge label (`label` as the map's, `tech` unused). */
export interface ClassMeasure { row: (text: string) => number; name: (text: string) => number; label: TextWidth }
/** A safe guess when nothing can be measured (tests, no DOM). */
export const estimateClass: ClassMeasure = { row: (t) => t.length * 7.2, name: (t) => t.length * 8.4, label: estimateWidth };

const list = <T,>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);
const FIELDISH = new Set(['field', 'property', 'constant', 'event', 'variable']);

/** `+ − # ~` for public, private, protected, internal and package; none when the view leaves visibility out. */
export const VISIBILITY_GLYPH: Record<string, string> = { public: '+', private: '−', protected: '#', internal: '~', package: '~' };

/** One member row: its place in the (merged) `members` list. */
export interface MemberRow { kind: 'member'; index: number; member: ClassMember; text: string }
/** The final row that stands for the rows past TYPE_ROWS_MAX. */
export interface MoreRow { kind: 'more'; hidden: MemberRow[] }
export type Row = MemberRow | MoreRow;
export interface TypeRows { fields: Row[]; methods: Row[] }

/** A member's row text: its signature, or its name. */
export const rowText = (m: ClassMember) => str(m.signature) || str(m.name);

/** The rows of `type`: members split into fields and the rest (document order kept), folded past TYPE_ROWS_MAX. */
export function typeRows(type: ClassType): TypeRows {
  const rows: MemberRow[] = list(type.members).map((member, index) => ({ kind: 'member', index, member, text: rowText(member) }));
  const fields = rows.filter((r) => FIELDISH.has(r.member.kind));
  const methods = rows.filter((r) => !FIELDISH.has(r.member.kind));
  if (rows.length <= TYPE_ROWS_MAX) return { fields, methods };
  // Keep the first TYPE_ROWS_MAX − 1 rows in display order (fields, then methods) and fold the rest.
  const ordered = [...fields, ...methods];
  const keep = new Set(ordered.slice(0, TYPE_ROWS_MAX - 1));
  const hidden = ordered.filter((r) => !keep.has(r));
  const shown = (rs: MemberRow[]): Row[] => rs.filter((r) => keep.has(r));
  return { fields: shown(fields), methods: [...shown(methods), { kind: 'more', hidden }] };
}

const rowCount = (t: TypeRows) => t.fields.length + t.methods.length;

/** The height of a type box: its header, each non-empty compartment's padding, and its rows. */
export function typeHeight(t: TypeRows): number {
  return HEAD_H + (t.fields.length ? COMPARTMENT_PAD : 0) + (t.methods.length ? COMPARTMENT_PAD : 0) + rowCount(t) * ROW_H;
}

/** A node's width: its widest row or header as measured, clamped to TYPE_MIN_W..TYPE_MAX_W (a longer row ellipsizes, its full text in a `title`). */
export function typeWidth(type: ClassType, rows: TypeRows, measure: ClassMeasure): number {
  const texts = [...rows.fields, ...rows.methods].map((r) => (r.kind === 'member' ? measure.row(r.text) + ROW_CHROME_W : 0));
  const head = measure.name(str(type.name)) + HEAD_CHROME_W;
  return Math.min(TYPE_MAX_W, Math.max(TYPE_MIN_W, Math.ceil(Math.max(head, ...texts))));
}

/** The relation whose line ELK lays out `to` → `from`: a supertype sits above its subtype. */
export const hierarchy = (k: ClassRelation['kind']) => k === 'inherits' || k === 'implements';
export const relationEdgeId = (i: number) => `r${i}`;
export const relationIndexOf = (id: string) => Number(id.slice(1));
export const classTypes = (doc: ClassDoc): ClassType[] => list(doc.types).filter((t): t is ClassType => !!t && typeof t === 'object' && typeof t.id === 'string');

/** Edges whose endpoints are not types of the view are dropped, as a map's are. */
export function toClassElkGraph(doc: ClassDoc, measure: ClassMeasure = estimateClass, options: Record<string, string> = CLASS_LAYOUT_OPTIONS): ElkNode {
  const types = classTypes(doc);
  const ids = new Set(types.map((t) => t.id));
  const children: ElkNode[] = types.map((t) => {
    const rows = typeRows(t);
    return { id: t.id, width: typeWidth(t, rows, measure), height: typeHeight(rows) };
  });
  const edges: ElkExtendedEdge[] = list(doc.relations)
    .map((r, i) => [r, i] as const)
    .filter(([r]) => !!r && ids.has(r.from) && ids.has(r.to))
    .map(([r, i]) => ({
      id: relationEdgeId(i),
      sources: [hierarchy(r.kind) ? r.to : r.from],
      targets: [hierarchy(r.kind) ? r.from : r.to],
      ...(str(r.label) ? { labels: [{ id: `${relationEdgeId(i)}-label`, text: str(r.label), ...labelSize(r.label, undefined, measure.label) } satisfies WrappedLabel] } : {}),
    }));
  return { id: 'root', layoutOptions: options, children, edges };
}

export interface LaidType { id: string; x: number; y: number; width: number; height: number; type: ClassType }
/** `points` run from the relation's `from` type to its `to` type. */
export interface LaidRelation { id: string; index: number; relation: ClassRelation; points: [number, number][]; label: { x: number; y: number; width: number; height: number; lines: string[] } | null }
export interface ClassLayout { types: LaidType[]; relations: LaidRelation[]; width: number; height: number }

/** ELK's answer as absolute coordinates; a hierarchy edge's points are turned back to run from the subtype to the supertype. */
export function fromClassElk(root: ElkNode, doc: ClassDoc): ClassLayout {
  const byId = new Map(classTypes(doc).map((t) => [t.id, t]));
  const laid: LaidType[] = (root.children ?? []).filter((c) => byId.has(c.id)).map((c) => ({ id: c.id, x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0, type: byId.get(c.id)! }));
  const relations: LaidRelation[] = ((root.edges ?? []) as ElkExtendedEdge[]).map((e) => {
    const index = relationIndexOf(e.id);
    const relation = list(doc.relations)[index];
    const points: [number, number][] = [];
    for (const s of e.sections ?? []) {
      points.push([s.startPoint.x, s.startPoint.y]);
      for (const b of s.bendPoints ?? []) points.push([b.x, b.y]);
      points.push([s.endPoint.x, s.endPoint.y]);
    }
    const ortho = orthogonal(points);
    const l = (e.labels as WrappedLabel[] | undefined)?.[0];
    return {
      id: e.id, index, relation, points: hierarchy(relation.kind) ? ortho.reverse() : ortho,
      label: l ? { x: l.x ?? 0, y: l.y ?? 0, width: l.width ?? 0, height: l.height ?? 0, lines: l.lines ?? [] } : null,
    };
  });
  return { types: laid, relations, width: root.width ?? 0, height: root.height ?? 0 };
}
