import { describe, expect, it } from 'vitest';
import { wrapLabel } from './labelWrap';

const CC = 'materialize .conduct/CONVENTIONS.md before a conductor launch';
const flat = (lines: string[]) => lines.join('').replace(/\s+/g, '');
const per = (upper: number, other = upper) => (s: string) => [...s].reduce((w, c) => w + (c >= 'A' && c <= 'Z' ? upper : other), 0);
/** Capitals wider than lowercase, as in Geist: the cc label has no natural two-line wrap at 200px. */
const geistLike = per(9, 5.5);

describe('wrapLabel', () => {
  it('keeps a text that fits on one line', () => {
    expect(wrapLabel('consumes events', 200, per(6), 2)).toEqual({ lines: ['consumes events'], clamped: false });
  });

  it('breaks at spaces first, losing no character', () => {
    const text = 'assembles the system prompt from project conventions';
    const { lines, clamped } = wrapLabel(text, 200, per(6), 3);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(per(6)(l)).toBeLessThanOrEqual(200);
    expect(flat(lines)).toBe(flat([text]));
    expect(clamped).toBe(false);
  });

  it('breaks after an inner / or . when no space break fits', () => {
    expect(wrapLabel(CC, 200, per(6), 2)).toEqual({ lines: ['materialize .conduct/CONVENTIONS.', 'md before a conductor launch'], clamped: false });
  });

  it('prefers a break after an inner / over splitting inside the token', () => {
    expect(wrapLabel('aaaaaaaaaaaa xxxx/yyyyyyyyyyyyyyyy', 120, (s) => s.length * 6, 2)).toEqual({ lines: ['aaaaaaaaaaaa xxxx/', 'yyyyyyyyyyyyyyyy'], clamped: false });
    expect(wrapLabel('aaaaaaaaaaaa xxxx.yyyyyyyyyyyyyyyy', 120, (s) => s.length * 6, 2).lines).toEqual(['aaaaaaaaaaaa xxxx.', 'yyyyyyyyyyyyyyyy']);
  });

  it('never breaks after a leading or trailing dot or slash', () => {
    const { lines } = wrapLabel('x .conduct end.', 50, per(6), 5);
    expect(lines).toEqual(['x', '.conduct', 'end.']);
    expect(wrapLabel('a b/ c', 20, per(6), 5).lines).toEqual(['a', 'b/', 'c']);
  });

  it('breaks inside a token only when no natural wrap fits in maxLines', () => {
    expect(wrapLabel(CC, 200, geistLike, 99).lines.length).toBe(3);
    const { lines, clamped } = wrapLabel(CC, 200, geistLike, 2);
    expect(lines).toHaveLength(2);
    expect(clamped).toBe(false);
    for (const l of lines) expect(geistLike(l)).toBeLessThanOrEqual(200);
    expect(lines[0].startsWith('materialize .conduct/')).toBe(true);
    expect(flat(lines)).toBe(flat([CC]));
  });

  it('clamps to maxLines when even mid-token breaks cannot fit', () => {
    const { lines, clamped } = wrapLabel(CC, 200, per(10, 6), 2);
    expect(clamped).toBe(true);
    expect(lines).toHaveLength(2);
    const natural = wrapLabel(CC, 200, per(10, 6), Infinity).lines;
    expect(lines[0]).toBe(natural[0]);
    expect(CC.startsWith(lines[0])).toBe(true);
    expect(CC.slice(lines[0].length).trimStart()).toBe(lines[1]);
  });

  it('never clamps with maxLines Infinity', () => {
    const text = 'a very long label '.repeat(20).trim();
    const { lines, clamped } = wrapLabel(text, 120, per(6), Infinity);
    expect(clamped).toBe(false);
    expect(lines.length).toBeGreaterThan(5);
    expect(flat(lines)).toBe(flat([text]));
  });

  it('gives no lines for empty text', () => {
    expect(wrapLabel('', 200, per(6), 2)).toEqual({ lines: [], clamped: false });
    expect(wrapLabel('   ', 200, per(6), 2)).toEqual({ lines: [], clamped: false });
  });
});
