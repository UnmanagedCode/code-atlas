// A project whose views drill seven levels deep, for the trail scenario: `level-1` … `level-7`, each showing a gate that
// drills to the next level and one plain element; `level-7` also shows `loop`, which drills back to `level-3`.
// Synthetic text; seed.mjs imports TRAIL_FILES (the checkout) and seedTrail (the atlas).

const FILE = (...fns) => fns.map((f) => `export function ${f}() {\n  return '${f}';\n}\n`).join('\n');
const GATES = [1, 2, 3, 4, 5, 6, 7];
const LAST = GATES.length;

export const TRAIL_FILES = {
  'src/levels.js': FILE(...GATES.map((i) => `gate${i}`), 'loop', 'worker'),
};

/** One title is deliberately longer than a breadcrumb's 16rem cap. */
export const TRAIL_LONG_TITLE = 'Reconciliation of settled payments against the bank statements, per merchant and currency';
export const TRAIL_TITLES = [
  'Order intake',
  'Payment capture and retries',
  'Ledger posting pipeline',
  TRAIL_LONG_TITLE,
  'Fulfilment routing',
  'Carrier hand-off',
  'Delivery confirmation',
];

const a = (symbol) => ({ path: 'src/levels.js', symbol });

const ELEMENTS = [
  ...GATES.map((i) => ({ id: `gate-${i}`, kind: 'module', name: `Stage ${i} gate`, description: `Opens level ${i + 1 > LAST ? 3 : i + 1}.`, anchors: [a(`gate${i}`)] })),
  ...GATES.map((i) => ({ id: `step-${i}`, kind: 'module', name: `Stage ${i} worker`, anchors: [a('worker')] })),
  { id: 'loop', kind: 'module', name: 'Retry loop', description: 'Sends the order back to the ledger.', anchors: [a('loop')] },
];

const DRILLS = [...GATES.slice(0, -1).map((i) => [`gate-${i}`, `level-${i + 1}`]), ['loop', 'level-3']];

const view = (i) => ({
  id: `level-${i}`, title: TRAIL_TITLES[i - 1], tier: 'schema', type: 'map',
  nodes: [`gate-${i}`, `step-${i}`, ...(i === LAST ? ['loop'] : [])],
  edges: [{ from: `gate-${i}`, to: `step-${i}`, label: 'hands over' }],
});

/** Elements without drills, then the views, then the drills that need them, then the stamp (so every view reads ok). */
export async function seedTrail(ops) {
  const p = { project: 'deep' };
  await ops.putElements({ ...p, elements: ELEMENTS }, {});
  for (const i of GATES) await ops.putView({ ...p, view: view(i) }, {});
  await ops.putElements({ ...p, elements: DRILLS.map(([id, drill]) => ({ ...ELEMENTS.find((e) => e.id === id), drill })) }, {});
  await ops.check({ ...p, stamp: true }, {});
}
