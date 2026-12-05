// Linked sketch edges on `shop`, at 1920×1080 and 2560×1440: the state diagram's transitions and the flowchart's arrows
// that its `edges` table maps bind to the right drawn edge (endpoints at their own nodes, their own labels), stale ones carry
// a badge that is visible and clear of every node, and a click or Enter opens the code. Prints a `metrics` line per step.
import { NODE_ID_PATTERNS } from '../../../frontend/src/renderers/sketch/nodeIds.ts';
import { sketchEdgeMetrics } from '../measure.mjs';
import { ORDER_STATES, REQUEST_PATH } from '../seed.mjs';

const SIZES = [[1920, 1080], [2560, 1440]];
const metric = (step, m) => console.log(`  metrics ${step} ${JSON.stringify(m)}`);

export default async function sketchEdges(ctx) {
  const { page, check, shot } = ctx;
  const app = () => ctx.app();
  const settle = () => page.waitForTimeout(350);
  const measure = (view) => sketchEdgeMetrics(app(), { mappings: view.edges, patterns: NODE_ID_PATTERNS });

  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`;
    await page.setViewportSize({ width: w, height: h });

    await ctx.open('?project=shop&view=order-states');
    await app().locator('.atlas-sketch-edge').first().waitFor({ state: 'attached' });
    await settle();
    const states = await measure(ORDER_STATES);
    metric(`${tag} order-states`, states);
    check(ORDER_STATES.edges.every((_, i) => states.links[i] === 1), `${tag} order-states: each transition is one link`);
    check(states.badges === 2, `${tag} order-states: the missing and the changed transition carry a badge (${states.badges})`);
    check(states.badgesHidden === 0 && states.badgeOverNode === 0, `${tag} order-states: badges are visible and clear of every node`);
    check(states.endpointsOff === 0 && states.labelsWrong === 0, `${tag} order-states: each link runs between its nodes and carries its label`);
    await shot(`order-states-${tag}`);

    // The intact transition (Paid → Shipped): hover its midpoint, then click it.
    const mid = await app().locator('[data-atlas-edge="1"][role="link"] path:not(.atlas-sketch-edge-hit)').evaluate((p) => {
      const pt = p.getPointAtLength(p.getTotalLength() / 2);
      const s = new DOMPoint(pt.x, pt.y).matrixTransform(p.getScreenCTM());
      return { x: s.x, y: s.y };
    });
    await page.mouse.move(mid.x, mid.y);
    await settle();
    await shot(`order-states-hover-${tag}`);
    const before = (await ctx.opened()).length;
    await page.mouse.click(mid.x, mid.y);
    const opened = await ctx.opened();
    check(opened.length === before + 1 && opened.at(-1).includes('worker') && opened.at(-1).includes('notify.py'), `${tag} order-states: a click on the transition opens its code (${opened.at(-1)})`);
    await app().locator('[data-atlas-edge="2"][role="link"]').focus();
    await page.keyboard.press('Enter');
    const after = await ctx.opened();
    check(after.length === before + 2 && after.at(-1).includes('orders.js'), `${tag} order-states: Enter on the next link opens its code (${after.at(-1)})`);

    await ctx.open('?project=shop&view=request-path');
    await app().locator('.atlas-sketch-edge').first().waitFor({ state: 'attached' });
    await settle();
    const flow = await measure(REQUEST_PATH);
    metric(`${tag} request-path`, flow);
    check(REQUEST_PATH.edges.every((_, i) => flow.links[i] === 1), `${tag} request-path: each arrow is one link`);
    check(flow.labelsWrong === 0 && flow.endpointsOff === 0, `${tag} request-path: yes and no are picked right, and each link runs between its nodes`);
    check(flow.badgesHidden === 0 && flow.badgeOverNode === 0, `${tag} request-path: badges are visible and clear of every node`);
    await shot(`request-path-${tag}`);
  }
}
