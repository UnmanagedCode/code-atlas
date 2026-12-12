import { describe, expect, it } from 'vitest';
import { EDGE_LABEL_MIN_ZOOM, MIN_ZOOM, edgeLabelShown, fitted } from './MapView';

const inside = (l: { width: number; height: number }, cw: number, ch: number) => {
  const v = fitted(l, cw, ch);
  return v.x >= 0 && v.y >= 0 && v.x + l.width * v.zoom <= cw + 0.01 && v.y + l.height * v.zoom <= ch + 0.01;
};

describe('the map fit', () => {
  it('keeps the whole map inside the stage, a short one included, never above 100%', () => {
    const tall = { width: 900, height: 1180 };
    for (const [cw, ch] of [[1152, 779], [992, 179], [320, 407], [375, 651]]) expect(inside(tall, cw, ch)).toBe(true);
    expect(fitted(tall, 992, 179).zoom).toBeLessThan(0.15);
    expect(fitted({ width: 300, height: 200 }, 1152, 779).zoom).toBe(1);
    expect(MIN_ZOOM).toBeLessThanOrEqual(0.05);
  });
});

describe('a fit with a floor', () => {
  // Invariant: with a minimum zoom the fit never goes below it; a picture that cannot fit above it starts at the top-left, padded, so it
  // can be panned from its beginning, not centred past both edges.
  it('keeps the zoom at the floor and starts a too-big picture at the top-left', () => {
    const big = { width: 3000, height: 2400 };
    const v = fitted(big, 1620, 960, 0, 0, 0.87);
    expect(v.zoom).toBe(0.87);
    expect(v.x).toBeGreaterThan(0);
    expect(v.y).toBeGreaterThan(0);
    expect(v.x).toBeLessThan(60);
    expect(fitted({ width: 600, height: 400 }, 1620, 960, 0, 0, 0.87).zoom, 'a small picture still fits whole at 100%').toBe(1);
  });
});

describe('fitting beside a panel', () => {
  it('fitted over a covered stage keeps the layout inside the uncovered width', () => {
    const l = { width: 600, height: 500 };
    const cover = 320;
    const v = fitted(l, 1152, 779, cover);
    expect(v.x).toBeGreaterThanOrEqual(0);
    expect(v.x + l.width * v.zoom).toBeLessThanOrEqual(1152 - cover + 0.01);
    // A panel that would leave too little of the stage (a phone) is ignored: the whole stage is used.
    expect(fitted(l, 375, 651, 375)).toEqual(fitted(l, 375, 651));
  });

  it('fitted under a banner keeps the layout below it, on a short stage too', () => {
    const l = { width: 600, height: 900 };
    const banner = 43;
    for (const ch of [779, 540, 400, 300]) {
      const v = fitted(l, 1152, ch, 0, banner);
      expect(v.y).toBeGreaterThanOrEqual(banner);
      expect(v.y + l.height * v.zoom).toBeLessThanOrEqual(ch + 0.01);
    }
  });
});

describe('edge labels', () => {
  it('edgeLabelShown: hidden below EDGE_LABEL_MIN_ZOOM unless active', () => {
    expect(edgeLabelShown(EDGE_LABEL_MIN_ZOOM - 0.01, false)).toBe(false);
    expect(edgeLabelShown(EDGE_LABEL_MIN_ZOOM - 0.01, true)).toBe(true);
    expect(edgeLabelShown(EDGE_LABEL_MIN_ZOOM, false)).toBe(true);
  });
});
