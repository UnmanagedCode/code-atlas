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

    // A free point on a transition's arrow: one the edge's own group is under, away from its label and badge.
    const freePoint = (i) => app().locator(`[data-atlas-edge="${i}"][role="link"]`).evaluate((g, i) => {
      const path = g.querySelector('path:not(.atlas-sketch-edge-hit)');
      const len = path.getTotalLength();
      for (const f of [0.2, 0.15, 0.25, 0.8, 0.85, 0.9, 0.1]) {
        const pt = path.getPointAtLength(len * f);
        const s = new DOMPoint(pt.x, pt.y).matrixTransform(path.getScreenCTM());
        if (document.elementFromPoint(s.x, s.y)?.closest(`.atlas-sketch-edge[data-atlas-edge="${i}"]`)) return { x: s.x, y: s.y };
      }
      return null;
    }, i);
    // The hit path stays transparent at 12px and the visible path takes the emphasis, whatever rules the state matches.
    const styles = (i) => app().locator(`[data-atlas-edge="${i}"][role="link"]`).evaluate((g) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--primary)';
      document.body.appendChild(probe);
      const primary = getComputedStyle(probe).color;
      probe.remove();
      const hit = getComputedStyle(g.querySelector('.atlas-sketch-edge-hit'));
      const path = getComputedStyle(g.querySelector('path:not(.atlas-sketch-edge-hit)'));
      return { primary, hitStroke: hit.stroke, hitWidth: hit.strokeWidth, hitFill: hit.fill, pathStroke: path.stroke, pathWidth: path.strokeWidth };
    });
    const hitClear = (st) => (st.hitStroke === 'none' || /rgba\(0, 0, 0, 0\)|transparent/.test(st.hitStroke)) && st.hitWidth === '12px' && st.hitFill === 'none';
    const emphasised = (st) => st.pathStroke === st.primary && st.pathWidth === '2.5px';

    // The intact transition (Paid → Shipped): hover its arrow, away from the label, then click it.
    const free = await freePoint(1);
    check(free !== null, `${tag} order-states: the arrow has a point clear of its label`);
    await page.mouse.move(free.x, free.y);
    await settle();
    const hover = await styles(1);
    metric(`${tag} hover`, hover);
    check(hitClear(hover) && emphasised(hover), `${tag} order-states: on hover the hit stroke stays transparent at 12px and the arrow turns primary at 2.5px`);
    await shot(`order-states-hover-${tag}`);
    const before = (await ctx.opened()).length;
    await page.mouse.click(free.x, free.y);
    const opened = await ctx.opened();
    check(opened.length === before + 1 && opened.at(-1).includes('worker') && opened.at(-1).includes('notify.py'), `${tag} order-states: a click on the arrow opens its code (${opened.at(-1)})`);

    // A stale transition: the status stroke must not reach the hit path, and hover still wins on the arrow.
    const stale = await freePoint(0);
    check(stale !== null, `${tag} order-states: the stale arrow has a free point`);
    await page.mouse.move(stale.x, stale.y);
    await settle();
    const staleHover = await styles(0);
    check(hitClear(staleHover) && emphasised(staleHover), `${tag} order-states: a stale arrow's hit stroke stays transparent and its hover is primary at 2.5px`);
    await shot(`order-states-stale-hover-${tag}`);

    // Focus by keyboard.
    await page.mouse.move(2, 2);
    await page.keyboard.press('Tab');
    await app().locator('[data-atlas-edge="1"][role="link"]').focus();
    await settle();
    const focused = await styles(1);
    check(hitClear(focused) && emphasised(focused), `${tag} order-states: on keyboard focus the hit stroke stays transparent and the arrow is primary at 2.5px`);
    await app().locator('[data-atlas-edge="2"][role="link"]').focus();
    await page.keyboard.press('Enter');
    const after = await ctx.opened();
    check(after.length === before + 2 && after.at(-1).includes('orders.js'), `${tag} order-states: Enter on the next link opens its code (${after.at(-1)})`);

    // Hovering the label instead: a separate shot.
    const label = await app().locator('.atlas-sketch-edge-label[data-atlas-edge="1"]').boundingBox();
    await page.mouse.move(label.x + label.width / 2, label.y + label.height / 2);
    await settle();
    await shot(`order-states-label-hover-${tag}`);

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
