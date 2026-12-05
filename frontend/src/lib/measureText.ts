// Text widths from the fonts a piece of UI actually renders with (cc's Geist embedded, a system font standalone), so a
// layout reserves exactly the room the text needs.
import { str } from './utils';

/**
 * Waits until `fonts` (CSS font shorthands, as `textMeasurer` returns them) are loaded, so text measured next is
 * measured in them: `document.fonts.ready` alone resolves without them in a frame that is hidden at boot, where no text
 * has been laid out to request them. A font that fails to load is not an error: the text is measured in the fallback.
 */
export async function loadFonts(fonts: string[]): Promise<void> {
  const set = document.fonts;
  if (!set) return;
  await Promise.allSettled(fonts.map(async (f) => set.load(f)));
  await set.ready.catch(() => undefined);
}

/**
 * Measures with a canvas in the computed fonts of a hidden probe built from `lines`: each entry is the class chain
 * (outermost first) of the element a text style is read from. `measure(text, i)` is the width of `text` in the
 * `i`-th style; `key` names all the fonts, so a cache can tell when they change; `fonts` are the CSS font shorthands, for
 * loading them before measuring.
 */
export function textMeasurer(lines: string[][]): { measure: (text: string, line: number) => number; key: string; fonts: string[] } {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;left:-9999px;top:0';
  const targets = lines.map((chain) => {
    let parent: HTMLElement = probe;
    for (const cls of chain) {
      const el = document.createElement('div');
      el.className = cls;
      parent.appendChild(el);
      parent = el;
    }
    return parent;
  });
  document.body.appendChild(probe);
  const fonts = targets.map((el) => {
    const cs = getComputedStyle(el);
    return `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  });
  probe.remove();
  const ctx = document.createElement('canvas').getContext('2d');
  const measure = (text: string, line: number) => {
    if (!ctx) return text.length * 7.6;
    ctx.font = fonts[line];
    return ctx.measureText(text).width;
  };
  return { measure, key: fonts.join('|'), fonts };
}

/**
 * `text` broken greedily into lines no wider than `maxW` (by `width`): at spaces, and inside a single word wider than
 * `maxW`. Joining the lines with a space (a word-break excepted) gives back the text.
 */
export function wrapLines(text: string, maxW: number, width: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  text = str(text);
  const flush = () => { if (line) lines.push(line); line = ''; };
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (width(next) <= maxW) { line = next; continue; }
    flush();
    let rest = word;
    while (width(rest) > maxW && rest.length > 1) {
      let n = rest.length - 1;
      while (n > 1 && width(rest.slice(0, n)) > maxW) n--;
      lines.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    line = rest;
  }
  flush();
  return lines.length ? lines : [''];
}
