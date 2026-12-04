// Deep links (docs/protocol.md → Deep links, Drill-down), embedded under cc's real bridge: a menu item's ccProject /
// ccWorktree are rewritten to the canonical query and reported; a canonical link opens the inspector; drilling a
// project:id element from the cross atlas switches to that project; cc's navigate arrives as popstate.
export const options = { embedded: true };

export default async function deeplink(ctx) {
  const { check, page } = ctx;
  const app = () => ctx.app();
  const route = () => page.evaluate(() => window.__route);

  await ctx.open('?ccProject=shop&ccWorktree=feature-x');
  await app().getByRole('heading', { name: 'feature-x' }).waitFor();
  check(await ctx.search() === '?project=shop&worktree=feature-x', 'menu keys are rewritten to the canonical query');
  await page.waitForFunction(() => window.__route === '/?project=shop&worktree=feature-x');
  check(await route() === '/?project=shop&worktree=feature-x', 'the bridge reports the canonical route');
  await ctx.shot('menu-item');

  await ctx.open('?project=shop&view=system-map&el=api');
  await app().getByRole('complementary', { name: 'Element Order API' }).waitFor();
  check(await app().getByRole('button', { name: /Open Checkout/ }).isVisible(), 'the inspector offers the drill');
  await ctx.shot('inspector-link');

  await ctx.open('?atlas=cross&view=landscape');
  await app().locator('.atlas-node[data-atlas-el="shop:api"]').click();
  await app().getByRole('heading', { level: 2, name: 'Checkout' }).waitFor();
  check(await ctx.search() === '?project=shop&view=checkout-flow', 'drilling a project:id element switches to its project');

  // cc steers an open page with navigate (replaceState + popstate), never a reload.
  await page.evaluate(() => document.getElementById('plugin').contentWindow.postMessage({ cc: 1, type: 'navigate', path: '/?project=shop&view=order-states' }, location.origin));
  await app().getByRole('heading', { level: 2, name: 'Order states' }).waitFor();
  check(await ctx.search() === '?project=shop&view=order-states', 'a navigate message re-routes the page');

  // Below md the sidebar becomes a drawer.
  await page.setViewportSize({ width: 390, height: 844 });
  await app().locator('.atlas-sketch svg').waitFor();
  await ctx.shot('phone');
  await app().getByRole('button', { name: 'Open navigation' }).click();
  await app().getByRole('dialog').getByRole('tree', { name: 'Atlases' }).waitFor();
  await ctx.shot('phone-drawer');
}
