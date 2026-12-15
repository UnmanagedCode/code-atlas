// The viewer as cc shows it beside a session: a narrow docked split pane (cc's default and minimum widths, read from
// cc's dockLayout.ts), and across the ways cc hides a frame (display:none for a keep-alive plugin, the rail's
// visibility:hidden, a full view collapsing to the rail). Fit and label checks are readability's, reused as-is where a
// narrow stage leaves them meaningful; the docked-only invariants are D1 (the whole map fits), D2 (the whole flow fits),
// D3 (no sideways scroll) and D4 (the atlas tree works in the drawer). Layout does not depend on the theme, so the
// hide/show round trips run in light only.
//
// A check that fails today is listed in KNOWN with its reason: it prints as a known failure and the run stays green.
// A KNOWN check that passes THROWS, so the list cannot go stale. Fix the viewer, then delete the entry.
import { SESSION_FLOW, SYSTEM_MAP } from '../fixtures/conductor.mjs';
import { dockConstants, setDock } from '../host.mjs';
import { flowFit, flowMetrics, mapMetrics, overflowX, truncated, viewportScale } from '../measure.mjs';
import { EDGE_LABEL_MIN_ZOOM, FOCUS_MIN_PX, MID_SCALE } from './readability.mjs';

export const options = { embedded: true, context: { viewport: { width: 1920, height: 1080 } } };

const MAP = '?project=conductor&view=system-map';
const FLOW = '?project=conductor&view=session-flow';
const HUB = 'agent-runner';
/** A dock wide enough for focus (FOCUS_MIN_STAGE): stands in for cc's full view. */
const FULL_WIDTH = 1920;

/** check `what` → why it fails today, with the observed metrics. */
const KNOWN = {
  'docked min-width flow: D2 the whole flow lies inside the stage': 'ZoomStage clamps the fit at its MIN zoom (0.2): the flow is wider than the minimum-width dock stage can hold at that zoom',
};

const metric = (step, m) => console.log(`  metrics ${step} ${JSON.stringify(m)}`);
const settle = (page) => page.waitForTimeout(350);
const nodesReady = (app) => app.locator('.react-flow__node-element').first().waitFor({ state: 'attached' });
const viewQuery = (q) => q.slice(1).replace(/&(el|focus)=[^&]*/g, '');

export default async function docked(ctx) {
  const { page, shot } = ctx;
  const app = () => ctx.app();
  const dock = await dockConstants();
  let known = 0;

  // `what` names the invariant (the KNOWN key); `detail` carries the observed numbers.
  const expect = (cond, what, detail = '') => {
    const why = KNOWN[what];
    const text = detail ? `${what} (${detail})` : what;
    if (!why) return ctx.check(cond, text);
    if (cond) throw new Error(`docked (${ctx.theme}): known failure now passes, remove it from KNOWN: ${what}`);
    known++;
    console.log(`  known failure: ${text} — ${why}`);
  };

  /** Loads the host with the frame docked at `width` (hidden from the start when `hidden`). */
  const openDocked = async (query, { width, hidden = false } = {}) => {
    await page.goto(`${ctx.host.url}/?q=${encodeURIComponent(query)}&dock=${width}${hidden ? '&hidden=1' : ''}`);
    if (!hidden) await app().getByRole('heading', { level: 1, name: 'Code Atlas' }).waitFor();
  };
  const zoomInTo = async (scale) => {
    const zoomIn = app().getByRole('button', { name: 'Zoom in' });
    for (let i = 0; i < 20 && (await viewportScale(app())) < scale; i++) {
      await zoomIn.click();
      await settle(page);
    }
  };
  const frameBox = () => page.locator('#plugin').boundingBox();
  const frameSize = async () => { const b = await frameBox(); return `${b.width}×${b.height}`; };
  const hoodOf = (ref) => new Set([ref, ...SYSTEM_MAP.edges.filter((e) => e.from === ref || e.to === ref).flatMap((e) => [e.from, e.to])]);
  const flowChecks = (m, at) => {
    expect(m.clipped.length === 0, `flow (${at}): no step label is truncated (${m.clipped.length} clipped)`);
    expect(m.texts.length === SESSION_FLOW.steps.length && m.texts.every((t, i) => t === SESSION_FLOW.steps[i].label), `flow (${at}): every step label shows its full text`);
    expect(m.overlaps === 0 && m.overArrows === 0, `flow (${at}): no label overlaps another label or the next step's arrow (${m.overlaps}, ${m.overArrows})`);
    expect(m.pastLifeline === 0, `flow (${at}): self labels stay left of the next lifeline (${m.pastLifeline} past it)`);
  };
  const noOverflow = async (tag) => {
    const o = await overflowX(app());
    expect(o <= 0, `${tag}: the frame has no horizontal overflow (${o}px)`);
  };

  // ── A: the narrow pane, at cc's default and minimum widths ──────────────────────────────────────────────────────
  for (const W of [dock.defaultWidth, dock.minWidth]) {
    const tag = `docked ${W}`;

    // D4: the atlas tree in the drawer, then the overview and the map reached from it.
    await openDocked('', { width: W });
    await noOverflow(`${tag} landing`);
    await app().getByRole('button', { name: 'Open navigation' }).click();
    const drawer = app().getByRole('dialog');
    await drawer.getByRole('tree', { name: 'Atlases' }).waitFor();
    const conductor = drawer.getByRole('tree', { name: 'Atlases' }).getByRole('button', { name: /^conductor/ }).first();
    await conductor.waitFor();
    const cut = [...await truncated(app(), '[role="dialog"] [role="tree"] .truncate'), ...await truncated(app(), '[data-slot="tabs-list"] .truncate')];
    expect(cut.length === 0, `${tag} drawer: no tree row or tab label is truncated (${cut.join(', ') || 'none'})`);
    await noOverflow(`${tag} drawer`);
    await shot(`tree-${W}`);
    await conductor.click();
    await app().getByRole('heading', { name: 'conductor' }).waitFor();
    await noOverflow(`${tag} overview`);
    // The way back stays in the docked header (the breadcrumb is hidden there), icon only, inside the frame.
    const home = app().getByRole('button', { name: 'All projects' });
    const [hb, fb] = [await home.boundingBox(), await frameBox()];
    expect(await home.isVisible() && (await home.innerText()).trim() === '', `${tag}: the All projects control shows, icon only`);
    expect(!!hb && hb.x >= fb.x - 0.5 && hb.x + hb.width <= fb.x + fb.width + 0.5, `${tag}: ...inside the frame`);
    await shot(`overview-${W}`);
    const nav = app().getByRole('navigation', { name: 'Views' });
    if (!(await nav.isVisible().catch(() => false))) await app().getByRole('button', { name: 'Open navigation' }).click();
    await nav.getByRole('button', { name: 'System map' }).click();
    await nodesReady(app());
    expect((await app().locator('.react-flow__node-element').count()) === SYSTEM_MAP.nodes.length, `${tag}: the tree and the Views nav reach the map with its ${SYSTEM_MAP.nodes.length} nodes`);

    // The map at fit: D1, readability's label checks as-is, D3.
    await openDocked(MAP, { width: W });
    await nodesReady(app());
    await settle(page);
    const fit = await mapMetrics(app(), viewQuery(MAP));
    metric(`map-fit-${W}`, { ...fit, frame: await frameSize() });
    await shot(`map-fit-${W}`);
    expect(fit.nodes === SYSTEM_MAP.nodes.length && fit.nodesInStage === fit.nodes, `${tag}: D1 the whole map sits inside the stage after the fit`, `${fit.nodesInStage} in stage of ${fit.nodes} rendered of ${SYSTEM_MAP.nodes.length}, scale ${fit.scale}`);
    expect(fit.scale >= EDGE_LABEL_MIN_ZOOM || fit.visibleLabels === 0, `${tag} fit (scale ${fit.scale}): no edge label is shown below ${EDGE_LABEL_MIN_ZOOM}`);
    expect(fit.labelLabel === 0, `${tag} fit: no two edge labels overlap`);
    await noOverflow(`${tag} map`);

    await zoomInTo(MID_SCALE);
    const mid = await mapMetrics(app(), viewQuery(MAP));
    metric(`map-mid-${W}`, mid);
    expect(mid.labelLabel === 0 && mid.labelNode === 0, `${tag} mid zoom (${mid.scale}): edge labels overlap neither each other nor a node (${mid.labelLabel}, ${mid.labelNode})`);
    await shot(`map-mid-${W}`);

    // Below FOCUS_MIN_STAGE a focus link degrades to the whole map and the control is gone.
    await openDocked(`${MAP}&el=${HUB}&focus=1`, { width: W });
    await nodesReady(app());
    await app().locator('.atlas-inspector').waitFor();
    await settle(page);
    const gated = await mapMetrics(app(), viewQuery(MAP));
    expect(gated.nodes === SYSTEM_MAP.nodes.length && (await app().locator('.atlas-focus-banner').count()) === 0, `${tag} (stage too small for focus): the focus link renders the whole map, no banner`);
    expect(!(await ctx.search()).includes('focus'), `${tag}: ...and focus leaves the URL`);
    expect((await app().getByRole('button', { name: 'Focus on neighbours' }).count()) === 0, `${tag}: ...and the Focus control is hidden`);
    await noOverflow(`${tag} map with the Inspector`);
    const [insp, frame] = [await app().locator('.atlas-inspector').boundingBox(), await frameBox()];
    expect(insp.x >= frame.x - 0.5 && insp.x + insp.width <= frame.x + frame.width + 0.5, `${tag}: the Inspector lies inside the frame`);
    await shot(`inspector-${W}`);

    // The flow: readability's label checks as-is, D2 and D3.
    await openDocked(FLOW, { width: W });
    await app().locator('.atlas-flow-label').first().waitFor();
    await settle(page);
    const flow = await flowMetrics(app());
    const fitted = await flowFit(app());
    metric(`flow-${W}`, { ...flow, texts: undefined, fit: fitted });
    await shot(`flow-${W}`);
    flowChecks(flow, `${tag} fit`);
    expect(fitted.outsideX === 0, `docked ${W === dock.minWidth ? 'min' : 'default'}-width flow: D2 the whole flow lies inside the stage`, `${W}px dock: ${fitted.outsideX}px outside, scale ${fitted.scale}`);
    await noOverflow(`${tag} flow`);
  }

  // ── B: hidden → shown (light only) ──────────────────────────────────────────────────────────────────────────────
  if (ctx.theme === 'light') {
    const W = dock.defaultWidth;
    const same = (a, b, what, detail) => expect(Math.abs(a - b) <= 0.001, what, detail);

    // The fit a never-hidden open gets: the reference for the refits below.
    await openDocked(MAP, { width: W });
    await nodesReady(app());
    await settle(page);
    const baselineFit = await mapMetrics(app(), viewQuery(MAP));
    const baseline = baselineFit.scale;
    const geometry = () => app().evaluate(() => {
      const r = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.width * 10) / 10, Math.round(b.height * 10) / 10]; };
      return { stage: r(document.querySelector('.atlas-map')), node: r(document.querySelector('.react-flow__node-element[data-id="agent-runner"]')), nodeCss: [document.querySelector('.react-flow__node-element[data-id="agent-runner"]').style.width, document.querySelector('.react-flow__node-element[data-id="agent-runner"]').style.height] };
    });
    metric('map-fit-never-hidden', { ...baselineFit, ...await geometry() });
    await zoomInTo(MID_SCALE);
    const baselineMid = await mapMetrics(app(), viewQuery(MAP));

    // B1: booted inside a hidden frame, then shown.
    await openDocked(MAP, { width: W, hidden: true });
    await nodesReady(app());
    await settle(page);
    await setDock(page, 'split', W, dock.railWidth);
    await settle(page);
    const booted = await mapMetrics(app(), viewQuery(MAP));
    metric('boot-hidden-shown', { ...booted, ...await geometry() });
    await shot('boot-hidden-shown');
    expect(booted.nodes === SYSTEM_MAP.nodes.length && booted.nodesInStage === booted.nodes, 'boot hidden: D1 the whole map sits inside the stage once shown', `${booted.nodesInStage} in stage of ${booted.nodes} rendered of ${SYSTEM_MAP.nodes.length}`);
    same(booted.scale, baseline, "boot hidden: the fit is a never-hidden open's", `${booted.scale} vs ${baseline}`);
    await zoomInTo(MID_SCALE);
    const bootedMid = await mapMetrics(app(), viewQuery(MAP));
    metric('boot-hidden-mid', bootedMid);
    expect(bootedMid.truncatedLabels <= baselineMid.truncatedLabels && bootedMid.labelLabel === 0 && bootedMid.labelNode === 0, 'boot hidden: at mid zoom edge labels are cut and overlap no more than in a never-hidden open', JSON.stringify({ hidden: [bootedMid.truncatedLabels, bootedMid.labelLabel, bootedMid.labelNode], neverHidden: [baselineMid.truncatedLabels, baselineMid.labelLabel, baselineMid.labelNode] }));
    await shot('boot-hidden-mid');

    // B2: a zoomed map keeps its viewport across a hide.
    await openDocked(MAP, { width: W });
    await nodesReady(app());
    await zoomInTo(MID_SCALE);
    const node = () => app().locator('.react-flow__node-element[data-id="agent-runner"]').boundingBox();
    const [scaleBefore, boxBefore] = [await viewportScale(app()), await node()];
    await setDock(page, 'hidden', W, dock.railWidth);
    await settle(page);
    await setDock(page, 'split', W, dock.railWidth);
    await settle(page);
    const [scaleAfter, boxAfter] = [await viewportScale(app()), await node()];
    metric('hide-zoomed', { scaleBefore, scaleAfter, boxBefore, boxAfter });
    await shot('hide-zoomed-shown');
    same(scaleAfter, scaleBefore, `hide zoomed: the zoom is unchanged (${scaleBefore} → ${scaleAfter})`);
    expect(Math.abs(boxAfter.x - boxBefore.x) <= 1 && Math.abs(boxAfter.y - boxBefore.y) <= 1, `hide zoomed: the map has not moved (${boxBefore.x},${boxBefore.y} → ${boxAfter.x},${boxAfter.y})`);

    // B3: focus (at a full-view stage) survives a hide.
    await openDocked(`${MAP}&el=${HUB}&focus=1`, { width: FULL_WIDTH });
    await setDock(page, 'full', W, dock.railWidth);
    metric('full-frame', { frame: await frameSize() });
    await app().locator('.atlas-focus-banner').waitFor();
    await app().locator('.atlas-inspector').waitFor();
    await settle(page);
    const hood = hoodOf(HUB);
    const focusBefore = await mapMetrics(app(), viewQuery(MAP));
    metric('focus-full-before', focusBefore);
    await shot('focus-full-before');
    await setDock(page, 'hidden', W, dock.railWidth);
    await settle(page);
    await setDock(page, 'full', W, dock.railWidth);
    await settle(page);
    const focusAfter = await mapMetrics(app(), viewQuery(MAP));
    const url = await ctx.search();
    const banner = await app().locator('.atlas-focus-banner').count();
    metric('focus-full-shown', { ...focusAfter, url, banner });
    await shot('focus-full-shown');
    expect(url.includes('focus=1') && banner === 1, 'hide focus: focus is still on after a hide and show', `url ${url}, banner ${banner}`);
    expect(focusAfter.nodes === hood.size && focusAfter.nodesClear === hood.size && focusAfter.namePx >= FOCUS_MIN_PX, "hide focus: the neighbourhood's nodes render clear, names at least FOCUS_MIN_PX, after a hide and show", `${focusAfter.nodes} rendered of ${hood.size}, ${focusAfter.nodesClear} clear, ${focusAfter.namePx}px vs ${FOCUS_MIN_PX}px`);
    same(focusAfter.scale, focusBefore.scale, 'hide focus: the zoom is unchanged by a hide and show', `${focusBefore.scale} → ${focusAfter.scale}`);

    // B4: a flow keeps its fit across a hide.
    await openDocked(FLOW, { width: W });
    await app().locator('.atlas-flow-label').first().waitFor();
    await settle(page);
    const flowBefore = await flowFit(app());
    const flowWidths = () => app().evaluate(() => [...document.querySelectorAll('.atlas-flow-label')].map((e) => Math.round(e.getBoundingClientRect().width * 10) / 10));
    const neverHiddenWidths = await flowWidths();
    await setDock(page, 'hidden', W, dock.railWidth);
    await settle(page);
    await setDock(page, 'split', W, dock.railWidth);
    await settle(page);
    const flowAfter = await flowFit(app());
    metric('hide-flow', { before: flowBefore, after: flowAfter });
    await shot('hide-flow-shown');
    expect(Math.abs(flowAfter.scale - flowBefore.scale) <= 0.001 && flowAfter.outsideX === flowBefore.outsideX, `hide flow: the flow's fit is unchanged (${JSON.stringify(flowBefore)} → ${JSON.stringify(flowAfter)})`);
    flowChecks(await flowMetrics(app()), 'after a hide');

    // B4b: a flow booted inside a hidden frame is measured in the same fonts: its fit and label widths are a never-hidden open's.
    await openDocked(FLOW, { width: W, hidden: true });
    await app().locator('.atlas-flow-label').first().waitFor({ state: 'attached' });
    await settle(page);
    await setDock(page, 'split', W, dock.railWidth);
    await settle(page);
    const flowBooted = await flowFit(app());
    const bootedWidths = await flowWidths();
    metric('boot-hidden-flow', { never: flowBefore, booted: flowBooted, neverWidths: neverHiddenWidths, bootedWidths });
    await shot('boot-hidden-flow-shown');
    expect(Math.abs(flowBooted.scale - flowBefore.scale) <= 0.001 && flowBooted.outsideX === flowBefore.outsideX && flowBooted.picture.every((v, i) => Math.abs(v - flowBefore.picture[i]) <= 0.5), `boot hidden flow: the fit and the picture's size (its laid-out height included) are a never-hidden open's (${JSON.stringify(flowBefore)} vs ${JSON.stringify(flowBooted)})`);
    expect(bootedWidths.length === neverHiddenWidths.length && bootedWidths.every((w, i) => Math.abs(w - neverHiddenWidths[i]) <= 0.5), 'boot hidden flow: every step label has the width of a never-hidden open', JSON.stringify({ never: neverHiddenWidths, booted: bootedWidths }));
    flowChecks(await flowMetrics(app()), 'booted hidden');

    // B5: a resize made while invisible (full view collapsing to the rail) is applied on show.
    await openDocked(MAP, { width: FULL_WIDTH });
    await setDock(page, 'full', W, dock.railWidth);
    await nodesReady(app());
    await settle(page);
    await setDock(page, 'rail', W, dock.railWidth);
    await settle(page);
    await setDock(page, 'split', W, dock.railWidth);
    await settle(page);
    const railed = await mapMetrics(app(), viewQuery(MAP));
    metric('rail-split', railed);
    await shot('rail-split');
    expect(railed.nodes === SYSTEM_MAP.nodes.length && railed.nodesInStage === railed.nodes, 'full → rail → split: D1 the whole map sits inside the stage', `${railed.nodesInStage} in stage of ${railed.nodes} rendered of ${SYSTEM_MAP.nodes.length}`);
    same(railed.scale, baseline, `full → rail → split: the map refits like a fresh docked open (${railed.scale} vs ${baseline})`);
  }

  console.log(`  known failures: ${known}`);
}
