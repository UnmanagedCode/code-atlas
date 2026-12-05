// Flow fragments (alt with else, opt, loop) on `shop`, in the sequence and swimlane styles, at 1920×1080 and 2560×1440:
// each box encloses exactly its steps, nested boxes sit inside their outer box, header tabs and else guards overlap nothing,
// and the flow's own invariants (labels whole, apart, inside their columns) still hold. Prints a `metrics` line per step.
import { flowMetrics, fragmentMetrics } from '../measure.mjs';

const SIZES = [[1920, 1080], [2560, 1440]];
const FRAGMENTS = 3;

const metric = (step, m) => console.log(`  metrics ${step} ${JSON.stringify(m)}`);

export default async function fragments(ctx) {
  const { page, check, shot } = ctx;
  const app = () => ctx.app();
  const settle = () => page.waitForTimeout(350);

  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`;
    await page.setViewportSize({ width: w, height: h });

    await ctx.open('?project=shop&view=checkout-retry');
    await app().locator('.atlas-flow-label').first().waitFor();
    await settle();
    const flow = await flowMetrics(app());
    const seq = await fragmentMetrics(app());
    metric(`${tag} sequence`, { ...flow, texts: undefined, ...seq });
    check(flow.clipped.length === 0 && flow.overlaps === 0 && flow.overArrows === 0 && flow.pastLifeline === 0, `${tag} sequence: labels whole, apart and inside their columns`);
    check(seq.fragments === FRAGMENTS, `${tag} sequence: ${FRAGMENTS} fragment boxes`);
    check(seq.stepsOutside === 0 && seq.foreignInside === 0, `${tag} sequence: each box encloses exactly its steps`);
    check(seq.labelOverlaps === 0 && seq.notNested === 0, `${tag} sequence: tabs and guards overlap nothing, nested boxes sit inside their outer box`);
    check(seq.wrappedGuards >= 1 && seq.unstackedGuards === 0, `${tag} sequence: at least one guard wraps, and wrapped guards stack their lines`);
    await shot(`sequence-${tag}`);

    await ctx.open('?project=shop&view=checkout-retry-lanes');
    await app().locator('.atlas-flow-card').first().waitFor();
    await settle();
    const lanes = await fragmentMetrics(app());
    metric(`${tag} swimlane`, lanes);
    check(lanes.fragments === FRAGMENTS, `${tag} swimlane: ${FRAGMENTS} fragment boxes`);
    check(lanes.stepsOutside === 0 && lanes.foreignInside === 0, `${tag} swimlane: each box contains its cards and no other`);
    check(lanes.labelOverlaps === 0 && lanes.notNested === 0, `${tag} swimlane: tabs and guards overlap nothing, nested boxes sit inside their outer box`);
    check(lanes.unstackedGuards === 0, `${tag} swimlane: no guard's lines sit side by side`);
    await shot(`swimlane-${tag}`);
  }
}
