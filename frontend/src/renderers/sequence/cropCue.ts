// What a cropped sequence view leaves out of the stage: the range of messages and participants in view, and whether the header row
// has scrolled away. Pure: a layout, the stage's transform and its size in; counts are layout counts (drawn rows and columns).
import { SEQ, rowSpan, type SequenceLayout } from '../flow/layoutFlow';
import type { StageTransform } from '@/components/ZoomStage';

/** 1-based positions `first`–`last` of `total` in view (`first` null when none is), or null when all are. */
export type VisibleRange = { first: number | null; last: number | null; total: number } | null;

/** The height in px of the pinned names' strip over the stage's top. */
export const PINNED_H = 30;

function range(spans: { from: number; to: number }[], from: number, to: number): VisibleRange {
  const inView = spans.map((p, i) => (p.from >= from && p.to <= to ? i + 1 : 0)).filter(Boolean);
  if (inView.length === spans.length) return null;
  return { first: inView[0] ?? null, last: inView[inView.length - 1] ?? null, total: spans.length };
}

/** Whether the header row has scrolled above the stage's top, so the names are pinned there. */
export const headersOffTop = (t: StageTransform) => t.y + SEQ.HEADER_H * t.k < 0;

/**
 * The messages (each by its whole row: number, arrow and label, `rowSpan`) and participants (by their lifeline) in view on a
 * `stage.w`×`stage.h` stage drawn at `t`. Once the headers are pinned, a row must clear the `PINNED_H` strip to count. Each is null
 * when all of them are in view; the whole answer is null when nothing is cut.
 */
export function visibleRange(layout: SequenceLayout, t: StageTransform, stage: { w: number; h: number }): { messages: VisibleRange; participants: VisibleRange } | null {
  if (!stage.w || !stage.h) return null;
  const top = headersOffTop(t) ? PINNED_H : 0;
  const messages = range(layout.steps.map((s) => rowSpan(s)).map((r) => ({ from: t.y + r.top * t.k, to: t.y + r.bottom * t.k })), top, stage.h);
  const participants = range(layout.columns.map((c) => ({ from: t.x + c.x * t.k, to: t.x + c.x * t.k })), 0, stage.w);
  return messages || participants ? { messages, participants } : null;
}

/** The chip's text: `Messages a–b of N`, with `· participants c–d of M` when lifelines are cut. `messages` is the layout's message count. */
export function cropText(r: { messages: VisibleRange; participants: VisibleRange }, messages: number): string {
  const m = r.messages;
  const head = !m ? `Messages 1–${messages} of ${messages}` : m.first === null ? `No message of ${m.total} in view` : `Messages ${m.first}–${m.last} of ${m.total}`;
  const p = r.participants;
  if (!p) return head;
  return `${head} · ${p.first === null ? `no participant of ${p.total} in view` : `participants ${p.first}–${p.last} of ${p.total}`}`;
}
