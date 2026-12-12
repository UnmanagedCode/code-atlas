// The deterministic layout of a flow view, and of a sequence view's lifelines and messages: the same view always gives the same
// picture. Pure; no DOM.
import { wrapLines } from '@/lib/measureText';
import { analyzeFragments } from '@shared/model/fragments.js';
import type { FlowDoc, Fragment, Step } from '@/lib/types';

export const SEQ = { COL: 200, HEADER_H: 56, TOP_GAP: 30, LINE: 16, PAD_BELOW: 26, SELF_W: 34, SELF_H: 20, FOOT: 30, FOOTERS_AFTER: 6, FOOT_GAP: 4, HEAD_BOX: 36, NUM_R: 9, NUM_DIGIT_W: 8 } as const;
// FOOTERS_AFTER: a flow with more steps repeats its headers below the lifelines, FOOT_GAP under them. HEAD_BOX: the
// tallest header box (a store's small node box), which the layout's height reserves for those footers. NUM_R: the radius of a
// row's number badge (a circle, or a pill for a longer number), centred on the arrow's start. NUM_DIGIT_W: a digit's advance in
// `.atlas-flow-num`, rounded up (tied to its font size by tests/style-guard.test.js).
/** The label div's horizontal padding (`.atlas-flow-label`), which the text wraps inside. */
const LABEL_PAD_W = 8;
/** The `[` and `]` the viewer puts round a guard's text. */
const GUARD_BRACKETS_W = 14;
/** Width in px of a step label's text in the font the label renders with. */
export type FlowTextWidth = (text: string) => number;
const estimateFlowWidth: FlowTextWidth = (text) => text.length * 7.2;

/** The font size of a step's or message's note (`.atlas-flow-note`): the smallest text a sequence draws that carries meaning. */
export const NOTE_FONT_PX = 11;
/** The lowest zoom a sequence view's fit goes to in the viewer: notes stay at 10 px, labels above. A larger picture is cropped and pans. */
export const SEQ_MIN_FIT_ZOOM = 10 / NOTE_FONT_PX;

/** Fragment boxes: margins and the rows a header, an else and a box's foot reserve. */
export const FRAG = { PAD: 8, INSET: 6, KIND_W: 40, HEAD: 22, ELSE: 20, FOOT: 10, ROW: 22, LINE: 16 } as const;

export const LANE = { H: 88, LABEL_W: 184, CARD_W: 152, CARD_H: 66, PITCH: 176, GAP_LEFT: 28, PAD_RIGHT: 28 } as const;

/** What a sequence row draws from a flow step or a sequence message. */
export interface SeqItem { from: string; to: string; label: string; note?: string }

export interface SeqStep {
  index: number;
  step: SeqItem;
  /** Lifeline x of `from` and `to`. */
  x1: number;
  x2: number;
  /** The arrow's y. */
  y: number;
  self: boolean;
  /** Where the label sits: centred above the arrow (bottom edge at labelY), or left-aligned beside a self loop. */
  labelX: number;
  labelY: number;
  /** The label box's width: the label wraps inside it, never truncating. */
  labelW: number;
  /** The label's lines, and the note's. */
  lines: string[];
  noteLines: string[];
  /** The self-loop's height (a self-step grows with its wrapped label). */
  selfH: number;
  /** The label box's height, padding included: its wrapped lines', or its drawn height where that was measured and is taller. */
  labelH: number;
}

/** `.atlas-flow-label`'s bottom padding, under the label's lines. */
const LABEL_PAD_B = 3;

/** The width of row number `n`'s badge: a circle (`2·NUM_R`) while its digits fit in one, a pill as wide as they need past that. */
export const numW = (n: number) => Math.max(2 * SEQ.NUM_R, String(n).length * SEQ.NUM_DIGIT_W + 2);

/**
 * The vertical extent of row `s` as drawn, in layout px: its number badge, its arrow and its label box (`labelH`, which holds the
 * drawn height of a label whose badge or tag wrapped once the viewer measured it). A self loop's bottom reaches `NUM_R` below the
 * loop, past its arrowhead.
 */
export function rowSpan(s: SeqStep): { top: number; bottom: number } {
  if (!s.self) return { top: Math.min(s.y - SEQ.NUM_R, s.labelY - s.labelH), bottom: s.y + SEQ.NUM_R };
  return { top: Math.min(s.y - SEQ.NUM_R, s.labelY - s.labelH / 2), bottom: Math.max(s.y + s.selfH + SEQ.NUM_R, s.labelY + s.labelH / 2) };
}

export interface SeqFragment {
  index: number;
  kind: Fragment['kind'];
  /** How many kept fragments contain this one. */
  depth: number;
  first: number;
  last: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The guard's wrapped lines (without the brackets the viewer adds). */
  label: string;
  lines: string[];
  elses: { at: number; y: number; label: string; lines: string[] }[];
}

export interface SequenceLayout {
  style: 'sequence';
  /** What the rows are: a flow's steps or a sequence view's messages. */
  unit: SeqUnit;
  width: number;
  height: number;
  columns: { ref: string; x: number }[];
  steps: SeqStep[];
  fragments: SeqFragment[];
  /** Where the lifelines start and end. */
  lifeTop: number;
  lifeBottom: number;
  /** The headers are repeated below the lifelines (more than `SEQ.FOOTERS_AFTER` steps). */
  footers: boolean;
}

export interface LaneCard { index: number; step: Step; lane: number; x: number; y: number; w: number; h: number }
export interface LaneFragment {
  index: number;
  kind: Fragment['kind'];
  depth: number;
  first: number;
  last: number;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  elses: { at: number; x: number; label: string }[];
}
export interface SwimlaneLayout {
  style: 'swimlane';
  width: number;
  height: number;
  /** Where the lanes start: the band above them holds the fragments' header rows. */
  lanesTop: number;
  fragments: LaneFragment[];
  lanes: { ref: string; y: number; h: number }[];
  cards: LaneCard[];
  /** Orthogonal connectors card i → card i+1, as polylines. */
  connectors: { from: number; to: number; points: [number, number][] }[];
}

export type FlowLayout = SequenceLayout | SwimlaneLayout;
export type SeqUnit = 'step' | 'message';
/**
 * What `layoutSequence` lays out: the column refs in order, the rows (an entry that is not an object is skipped, keeping indexes),
 * and fragments over the rows. `drawnLabelH(index)`: the height a row's label box was drawn at, padding included, where the viewer
 * measured it (text wrapping is measured, an inline badge or tag beside it is not): the row reserves the larger of it and its lines.
 */
export interface SequenceInput { participants: string[]; steps: readonly unknown[]; fragments?: Fragment[]; unit?: SeqUnit; drawnLabelH?: (index: number) => number | undefined }

// A stored view may break the schema (missing lists, non-object steps): lay out what is usable, keep step indexes.
const participantsOf = (doc: FlowDoc): string[] => [...new Set((Array.isArray(doc.participants) ? doc.participants : []).filter((p): p is string => typeof p === 'string'))];
const rowsOf = <T,>(rows: readonly unknown[] | undefined): [T, number][] => (Array.isArray(rows) ? rows : []).map((s, i) => [s, i] as [T, number]).filter(([s]) => !!s && typeof s === 'object');
const stepsOf = (doc: FlowDoc): [Step, number][] => rowsOf<Step>(doc.steps);

/** The fragments safe to draw, outer first within equal ranges, each with the count of kept fragments containing it. */
function fragmentsOf(doc: { steps?: readonly unknown[]; fragments?: Fragment[] }): { index: number; f: Fragment; depth: number }[] {
  const list = Array.isArray(doc.fragments) ? doc.fragments : [];
  const kept = analyzeFragments(list, Array.isArray(doc.steps) ? doc.steps.length : 0).kept as number[];
  const contains = (o: number, i: number) => list[o].first <= list[i].first && list[i].last <= list[o].last && (list[o].first !== list[i].first || list[o].last !== list[i].last || o < i);
  return kept.map((index) => ({ index, f: list[index], depth: kept.filter((o) => o !== index && contains(o, index)).length }));
}

/** `measure` sizes step labels in their rendered font; without it a safe over-estimate is used. */
export function layoutFlow(doc: FlowDoc, measure: FlowTextWidth = estimateFlowWidth): FlowLayout {
  return doc.style === 'swimlane' ? swimlane(doc) : layoutSequence({ participants: participantsOf(doc), steps: doc.steps, fragments: doc.fragments }, measure);
}

/** The lifelines and rows of a sequence: a flow's (style `sequence`) or a sequence view's. `measure` as for `layoutFlow`. */
export function layoutSequence(doc: SequenceInput, measure: FlowTextWidth = estimateFlowWidth): SequenceLayout {
  const parts = doc.participants;
  const col = new Map(parts.map((p, i) => [p, i]));
  const xOf = (ref: string) => (col.get(ref) ?? 0) * SEQ.COL + SEQ.COL / 2;
  const columns = parts.map((ref) => ({ ref, x: xOf(ref) }));
  // What each step's row needs, from its endpoints and text alone: the fragments' x-pass reads it before any y is known.
  const prep = rowsOf<SeqItem>(doc.steps).map(([step, index]) => {
    const self = step.from === step.to;
    const x1 = xOf(step.from);
    const x2 = xOf(step.to);
    // A self-label sits beside its loop, inside its own column; any other centres over its arrow.
    const labelW = self ? SEQ.COL - SEQ.SELF_W - 20 : Math.max(120, Math.abs(x2 - x1) - 24);
    const lines = wrapLines(typeof step.label === 'string' ? step.label : '', labelW - LABEL_PAD_W, measure);
    const noteLines = typeof step.note === 'string' && step.note ? wrapLines(step.note, labelW - LABEL_PAD_W, measure) : [];
    const box = Math.max((lines.length + noteLines.length) * SEQ.LINE + LABEL_PAD_B, doc.drawnLabelH?.(index) ?? 0);
    return { step, index, self, x1, x2, labelW, lines, noteLines, box, labelH: box - LABEL_PAD_B };
  });

  // x-pass: each box spans its steps' columns, narrower the deeper it nests, and reaches past a self-label in range.
  const frags = fragmentsOf(doc).map(({ index, f, depth }) => ({ index, f, depth, rows: prep.filter((p) => p.index >= f.first && p.index <= f.last) })).filter((g) => g.rows.length);
  const maxDepth = Math.max(0, ...frags.map((g) => g.depth));
  const boxes = frags.map((g) => {
    const xs = g.rows.flatMap((p) => [p.x1, p.x2]);
    const x = Math.min(...xs) - SEQ.COL / 2 + FRAG.PAD + g.depth * FRAG.INSET;
    const labelRight = Math.max(-Infinity, ...g.rows.filter((p) => p.self).map((p) => p.x1 + SEQ.SELF_W + 10 + p.labelW)) + FRAG.PAD + (maxDepth - g.depth) * FRAG.INSET;
    const right = Math.max(Math.max(...xs) + SEQ.COL / 2 - FRAG.PAD - g.depth * FRAG.INSET, labelRight);
    const w = right - x;
    const guardW = w - FRAG.KIND_W - 2 * FRAG.PAD - GUARD_BRACKETS_W;
    return {
      ...g, x, w,
      lines: wrapLines(g.f.label, guardW, measure),
      elses: (g.f.kind === 'alt' ? g.f.else ?? [] : []).map((e) => ({ at: e.at, label: e.label, lines: wrapLines(e.label, guardW, measure) })),
    };
  });

  // y-pass: the rows, with each fragment's header and else reserving a row before their step, and a foot after theirs.
  let top = SEQ.HEADER_H + SEQ.TOP_GAP;
  const steps: SeqStep[] = [];
  const placed = new Map<number, SeqFragment>(boxes.map((g) => [g.index, { index: g.index, kind: g.f.kind, depth: g.depth, first: g.f.first, last: g.f.last, x: g.x, y: 0, w: g.w, h: 0, label: g.f.label, lines: g.lines, elses: [] }]));
  const startsAt = (i: number) => boxes.filter((g) => g.rows[0].index === i).sort((a, b) => a.depth - b.depth);
  const endsAt = (i: number) => boxes.filter((g) => g.rows[g.rows.length - 1].index === i).sort((a, b) => b.depth - a.depth);
  prep.forEach((p) => {
    // An else row comes first: a fragment starting at this step opens inside the new branch, below the divider.
    for (const g of boxes) {
      for (const e of g.elses) {
        if (e.at !== p.index) continue;
        placed.get(g.index)!.elses.push({ at: e.at, y: top, label: e.label, lines: e.lines });
        top += Math.max(FRAG.ELSE, e.lines.length * FRAG.LINE + 8);
      }
    }
    for (const g of startsAt(p.index)) {
      const box = placed.get(g.index)!;
      box.y = top;
      top += Math.max(FRAG.HEAD, g.lines.length * FRAG.LINE + 8);
    }
    if (p.self) {
      const y = top + 6;
      const selfH = Math.max(SEQ.SELF_H, p.labelH);
      steps.push({ index: p.index, step: p.step, x1: p.x1, x2: p.x2, y, self: true, labelX: p.x1 + SEQ.SELF_W + 10, labelY: y + selfH / 2, labelW: p.labelW, lines: p.lines, noteLines: p.noteLines, selfH, labelH: p.box });
      top = y + selfH + SEQ.PAD_BELOW;
    } else {
      const y = top + p.labelH + 6;
      steps.push({ index: p.index, step: p.step, x1: p.x1, x2: p.x2, y, self: false, labelX: (p.x1 + p.x2) / 2, labelY: y - 4, labelW: p.labelW, lines: p.lines, noteLines: p.noteLines, selfH: SEQ.SELF_H, labelH: p.box });
      top = y + SEQ.PAD_BELOW;
    }
    const ending = endsAt(p.index);
    ending.forEach((g, k) => { const box = placed.get(g.index)!; box.h = top - 8 + k * FRAG.FOOT - box.y; });
    top += ending.length * FRAG.FOOT;
  });
  const fragments = [...placed.values()];
  const lifeBottom = top + 8;
  const footers = steps.length > SEQ.FOOTERS_AFTER;
  // The reported size encloses everything drawn: a self-label (left-aligned) can reach past its own column.
  const labelRight = (s: SeqStep) => (s.self ? s.labelX + s.labelW : s.labelX + s.labelW / 2);
  const width = Math.max(Math.max(1, parts.length) * SEQ.COL, ...fragments.map((f) => f.x + f.w + FRAG.PAD), ...steps.map(labelRight));
  const height = lifeBottom + Math.max(SEQ.FOOT, footers ? SEQ.FOOT_GAP + SEQ.HEAD_BOX : 0);
  return { style: 'sequence', unit: doc.unit ?? 'step', width, height, columns, steps, fragments, lifeTop: SEQ.HEADER_H, lifeBottom, footers };
}

function swimlane(doc: FlowDoc): SwimlaneLayout {
  const parts = participantsOf(doc);
  const lane = new Map(parts.map((p, i) => [p, i]));
  const kept = fragmentsOf(doc);
  const nested = kept.length ? Math.max(...kept.map((k) => k.depth)) + 1 : 0;
  // The band above the lanes: one header row per nesting depth.
  const lanesTop = nested * FRAG.ROW;
  const lanes = parts.map((ref, i) => ({ ref, y: lanesTop + i * LANE.H, h: LANE.H }));
  const x0 = LANE.LABEL_W + LANE.GAP_LEFT;
  const cards: LaneCard[] = stepsOf(doc).map(([step, index], col) => {
    const l = lane.get(step.from) ?? 0;
    return { index, step, lane: l, x: x0 + col * LANE.PITCH, y: lanesTop + l * LANE.H + (LANE.H - LANE.CARD_H) / 2, w: LANE.CARD_W, h: LANE.CARD_H };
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
  const lanesH = Math.max(1, parts.length) * LANE.H;
  // A box runs from its band row to the lanes' bottom, half a gutter (less a gap) past its first and last card.
  const edge = (LANE.PITCH - LANE.CARD_W) / 2 - 2;
  // Deeper boxes step in by less, so the deepest still clears its cards and the lane's padding.
  const steps = Math.max(1, nested - 1);
  const inset = Math.min(FRAG.INSET, (edge - 2) / steps);
  const insetY = Math.min(3, ((LANE.H - LANE.CARD_H) / 2 - 2) / steps);
  const fragments: LaneFragment[] = [];
  for (const { index, f, depth } of kept) {
    const inside = cards.filter((c) => c.index >= f.first && c.index <= f.last);
    if (!inside.length) continue;
    const x = inside[0].x - edge + depth * inset;
    const right = inside[inside.length - 1].x + LANE.CARD_W + edge - depth * inset;
    const y = depth * FRAG.ROW;
    const elses = (f.kind === 'alt' ? f.else ?? [] : []).flatMap((e) => {
      const next = cards.findIndex((c) => c.index === e.at);
      return next > 0 ? [{ at: e.at, x: (cards[next - 1].x + LANE.CARD_W + cards[next].x) / 2, label: e.label }] : [];
    });
    fragments.push({ index, kind: f.kind, depth, first: f.first, last: f.last, x, y, w: right - x, h: lanesTop + lanesH - depth * insetY - y, label: f.label, elses });
  }
  return { style: 'swimlane', width: x0 + Math.max(1, n) * LANE.PITCH - (LANE.PITCH - LANE.CARD_W) + LANE.PAD_RIGHT, height: lanesTop + lanesH, lanesTop, fragments, lanes, cards, connectors };
}
