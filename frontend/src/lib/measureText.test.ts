import { describe, expect, it } from 'vitest';
import { wrapLines } from './measureText';

const w = (s: string) => s.length * 10;

describe('wrapLines', () => {
  it('breaks at spaces so that every line fits and the lines rejoin to the text', () => {
    const text = 'resolve backend and model for the session';
    const lines = wrapLines(text, 120, w);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((l) => w(l) <= 120)).toBe(true);
    expect(lines.join(' ')).toBe(text);
  });

  it('breaks inside a word wider than the line, losing no character', () => {
    const lines = wrapLines('x'.repeat(25), 100, w);
    expect(lines.every((l) => w(l) <= 100)).toBe(true);
    expect(lines.join('')).toBe('x'.repeat(25));
  });

  it('keeps a text that fits on one line, and gives one empty line for no text', () => {
    expect(wrapLines('short', 120, w)).toEqual(['short']);
    expect(wrapLines('', 120, w)).toEqual(['']);
  });
});
