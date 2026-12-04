// Edge labels on the whole map wrap to at most two lines and show in full, measured in cc's own font (embedded, so
// Geist: the standalone fallback font breaks text elsewhere). The conductor map at 2560×1440 and 3440×1440, at fit and
// at a working zoom. Prints a `metrics` line per step; every check runs after the loop so a failing run still captures
// all four screenshots.
import { CC_LONG_LABEL, SYSTEM_MAP } from '../fixtures/conductor.mjs';
import { mapMetrics, viewportScale } from '../measure.mjs';

export const options = { embedded: true };

const SIZES = [[2560, 1440], [3440, 1440]];
const MAP = '?project=conductor&view=system-map';
/** MapView's EDGE_LABEL_MIN_ZOOM: below it a map shows no edge labels at fit. */
const EDGE_LABEL_MIN_ZOOM = 0.6;
const MID_SCALE = 0.75;
/** toElkGraph's LABEL_MAX_LINES. */
const LABEL_MAX_LINES = 2;

const metric = (step, m) => console.log(`  metrics ${step} ${JSON.stringify(m)}`);
const squash = (s) => s.replace(/\s+/g, '');

/** Each visible label pill: the text of its label lines (not the technology line) and whether a line is ellipsized. */
const pills = (frame) => frame.evaluate(() => [...document.querySelectorAll('.atlas-edge')]
  .filter((e) => e.getClientRects().length)
  .map((e) => {
    const spans = [...e.children].filter((c) => !c.classList.contains('atlas-edge-tech'));
    return { lines: spans.map((s) => s.textContent ?? ''), clamped: spans.some((s) => s.scrollWidth > s.clientWidth + 0.5) };
  }));

export default async function edgeLabels(ctx) {
  const { page, check, shot } = ctx;
  const app = () => ctx.app();
  const steps = [];

  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`;
    await page.setViewportSize({ width: w, height: h });
    await ctx.open(MAP);
    await app().locator('.react-flow__node-element').first().waitFor();
    await page.waitForTimeout(350);

    const collect = async (zoom) => {
      const m = await mapMetrics(app(), MAP.slice(1));
      const p = await pills(app());
      const cc = p.find((x) => squash(x.lines.join('')) === squash(CC_LONG_LABEL));
      steps.push({ tag, zoom, m, p, cc });
      metric(`${tag} map-${zoom}`, { scale: m.scale, visibleLabels: m.visibleLabels, labelLabel: m.labelLabel, labelNode: m.labelNode, crossings: m.crossings, twoLine: p.filter((x) => x.lines.length === 2).length, clamped: p.filter((x) => x.clamped).length, ccLines: cc?.lines ?? null });
      await shot(`map-${zoom}-${tag}`);
    };

    await collect('fit');
    const zoomIn = app().getByRole('button', { name: 'Zoom in' });
    for (let i = 0; i < 20 && (await viewportScale(app())) < MID_SCALE; i++) { await zoomIn.click(); await page.waitForTimeout(250); }
    await collect('mid');
  }

  const stored = SYSTEM_MAP.edges.map((e) => squash(e.label));
  for (const { tag, zoom, m, p, cc } of steps) {
    if (zoom === 'fit') {
      check(m.scale >= EDGE_LABEL_MIN_ZOOM, `${tag} fit: scale ${m.scale} keeps the labels shown (>= ${EDGE_LABEL_MIN_ZOOM})`);
      check(m.visibleLabels === SYSTEM_MAP.edges.length, `${tag} fit: all ${SYSTEM_MAP.edges.length} labels shown (${m.visibleLabels})`);
      check(p.filter((x) => x.lines.length === 2).length >= 1, `${tag} fit: the wrap is exercised (a label on two lines)`);
    }
    check(m.labelLabel === 0 && m.labelNode === 0, `${tag} ${zoom}: edge labels overlap neither each other nor a node`);
    check(p.every((x) => x.lines.length <= LABEL_MAX_LINES && !x.clamped), `${tag} ${zoom}: every label on at most ${LABEL_MAX_LINES} lines, none ellipsized`);
    check(p.every((x) => stored.includes(squash(x.lines.join('')))), `${tag} ${zoom}: every label shows its stored text, no character lost`);
    check(!!cc && cc.lines.length === 2 && !cc.clamped, `${tag} ${zoom}: the cc-length label reads in full on two lines`);
  }
}
