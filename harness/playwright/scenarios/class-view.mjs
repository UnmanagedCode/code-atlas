// Class views on the `classes` project's `class-model` (14 types, four languages, every relation kind) at 1920×1080, 2560×1440 and
// 3440×1440: the picture is whole (not cropped), no type box overlaps another, every relation is drawn with its UML end, no line
// crosses a type it does not join, a drifted member reads differs and a deleted one missing (the class view's own statuses, while the
// element on the same class reads changed), Kotlin items carry the approximate mark, a click selects a type and opens its Inspector,
// and the module's drill opens the view. In transition mode (`class-change`): the added type, edited members and relation changes
// are marked, removed ones drawn in place. Prints a `metrics` line per step.
import { boxOverlaps, effectivePx, truncated } from '../measure.mjs';
import { CLASS_TRANSITION, CLASS_VIEW } from '../fixtures/classes.mjs';

const SIZES = [[1920, 1080], [2560, 1440], [3440, 1440]];
const Q = `?project=classes&view=${CLASS_VIEW}`;
const TYPES = 14;
const RELATIONS = 12;
const metric = (step, m) => console.log(`  metrics ${step} ${JSON.stringify(m)}`);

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
    check(await stage.getAttribute('data-atlas-cropped') === null, `${tag}: the picture is whole (not cropped)`);
    check(await boxOverlaps(app(), '.atlas-type') === 0, `${tag}: no type box overlaps another`);
    const e = await edges(app());
    metric(`${tag} edges`, e);
    check(e.drawn === RELATIONS, `${tag}: all ${RELATIONS} relations drawn (${e.drawn})`);
    check(e.marked === RELATIONS, `${tag}: every relation ends in an existing UML marker (${e.marked})`);
    check(e.through === 0, `${tag}: no relation line runs through a type it does not join (${e.through})`);
    metric(`${tag} text`, { namePx: await effectivePx(app(), '.atlas-type-name'), rowPx: await effectivePx(app(), '.atlas-type-row'), zoom: await stage.getAttribute('data-atlas-zoom'), cut: (await truncated(app(), '.atlas-type-text')).length });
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
    check(await changed('added').count() === 1 && await changed('changed').count() === 1 && await changed('removed').count() === 2, `${tag}: one added, one edited and two removed member rows (price, Close)`);
    check(await app().locator('.atlas-type-row[data-atlas-status="planned"]').count() >= 2, `${tag}: rows still to build read planned`);
    const rel = (c) => app().locator(`.react-flow__edge-path[data-change="${c}"]`);
    check(await rel('added').count() === 1 && await rel('removed').count() === 1, `${tag}: the added and the removed relation are marked`);
    check(await boxOverlaps(app(), '.atlas-type') === 0, `${tag}: no overlap with the ghosts drawn`);
    await shot(`transition-${tag}`);
  }
}
