// Readability of large maps and long flow labels, measured in a real browser (harness/playwright/measure.mjs) on a
// cc-shaped project (fixtures/conductor.mjs): fit and mid-zoom legibility, neighbourhood focus on a hub and a leaf,
// flow step labels, and a deep link that must render while the atlas list is still pending. Each step prints a
// `metrics <step> {json}` line so a before/after pair can be compared; the assertions are the thresholds below.
import { SESSION_FLOW, SYSTEM_MAP } from '../fixtures/conductor.mjs';
import { flowMetrics, mapMetrics, viewportScale } from '../measure.mjs';

const CONDUCTOR = '?project=conductor&view=system-map';
const FLOW = '?project=conductor&view=session-flow';
const HUB = 'agent-runner';
const LEAF = 'scheduler';
export const MID_SCALE = 0.75;
const DEEP_LINK_HOLD_MS = 3000;
/** The smallest on-screen node name (px) a focused neighbourhood may have: every node of the map is held to it. */
export const FOCUS_MIN_PX = 10;
/** MapView's EDGE_LABEL_MIN_ZOOM: below it a map shows no edge labels. */
export const EDGE_LABEL_MIN_ZOOM = 0.55;
/** The conductor map's fit before the readability work (compare/readability/before/metrics.txt): the layout must not cross or hit more. */
const BEFORE = { crossings: 31, throughNodes: 0, shopFitScale: 0.602 };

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
  check(fit.scale >= EDGE_LABEL_MIN_ZOOM || fit.visibleLabels === 0, `fit (scale ${fit.scale}): no edge label is shown below ${EDGE_LABEL_MIN_ZOOM}`);
  check(fit.labelLabel === 0, 'fit: no two edge labels overlap');
  check(fit.crossings <= BEFORE.crossings && fit.throughNodes <= BEFORE.throughNodes, `fit: edges cross no more than before (${fit.crossings} <= ${BEFORE.crossings}) and run through no more nodes (${fit.throughNodes})`);
  await zoomInTo(ctx, MID_SCALE);
  const mid = await mapMetrics(app(), viewQuery(CONDUCTOR));
  metric('map-mid', mid);
  check(mid.labelLabel === 0 && mid.labelNode === 0, `mid zoom (${mid.scale}): edge labels overlap neither each other nor a node (${mid.labelLabel}, ${mid.labelNode})`);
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

  // Focus on every node (the layout does not depend on the theme: light only).
  if (ctx.theme === 'light') {
    const worst = { px: Infinity, ref: '' };
    for (const ref of SYSTEM_MAP.nodes) {
      const own = SYSTEM_MAP.edges.filter((e) => e.from === ref || e.to === ref);
      const hood = new Set([ref, ...own.flatMap((e) => [e.from, e.to])]);
      await ctx.open(`${CONDUCTOR}&el=${ref}&focus=1`);
      await nodesReady(app());
      await app().locator('.atlas-inspector').waitFor();
      await settle(page);
      const m = await mapMetrics(app(), viewQuery(CONDUCTOR));
      if (m.namePx < worst.px) { worst.px = m.namePx; worst.ref = ref; }
      check(m.nodes === hood.size && m.nodesClear === hood.size, `focus ${ref}: its ${hood.size} nodes render, all clear of the Inspector (${m.nodes} rendered, ${m.nodesClear} clear)`);
      check(m.edges === own.length && m.visibleLabels === own.filter((e) => e.label || e.technology).length && m.labelLabel === 0 && m.truncatedLabels === 0, `focus ${ref}: its ${own.length} edge labels are all shown, whole and apart (${JSON.stringify({ shown: m.visibleLabels, overlaps: m.labelLabel, cut: m.truncatedLabels })})`);
      if (m.namePx < FOCUS_MIN_PX) console.log(`  focus ${ref}: ${m.namePx}px is below ${FOCUS_MIN_PX}px`);
    }
    metric('focus-worst', worst);
    check(worst.px >= FOCUS_MIN_PX, `every focused neighbourhood keeps node names at ${FOCUS_MIN_PX}px or more (worst ${worst.px}px, ${worst.ref})`);
  }

  // Focus entered and left by clicking, not only by arriving with focus=1: the map must follow the controls.
  await ctx.open(`${CONDUCTOR}&el=${HUB}`);
  await nodesReady(app());
  await app().locator('.atlas-inspector').waitFor();
  await settle(page);
  const hubHood = new Set([HUB, ...SYSTEM_MAP.edges.filter((e) => e.from === HUB || e.to === HUB).flatMap((e) => [e.from, e.to])]);
  check((await mapMetrics(app(), viewQuery(CONDUCTOR))).nodes === SYSTEM_MAP.nodes.length, 'selected without focus: the whole map renders');
  await app().getByRole('button', { name: 'Focus on neighbours' }).click();
  await app().locator('.atlas-focus-banner').waitFor();
  await settle(page);
  const toggled = await mapMetrics(app(), viewQuery(CONDUCTOR));
  check((await ctx.search()).includes('focus=1') && toggled.nodes === hubHood.size && toggled.nodesClear === hubHood.size, `the Focus toggle shows the ${hubHood.size}-node neighbourhood, clear of the banner and the Inspector (${toggled.nodes} rendered, ${toggled.nodesClear} clear)`);
  await app().getByRole('button', { name: 'Show whole map' }).click();
  await app().locator('.atlas-focus-banner').waitFor({ state: 'detached' });
  await settle(page);
  check(!(await ctx.search()).includes('focus') && (await mapMetrics(app(), viewQuery(CONDUCTOR))).nodes === SYSTEM_MAP.nodes.length, '"Show whole map" brings the whole map back and drops focus from the URL');
  await app().getByRole('button', { name: 'Focus on neighbours' }).click();
  await app().locator('.atlas-focus-banner').waitFor();
  await app().getByRole('button', { name: 'Focus on neighbours' }).click();
  await app().locator('.atlas-focus-banner').waitFor({ state: 'detached' });
  await settle(page);
  check((await mapMetrics(app(), viewQuery(CONDUCTOR))).nodes === SYSTEM_MAP.nodes.length, 'the Focus toggle turns focus off again');

  // A stage below FOCUS_MIN_STAGE offers no focus: the control is hidden and a focus=1 link shows the whole map.
  await page.setViewportSize({ width: 1440, height: 600 });
  await ctx.open(`${CONDUCTOR}&el=${HUB}&focus=1`);
  await nodesReady(app());
  await app().locator('.atlas-inspector').waitFor();
  await settle(page);
  const small = await mapMetrics(app(), viewQuery(CONDUCTOR));
  check(small.nodes === SYSTEM_MAP.nodes.length && (await app().locator('.atlas-focus-banner').count()) === 0, '1440×600 (stage too short for focus): the focus link renders the whole map, no banner');
  check(!(await ctx.search()).includes('focus'), '...and focus leaves the URL');
  check((await app().getByRole('button', { name: 'Focus on neighbours' }).count()) === 0, '...and the Focus control is hidden');
  await page.setViewportSize({ width: 1440, height: 900 });

  // Flow step labels.
  await ctx.open(FLOW);
  await app().locator('.atlas-flow-label').first().waitFor();
  await settle(page);
  const flow = await flowMetrics(app());
  metric('flow', { ...flow, texts: undefined });
  await shot('flow');
  const long = app().locator('.atlas-flow-label', { hasText: 'resolve backend' });
  const box = await long.boundingBox();
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -500);
  await settle(page);
  const zoomed = await flowMetrics(app());
  metric('flow-self', { ...zoomed, texts: undefined });
  await shot('flow-self');

  for (const [at, m] of [['fit', flow], ['zoomed', zoomed]]) {
    check(m.clipped.length === 0, `flow (${at}): no step label is truncated (${m.clipped.length} clipped)`);
    check(m.texts.length === SESSION_FLOW.steps.length && m.texts.every((t, i) => t === SESSION_FLOW.steps[i].label), `flow (${at}): every step label shows its full text`);
    check(m.overlaps === 0 && m.overArrows === 0, `flow (${at}): no label overlaps another label or the next step's arrow (${m.overlaps}, ${m.overArrows})`);
    check(m.pastLifeline === 0, `flow (${at}): self labels stay left of the next lifeline (${m.pastLifeline} past it)`);
  }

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
  check(rendered, `the map rendered while api/atlases was held (first node after ${firstNodeMs}ms)`);
  release();
  await app().getByRole('heading', { level: 1, name: 'Code Atlas' }).waitFor();

  // The ordinary map must not get worse.
  await ctx.open('?project=shop&view=system-map');
  await nodesReady(app());
  await settle(page);
  const shop = await mapMetrics(app(), 'project=shop&view=system-map');
  metric('shop-fit', shop);
  check(shop.scale >= BEFORE.shopFitScale, `the shop map fits no smaller than before (${shop.scale} >= ${BEFORE.shopFitScale})`);
  await ctx.open('?atlas=cross&view=landscape');
  await nodesReady(app());
  await settle(page);
  metric('landscape-fit', await mapMetrics(app(), 'atlas=cross&view=landscape'));

  check(fit.nodes === 26 && fit.edges === 36, 'the conductor map renders its 26 nodes and 36 edges');
}
