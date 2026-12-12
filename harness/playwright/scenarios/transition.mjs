// Transition mode (docs/features.md → The viewer page) on shop's `payment-retry` and the cross `retry-landscape`, at
// 1920×1080, 2560×1440 and 3440×1440: every change tag sits on its node's top-left corner (like the status badge on the
// top-right, it straddles the corner: its centre lies on the node, outline included) and overlaps no other node, no
// status badge and no edge label; the flow's ghost step sits between its neighbours and the loop's box still encloses exactly its steps; the
// before side carries no marks; the sketch and canvas sides differ; the transition bar never overflows, and a title it
// cuts is ellipsized and carries its full text as a title; the sidebar's tab labels stay whole and the Views tab lists
// the transitions. Prints a `metrics` line per step.
import { fragmentMetrics, overflowX } from '../measure.mjs';
import { CROSS_TRANSITION, RETRY_STEP_ADDED, RETRY_STEP_REMOVED, TRANSITION } from '../seed.mjs';

const SIZES = [[1920, 1080], [2560, 1440], [3440, 1440]];
// The width at which the bar must cut the seeded title.
const NARROW = [640, 900];
const FRAGMENTS = 3;
const T = `transition=${TRANSITION.id}`;

const metric = (step, m) => console.log(`  metrics ${step} ${JSON.stringify(m)}`);

/**
 * The computed stroke and stroke width of one map edge path per change (and one unchanged, `plain`), beside the token it
 * should be drawn in, resolved by a probe path in the same stage; and the edited, changed-status and primary (active edge) colours.
 */
async function edgeStrokes(frame) {
  return frame.evaluate(() => {
    const stage = document.querySelector('.atlas-view-stage .atlas-map');
    const probe = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.append(probe);
    stage.append(svg);
    const resolve = (token) => { probe.style.stroke = `var(${token})`; return getComputedStyle(probe).stroke; };
    const read = (sel, token) => {
      const path = stage.querySelector(sel);
      if (!path) return null;
      const cs = getComputedStyle(path);
      return { stroke: cs.stroke, width: cs.strokeWidth, token: resolve(token) };
    };
    const out = Object.fromEntries(['added', 'changed', 'removed'].map((c) => [c, read(`.react-flow__edge-path[data-change="${c}"]`, `--atlas-change-${c}`)]));
    out.plain = read('.react-flow__edge:not(.is-active) .react-flow__edge-path:not([data-change])', '--atlas-edge');
    out.edited = resolve('--atlas-change-changed');
    out.status = resolve('--atlas-status-changed');
    out.primary = resolve('--primary');
    svg.remove();
    return out;
  });
}

/** Each node's change tag against its node, the other nodes, every status badge and every edge label. */
function tagMetrics(frame) {
  return frame.evaluate(() => {
    const rect = (e) => e.getBoundingClientRect();
    const touches = (p, q) => p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1;
    // The node's box with its outline (2px wide, 2px offset), which marks a changed or stale node.
    const OUTLINE = 4;
    const onNode = (t, n) => {
      const x = (t.left + t.right) / 2;
      const y = (t.top + t.bottom) / 2;
      return x >= n.left - OUTLINE && x <= n.right + OUTLINE && y >= n.top - OUTLINE && y <= n.bottom + OUTLINE;
    };
    const nodes = [...document.querySelectorAll('.atlas-view-stage .atlas-node')];
    const badges = [...document.querySelectorAll('.atlas-view-stage .atlas-badge')].map(rect);
    const edgeLabels = [...document.querySelectorAll('.atlas-view-stage .atlas-edge')].filter((e) => e.getClientRects().length).map(rect);
    const out = { tags: 0, outside: [], overNode: [], overBadge: [], overEdgeLabel: [] };
    for (const n of nodes) {
      const tag = n.querySelector(':scope > .atlas-change-tag');
      if (!tag) continue;
      out.tags++;
      const t = rect(tag);
      const id = n.getAttribute('data-atlas-el');
      if (!onNode(t, rect(n))) out.outside.push(id);
      if (nodes.some((o) => o !== n && touches(t, rect(o)))) out.overNode.push(id);
      if (badges.some((b) => touches(t, b))) out.overBadge.push(id);
      if (edgeLabels.some((b) => touches(t, b))) out.overEdgeLabel.push(id);
    }
    return out;
  });
}

/** The marks inside the view stage, by change; the bar's chips are outside it. */
function stageMarks(frame) {
  return frame.evaluate(() => {
    const by = {};
    for (const e of document.querySelectorAll('.atlas-view-stage [data-change]')) {
      const c = e.getAttribute('data-change');
      by[c] = (by[c] ?? 0) + 1;
    }
    return by;
  });
}

/** The transition bar: overflow, and whether its title is cut, with its title attribute. */
function barMetrics(frame) {
  return frame.evaluate(() => {
    const bar = document.querySelector('.atlas-transition-bar');
    const title = bar?.querySelector('[title]');
    return bar && title && {
      overflow: bar.scrollWidth - bar.clientWidth,
      cut: title.scrollWidth > title.clientWidth + 0.5,
      ellipsis: getComputedStyle(title).textOverflow === 'ellipsis',
      text: title.textContent,
      title: title.getAttribute('title'),
    };
  });
}

/** Sequence labels of the flow, by step index: top and change. */
function flowSteps(frame) {
  return frame.evaluate(() => [...document.querySelectorAll('.atlas-flow-label[data-step]')]
    .map((e) => ({ k: Number(e.getAttribute('data-step')), top: e.getBoundingClientRect().top, change: e.getAttribute('data-change'), text: e.textContent ?? '' }))
    .sort((a, b) => a.k - b.k));
}

export default async function transition(ctx) {
  const { page, check, shot } = ctx;
  const app = () => ctx.app();
  const ready = async () => {
    await app().locator('.atlas-view-stage[data-atlas-render="ready"]').waitFor();
    await page.waitForTimeout(250);
  };
  const open = async (query) => { await ctx.open(query); await ready(); };

  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`;
    await page.setViewportSize({ width: w, height: h });

    // The map, after: tags inside their nodes, clear of other nodes and badges; every kind of change marked.
    await open(`?project=shop&view=system-map&${T}`);
    const tags = await tagMetrics(app());
    const marks = await stageMarks(app());
    metric(`${tag} map`, { ...tags, marks });
    check(tags.tags === 3, `${tag} map: an added, a changed and a removed node carry a tag (${tags.tags})`);
    check(tags.outside.length === 0, `${tag} map: every tag sits on its own node's corner (${tags.outside})`);
    check(tags.overNode.length === 0 && tags.overBadge.length === 0 && tags.overEdgeLabel.length === 0, `${tag} map: no tag overlaps another node, a status badge or an edge label (${tags.overNode} / ${tags.overBadge} / ${tags.overEdgeLabel})`);
    for (const [id, change] of [['retry-queue', 'added'], ['orders', 'changed'], ['notifier', 'removed']]) {
      check(await app().locator(`.atlas-view-stage .atlas-node[data-atlas-el="${id}"][data-change="${change}"]`).count() === 1, `${tag} map: ${id} is marked ${change}`);
    }
    for (const change of ['added', 'changed', 'removed']) {
      // React Flow draws edge paths once it has measured the nodes, which can trail the stage's ready report.
      const drawn = await app().locator(`.atlas-view-stage path[data-change="${change}"]`).first().waitFor({ state: 'attached', timeout: 5000 }).then(() => true, () => false);
      check(drawn, `${tag} map: an edge is drawn ${change}`);
    }
    const strokes = await edgeStrokes(app());
    metric(`${tag} edge strokes`, strokes);
    for (const [change, width] of [['added', '2px'], ['changed', '2px'], ['removed', '1.5px']]) {
      const e = strokes[change];
      check(e && e.stroke === e.token, `${tag} map: a ${change} edge's computed stroke is --atlas-change-${change} (${e?.stroke} vs ${e?.token})`);
      check(e && e.width === width, `${tag} map: a ${change} edge's computed stroke width is ${width} (${e?.width})`);
    }
    check(strokes.plain && strokes.plain.stroke === strokes.plain.token && strokes.plain.width === '1.5px', `${tag} map: an unchanged edge is --atlas-edge at 1.5px (${JSON.stringify(strokes.plain)})`);
    check(strokes.edited !== strokes.status, `${tag} map: the edited colour differs from the changed status colour (${strokes.edited} / ${strokes.status})`);
    check(strokes.edited !== strokes.primary, `${tag} map: the edited colour differs from --primary, the active and hovered edge colour (${strokes.edited} / ${strokes.primary})`);
    const bar = await barMetrics(app());
    metric(`${tag} bar`, bar);
    check(bar && bar.overflow <= 0, `${tag} bar: no horizontal overflow (${bar?.overflow}px)`);
    check(bar && bar.title.startsWith(TRANSITION.title) && (!bar.cut || bar.ellipsis), `${tag} bar: the title is whole or ellipsized, and carries its full text as a title`);
    check(await overflowX(app()) <= 0, `${tag} map: the page does not overflow horizontally`);
    const cutTabs = await app().evaluate(() => [...document.querySelectorAll('[data-slot="tabs-list"] .truncate')]
      .filter((e) => e.getClientRects().length && e.scrollWidth > e.clientWidth + 0.5).map((e) => e.textContent));
    check(cutTabs.length === 0, `${tag} sidebar: no tab label truncated in transition mode (${cutTabs})`);
    check(await app().getByRole('navigation', { name: 'Transitions' }).getByRole('button', { name: new RegExp(TRANSITION.title.slice(0, 20)) }).count() === 1, `${tag} sidebar: the Views tab lists the transition`);
    await shot(`map-after-${tag}`);

    await open(`?project=shop&view=system-map&${T}&side=before`);
    check(Object.keys(await stageMarks(app())).length === 0, `${tag} map: the before side carries no marks`);
    check(await app().locator('.atlas-view-stage .atlas-node[data-atlas-el="retry-queue"]').count() === 0, `${tag} map: the before side has no retry queue`);
    await shot(`map-before-${tag}`);

    // The flow, after: the removed step is a ghost between its neighbours, inside the loop with the added one.
    await open(`?project=shop&view=checkout-retry&${T}`);
    const steps = await flowSteps(app());
    const ghost = steps.find((s) => s.change === 'removed');
    const added = steps.find((s) => s.change === 'added');
    const frag = await fragmentMetrics(app());
    const heads = await tagMetrics(app());
    metric(`${tag} flow`, { steps: steps.map((s) => `${s.k}:${s.change ?? '-'}`).join(' '), ...frag, heads });
    check(heads.tags >= 2 && heads.outside.length === 0, `${tag} flow: the changed and added participants carry a tag on their own corner (${heads.tags}; ${heads.outside})`);
    check(heads.overNode.length === 0 && heads.overBadge.length === 0, `${tag} flow: no participant tag overlaps another participant or a status badge (${heads.overNode} / ${heads.overBadge})`);
    check(ghost?.text.includes(RETRY_STEP_REMOVED) && added?.text.includes(RETRY_STEP_ADDED), `${tag} flow: the removed and added steps are drawn and marked`);
    const prev = steps.find((s) => s.k === ghost.k - 1);
    const next = steps.find((s) => s.k === ghost.k + 1);
    check(prev && next && prev.top < ghost.top && ghost.top < next.top, `${tag} flow: the ghost step sits between its neighbours`);
    check(frag.fragments === FRAGMENTS && frag.stepsOutside === 0 && frag.foreignInside === 0, `${tag} flow: each fragment box encloses exactly its steps, the ghost included`);
    check(frag.labelOverlaps === 0 && frag.notNested === 0, `${tag} flow: tabs and guards overlap nothing`);
    await shot(`flow-after-${tag}`);

    await open(`?project=shop&view=checkout-retry&${T}&side=before`);
    check(Object.keys(await stageMarks(app())).length === 0, `${tag} flow: the before side carries no marks`);
    check((await flowSteps(app())).every((s) => !s.text.includes(RETRY_STEP_ADDED)), `${tag} flow: the before side has no added step`);
    await shot(`flow-before-${tag}`);
  }

  // The sketch and the canvas: each side draws its own source.
  await page.setViewportSize({ width: 1920, height: 1080 });
  const sketchText = () => app().locator('.atlas-view-stage svg').first().textContent();
  await open(`?project=shop&view=order-states&${T}`);
  const sketchAfter = await sketchText();
  await shot('sketch-after');
  await open(`?project=shop&view=order-states&${T}&side=before`);
  const sketchBefore = await sketchText();
  await shot('sketch-before');
  check(sketchAfter.includes('Retrying') && !sketchBefore.includes('Retrying'), 'sketch: the after side draws the new state, the before side does not');

  // The canvas frame of the side asked for, once its document has a body with text (it may still be loading).
  const canvasText = async (side) => {
    const sideOk = (url) => url.includes('/canvas?') && url.includes('side=before') === (side === 'before');
    for (let i = 0; i < 100; i++) {
      const frame = page.frames().find((f) => sideOk(f.url()));
      const text = await frame?.evaluate(() => document.body?.innerText ?? '').catch(() => '');
      if (text) return text;
      await page.waitForTimeout(100);
    }
    return '';
  };
  await ctx.open(`?project=shop&view=release-board&${T}`);
  const canvasAfter = await canvasText('after');
  await shot('canvas-after');
  await ctx.open(`?project=shop&view=release-board&${T}&side=before`);
  const canvasBefore = await canvasText('before');
  await shot('canvas-before');
  check(canvasAfter.includes('Retry queue') && !canvasBefore.includes('Retry queue'), 'canvas: the after side shows the retry queue card, the before side does not');

  // The cross transition: shop's queue exists only in feature-x's transition, which the link reads.
  await open(`?atlas=cross&view=landscape&transition=${CROSS_TRANSITION.id}`);
  check(await app().locator('.atlas-view-stage .atlas-node[data-atlas-el="shop:retry-queue"][data-change="added"]:not([data-ghost])').count() === 1, 'cross: the linked worktree\'s retry queue is drawn, added, not as a missing element');
  await shot('cross-after');

  // A narrow window cuts the title: ellipsized, with its full text on hover, and still no overflow.
  await page.setViewportSize({ width: NARROW[0], height: NARROW[1] });
  await open(`?project=shop&view=system-map&${T}`);
  const narrow = await barMetrics(app());
  metric('narrow bar', narrow);
  check(narrow && narrow.overflow <= 0, `${NARROW.join('x')} bar: no horizontal overflow (${narrow?.overflow}px)`);
  check(narrow && narrow.cut && narrow.ellipsis && narrow.title.startsWith(TRANSITION.title), `${NARROW.join('x')} bar: the title is ellipsized and carries its full text as a title`);
  await shot('bar-narrow');
}
