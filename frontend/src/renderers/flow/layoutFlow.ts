// The deterministic layout of a flow view: the same view always gives the same picture. Pure; no DOM.
import type { FlowDoc, Step } from '@/lib/types';

export const SEQ = { COL: 200, HEADER_H: 56, TOP_GAP: 30, LINE: 16, PAD_BELOW: 26, SELF_W: 34, SELF_H: 20, FOOT: 30 } as const;
export const LANE = { H: 88, LABEL_W: 184, CARD_W: 152, CARD_H: 66, PITCH: 176, GAP_LEFT: 28, PAD_RIGHT: 28 } as const;

export interface SeqStep {
  index: number;
  step: Step;
  /** Lifeline x of `from` and `to`. */
  x1: number;
  x2: number;
  /** The arrow's y. */
  y: number;
  self: boolean;
  /** Where the label sits: centred above the arrow (bottom edge at labelY), or left-aligned beside a self loop. */
  labelX: number;
  labelY: number;
}

export interface SequenceLayout {
  style: 'sequence';
  width: number;
  height: number;
  columns: { ref: string; x: number }[];
  steps: SeqStep[];
  /** Where the lifelines start and end. */
  lifeTop: number;
  lifeBottom: number;
}

export interface LaneCard { index: number; step: Step; lane: number; x: number; y: number; w: number; h: number }
export interface SwimlaneLayout {
  style: 'swimlane';
  width: number;
  height: number;
  lanes: { ref: string; y: number; h: number }[];
  cards: LaneCard[];
  /** Orthogonal connectors card i → card i+1, as polylines. */
  connectors: { from: number; to: number; points: [number, number][] }[];
}

export type FlowLayout = SequenceLayout | SwimlaneLayout;

// A stored view may break the schema (missing lists, non-object steps): lay out what is usable, keep step indexes.
const participantsOf = (doc: FlowDoc): string[] => [...new Set((Array.isArray(doc.participants) ? doc.participants : []).filter((p): p is string => typeof p === 'string'))];
const stepsOf = (doc: FlowDoc): [Step, number][] => (Array.isArray(doc.steps) ? doc.steps : []).map((s, i) => [s, i] as [Step, number]).filter(([s]) => !!s && typeof s === 'object');

export function layoutFlow(doc: FlowDoc): FlowLayout {
  return doc.style === 'swimlane' ? swimlane(doc) : sequence(doc);
}

function sequence(doc: FlowDoc): SequenceLayout {
  const parts = participantsOf(doc);
  const col = new Map(parts.map((p, i) => [p, i]));
  const xOf = (ref: string) => (col.get(ref) ?? 0) * SEQ.COL + SEQ.COL / 2;
  const columns = parts.map((ref) => ({ ref, x: xOf(ref) }));
  let top = SEQ.HEADER_H + SEQ.TOP_GAP;
  const steps: SeqStep[] = [];
  stepsOf(doc).forEach(([step, index]) => {
    const self = step.from === step.to;
    const labelLines = step.note ? 2 : 1;
    const x1 = xOf(step.from);
    const x2 = xOf(step.to);
    if (self) {
      const y = top + 6;
      steps.push({ index, step, x1, x2, y, self, labelX: x1 + SEQ.SELF_W + 10, labelY: y + SEQ.SELF_H / 2 });
      top = y + SEQ.SELF_H + SEQ.PAD_BELOW + (labelLines - 1) * 10;
    } else {
      const y = top + labelLines * SEQ.LINE + 6;
      steps.push({ index, step, x1, x2, y, self, labelX: (x1 + x2) / 2, labelY: y - 4 });
      top = y + SEQ.PAD_BELOW;
    }
  });
  const lifeBottom = top + 8;
  return { style: 'sequence', width: Math.max(1, parts.length) * SEQ.COL, height: lifeBottom + SEQ.FOOT, columns, steps, lifeTop: SEQ.HEADER_H, lifeBottom };
}

function swimlane(doc: FlowDoc): SwimlaneLayout {
  const parts = participantsOf(doc);
  const lane = new Map(parts.map((p, i) => [p, i]));
  const lanes = parts.map((ref, i) => ({ ref, y: i * LANE.H, h: LANE.H }));
  const x0 = LANE.LABEL_W + LANE.GAP_LEFT;
  const cards: LaneCard[] = stepsOf(doc).map(([step, index], col) => {
    const l = lane.get(step.from) ?? 0;
    return { index, step, lane: l, x: x0 + col * LANE.PITCH, y: l * LANE.H + (LANE.H - LANE.CARD_H) / 2, w: LANE.CARD_W, h: LANE.CARD_H };
  });
  const connectors = cards.slice(1).map((b, i) => {
    const a = cards[i];
    const ay = a.y + a.h / 2;
    const by = b.y + b.h / 2;
    const sx = a.x + a.w;
    const mid = sx + (b.x - sx) / 2;
    const points: [number, number][] = ay === by ? [[sx, ay], [b.x, by]] : [[sx, ay], [mid, ay], [mid, by], [b.x, by]];
    return { from: a.index, to: b.index, points };
  });
  const n = cards.length;
  return { style: 'swimlane', width: x0 + Math.max(1, n) * LANE.PITCH - (LANE.PITCH - LANE.CARD_W) + LANE.PAD_RIGHT, height: Math.max(1, parts.length) * LANE.H, lanes, cards, connectors };
}
