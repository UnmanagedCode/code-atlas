export const options = { embedded: true };
export default async function (ctx) {
  if (ctx.theme === 'dark') return;
  for (const q of ['?project=shop&view=system-map', '?atlas=cross&view=landscape', '?project=shop&worktree=feature-x&view=feature-map']) {
    await ctx.open(q);
    await ctx.app().locator('.react-flow__node-element').first().waitFor();
    await new Promise((r) => setTimeout(r, 300));
    await ctx.shot('m');
  }
}
