// What a cropped sequence view leaves out of the stage: the range of messages and participants in view, and whether the header row
// has scrolled away. Pure: a layout, the stage's transform and its size in; counts are layout counts (drawn rows and columns).
import { SEQ, type SequenceLayout } from '../flow/layoutFlow';
import type { StageTransform } from '@/components/ZoomStage';

/** 1-based positions `first`–`last` of `total` in view (`first` null when none is), or null when all are. */
export type VisibleRange = { first: number | null; last: number | null; total: number } | null;

function range(positions: number[], from: number, to: number): VisibleRange {
  const inView = positions.map((p, i) => (p >= from && p <= to ? i + 1 : 0)).filter(Boolean);
  if (inView.length === positions.length) return null;
  return { first: inView[0] ?? null, last: inView[inView.length - 1] ?? null, total: positions.length };
}

/**
 * The messages (by their arrow's row) and participants (by their lifeline) inside a `stage.w`×`stage.h` stage drawn at `t`. Each is
 * null when all of them are in view; the whole answer is null when nothing is cut.
 */
export function visibleRange(layout: SequenceLayout, t: StageTransform, stage: { w: number; h: number }): { messages: VisibleRange; participants: VisibleRange } | null {
  if (!stage.w || !stage.h) return null;
  const messages = range(layout.steps.map((s) => t.y + s.y * t.k), 0, stage.h);
  const participants = range(layout.columns.map((c) => t.x + c.x * t.k), 0, stage.w);
  return messages || participants ? { messages, participants } : null;
}

/** Whether the header row has scrolled above the stage's top, so the names are pinned there. */
export const headersOffTop = (t: StageTransform) => t.y + SEQ.HEADER_H * t.k < 0;

/** The chip's text: `Messages a–b of N`, with `· participants c–d of M` when lifelines are cut. `messages` is the layout's message count. */
export function cropText(r: { messages: VisibleRange; participants: VisibleRange }, messages: number): string {
  const m = r.messages;
  const head = !m ? `Messages 1–${messages} of ${messages}` : m.first === null ? `No message of ${m.total} in view` : `Messages ${m.first}–${m.last} of ${m.total}`;
  const p = r.participants;
  if (!p) return head;
  return `${head} · ${p.first === null ? `no participant of ${p.total} in view` : `participants ${p.first}–${p.last} of ${p.total}`}`;
}
