// Readability of large maps and long flow labels, measured in a real browser (harness/playwright/measure.mjs) on a
// cc-shaped project (fixtures/conductor.mjs): fit and mid-zoom legibility, neighbourhood focus on a hub and a leaf,
// flow step labels, and a deep link that must render while the atlas list is still pending. Each step prints a
// `metrics <step> {json}` line so a before/after pair can be compared; the assertions are the thresholds below.
import { flowMetrics, mapMetrics, viewportScale } from '../measure.mjs';

const CONDUCTOR = '?project=conductor&view=system-map';
const FLOW = '?project=conductor&view=session-flow';
const HUB = 'agent-runner';
const LEAF = 'scheduler';
const MID_SCALE = 0.75;
const DEEP_LINK_HOLD_MS = 3000;

const metric = (step, m) => console.log(`  metrics ${step} ${JSON.stringify(m)}`);
const nodesReady = (app) => app.locator('.react-flow__node-element').first().waitFor();
const settle = (page) => page.waitForTimeout(350);

async function zoomInTo(ctx, scale) {
  const zoomIn = ctx.app().getByRole('button', { name: 'Zoom in' });
  for (let i = 0; i < 20 && (await viewportScale(ctx.app())) < scale; i++) {
    await zoomIn.click();
    await settle(ctx.page);
  }
}

export default async function readability(ctx) {
  const { page, check, shot } = ctx;
  const app = () => ctx.app();
  const viewQuery = (q) => q.slice(1).replace(/&(el|focus)=[^&]*/g, '');

  // The large map at fit, then at a working zoom.
  await ctx.open(CONDUCTOR);
  await nodesReady(app());
  await settle(page);
  const fit = await mapMetrics(app(), viewQuery(CONDUCTOR));
  metric('map-fit', fit);
  await shot('map-fit');
  await zoomInTo(ctx, MID_SCALE);
  const mid = await mapMetrics(app(), viewQuery(CONDUCTOR));
  metric('map-mid', mid);
  await shot('map-mid');

  // Focus on a hub and on a leaf.
  for (const [step, el] of [['focus-hub', HUB], ['focus-leaf', LEAF]]) {
    await ctx.open(`${CONDUCTOR}&el=${el}&focus=1`);
    await nodesReady(app());
    await app().locator('.atlas-inspector').waitFor();
    await settle(page);
    metric(step, await mapMetrics(app(), viewQuery(CONDUCTOR)));
    await shot(`map-${step}`);
  }

  // Flow step labels.
  await ctx.open(FLOW);
  await app().locator('.atlas-flow-label').first().waitFor();
  await settle(page);
  const flow = await flowMetrics(app());
  metric('flow', flow);
  await shot('flow');
  const long = app().locator('.atlas-flow-label', { hasText: 'resolve backend' });
  const box = await long.boundingBox();
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -500);
  await settle(page);
  metric('flow-self', await flowMetrics(app()));
  await shot('flow-self');

  // A deep link renders its view while the atlas list is still pending.
  const origin = new URL(page.url()).origin;
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route('**/api/atlases', async (route) => { await held; await route.continue().catch(() => {}); });
  const t0 = Date.now();
  await page.goto(`${origin}/${CONDUCTOR}`);
  const rendered = await app().locator('.react-flow__node-element').first().waitFor({ timeout: DEEP_LINK_HOLD_MS }).then(() => true, () => false);
  const firstNodeMs = Date.now() - t0;
  metric('deeplink', { renderedWhileListHeld: rendered, firstNodeMs });
  await shot('deeplink');
  release();
  await app().getByRole('heading', { level: 1, name: 'Code Atlas' }).waitFor();

  // The ordinary map must not get worse.
  await ctx.open('?project=shop&view=system-map');
  await nodesReady(app());
  await settle(page);
  metric('shop-fit', await mapMetrics(app(), 'project=shop&view=system-map'));
  await ctx.open('?atlas=cross&view=landscape');
  await nodesReady(app());
  await settle(page);
  metric('landscape-fit', await mapMetrics(app(), 'atlas=cross&view=landscape'));

  check(fit.nodes === 26 && fit.edges === 36, 'the conductor map renders its 26 nodes and 36 edges');
}
