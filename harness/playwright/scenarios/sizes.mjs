// Layout at the sizes people use, measured rather than eyeballed. Standalone, so the page falls back to the system font:
// wider than cc's Geist, the worst case for overflow. Each check names its viewport and route.
const PHONE_AND_TABLET = [[320, 568], [375, 812], [768, 1024]];
const ROUTES = [
  { name: 'overview', q: '?project=shop', ready: (app) => app.getByText('Drifted views').waitFor() },
  { name: 'map', q: '?project=shop&view=system-map', ready: (app) => app.locator('.react-flow__node-element').first().waitFor() },
  { name: 'canvas', q: '?project=shop&view=release-board', ready: (app) => app.locator('iframe').waitFor() },
];

const overflowX = (frame) => frame.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function canvasFrame(ctx) {
  for (let i = 0; i < 100; i++) {
    const f = ctx.canvas();
    if (f) {
      await f.locator('[data-atlas-el="payments"].atlas-link').waitFor();
      return f;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('no canvas frame');
}

export default async function sizes(ctx) {
  const { page, check } = ctx;
  const app = () => ctx.app();

  // No horizontal overflow on phones and tablets: the page, and the canvas inside its frame.
  for (const [w, h] of PHONE_AND_TABLET) {
    await page.setViewportSize({ width: w, height: h });
    for (const r of ROUTES) {
      await ctx.open(r.q);
      await r.ready(app());
      check(await overflowX(app()) <= 0, `${w}×${h} ${r.name}: no horizontal overflow (${await overflowX(app())}px)`);
      if (r.name === 'canvas') {
        const frame = await canvasFrame(ctx);
        check(await overflowX(frame) <= 0, `${w}×${h} canvas frame: no horizontal overflow (${await overflowX(frame)}px)`);
        if (w === 375) {
          const overlaps = await frame.evaluate(() => {
            const boxes = [...document.querySelectorAll('.atlas-node')].map((e) => e.getBoundingClientRect());
            let n = 0;
            for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
              const a = boxes[i]; const b = boxes[j];
              if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) n++;
            }
            return n;
          });
          check(overlaps === 0, `375 canvas: no two cards overlap (${overlaps})`);
          await ctx.shot('canvas-375');
        }
      }
    }
    await ctx.open('?project=shop&view=system-map');
    await ROUTES[1].ready(app());
    await ctx.shot(`map-${w}`);
  }

  // A short window still shows the whole map after the fit.
  await page.setViewportSize({ width: 1280, height: 300 });
  await ctx.open('?project=shop&view=system-map');
  await ROUTES[1].ready(app());
  const outside = await app().evaluate(() => {
    const s = document.querySelector('.atlas-map').getBoundingClientRect();
    return [...document.querySelectorAll('.react-flow__node-element')].filter((e) => {
      const b = e.getBoundingClientRect();
      return b.left < s.left - 0.5 || b.top < s.top - 0.5 || b.right > s.right + 0.5 || b.bottom > s.bottom + 0.5;
    }).length;
  });
  check(outside === 0, `1280×300 map: every node inside the stage after the fit (${outside} outside)`);
  await ctx.shot('map-1280x300');

  // The header's Legend stays inside a short window.
  await app().getByRole('button', { name: 'Legend', exact: true }).first().click();
  const pop = app().locator('[data-slot="popover-content"]');
  await pop.waitFor();
  const inside = (b, vw, vh) => b.x >= 0 && b.y >= 0 && b.x + b.width <= vw + 0.5 && b.y + b.height <= vh + 0.5;
  check(inside(await pop.boundingBox(), 1280, 300), '1280×300: the legend popover fits the window');
  await page.keyboard.press('Escape');

  // With the Inspector open, the zoom controls stay clickable.
  await page.setViewportSize({ width: 1440, height: 900 });
  await ctx.open('?project=shop&view=system-map&el=orders');
  await app().getByRole('complementary', { name: 'Element Orders' }).waitFor();
  const [insp, controls] = await Promise.all([app().locator('.atlas-inspector').boundingBox(), app().getByRole('group', { name: 'Zoom' }).boundingBox()]);
  check(controls && controls.x + controls.width <= insp.x, '1440: the zoom controls sit left of the Inspector');

  // The atlas tabs fit their list, in the sidebar and in the phone drawer.
  const tabsFit = () => app().evaluate(() => {
    const lists = [...document.querySelectorAll('[data-slot="tabs-list"]')].filter((l) => l.getClientRects().length);
    return lists.map((l) => {
      const r = l.getBoundingClientRect();
      return Math.max(l.scrollWidth - l.clientWidth, ...[...l.children].map((c) => c.getBoundingClientRect().right - r.right));
    });
  });
  // …and no label is cut short.
  const truncated = () => app().evaluate(() => [...document.querySelectorAll('[data-slot="tabs-list"] .truncate')]
    .filter((s) => s.getClientRects().length && s.scrollWidth > s.clientWidth + 0.5).map((s) => s.textContent));
  const sidebar = await tabsFit();
  check(sidebar.length === 1 && sidebar[0] <= 0.5, `1440 sidebar: all four tabs inside their list (${sidebar})`);
  check((await truncated()).length === 0, `1440 sidebar: no tab label truncated (${await truncated()})`);
  await page.setViewportSize({ width: 320, height: 568 });
  await app().getByRole('button', { name: 'Open navigation' }).click();
  await app().getByRole('dialog').getByRole('tablist').waitFor();
  const drawer = await tabsFit();
  check(drawer.length >= 1 && Math.max(...drawer) <= 0.5, `320 drawer: all four tabs inside their list (${drawer})`);
  check((await truncated()).length === 0, `320 drawer: no tab label truncated (${await truncated()})`);
  await ctx.shot('drawer-320');
  await page.keyboard.press('Escape');

  // The legend at phone width.
  await app().getByRole('button', { name: 'Legend', exact: true }).first().click();
  await pop.waitFor();
  check(inside(await pop.boundingBox(), 320, 568), '320: the legend popover fits the window');
  await ctx.shot('legend-320');
}
