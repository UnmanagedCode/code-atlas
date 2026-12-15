// The golden path, embedded in a cc-like host: landing (atlas checkouts only) → shop overview → map (stale badges, groups,
// inspector, drill) → flows → sketches → canvas → drift and problems → empty and unreachable projects by deep link →
// cross atlas → legend → All projects back to the landing.
export const options = { embedded: true };

export default async function golden(ctx) {
  const { check, shot } = ctx;
  const app = () => ctx.app();

  await ctx.open();
  await app().getByRole('heading', { name: 'Pick an atlas' }).waitFor();
  await app().getByRole('button', { name: /^shop/ }).filter({ hasText: 'views' }).waitFor();
  // Only checkouts with an atlas are listed: billing has none, ledger's machine is down.
  const cards = app().getByRole('list', { name: 'Atlases' });
  const tree = app().getByRole('tree', { name: 'Atlases' });
  for (const name of ['billing', 'ledger']) {
    check(await cards.getByRole('button', { name: new RegExp(`^${name}`) }).count() === 0, `${name} has no landing card`);
    check(await tree.getByRole('button', { name: new RegExp(`^${name}`) }).count() === 0, `${name} has no tree row`);
  }
  check(await tree.getByRole('button', { name: /No atlas/ }).count() === 0, 'the tree has no "No atlas" group');
  check(await app().getByRole('button', { name: 'All projects' }).count() === 0, 'the landing offers no All projects control');
  // Every card reserves its summary row, so filling in counts and badges never changes a card's height.
  const heights = await cards.getByRole('button').evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect().height));
  check(new Set(heights).size === 1, `every landing card has one height, badges or not (${[...new Set(heights)].join(', ')})`);
  await shot('landing');

  // An out-of-tree project's worktree is tagged with its mode.
  await app().getByRole('tree', { name: 'Atlases' }).getByRole('button', { name: 'Expand samples worktrees' }).click();
  const wip = app().getByRole('tree', { name: 'Atlases' }).getByRole('button', { name: /^wip/ });
  await wip.waitFor();
  await app().getByRole('tree', { name: 'Atlases' }).getByRole('button', { name: /^wip.*out-of-tree/ }).waitFor();
  check(/out-of-tree/.test(await wip.innerText()), 'the worktree whose .atlas is a link carries the out-of-tree tag');
  const samples = app().getByRole('tree', { name: 'Atlases' }).getByRole('button', { name: /^samples/ });
  check(/out-of-tree/.test(await samples.innerText()), 'the main checkout of an out-of-tree project carries the out-of-tree tag too');
  await shot('out-of-tree-tree');

  await app().getByRole('tree', { name: 'Atlases' }).getByRole('button', { name: /^shop/ }).click();
  await app().getByRole('heading', { name: 'shop' }).waitFor();
  await app().getByText('Drifted views').waitFor();
  await app().locator('.atlas-badge').first().waitFor();
  await shot('overview');

  // The map: groups, kinds, a stale badge on the changed element.
  await app().getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'System map' }).click();
  await app().locator('.react-flow__node-element').first().waitFor();
  await app().locator('.atlas-group-label', { hasText: 'Shop platform' }).waitFor();
  const orders = app().locator('.atlas-node[data-atlas-el="orders"]');
  check(await orders.getAttribute('data-atlas-status') === 'changed', 'the edited element is changed');
  check(await orders.locator('.atlas-badge').innerText() === 'changed', 'and carries a changed badge');
  check(await app().locator('.atlas-node[data-atlas-el="payments"] .atlas-badge').innerText() === 'missing', 'the element whose symbol was deleted is missing');
  check(await app().locator('.atlas-group-label').count() === 3, 'boundary and layer groups are labelled');
  await shot('map');

  // A node click opens its code (the bridge claims the link) and the inspector.
  await orders.click();
  await app().getByRole('complementary', { name: 'Element Orders' }).waitFor();
  const opened = await ctx.opened();
  const u = opened.length === 1 ? new URL(opened[0]) : null;
  const q = u?.hash.startsWith('#open/file/?') ? new URLSearchParams(u.hash.slice('#open/file/?'.length)) : null;
  check(u?.host === 'cc.internal' && q?.get('project') === 'shop' && q.get('path') === 'api/orders.js' && /^\d+$/.test(q.get('line') ?? ''), `the click handed cc an #open/file/ link for the primary anchor (${opened[0]})`);
  check((await ctx.search()).includes('el=orders'), 'the element is selected in the URL');
  await shot('inspector');

  // A drill node goes to its view.
  await app().locator('.atlas-node[data-atlas-el="api"]').click();
  await app().getByRole('heading', { level: 2, name: 'Checkout' }).waitFor();
  check((await ctx.search()).includes('view=checkout-flow'), 'drilling changed the view');
  await app().locator('.atlas-flow-label').first().waitFor();
  check(await app().locator('.atlas-flow-label .atlas-badge[data-status="missing"]').count() === 1, 'the anchored step on the deleted symbol is badged');
  await shot('sequence');

  await app().getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Order fulfilment' }).click();
  await app().locator('.atlas-flow-card').first().waitFor();
  await shot('swimlane');

  await app().getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Order states' }).click();
  await app().locator('.atlas-sketch svg').waitFor();
  const stateLinks = await app().locator('.atlas-sketch .atlas-link:not(.atlas-sketch-edge)').count();
  check(stateLinks === 3, `every mapped state is linked (${stateLinks})`);
  await shot('sketch-state');

  await app().getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Request path' }).click();
  await app().locator('.atlas-sketch svg').waitFor();
  check(await app().locator('.atlas-sketch .atlas-link:not(.atlas-sketch-edge)').count() === 6, 'every mapped flowchart node is linked');
  await shot('sketch-flowchart');

  // The canvas: toolkit badges inside the frame, the theme mirrored.
  await app().getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Release 2.4 board' }).click();
  await app().locator('iframe[title="Release 2.4 board"]').waitFor();
  const frame = await waitFor(() => ctx.canvas());
  await frame.locator('[data-atlas-el="payments"] .atlas-badge').waitFor();
  check(await frame.locator('[data-atlas-anchor="api/orders.js#priceOrder"]').getAttribute('data-atlas-status') === 'changed', 'the canvas anchor link carries its status');
  const dark = await frame.evaluate(() => document.documentElement.classList.contains('dark'));
  check(dark === (ctx.theme === 'dark'), 'the canvas follows the viewer\'s theme');
  await frame.locator('[data-atlas-el="api"]').click();
  await app().getByRole('heading', { level: 2, name: 'Checkout' }).waitFor();
  check((await ctx.search()).includes('view=checkout-flow'), 'a canvas element drills through the host');
  await app().getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Release 2.4 board' }).click();
  await (await waitFor(() => ctx.canvas())).locator('[data-atlas-el="payments"] .atlas-badge').waitFor();
  await shot('canvas');

  await app().getByRole('tab', { name: /Drift/ }).click();
  await app().getByRole('tabpanel').getByText('api/payments.js#charge').first().waitFor();
  await shot('drift');

  await app().getByRole('tab', { name: /Problems/ }).click();
  await shot('problems');

  // Unlisted checkouts still open by deep link: a project without an atlas, then one whose machine is down.
  await ctx.open('?project=billing');
  await app().getByRole('heading', { name: 'No atlas in billing yet' }).waitFor();
  await shot('empty');

  await ctx.open('?project=ledger');
  await app().getByRole('heading', { name: /machine can't be reached/ }).waitFor();
  await shot('unreachable');

  // The cross atlas: project elements by reference.
  await app().getByRole('tree').getByRole('button', { name: /^Cross-project/ }).click();
  await app().getByRole('tab', { name: 'Views' }).click();
  await app().getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Landscape' }).click();
  await app().locator('.atlas-node[data-atlas-el="shop:api"]').waitFor();
  await shot('cross-map');

  await app().getByRole('button', { name: 'Legend', exact: true }).first().click();
  await app().getByRole('dialog').getByText('Stale: the code moved on').waitFor();
  await shot('legend');
  await ctx.page.keyboard.press('Escape');

  // The way back: from inside an atlas, All projects returns to the landing.
  await app().getByRole('button', { name: 'All projects' }).click();
  await app().getByRole('heading', { name: 'Pick an atlas' }).waitFor();
  check(await ctx.search() === '', 'All projects leaves an empty query (the landing route)');
  await shot('back-to-projects');
}

async function waitFor(fn, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}
