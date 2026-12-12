// Class views on the `classes` project's `class-model` (14 types, four languages, every relation kind) at 1920×1080, 2560×1440 and
// 3440×1440: rows stay at 10px or more (at 1920×1080 the fit stops at the minimum zoom and the view is cropped and pannable), no type box overlaps another, every relation is drawn with its UML end, no line
// crosses a type it does not join, a drifted member reads differs and a deleted one missing (the class view's own statuses, while the
// element on the same class reads changed), Kotlin items carry the approximate mark, a click on a member row opens its code and selects the type, a click on a relation opens its code, a click on a header selects a type and opens its Inspector,
// and the module's drill opens the view. In transition mode (`class-change`): the added type, edited members and relation changes
// are marked, removed ones drawn in place, relation lines take the change's computed stroke colour and each relation kind ends in its own marker. Prints a `metrics` line per step.
import { boxOverlaps, effectivePx, truncated } from '../measure.mjs';
import { CLASS_TRANSITION, CLASS_VIEW } from '../fixtures/classes.mjs';

const SIZES = [[1920, 1080], [2560, 1440], [3440, 1440]];
const Q = `?project=classes&view=${CLASS_VIEW}`;
const TYPES = 14;
const RELATIONS = 12;
const metric = (step, m) => console.log(`  metrics ${step} ${JSON.stringify(m)}`);

/** The computed stroke of each edge path by its change (null = unmarked), and the marker ids the paths reference. */
const paint = (frame) => frame.evaluate(() => [...document.querySelectorAll('.react-flow__edge-path')].map((p) => ({
  change: p.getAttribute('data-change'), stroke: getComputedStyle(p).stroke, dash: getComputedStyle(p).strokeDasharray,
  marker: /url\(#([^)]+)\)/.exec(p.getAttribute('marker-end') ?? p.getAttribute('marker-start') ?? '')?.[1] ?? null,
})));

/** A point on an edge that the edge itself receives (no type box above it), in screen coordinates. */
const edgePoints = (frame) => frame.evaluate(() => {
  const out = [];
  for (const g of document.querySelectorAll('.react-flow__edge')) {
    const path = g.querySelector('.react-flow__edge-path');
    if (!path) continue;
    const m = path.getScreenCTM(); const len = path.getTotalLength();
    for (let f = 0.15; f < 0.9; f += 0.05) {
      const q = path.getPointAtLength(len * f);
      const x = m.a * q.x + m.c * q.y + m.e; const y = m.b * q.x + m.d * q.y + m.f;
      if (document.elementFromPoint(x, y)?.closest('.react-flow__edge') === g) { out.push({ x, y }); break; }
    }
  }
  return out;
});

/** Whether `a` and `b` (selectors) are both on screen and their boxes do not overlap. */
const apart = (frame, a, b) => frame.evaluate(([x, y]) => {
  const [r, q] = [document.querySelector(x)?.getBoundingClientRect(), document.querySelector(y)?.getBoundingClientRect()];
  if (!r || !q) return false;
  return r.right <= q.left || q.right <= r.left || r.bottom <= q.top || q.bottom <= r.top;
}, [a, b]);

/** Relations drawn, those whose marker exists, and lines running through a type box they do not join (screen coordinates). */
const edges = (frame) => frame.evaluate(() => {
  const boxes = new Map([...document.querySelectorAll('.react-flow__node-classType')].map((e) => [e.getAttribute('data-id'), e.getBoundingClientRect()]));
  const paths = [...document.querySelectorAll('.react-flow__edge')];
  let drawn = 0; let marked = 0; let through = 0;
  for (const g of paths) {
    const path = g.querySelector('.react-flow__edge-path');
    if (!path) continue;
    drawn++;
    const ref = path.getAttribute('marker-end') ?? path.getAttribute('marker-start') ?? '';
    const id = /url\(#([^)]+)\)/.exec(ref)?.[1];
    if (id && document.getElementById(id)) marked++;
    const m = path.getScreenCTM();
    const pts = [...(path.getAttribute('d') ?? '').matchAll(/([MLQ])\s*(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((x) => [m.a * Number(x[2]) + m.c * Number(x[3]) + m.e, m.b * Number(x[2]) + m.d * Number(x[3]) + m.f]);
    const [from, to] = [g.getAttribute('data-testid') ?? '', ''];
    void from; void to;
    for (const [id2, r] of boxes) {
      const box = { l: r.left + 3, r: r.right - 3, t: r.top + 3, b: r.bottom - 3 };
      let hit = false;
      for (let i = 0; i + 1 < pts.length && !hit; i++) {
        const [p, q] = [pts[i], pts[i + 1]];
        hit = Math.min(p[0], q[0]) < box.r && Math.max(p[0], q[0]) > box.l && Math.min(p[1], q[1]) < box.b && Math.max(p[1], q[1]) > box.t;
      }
      // A line may touch the two boxes it joins: those are the nearest to its ends.
      const ends = [pts[0], pts[pts.length - 1]];
      const joins = ends.some((e) => e[0] >= r.left - 6 && e[0] <= r.right + 6 && e[1] >= r.top - 6 && e[1] <= r.bottom + 6);
      if (hit && !joins) through++;
      void id2;
    }
  }
  return { drawn, marked, through };
});

export default async function classView(ctx) {
  const { page, check, shot } = ctx;
  const app = () => ctx.app();
  const ready = async () => {
    await app().locator('.atlas-type').first().waitFor();
    await app().locator('[data-atlas-render="ready"]').waitFor();
    await page.waitForTimeout(300);
  };

  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`;
    await page.setViewportSize({ width: w, height: h });
    await ctx.open(Q);
    await ready();
    const stage = app().locator('.atlas-class');
    check(await app().locator('.atlas-type').count() === TYPES, `${tag}: ${TYPES} type boxes`);
    check(await boxOverlaps(app(), '.atlas-type') === 0, `${tag}: no type box overlaps another`);
    const e = await edges(app());
    metric(`${tag} edges`, e);
    check(e.drawn === RELATIONS, `${tag}: all ${RELATIONS} relations drawn (${e.drawn})`);
    check(e.marked === RELATIONS, `${tag}: every relation ends in an existing UML marker (${e.marked})`);
    check(e.through === 0, `${tag}: no relation line runs through a type it does not join (${e.through})`);
    const rowPx = await effectivePx(app(), '.atlas-type-row');
    const cropped = await stage.getAttribute('data-atlas-cropped');
    metric(`${tag} text`, { namePx: await effectivePx(app(), '.atlas-type-name'), rowPx, zoom: await stage.getAttribute('data-atlas-zoom'), cropped, cut: (await truncated(app(), '.atlas-type-text')).length });
    check(rowPx >= 9.95, `${tag}: member rows are at least 10px on screen (${rowPx?.toFixed(1)})`);
    if (w === 1920) check(cropped !== null, `${tag}: the fit stops at the minimum zoom and the view is marked cropped`);
    // The cue: an overview while the picture runs past the stage, none when it fits; it keeps clear of the zoom controls.
    const mini = app().locator('.react-flow__minimap');
    if (cropped !== null) {
      check(await mini.isVisible(), `${tag}: a cropped view shows the overview`);
      const sizes = await app().locator('.react-flow__minimap').evaluate((p) => { const s = p.querySelector('svg').getBoundingClientRect(); return { panel: [p.clientWidth, p.clientHeight], svg: [Math.round(s.width), Math.round(s.height)] }; });
      check(sizes.panel[0] === sizes.svg[0] && sizes.panel[1] === sizes.svg[1], `${tag}: the overview's drawing is the size of its panel, so nothing is clipped (${sizes.svg} in ${sizes.panel})`);
      check(await apart(app(), '.react-flow__minimap', '.atlas-stage-controls'), `${tag}: the overview does not touch the zoom controls`);
      const m = await mini.boundingBox();
      check(m !== null && m.x >= 0 && m.y >= 0 && m.x + m.width <= w && m.y + m.height <= h, `${tag}: the overview is inside the window`);
    } else check(await mini.count() === 0, `${tag}: a view that fits shows no overview`);
    await shot(`fit-${tag}`);
  }

  // Status: the drifted member differs, the deleted one is missing, the Kotlin items are approximate, the stale ones carry their reason.
  await page.setViewportSize({ width: 2560, height: 1440 });
  await ctx.open(Q);
  await ready();
  const row = (status) => app().locator(`.atlas-type-row[data-atlas-status="${status}"]`);
  check(await row('differs').count() === 1 && (await row('differs').first().innerText()).includes('addLine'), 'the member whose signature drifted reads differs');
  check(await row('missing').count() === 1 && (await row('missing').first().innerText()).includes('count'), 'the deleted member reads missing');
  check(await app().locator('.atlas-type .atlas-approximate').count() >= 4, 'Kotlin types and members carry the approximate mark');
  check(await app().locator('.atlas-type-row[data-atlas-status="ok"]').count() > 30, 'the members that match read ok');
  check((await app().locator('.atlas-view-stage').getAttribute('data-atlas-render')) === 'ready', 'the stage reports ready');
  check(await app().locator('h2').first().locator('xpath=following::*[contains(@class,"atlas-badge")][1]').getAttribute('data-status') === 'missing', 'the view reads missing (its worst item)');

  // Relation kinds: one marker per UML end and dashing per kind (unmarked, so the plain markers).
  const plain = await paint(app());
  const ends = new Set(plain.map((e) => e.marker));
  check(ends.size === 4 && [...ends].every((m) => /^atlas-class-(triangle|diamond|diamond-hollow|open)$/.test(m ?? '')), `relations end in the four UML markers, plain colour (${[...ends]})`);
  check(plain.some((e) => e.dash !== 'none') && plain.some((e) => e.dash === 'none'), 'implements and uses lines are dashed, the others solid');

  // A click on a member row opens its code and selects its type; a click on a relation opens its code.
  const opened0 = (await ctx.opened()).length;
  await app().locator('.atlas-type[data-atlas-type="order"] .atlas-type-row').first().click();
  check((await ctx.opened()).length === opened0 + 1, 'a click on a member row opens its code');
  check((await ctx.search()).includes('el=order'), 'and selects its type');
  await app().getByRole('button', { name: 'Close inspector' }).click();
  await page.waitForTimeout(500);
  const before = (await ctx.opened()).length;
  let relationOpened = false;
  for (const pt of await edgePoints(app())) {
    await page.mouse.move(pt.x, pt.y);
    await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(80);
    if ((await ctx.opened()).length > before) { relationOpened = true; break; }
  }
  check(relationOpened, 'a click on a relation line opens its code');
  await ctx.open(Q);
  await ready();

  // Click a type: it is selected (route el) and its Inspector opens, with the member statuses.
  // The header: a click on a member row opens its code instead.
  await app().locator('.atlas-type[data-atlas-type="order"] .atlas-type-head').click();
  await app().getByRole('complementary', { name: 'Type Order' }).waitFor();
  check((await ctx.search()).includes('el=order'), 'a click selects the type in the route');
  check(await app().locator('[data-member-status="differs"]').count() === 1, 'the Inspector lists the drifted member as differs');
  await shot('inspector');
  await app().getByRole('button', { name: 'Close inspector' }).click();

  // The same class on a map: the module element reads changed (a body edit), where the class view's own items stay ok.
  await ctx.open('?project=classes&view=classes-map');
  await app().locator('.react-flow__node-element').first().waitFor();
  await page.waitForTimeout(300);
  check(await app().locator('.atlas-node[data-atlas-el="order-model"]').getAttribute('data-atlas-status') === 'changed', 'the element on Order reads changed: a body edit counts for an element');
  check(await app().locator('.react-flow__minimap').count() === 0, 'a map draws no overview');
  check(await app().locator('.atlas-node[data-atlas-el="cart-ui"] .atlas-approximate').count() === 1, 'the Kotlin-anchored element carries the approximate mark');
  await shot('map-approximate');
  await app().locator('.atlas-node[data-atlas-el="order-model"]').click();
  await ready();
  check((await ctx.search()).includes(`view=${CLASS_VIEW}`), 'the module drills into its class view');

  // Transition: the diff of the after side.
  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`;
    await page.setViewportSize({ width: w, height: h });
    await ctx.open(`${Q}&transition=${CLASS_TRANSITION.id}`);
    await ready();
    const type = (id) => app().locator(`.atlas-type[data-atlas-type="${id}"]`);
    check(await type('invoice').getAttribute('data-change') === 'added', `${tag}: the added type is marked new`);
    check(await type('order').getAttribute('data-change') === 'changed', `${tag}: the edited type is marked edited`);
    check(await type('ledger').getAttribute('data-change') === 'changed', `${tag}: the type that loses a member is marked edited`);
    const changed = (c) => app().locator(`.atlas-type-row[data-change="${c}"]`);
    check(await changed('added').count() === 2 && await changed('changed').count() === 1 && await changed('removed').count() === 2, `${tag}: two added, one edited and two removed member rows (invoice, refund, total, price, Close)`);
    check(await app().locator('.atlas-type-row[data-atlas-status="planned"]').count() >= 2, `${tag}: rows still to build read planned`);
    // A member keeps its own status in the diff: `ship` is ok in the code (the item of its own), the added `invoice()` is planned.
    const rowOf = (type, name) => app().locator(`.atlas-type[data-atlas-type="${type}"] .atlas-type-row`).filter({ hasText: name }).first();
    check(await rowOf('order', 'ship(').getAttribute('data-atlas-status') === 'ok', `${tag}: the unchanged member ship reads ok, not the status of the added invoice`);
    check(await rowOf('order', 'invoice()').getAttribute('data-atlas-status') === 'planned', `${tag}: the added member invoice reads planned`);
    // `refund()` is also claimed by another base view (code lacks it): new to this view, so planned, muted, with no drift dot.
    const refund = rowOf('order', 'refund()');
    check(await refund.getAttribute('data-change') === 'added' && await refund.getAttribute('data-atlas-status') === 'planned', `${tag}: the added member refund is new and planned`);
    check(await refund.evaluate((e) => getComputedStyle(e).fontStyle) === 'italic' && await refund.locator('.atlas-dot').count() === 0, `${tag}: the planned refund row is italic and has no drift dot`);
    // The row tags sit at the left of their row: inside the window even where the box is cut at the edge.
    const tags = await app().locator('.atlas-type[data-atlas-type="order"] .atlas-type-row > .atlas-change-tag').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: innerWidth, h: innerHeight }; }));
    check(tags.length === 4 && tags.every((r) => r.l >= 0 && r.r <= r.w && r.t >= 0 && r.b <= r.h), `${tag}: the four row tags of the edited type are inside the window (${tags.length})`);
    // One count: the bar's chips, the tab badge and the Build panel read the same entries.
    const chips = await page.evaluate(() => { const n = (s) => document.querySelector(s)?.textContent ?? ''; return { built: n('[data-verdict="resolved"]'), pending: n('[data-verdict="pending"]'), diverged: n('.atlas-verdict-chip[data-verdict="diverged"]') }; });
    const badge = Number((await app().getByRole('tab', { name: /Build/ }).innerText()).replace(/\D+/g, ''));
    const num = (t) => Number(/\d+/.exec(t)?.[0] ?? 0);
    check(badge === num(chips.pending) + num(chips.diverged), `${tag}: the Build badge (${badge}) is the bar's to-build plus diverged (${chips.pending} / ${chips.diverged})`);
    if (w === 1920) {
      await app().getByRole('tab', { name: /Build/ }).click();
      const panel = await app().getByText(/built as the transition shows them/).innerText();
      check(num(panel) === num(chips.built) && new RegExp(`${num(chips.pending)} to build`).test(panel) && new RegExp(`${num(chips.diverged)} diverged`).test(panel), `${tag}: the Build panel says what the bar says (${panel})`);
      check(await app().getByText(/Invoice — (uses|composes|aggregates|inherits|implements) /).count() >= 1, `${tag}: a relation entry reads From — kind To`);
      await app().getByRole('tab', { name: 'Views' }).click();
      await page.waitForTimeout(300);
    }
    const rel = (c) => app().locator(`.react-flow__edge-path[data-change="${c}"]`);
    check(await rel('added').count() === 1 && await rel('removed').count() === 1, `${tag}: the added and the removed relation are marked`);
    const lines = await paint(app());
    const stroke = (c) => lines.filter((l) => l.change === c).map((l) => l.stroke);
    const plainStroke = lines.find((l) => l.change === null)?.stroke;
    check(stroke('added').length === 1 && stroke('removed').length === 1 && stroke('added')[0] !== plainStroke && stroke('removed')[0] !== plainStroke && stroke('added')[0] !== stroke('removed')[0], `${tag}: the added and removed relation lines take their own stroke colour (${stroke('added')} / ${stroke('removed')} / plain ${plainStroke})`);
    check(lines.filter((l) => l.change === 'added' || l.change === 'removed').every((l) => /-(added|removed)$/.test(l.marker ?? '')), `${tag}: marked relations end in the marker of their change`);
    check(await app().locator('.atlas-type-row > .atlas-change-tag').count() === 5, `${tag}: each changed member row carries its change tag`);
    check(await boxOverlaps(app(), '.atlas-type') === 0, `${tag}: no overlap with the ghosts drawn`);
    if (w === 1920) {
      await type('order').locator('.atlas-type-head').click();
      await app().getByRole('complementary', { name: 'Type Order' }).waitFor();
      const planned = await app().locator('[data-member-status="planned"]').allInnerTexts();
      check(planned.length === 3 && ['invoice', 'total', 'refund'].every((n) => planned.some((t) => t.includes(n))), `${tag}: the Inspector reads exactly the edited total and the added invoice and refund as planned (${planned.length})`);
      check(await app().locator('[data-member-status="ok"]', { hasText: 'ship' }).count() === 1, `${tag}: the Inspector reads ship as ok`);
      check(await apart(app(), '.react-flow__minimap', '.atlas-inspector'), `${tag}: the overview keeps clear of the open Inspector`);
      await shot(`transition-inspector-${tag}`);
      await app().getByRole('button', { name: 'Close inspector' }).click();
    }
    await shot(`transition-${tag}`);
  }
}
