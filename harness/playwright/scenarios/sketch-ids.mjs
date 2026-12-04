// Pins how Mermaid's rendered node ids map back to source ids (renderers/sketch/nodeIds.ts, docs/canvas.md): for one
// sample of each supported diagram type, every id in the view's nodes table binds to exactly one rendered node.
import { NODE_ID_PATTERNS } from '../../../frontend/src/renderers/sketch/nodeIds.ts';
import { SAMPLE_SKETCHES } from '../seed.mjs';

export default async function sketchIds(ctx) {
  for (const sample of SAMPLE_SKETCHES) {
    await ctx.open(`?project=samples&view=${sample.id}`);
    const app = ctx.app();
    await app.locator('.atlas-sketch svg').waitFor();
    const ids = await app.locator('.atlas-sketch g.atlas-link').evaluateAll((gs) => gs.map((g) => g.id));
    const supported = sample.id !== 'sample-sequence';
    if (!supported) {
      ctx.check(ids.length === 0, `${sample.id}: an unsupported type binds nothing`);
      await app.getByText("Links aren't supported").waitFor();
      await ctx.shot(sample.id);
      continue;
    }
    const family = Object.keys(NODE_ID_PATTERNS).find((f) => ids.length && NODE_ID_PATTERNS[f].test(ids[0]));
    const mapped = ids.map((id) => NODE_ID_PATTERNS[family].exec(id)?.[1]);
    ctx.check(!!family, `${sample.id}: rendered ids match the ${family} pattern`);
    ctx.check(JSON.stringify([...mapped].sort()) === JSON.stringify(Object.keys(sample.nodes).sort()), `${sample.id}: each mapped id binds exactly once (${ids.join(', ')})`);
    await ctx.shot(sample.id);
  }
}
