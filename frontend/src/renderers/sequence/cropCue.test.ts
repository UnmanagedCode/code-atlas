import { describe, expect, it } from 'vitest';
import { SEQ, layoutSequence } from '../flow/layoutFlow';
import { cropText, headersOffTop, visibleRange } from './cropCue';

// Invariant: the crop cue names exactly the messages and participants a cropped stage shows (1-based, layout counts), says nothing
// when nothing is cut, and pins the headers once their row has scrolled above the stage.

const PARTS = ['a', 'b', 'c', 'd', 'e'];
const layout = layoutSequence({ participants: PARTS, steps: Array.from({ length: 20 }, (_, i) => ({ from: PARTS[i % 5], to: PARTS[(i + 1) % 5], label: `m${i}` })), unit: 'message' });
const ys = layout.steps.map((s) => s.y);

describe('crop cue', () => {
  it('is null when the whole picture is in the stage', () => {
    expect(visibleRange(layout, { x: 0, y: 0, k: 1 }, { w: layout.width, h: layout.height })).toBeNull();
    expect(visibleRange(layout, { x: 0, y: 0, k: 1 }, { w: 0, h: 0 })).toBeNull();
  });

  it('names the messages whose arrows are inside the stage, and every participant when no lifeline is cut', () => {
    const t = { x: 0, y: -(ys[4] - 1), k: 1 };
    const r = visibleRange(layout, t, { w: layout.width, h: ys[9] - ys[4] + 2 })!;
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
    const r = visibleRange(layout, { x: 0, y: 0, k: 2 }, { w: 2 * layout.width, h: 2 * ys[2] + 1 })!;
    expect(r.messages).toEqual({ first: 1, last: 3, total: 20 });
  });

  it('pins the headers only once their row is above the stage top', () => {
    expect(headersOffTop({ x: 0, y: 0, k: 1 })).toBe(false);
    expect(headersOffTop({ x: 0, y: -SEQ.HEADER_H + 1, k: 1 })).toBe(false);
    expect(headersOffTop({ x: 0, y: -SEQ.HEADER_H - 1, k: 1 })).toBe(true);
    expect(headersOffTop({ x: 0, y: -SEQ.HEADER_H - 1, k: 2 })).toBe(false);
  });
});
