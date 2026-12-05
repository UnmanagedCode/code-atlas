// The drill trail (docs/protocol.md → Deep links, docs/features.md → The viewer page): seven levels deep, the header
// breadcrumb keeps the path (the atlas, a `…` menu for the older levels, the last TRAIL_TAIL levels, the current view),
// every level returns to its view, a loop back to an ancestor cuts the trail, and a reload or a copied link restores it.
// Run at 1920×1080 and 2560×1440: the collapse rule is the same at both, and nothing may overflow or clip.
import { TRAIL_LONG_TITLE, TRAIL_TITLES } from '../fixtures/trail.mjs';

const SIZES = [{ width: 1920, height: 1080 }, { width: 2560, height: 1440 }];
const T = (i) => TRAIL_TITLES[i - 1];
const trailOf = (search) => new URLSearchParams(search).getAll('trail');

export default async function trail(ctx) {
  const { page, check, shot } = ctx;
  const app = () => ctx.app();
  const nav = () => app().getByRole('navigation', { name: 'Breadcrumb' });
  const labels = () => nav().getByRole('listitem').evaluateAll((lis) => lis.map((li) => (li.textContent ?? '').trim()));
  const atLevel = async (i) => { await app().getByRole('heading', { level: 2, name: T(i) }).waitFor(); };
  const drillDown = async (from) => {
    await app().locator(`.atlas-node[data-atlas-el="gate-${from}"]`).click();
    await atLevel(from + 1);
  };
  const levelIds = (from, to) => Array.from({ length: to - from + 1 }, (_, k) => `level-${from + k}`);

  /** Nothing in the breadcrumb overflows; every label is whole except the one deliberately long title, which is cut and has a hover title. */
  const legible = async (size) => {
    const m = await nav().evaluate((n, long) => ({
      navOverflow: n.scrollWidth - n.clientWidth,
      cut: [...n.querySelectorAll('button[title], span[title]')].filter((e) => e.scrollWidth > e.clientWidth + 0.5).map((e) => ({ text: e.textContent, title: e.getAttribute('title'), isLong: e.textContent === long })),
    }), TRAIL_LONG_TITLE);
    check(m.navOverflow <= 0, `${size}: the breadcrumb does not overflow its row (${m.navOverflow}px)`);
    check(m.cut.every((c) => c.isLong && c.title === TRAIL_LONG_TITLE) && m.cut.length === 1, `${size}: only the long title is ellipsized, and it carries its full name as a title (${JSON.stringify(m.cut.map((c) => c.text?.slice(0, 20)))})`);
  };

  for (const size of SIZES) {
    const tag = `${size.width}x${size.height}`;
    await page.setViewportSize(size);
    await ctx.open('?project=deep&view=level-1');
    await atLevel(1);
    check((await labels()).join('|') === `deep|${T(1)}`, `${tag}: a link without a trail shows atlas › view`);
    for (let i = 1; i < 7; i++) await drillDown(i);

    check(JSON.stringify(trailOf(await ctx.search())) === JSON.stringify(levelIds(1, 6)), `${tag}: the URL holds the trail in order`);
    check((await labels()).join('|') === ['deep', '', T(4), T(5), T(6), T(7)].join('|'), `${tag}: deep › … › last three › current`);
    await legible(tag);
    await shot(`long-trail-${tag}`);

    await nav().getByRole('button', { name: 'Show 3 hidden levels' }).click();
    const items = app().getByRole('menuitem');
    check((await items.allTextContents()).join('|') === [T(1), T(2), T(3)].join('|'), `${tag}: the … menu lists the older levels in order`);
    const box = await app().getByRole('menu').boundingBox();
    check(box && box.x >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height, `${tag}: the open menu lies inside the window`);
    await shot(`hidden-levels-${tag}`);

    // A hidden level returns to it and cuts the trail there.
    await items.filter({ hasText: T(2) }).click();
    await atLevel(2);
    check((await ctx.search()) === '?project=deep&view=level-2&trail=level-1', `${tag}: choosing a hidden level cuts the trail there`);
    check((await labels()).join('|') === `deep|${T(1)}|${T(2)}`, `${tag}: and the breadcrumb follows`);

    // Back down to level 7, then a tail crumb.
    for (let i = 2; i < 7; i++) await drillDown(i);
    await nav().getByRole('button', { name: T(5) }).click();
    await atLevel(5);
    check(JSON.stringify(trailOf(await ctx.search())) === JSON.stringify(levelIds(1, 4)), `${tag}: a tail crumb cuts the trail there`);
    for (let i = 5; i < 7; i++) await drillDown(i);

    // The loop drills back to level 3, an ancestor: the path is cut back to it.
    await app().locator('.atlas-node[data-atlas-el="loop"]').click();
    await atLevel(3);
    check((await ctx.search()) === '?project=deep&view=level-3&trail=level-1&trail=level-2', `${tag}: drilling back to an ancestor cuts the trail to its ancestors`);
    for (let i = 3; i < 7; i++) await drillDown(i);

    // A reload and a copied link restore the same crumbs.
    const before = await labels();
    const copied = await ctx.search();
    await page.reload();
    await atLevel(7);
    check((await labels()).join('|') === before.join('|'), `${tag}: a reload keeps the crumbs`);
    await ctx.open(copied);
    await atLevel(7);
    check((await labels()).join('|') === before.join('|'), `${tag}: a copied link shows the same crumbs`);

    // The atlas crumb starts over.
    await nav().getByRole('button', { name: 'deep' }).click();
    await app().getByRole('heading', { level: 1, name: 'Code Atlas' }).waitFor();
    check((await ctx.search()) === '?project=deep', `${tag}: the atlas crumb drops the trail`);
  }
}
