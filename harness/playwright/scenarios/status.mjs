// A view's status is honest: a never-stamped view reads unverified, and a sketch whose Mermaid does not parse reads invalid,
// on the Views list, the overview cards and the view's own page.
export default async function status(ctx) {
  const { check, shot } = ctx;
  await ctx.open('?project=shop');
  const app = ctx.app();
  await app.getByRole('heading', { name: 'shop' }).waitFor();
  const list = app.getByRole('navigation', { name: 'Views' });
  const dotOf = (title) => list.getByRole('button', { name: new RegExp(title) }).locator('.atlas-dot').getAttribute('data-status');
  await list.getByRole('button', { name: /Draft map/ }).waitFor();
  check(await dotOf('Broken sketch') === 'invalid', 'the Views list marks the unparseable sketch invalid');
  check(await dotOf('Draft map') === 'unverified', 'the Views list marks the never-stamped view unverified');
  const card = (id) => app.locator('main button', { hasText: id }).filter({ has: app.locator('.atlas-badge') }).first().locator('.atlas-badge').getAttribute('data-status');
  check(await card('broken-sketch') === 'invalid', 'the overview card of the unparseable sketch is badged invalid');
  check(await card('draft-map') === 'unverified', 'the overview card of the never-stamped view is badged unverified');
  await shot('overview');

  await list.getByRole('button', { name: /Draft map/ }).click();
  await app.getByRole('heading', { level: 2, name: 'Draft map' }).waitFor();
  await app.getByText('Never verified').first().waitFor();
  check(await app.locator('.atlas-badge[data-status="unverified"]').count() > 0, 'the view page badge reads unverified');
  await shot('draft-map');

  await list.getByRole('button', { name: /Broken sketch/ }).click();
  await app.getByRole('heading', { level: 2, name: 'Broken sketch' }).waitFor();
  await app.getByText('SKETCH_PARSE_ERROR').first().waitFor();
  check(await app.locator('.atlas-badge[data-status="invalid"]').count() > 0, 'the view page badge reads invalid');
  await shot('broken-sketch');
}
