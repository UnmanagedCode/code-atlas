import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadFonts, wrapLines } from './measureText';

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

  it('a non-string text wraps as no text', () => {
    expect(wrapLines(7 as unknown as string, 120, w)).toEqual(['']);
  });
});

describe('loadFonts', () => {
  afterEach(() => { Reflect.deleteProperty(document, 'fonts'); });
  const stub = (load: (f: string) => Promise<unknown>) => Object.defineProperty(document, 'fonts', { value: { load, ready: Promise.resolve() }, configurable: true });

  it('requests every font, and resolves once they are all in', async () => {
    const load = vi.fn(async (_font: string) => []);
    stub(load);
    await loadFonts(['500 12px Geist', '400 11px Geist']);
    expect(load.mock.calls.map((c) => c[0])).toEqual(['500 12px Geist', '400 11px Geist']);
  });

  it('resolves when a font fails to load, whether load rejects or throws', async () => {
    stub((f) => { if (f === 'bad') throw new SyntaxError('bad font'); return Promise.reject(new Error('network')); });
    await expect(loadFonts(['bad', '500 12px Geist'])).resolves.toBeUndefined();
  });

  it('resolves where the page has no font set', async () => {
    await expect(loadFonts(['500 12px Geist'])).resolves.toBeUndefined();
  });
});
