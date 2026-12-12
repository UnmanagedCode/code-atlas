import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPLIT_MAX, ZoomStage, fitTransform } from './ZoomStage';

// Invariant (legibility floor): with `minFit`, a fit never zooms below the floor; a picture whose whole-picture fit would need less is
// drawn at the larger of the floor and its width's fit, from the top, and reported cropped; across, it is centred while it overflows
// the stage by at most SPLIT_MAX (both sides alike) and starts at the left margin past that, so its first column stays whole. Without `minFit` the fit is the whole
// picture, centred, as before. The overlay is drawn from the live transform and stage size, outside the scaled picture.

const PAD = 40;

describe('fitTransform', () => {
  it('without minFit fits the whole picture, centred, never above 100%', () => {
    const f = fitTransform(1000, 4000, 1080, 1080);
    expect(f.k).toBeCloseTo(1000 / 4000);
    expect(f.y).toBeCloseTo((1080 - 4000 * f.k) / 2);
    expect(fitTransform(200, 100, 1080, 1080).k).toBe(1);
  });

  it('with minFit a fit that would go below the floor fits the width instead, from the top, never below the floor', () => {
    const f = fitTransform(1000, 4000, 1080, 1080, 0.9);
    expect(f.k).toBe(1);
    expect(f.y).toBe(PAD);
    const narrow = fitTransform(3000, 6000, 1920, 1080, 0.9);
    expect(narrow.k).toBe(0.9);
    expect(narrow.y).toBe(PAD);
    expect(narrow.x).toBe(PAD);
    const wide = fitTransform(1500, 6000, 1920, 1080, 0.5);
    expect(wide.k).toBeGreaterThanOrEqual(0.5);
  });

  it('with minFit, a width fit between the floor and 100% is the zoom drawn: the picture fills the stage width, from the top', () => {
    const f = fitTransform(1900, 6000, 1920, 1080, 10 / 11);
    expect(f.k).toBeCloseTo((1920 - 2 * PAD) / 1900);
    expect(f.x).toBeCloseTo(PAD);
    expect(f.y).toBe(PAD);
  });

  it('with minFit, a floor fit wider than the stage by at most SPLIT_MAX is centred: it overflows left and right alike, from the top', () => {
    // The checkout sequence at 1920: 1800 px wide on a 1632 px stage, drawn at the floor (1636 px).
    const f = fitTransform(1800, 6000, 1632, 940, 10 / 11);
    expect(f.k).toBeCloseTo(10 / 11);
    const overflow = 1800 * f.k - 1632;
    expect(overflow).toBeGreaterThan(0);
    expect(f.x).toBeCloseTo(-overflow / 2);
    expect(f.x + 1800 * f.k - 1632).toBeCloseTo(overflow / 2);
    expect(f.y).toBe(PAD);
  });

  it('with minFit, a floor fit wider than the stage by more than SPLIT_MAX starts at the left margin, its first column whole', () => {
    // The 14-participant sequence at 1920: 2800 px wide, about 2545 px at the floor on a 1632 px stage.
    const f = fitTransform(2800, 6000, 1632, 940, 10 / 11);
    expect(2800 * f.k - 1632).toBeGreaterThan(SPLIT_MAX);
    expect(f.x).toBe(PAD);
    expect(f.y).toBe(PAD);
    // A few px inside the threshold it is still centred; 1 px past it, it starts at the left.
    const inside = fitTransform((1632 + SPLIT_MAX - 3) / (10 / 11), 6000, 1632, 940, 10 / 11);
    const over = ((1632 + SPLIT_MAX - 3) / (10 / 11)) * inside.k - 1632;
    expect(over).toBeGreaterThan(0);
    expect(over).toBeLessThan(SPLIT_MAX);
    expect(inside.x).toBeCloseTo(-over / 2);
    expect(fitTransform((1632 + SPLIT_MAX + 1) / (10 / 11), 6000, 1632, 940, 10 / 11).x).toBe(PAD);
  });

  it('with minFit a picture whose whole fit clears the floor is fitted as without it', () => {
    expect(fitTransform(1000, 900, 1920, 1080, 0.9)).toEqual(fitTransform(1000, 900, 1920, 1080));
  });

  it('never returns a zoom below minFit over a sweep of picture and stage sizes', () => {
    for (const [w, h] of [[400, 8000], [3000, 3000], [2800, 12000], [600, 600]]) {
      for (const [cw, ch] of [[1920, 1080], [2560, 1440], [3440, 1440], [800, 600]]) expect(fitTransform(w, h, cw, ch, 10 / 11).k).toBeGreaterThanOrEqual(10 / 11 - 1e-9);
    }
  });
});

describe('ZoomStage', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => 1920);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => 1080);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('with minFit a tall picture is drawn at the floor or above and reported cropped; the overlay sees that transform and the stage', () => {
    const overlay = vi.fn(() => <span>cue</span>);
    render(<ZoomStage width={1000} height={6000} label="Long" controls={false} minFit={0.9} overlay={overlay}><div /></ZoomStage>);
    const stage = screen.getByRole('region', { name: 'Long' });
    expect(Number(stage.getAttribute('data-atlas-zoom'))).toBeGreaterThanOrEqual(0.9);
    expect(stage.hasAttribute('data-atlas-cropped')).toBe(true);
    expect(overlay).toHaveBeenLastCalledWith({ x: expect.any(Number), y: PAD, k: 1 }, { w: 1920, h: 1080 });
    expect(screen.getByText('cue').parentElement).toBe(stage);
  });

  it('without minFit a tall picture is fitted whole and not cropped', () => {
    render(<ZoomStage width={1000} height={3000} label="Long" controls={false}><div /></ZoomStage>);
    const stage = screen.getByRole('region', { name: 'Long' });
    expect(Number(stage.getAttribute('data-atlas-zoom'))).toBeCloseTo((1080 - 2 * PAD) / 3000);
    expect(stage.hasAttribute('data-atlas-cropped')).toBe(false);
  });
});
