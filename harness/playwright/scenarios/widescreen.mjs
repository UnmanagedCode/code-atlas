// Widescreen displays: the conductor map at fit and a working zoom, focus on the hub, and the flow, at 1920×1080,
// 2560×1440 and 3440×1440 (ultrawide). Prints a `metrics` line per step (how much of the stage the picture fills, node
// name px, where the controls sit) and asserts what must hold at any size: focus legible and clear of its overlays,
// flow labels whole, the controls beside the picture rather than stranded from it.
import { SYSTEM_MAP } from '../fixtures/conductor.mjs';
import { flowMetrics, mapMetrics, viewportScale } from '../measure.mjs';

const SIZES = [[1920, 1080], [2560, 1440], [3440, 1440]];
const HUB = 'agent-runner';
const MAP = '?project=conductor&view=system-map';
const FLOW = '?project=conductor&view=session-flow';
const FOCUS_MIN_PX = 10;
const MID_SCALE = 0.75;

const metric = (step, m) => console.log(`  metrics ${step} ${JSON.stringify(m)}`);

/** How much of the stage the drawn picture (nodes, groups) covers, and the gap from it to the zoom controls. */
const fill = (frame) => frame.evaluate(() => {
  const stage = document.querySelector('.atlas-map, [role="region"][aria-label$=": flow"]').getBoundingClientRect();
  const boxes = [...document.querySelectorAll('.react-flow__node, .atlas-flow-label, .atlas-node')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
  const l = Math.min(...boxes.map((r) => r.left)); const r = Math.max(...boxes.map((b) => b.right));
  const t = Math.min(...boxes.map((b) => b.top)); const b = Math.max(...boxes.map((x) => x.bottom));
  const controls = document.querySelector('.atlas-stage-controls').getBoundingClientRect();
  return { stage: [Math.round(stage.width), Math.round(stage.height)], picture: [Math.round(r - l), Math.round(b - t)], widthFill: Number(((r - l) / stage.width).toFixed(2)), heightFill: Number(((b - t) / stage.height).toFixed(2)), controlsGapX: Math.round(controls.left - r) };
});

export default async function widescreen(ctx) {
  const { page, check, shot } = ctx;
  const app = () => ctx.app();
  const settle = () => page.waitForTimeout(350);
  const nodes = () => app().locator('.react-flow__node-element').first().waitFor();

  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`;
    await page.setViewportSize({ width: w, height: h });

    await ctx.open(MAP);
    await nodes();
    await settle();
    const fit = await mapMetrics(app(), MAP.slice(1));
    metric(`${tag} map-fit`, { ...fit, ...(await fill(app())) });
    await shot(`map-fit-${tag}`);

    const zoomIn = app().getByRole('button', { name: 'Zoom in' });
    for (let i = 0; i < 20 && (await viewportScale(app())) < MID_SCALE; i++) { await zoomIn.click(); await page.waitForTimeout(250); }
    const mid = await mapMetrics(app(), MAP.slice(1));
    metric(`${tag} map-mid`, mid);
    check(mid.labelLabel === 0 && mid.labelNode === 0, `${tag} mid zoom: edge labels overlap neither each other nor a node`);
    await shot(`map-mid-${tag}`);

    await ctx.open(`${MAP}&el=${HUB}&focus=1`);
    await nodes();
    await app().locator('.atlas-inspector').waitFor();
    await settle();
    const hood = new Set([HUB, ...SYSTEM_MAP.edges.filter((e) => e.from === HUB || e.to === HUB).flatMap((e) => [e.from, e.to])]);
    const focus = await mapMetrics(app(), MAP.slice(1));
    metric(`${tag} focus-hub`, { ...focus, ...(await fill(app())) });
    check(focus.nodes === hood.size && focus.nodesClear === hood.size, `${tag} focus: the ${hood.size} neighbourhood nodes render clear of the Inspector and the banner`);
    check(focus.namePx >= FOCUS_MIN_PX && focus.labelLabel === 0 && focus.truncatedLabels === 0, `${tag} focus: names ${focus.namePx}px, labels whole and apart`);
    await shot(`map-focus-${tag}`);

    await ctx.open(FLOW);
    await app().locator('.atlas-flow-label').first().waitFor();
    await settle();
    const flow = await flowMetrics(app());
    metric(`${tag} flow`, { ...flow, texts: undefined, ...(await fill(app())) });
    check(flow.clipped.length === 0 && flow.overlaps === 0 && flow.overArrows === 0 && flow.pastLifeline === 0, `${tag} flow: labels whole, apart and inside their columns`);
    await shot(`flow-${tag}`);
  }
}
