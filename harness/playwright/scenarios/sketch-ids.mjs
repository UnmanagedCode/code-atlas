// Pins how Mermaid's rendered node ids map back to source ids (renderers/sketch/nodeIds.ts, docs/canvas.md): for one
// sample of each supported diagram type, every id in the view's nodes table binds to exactly one rendered node. The flowchart
// and state samples also map edges: each mapping binds exactly one drawn edge, between its own nodes and with its own label.
import { NODE_ID_PATTERNS } from '../../../frontend/src/renderers/sketch/nodeIds.ts';
import { sketchEdgeMetrics } from '../measure.mjs';
import { SAMPLE_SKETCHES } from '../seed.mjs';

export default async function sketchIds(ctx) {
  for (const sample of SAMPLE_SKETCHES) {
    await ctx.open(`?project=samples&view=${sample.id}`);
    const app = ctx.app();
    await app.locator('.atlas-sketch svg').waitFor();
    const ids = await app.locator('.atlas-sketch g.atlas-link:not(.atlas-sketch-edge)').evaluateAll((gs) => gs.map((g) => g.id));
    const supported = sample.id !== 'sample-sequence';
    if (!supported) {
      ctx.check(ids.length === 0, `${sample.id}: an unsupported type binds nothing`);
      await app.getByText("Links aren't supported").waitFor();
      ctx.check((await app.locator('[data-atlas-edge]').count()) === 0, `${sample.id}: an unsupported type binds no edge`);
      await ctx.shot(sample.id);
      continue;
    }
    const family = Object.keys(NODE_ID_PATTERNS).find((f) => ids.length && NODE_ID_PATTERNS[f].test(ids[0]));
    const mapped = ids.map((id) => NODE_ID_PATTERNS[family].exec(id)?.[1]);
    ctx.check(!!family, `${sample.id}: rendered ids match the ${family} pattern`);
    ctx.check(JSON.stringify([...mapped].sort()) === JSON.stringify(Object.keys(sample.nodes).sort()), `${sample.id}: each mapped id binds exactly once (${ids.join(', ')})`);
    if (sample.edges) {
      await app.locator('.atlas-sketch-edge').first().waitFor({ state: 'attached' });
      const m = await sketchEdgeMetrics(app, { mappings: sample.edges, patterns: NODE_ID_PATTERNS });
      console.log(`  metrics ${sample.id} ${JSON.stringify(m)}`);
      ctx.check(sample.edges.every((_, i) => m.links[i] === 1), `${sample.id}: each edge mapping binds exactly one drawn edge (${JSON.stringify(m.links)})`);
      ctx.check(m.endpointsOff === 0 && m.labelsWrong === 0, `${sample.id}: each bound edge runs between its own nodes and carries its own label`);
    }
    await ctx.shot(sample.id);
  }
}
