import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { VIEW_STATUSES } from '../src/anchors/drift.js';
import { CHANGE_KINDS, KINDS } from '../src/model/schema.js';

// The viewer's palette derives from cc's theme tokens only, and its fallback copy of them is complete (docs/canvas.md →
// CSS vocabulary). Set CC_CHECKOUT to a code-conductor checkout to also check the fallback against cc's own file.
const WEB = path.join(import.meta.dirname, '..', 'frontend', 'src');
const read = (rel) => fs.readFileSync(path.join(WEB, rel), 'utf8');
const FALLBACK = 'theme/cc-theme-fallback.css';
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** `selector → {token: value}` for the custom-property blocks of a token sheet. */
function tokenBlocks(css) {
  const out = {};
  for (const m of stripComments(css).matchAll(/(:root|\.dark)\s*\{([^{}]*)\}/g)) {
    const map = (out[m[1]] ??= {});
    for (const d of m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) map[d[1]] = d[2].trim();
  }
  return out;
}

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

test('the fallback is one @layer base holding :root and .dark', () => {
  const css = stripComments(read(FALLBACK)).trim();
  assert.match(css, /^@layer base \{[\s\S]*\}$/);
  assert.equal(css.match(/@layer/g).length, 1);
  const blocks = tokenBlocks(css);
  assert.ok(Object.keys(blocks[':root'] ?? {}).length > 0);
  assert.ok(Object.keys(blocks['.dark'] ?? {}).length > 0);
});

test('every cc token the stylesheets use is in the fallback; colour tokens in both themes', () => {
  const blocks = tokenBlocks(read(FALLBACK));
  const used = new Set();
  for (const rel of ['index.css', 'theme/atlas.css']) for (const m of read(rel).matchAll(/var\((--[\w-]+)/g)) used.add(m[1]);
  for (const t of used) {
    if (t.startsWith('--atlas-') || t.startsWith('--tw-') || t.startsWith('--xy-')) continue;
    assert.ok(t in blocks[':root'], `${t} is declared in the fallback`);
    const v = blocks[':root'][t];
    if (/oklch\(/.test(v)) assert.ok(t in blocks['.dark'], `${t} has a dark value`);
  }
});

test('every kind and status has its token and its rule', () => {
  const css = read('theme/atlas.css');
  for (const k of KINDS) {
    assert.match(css, new RegExp(`--atlas-kind-${k}:`), `--atlas-kind-${k}`);
    assert.match(css, new RegExp(`\\[data-kind='${k}'\\]`), `[data-kind='${k}']`);
  }
  for (const s of VIEW_STATUSES) {
    assert.match(css, new RegExp(`--atlas-status-${s}:`), `--atlas-status-${s}`);
    assert.match(css, new RegExp(`\\[data-status='${s}'\\]`), `badge rule for ${s}`);
  }
});

// Invariant: every change a transition marks has its token and its rule, so a mark never renders unstyled.
test('every change kind has its token and its rule', () => {
  const css = read('theme/atlas.css');
  for (const c of CHANGE_KINDS) {
    assert.match(css, new RegExp(`--atlas-change-${c}:`), `--atlas-change-${c}`);
    assert.match(css, new RegExp(`\\[data-change='${c}'\\]`), `[data-change='${c}']`);
  }
});

// A hex colour (#rgb, #rgba, #rrggbb, #rrggbbaa) or a colour function; `color-mix(in oklch, …)` names a space, not a colour.
export const LITERAL_COLOUR = /(?<![\w&])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w-])|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/;

test('no literal colour anywhere in the frontend outside the fallback', () => {
  const files = walk(WEB).filter((f) => /\.(css|tsx?)$/.test(f) && !f.endsWith(FALLBACK.split('/').join(path.sep)));
  for (const f of files) {
    const text = stripComments(fs.readFileSync(f, 'utf8'));
    assert.doesNotMatch(text, LITERAL_COLOUR, path.relative(WEB, f));
  }
});

test('the fallback is cc\'s token sheet exactly (CC_CHECKOUT)', { skip: !process.env.CC_CHECKOUT && 'set CC_CHECKOUT to a code-conductor checkout' }, () => {
  const cc = fs.readFileSync(path.join(process.env.CC_CHECKOUT, 'web/src/themeTokens.css'), 'utf8');
  assert.deepEqual(tokenBlocks(read(FALLBACK)), tokenBlocks(cc));
});

// Invariant: `CLASS_MIN_FIT_ZOOM` keeps class rows at 10px only while `ROW_FONT_PX` is the font size `.atlas-type-row` is drawn with, so
// the two are tied: a row font change in atlas.css without the constant (or the other way round) fails here.
test('ROW_FONT_PX is the .atlas-type-row font size and CLASS_MIN_FIT_ZOOM holds rows at 10px', () => {
  const layout = read('renderers/class/toClassElkGraph.ts');
  const rowPx = Number(/export const ROW_FONT_PX = ([\d.]+);/.exec(layout)?.[1]);
  const floor = /export const CLASS_MIN_FIT_ZOOM = (\d+) \/ ROW_FONT_PX;/.exec(layout);
  assert.ok(floor, 'CLASS_MIN_FIT_ZOOM is derived from ROW_FONT_PX');
  assert.equal(Number(floor[1]), 10);
  const css = stripComments(read('theme/atlas.css'));
  const drawn = /\.atlas-type-row\s*\{[^}]*?font:\s*\d+\s+([\d.]+)px/.exec(css);
  assert.ok(drawn, '.atlas-type-row declares its font size');
  assert.equal(Number(drawn[1]), rowPx);
});

// Invariant: `SEQ_MIN_FIT_ZOOM` keeps a sequence view's notes (its smallest meaningful text) at 10px only while `NOTE_FONT_PX` is the
// font size `.atlas-flow-note` is drawn with, so the two are tied: a note font change in index.css without the constant (or the other
// way round) fails here.
test('NOTE_FONT_PX is the .atlas-flow-note font size and SEQ_MIN_FIT_ZOOM holds notes at 10px', () => {
  const layout = read('renderers/flow/layoutFlow.ts');
  const notePx = Number(/export const NOTE_FONT_PX = ([\d.]+);/.exec(layout)?.[1]);
  const floor = /export const SEQ_MIN_FIT_ZOOM = (\d+) \/ NOTE_FONT_PX;/.exec(layout);
  assert.ok(floor, 'SEQ_MIN_FIT_ZOOM is derived from NOTE_FONT_PX');
  assert.equal(Number(floor[1]), 10);
  const css = stripComments(read('index.css'));
  const drawn = /\.atlas-flow-note\s*\{[^}]*?font-size:\s*([\d.]+)px/.exec(css);
  assert.ok(drawn, '.atlas-flow-note declares its font size');
  assert.equal(Number(drawn[1]), notePx);
});

/** The px font size the rule for exactly `selector` declares (`font-size: Npx` or the size in a `font:` shorthand), or null. */
function rulePx(css, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
  const body = new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`).exec(css)?.[1];
  const px = body && (/font-size:\s*([\d.]+)px/.exec(body) ?? /font:\s*[^;]*?([\d.]+)px/.exec(body));
  return px ? Number(px[1]) : null;
}

// Invariant: at `SEQ_MIN_FIT_ZOOM`, the lowest zoom a sequence view's fit draws at, every text a sequence picture draws that carries
// meaning (labels, notes, message numbers, fragment kinds and guards, header kinds and names, an element header's name and its ghost's,
// status and change badges) is at least 10px on screen, so none may be drawn below `NOTE_FONT_PX`; the message number's size comes
// from its CSS rule, not inline, and `SEQ.NUM_DIGIT_W` holds a bold digit of that size (at most 0.7em in the fonts the viewer ships).
// The crop cue's chip and pinned names sit outside the zoom, so they are at least 10px as declared.
test('every meaning-carrying text of a sequence picture is at least 10px at SEQ_MIN_FIT_ZOOM', () => {
  const notePx = Number(/export const NOTE_FONT_PX = ([\d.]+);/.exec(read('renderers/flow/layoutFlow.ts'))?.[1]);
  const floor = 10 / notePx;
  const index = stripComments(read('index.css'));
  const atlas = stripComments(read('theme/atlas.css'));
  const texts = [
    [index, '.atlas-flow-label'], [index, '.atlas-flow-label .atlas-flow-note'], [index, '.atlas-flow-num'], [index, '.atlas-flow-fragment-kind'],
    [index, '.atlas-flow-fragment-tab, .atlas-flow-fragment-guard'], [atlas, '.atlas-seq-head-kind'], [atlas, '.atlas-seq-head-name'],
    [atlas, '.atlas-seq-stage :is(.atlas-badge, .atlas-change-tag)'], [atlas, '.atlas-node-name'], [atlas, ".atlas-node[data-ghost] .atlas-node-name"],
  ];
  for (const [css, sel] of texts) {
    const px = rulePx(css, sel);
    assert.ok(px !== null, `${sel} declares its font size`);
    assert.ok(px * floor >= 10 - 1e-9, `${sel}: ${px}px is ${(px * floor).toFixed(2)}px at the floor`);
  }
  for (const sel of ['.atlas-seq-crop-chip', '.atlas-seq-pinned > span']) {
    const px = rulePx(atlas, sel);
    assert.ok(px !== null && px >= 10, `${sel} (outside the zoom) is at least 10px as declared (${px})`);
  }
  const digitW = Number(/NUM_DIGIT_W: ([\d.]+)/.exec(read('renderers/flow/layoutFlow.ts'))?.[1]);
  assert.ok(digitW >= 0.7 * rulePx(index, '.atlas-flow-num'), `SEQ.NUM_DIGIT_W (${digitW}) holds a digit of .atlas-flow-num`);
  const diagram = read('renderers/flow/SequenceDiagram.tsx');
  assert.match(diagram, /<text [^>]*className="atlas-flow-num"/, 'the message number is drawn with .atlas-flow-num');
  assert.doesNotMatch(diagram, /<text [^>]*font:/, 'no inline font on the diagram\'s text');
});

// Invariant: the sequence-view harness restates the stage's fit margin and centring threshold (`PAD`, `SPLIT_MAX` in ZoomStage.tsx)
// because a scenario cannot import TypeScript, so the two must be the same values: a change to either side alone fails here.
test('the sequence-view harness\'s PAD and SPLIT_MAX are ZoomStage\'s', () => {
  const values = (text) => {
    const pad = Number(/\bconst PAD = (\d+);/.exec(text)?.[1]);
    const split = /\bconst SPLIT_MAX = (\d+) \* PAD;/.exec(text);
    return { pad, split: split ? Number(split[1]) * pad : NaN };
  };
  const stage = values(read('components/ZoomStage.tsx'));
  const harness = values(fs.readFileSync(path.join(import.meta.dirname, '..', 'harness', 'playwright', 'scenarios', 'sequence-view.mjs'), 'utf8'));
  assert.ok(Number.isFinite(stage.pad) && Number.isFinite(stage.split), 'ZoomStage declares PAD and SPLIT_MAX = n * PAD');
  assert.deepEqual(harness, stage);
});
