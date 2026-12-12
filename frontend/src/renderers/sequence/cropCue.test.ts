import { describe, expect, it } from 'vitest';
import { SEQ, SEQ_MIN_FIT_ZOOM, layoutSequence, rowSpan } from '../flow/layoutFlow';
import { PINNED_H, cropText, headersOffTop, visibleRange } from './cropCue';

// Invariant: the crop cue names exactly the messages whose whole row (number, arrow and label) a cropped stage shows, and the
// participants whose lifeline it shows (1-based, layout counts); says nothing when nothing is cut; pins the headers once their row has
// scrolled above the stage, and then counts only rows wholly below the pinned strip.

const PARTS = ['a', 'b', 'c', 'd', 'e'];
const INPUT = { participants: PARTS, steps: Array.from({ length: 20 }, (_, i) => ({ from: PARTS[i % 5], to: PARTS[(i + 1) % 5], label: `m${i}` })), unit: 'message' as const };
const layout = layoutSequence(INPUT);
const ys = layout.steps.map((s) => s.y);
const spans = layout.steps.map(rowSpan);

describe('crop cue', () => {
  it('is null when the whole picture is in the stage', () => {
    expect(visibleRange(layout, { x: 0, y: 0, k: 1 }, { w: layout.width, h: layout.height })).toBeNull();
    expect(visibleRange(layout, { x: 0, y: 0, k: 1 }, { w: 0, h: 0 })).toBeNull();
  });

  it('names the messages whose whole rows are inside the stage, and every participant when no lifeline is cut', () => {
    const t = { x: 0, y: PINNED_H - spans[4].top, k: 1 };
    const r = visibleRange(layout, t, { w: layout.width, h: PINNED_H + spans[9].bottom - spans[4].top })!;
    expect(r.messages).toEqual({ first: 5, last: 10, total: 20 });
    expect(r.participants).toBeNull();
    expect(cropText(r, 20)).toBe('Messages 5–10 of 20');
  });

  it('names the participant range when lifelines are cut, and says when no message is in view', () => {
    const t = { x: -(SEQ.COL + 1), y: 0, k: 1 };
    const r = visibleRange(layout, t, { w: 2 * SEQ.COL, h: layout.height })!;
    expect(r.messages).toBeNull();
    expect(r.participants).toEqual({ first: 2, last: 3, total: 5 });
    expect(cropText(r, 20)).toBe('Messages 1–20 of 20 · participants 2–3 of 5');
    const none = visibleRange(layout, { x: 0, y: -(layout.height + 10), k: 1 }, { w: layout.width, h: 50 })!;
    expect(none.messages).toEqual({ first: null, last: null, total: 20 });
    expect(cropText(none, 20)).toBe('No message of 20 in view');
  });

  it('scales positions by the zoom', () => {
    const r = visibleRange(layout, { x: 0, y: 0, k: 2 }, { w: 2 * layout.width, h: 2 * spans[2].bottom })!;
    expect(r.messages).toEqual({ first: 1, last: 3, total: 20 });
  });

  it('a row spans its number circle and its label: one cut at the stage bottom is not counted though its label shows', () => {
    for (const [i, s] of layout.steps.entries()) {
      expect(spans[i].top).toBeLessThanOrEqual(s.y - SEQ.NUM_R);
      expect(spans[i].bottom).toBeGreaterThanOrEqual(s.y + SEQ.NUM_R);
    }
    const r = visibleRange(layout, { x: 0, y: 0, k: 1 }, { w: layout.width, h: ys[2] })!;
    expect(r.messages).toEqual({ first: 1, last: 2, total: 20 });
  });

  it('once the headers pin, a row partly under the pinned strip is not counted: the first counted row is wholly below it', () => {
    const k = SEQ_MIN_FIT_ZOOM;
    // Row 7's arrow and circle are below the strip, its label's top under it.
    const t = { x: 0, y: PINNED_H + SEQ.NUM_R + 2 - ys[6] * k, k };
    expect(headersOffTop(t)).toBe(true);
    expect(t.y + ys[6] * k - SEQ.NUM_R * k).toBeGreaterThan(PINNED_H);
    expect(t.y + spans[6].top * k).toBeLessThan(PINNED_H);
    const r = visibleRange(layout, t, { w: layout.width, h: 2000 })!;
    expect(r.messages!.first).toBe(8);
    expect(t.y + spans[7].top * k).toBeGreaterThanOrEqual(PINNED_H);
    expect(cropText(r, 20)).toMatch(/^Messages 8–/);
  });

  it('a row whose label was drawn taller than its lines (its badge wrapped) reserves and spans the drawn label: under the strip it is not counted', () => {
    // Row 7 (non-self) drawn at two lines' height, as a one-line label with its badge wrapped below it is.
    const DRAWN = 37;
    const tall = layoutSequence({ ...INPUT, drawnLabelH: (i) => (i === 6 ? DRAWN : undefined) });
    const s = tall.steps[6];
    const lines = layout.steps[6].labelH;
    expect(s.self).toBe(false);
    expect(lines).toBeLessThan(DRAWN);
    expect(s.labelH).toBe(DRAWN);
    expect(rowSpan(s).top).toBeLessThanOrEqual(s.labelY - DRAWN);
    // The row reserves the drawn height: it and every row after move down by the difference; the label's top stays clear of row 6.
    expect(s.y - layout.steps[6].y).toBeCloseTo(DRAWN - lines);
    expect(tall.steps[19].y - layout.steps[19].y).toBeCloseTo(DRAWN - lines);
    expect(s.labelY - DRAWN).toBeGreaterThan(rowSpan(tall.steps[5]).bottom);
    // Pinned, with the label's lines-only top clear of the strip but its drawn top under it: the row is not counted.
    const k = SEQ_MIN_FIT_ZOOM;
    const t = { x: 0, y: PINNED_H + 2 - (s.labelY - lines) * k, k };
    expect(t.y + (s.labelY - DRAWN) * k).toBeLessThan(PINNED_H);
    expect(visibleRange(tall, t, { w: tall.width, h: 2000 })!.messages!.first).toBe(8);
  });

  it('pins the headers only once their row is above the stage top', () => {
    expect(headersOffTop({ x: 0, y: 0, k: 1 })).toBe(false);
    expect(headersOffTop({ x: 0, y: -SEQ.HEADER_H + 1, k: 1 })).toBe(false);
    expect(headersOffTop({ x: 0, y: -SEQ.HEADER_H - 1, k: 1 })).toBe(true);
    expect(headersOffTop({ x: 0, y: -SEQ.HEADER_H - 1, k: 2 })).toBe(false);
  });
});
