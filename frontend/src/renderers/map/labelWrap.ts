// How a whole-map edge label breaks into lines: at spaces, then after an inner `/` or `.`, then inside a token as a
// last resort, so a long path-like label still fits `maxLines` lines. Past that the last line holds the rest (CSS
// ellipsizes it). Pure; the width function is the caller's measurement.

export interface WrappedLabel { lines: string[]; clamped: boolean }
type Line = { text: string; start: number };
type Segment = { text: string; start: number; space: boolean };

/** A break opportunity after a `/` or `.` that has a non-space character on both sides: `.conduct` and `launch.` never split. */
const INNER_BREAK = /(?<=[^\s][/.])(?=[^\s])/;

function segments(text: string): Segment[] {
  const out: Segment[] = [];
  for (const m of text.matchAll(/\S+/g)) {
    let at = m.index;
    m[0].split(INNER_BREAK).forEach((part, i) => { out.push({ text: part, start: at, space: i === 0 && at > 0 }); at += part.length; });
  }
  return out;
}

/** The longest prefix of `s` (at least one character) that fits `maxW`. */
function fitPrefix(s: string, maxW: number, width: (s: string) => number): number {
  let n = 1;
  while (n < s.length && width(s.slice(0, n + 1)) <= maxW) n++;
  return n;
}

/** Greedy wrap at the break points; a single segment wider than `maxW` is split by characters. */
function natural(text: string, maxW: number, width: (s: string) => number): Line[] {
  const lines: Line[] = [];
  let cur: Line | null = null;
  for (const seg of segments(text)) {
    const joined = cur ? `${cur.text}${seg.space ? ' ' : ''}${seg.text}` : seg.text;
    if (cur && width(joined) <= maxW) { cur.text = joined; continue; }
    if (cur) lines.push(cur);
    let rest = seg.text;
    let start = seg.start;
    while (width(rest) > maxW && rest.length > 1) {
      const n = fitPrefix(rest, maxW, width);
      if (n >= rest.length) break;
      lines.push({ text: rest.slice(0, n), start });
      rest = rest.slice(n);
      start += n;
    }
    cur = { text: rest, start };
  }
  if (cur) lines.push(cur);
  return lines;
}

export function wrapLabel(text: string, maxW: number, width: (s: string) => number, maxLines: number): WrappedLabel {
  const full = text.replace(/\s+/g, ' ').trim();
  if (!full) return { lines: [], clamped: false };
  const whole = natural(full, maxW, width);
  if (whole.length <= maxLines) return { lines: whole.map((l) => l.text), clamped: false };

  // No natural wrap fits: fill line by line, breaking inside a token, until the rest wraps naturally in what is left.
  const lines: string[] = [];
  let rest = full;
  for (let k = 0; k < maxLines - 1; k++) {
    const tail = natural(rest, maxW, width);
    if (tail.length <= maxLines - k) return { lines: [...lines, ...tail.map((l) => l.text)], clamped: false };
    const n = fitPrefix(rest, maxW, width);
    lines.push(rest.slice(0, n).trimEnd());
    rest = rest.slice(n).trimStart();
  }
  const tail = natural(rest, maxW, width);
  if (tail.length <= 1) return { lines: [...lines, ...tail.map((l) => l.text)], clamped: false };

  // Even that overflows: keep the natural lines and let the last one carry the rest of the text, to be ellipsized.
  return { lines: [...whole.slice(0, maxLines - 1).map((l) => l.text), full.slice(whole[maxLines - 1].start)], clamped: true };
}
