// What a stale badge says: the size of a change (one edited line in a large class), its diff, a stamp taken over uncommitted
// changes, a stamp whose commit a rebase orphaned, and a stamp a worktree took of a shared atlas. Standalone. In the `drift` and
// `samples` projects (seed.mjs).
import { STAMPED_FROM_WIP } from '../seed.mjs';

export default async function driftDetail(ctx) {
  const { check } = ctx;
  const app = () => ctx.app();
  const text = (loc) => loc.innerText();
  const mapReady = () => app().locator('.react-flow__node-element').first().waitFor();

  // The inspector on the large class: a size line, then the diff behind a toggle.
  await ctx.open('?project=drift&view=store-map&el=store');
  const inspector = app().getByRole('complementary', { name: 'Element Row store' });
  await inspector.waitFor();
  await mapReady();
  const size = await text(inspector);
  check(/\+1 −0 of \d+ lines, in Store\.method27/.test(size), `the inspector says how much changed and where (${size.match(/\+1[^\n]*/)?.[0]})`);
  check(await inspector.getByText('Show diff').isVisible(), 'the diff is offered behind a toggle');
  await ctx.shot('inspector-size');
  await inspector.getByText('Show diff').click();
  const diff = inspector.locator('details pre');
  await diff.waitFor();
  check(/\+\s+audit\(id\);/.test(await text(diff)), 'the diff shows the added line');
  const box = await diff.boundingBox();
  const panel = await inspector.boundingBox();
  check(!!box && !!panel && box.x >= panel.x - 1 && box.x + box.width <= panel.x + panel.width + 1, 'the diff stays inside the inspector');
  await ctx.shot('inspector-diff');

  // A stamp whose commit a rebase orphaned: the sha is muted and says so; the diff still comes from the blob.
  await ctx.open('?project=drift&view=report-map&el=reports');
  await app().getByRole('complementary', { name: 'Element Reports' }).waitFor();
  await mapReady();
  const orphaned = await text(app().getByText(/Verified/));
  check(/not on this branch/.test(orphaned), `the header flags an orphaned stamp commit (${orphaned})`);
  check(/\+2 −1 of \d+ lines, in build/.test(await text(app().getByRole('complementary', { name: 'Element Reports' }))), 'its changed anchor still reports a size');
  await ctx.shot('orphaned');

  // A stamp over an untracked file.
  await ctx.open('?project=drift&view=audit-map');
  await mapReady();
  const dirty = await text(app().getByText(/Verified/));
  check(/\+ uncommitted/.test(dirty) && !/not on this branch/.test(dirty), `the header flags a stamp over uncommitted changes (${dirty})`);
  await ctx.shot('uncommitted');

  // A stamped view rearranged since: the header says so, and the badge and the legend give unverified its meaning.
  await ctx.open('?project=drift&view=moved-map');
  await mapReady();
  const moved = await text(app().getByText(/Rearranged since verified/));
  check(!/^Verified/.test(moved), `the header calls a rearranged view rearranged, not verified (${moved})`);
  const badge = await app().locator('.atlas-badge[data-status="unverified"]').first().getAttribute('title');
  check(/rearranged/.test(badge ?? ''), `the unverified badge's meaning covers rearranged views (${badge})`);
  await ctx.shot('rearranged');
  await app().getByRole('button', { name: 'Legend', exact: true }).first().click();
  check(await app().getByRole('dialog').getByText(/Not stamped since it was written or rearranged/).isVisible(), 'the legend gives the new meaning of unverified');
  await ctx.shot('rearranged-legend');

  // The drift tab lists the size beside each changed anchor.
  await ctx.open('?project=drift');
  await app().getByRole('tab', { name: /Drift/ }).click();
  // The check behind the tab loads after the page does: wait for its first size line before reading.
  await app().getByRole('tabpanel').getByText(/of \d+ lines/).first().waitFor();
  const drift = await text(app().getByRole('tabpanel'));
  check(/\+1 −0 of \d+ lines, in Store\.method27/.test(drift), 'the drift tab shows the size of the change');
  await ctx.shot('drift-tab');

  // A stamp a worktree took of a shared atlas (samples): the header names the worktree.
  await ctx.open(`?project=samples&view=${STAMPED_FROM_WIP}`);
  await app().locator('.atlas-sketch svg').waitFor();
  const wip = await text(app().getByText(/Verified/));
  check(/in worktree wip/.test(wip), `the header names the worktree that stamped a shared atlas (${wip})`);
  await ctx.shot('stamped-from-worktree');
}
