// The harness's fixture world, written through createOps (the one implementation), behind the fake cc the tests use.
// Everything lives under `dir`: it never touches a real cc, PROJECTS_ROOT or the plugin data dir.
import fs from 'node:fs';
import path from 'node:path';
import { createOps } from '../../src/ops.js';
import { fakeCc } from '../../tests/_fakeCc.js';
import { git, write } from '../../tests/_fixtures.js';
import { CLASS_FILES, seedClassTransition, seedClasses } from './fixtures/classes.mjs';
import { CONDUCTOR_FILES, seedConductor } from './fixtures/conductor.mjs';
import { SEQUENCE_FILES, seedSequenceTransition, seedSequences } from './fixtures/sequences.mjs';
import { TRAIL_FILES, seedTrail } from './fixtures/trail.mjs';

const SHOP = {
  'web/src/App.tsx': `export function App() {\n  return <CheckoutPage />;\n}\n\nexport function CheckoutPage() {\n  return <form method="post" />;\n}\n`,
  'api/server.js': `export function createServer(routes) {\n  return { routes, listen() {} };\n}\n\nexport class OrderController {\n  create(req) {\n    return { status: 201, body: req.body };\n  }\n\n  list() {\n    return [];\n  }\n}\n`,
  'api/orders.js': `export function validateOrder(order) {\n  if (!order.items?.length) throw new Error('empty order');\n  return order;\n}\n\nexport function priceOrder(order) {\n  return order.items.reduce((sum, i) => sum + i.price * i.qty, 0);\n}\n\nexport const OrderRepo = {\n  insert(order) { return order; },\n  find(id) { return id; },\n};\n`,
  'api/payments.js': `export async function charge(order, card) {\n  return { ok: true, order, card };\n}\n\nexport function refund(id) {\n  return id;\n}\n`,
  'api/queue.js': `export function publish(topic, event) {\n  return { topic, event };\n}\n`,
  'worker/notify.py': `class Notifier:\n    def send(self, event):\n        return event\n\n    def retry(self, event):\n        return event\n`,
  'db/schema.sql': `create table orders (id serial primary key, total numeric not null);\n`,
};

// The drift-detail world (`drift`): a large class to edit one line in, a file whose stamp commit gets orphaned, and a file
// that does not exist in git when it is stamped.
const STORE_METHODS = 40;
const DRIFT = {
  'src/store.js': `export class Store {\n${Array.from({ length: STORE_METHODS }, (_, i) => `  method${i}(id) {\n    const row = this.rows.get(id);\n    return row ?? ${i};\n  }\n`).join('\n')}}\n`,
  'src/report.js': `export function build(rows) {\n  const total = rows.length;\n  return { total, rows };\n}\n`,
  'README.md': '# drift\n',
};
export const DRIFT_BIG_METHOD = 'Store.method27';

const a = (p, symbol) => (symbol ? { path: p, symbol } : { path: p });

const SHOP_ELEMENTS = [
  { id: 'shopper', kind: 'actor', name: 'Shopper', description: 'Someone buying from the store, on the web or the phone.' },
  { id: 'web', kind: 'ui', name: 'Storefront', technology: 'React', description: 'The single-page storefront: catalogue, cart and checkout.', tags: ['frontend', 'public'], anchors: [a('web/src/App.tsx', 'App'), a('web/src/App.tsx', 'CheckoutPage')] },
  { id: 'api', kind: 'service', name: 'Order API', technology: 'Node.js', description: 'Accepts orders from the storefront, validates and prices them, and hands payment to the payments module.', tags: ['backend'], anchors: [a('api/server.js', 'createServer'), a('api/server.js', 'OrderController.create')], drill: 'checkout-flow' },
  { id: 'orders', kind: 'module', name: 'Orders', technology: 'JavaScript', description: 'Order validation, pricing and persistence.', anchors: [a('api/orders.js', 'priceOrder'), a('api/orders.js', 'validateOrder')] },
  { id: 'payments', kind: 'module', name: 'Payments', technology: 'JavaScript', description: 'Charges and refunds cards through Stripe.', anchors: [a('api/payments.js', 'charge'), a('api/payments.js', 'refund')] },
  { id: 'orders-db', kind: 'store', name: 'Orders DB', technology: 'PostgreSQL', description: 'Every order and its line items.', anchors: [a('db/schema.sql')] },
  { id: 'events', kind: 'queue', name: 'Order events', technology: 'Redis Streams', description: 'OrderPlaced and OrderPaid events for the workers.', anchors: [a('api/queue.js', 'publish')] },
  { id: 'notifier', kind: 'service', name: 'Notifier', technology: 'Python', description: 'Sends receipts and shipping mail.', anchors: [a('worker/notify.py', 'Notifier.send')] },
  { id: 'stripe', kind: 'external', name: 'Stripe', technology: 'Payments API', description: 'Card payments, run by Stripe.' },
];

const SYSTEM_MAP = {
  id: 'system-map', title: 'System map', tier: 'schema', type: 'map',
  description: 'How an order travels from the storefront to the database, and who hears about it.',
  nodes: ['shopper', 'web', 'api', 'orders', 'payments', 'orders-db', 'events', 'notifier', 'stripe'],
  groups: [{ id: 'platform', label: 'Shop platform', kind: 'boundary', members: ['web', 'api', 'events', 'notifier'], groups: [
    { id: 'domain', label: 'Domain', kind: 'layer', members: ['orders', 'payments'] },
    { id: 'data', label: 'Data', kind: 'layer', members: ['orders-db'] },
  ] }],
  edges: [
    { from: 'shopper', to: 'web', label: 'browses, checks out' },
    { from: 'web', to: 'api', label: 'places orders', technology: 'HTTPS/JSON' },
    { from: 'api', to: 'orders', label: 'validates and prices' },
    { from: 'orders', to: 'orders-db', label: 'reads and writes', technology: 'SQL' },
    { from: 'orders', to: 'payments', label: 'charges the card' },
    { from: 'payments', to: 'stripe', label: 'charges', technology: 'HTTPS' },
    { from: 'api', to: 'events', label: 'publishes OrderPlaced' },
    { from: 'events', to: 'notifier', label: 'consumes' },
  ],
};

const CHECKOUT_FLOW = {
  id: 'checkout-flow', title: 'Checkout', tier: 'schema', type: 'flow', style: 'sequence',
  description: 'What happens between pressing Place order and seeing the receipt.',
  participants: ['shopper', 'web', 'api', 'orders', 'payments', 'orders-db'],
  steps: [
    { from: 'shopper', to: 'web', label: 'Place order' },
    { from: 'web', to: 'api', label: 'POST /orders', anchor: a('api/server.js', 'OrderController.create') },
    { from: 'api', to: 'api', label: 'authenticate', note: 'session cookie' },
    { from: 'api', to: 'orders', label: 'validateOrder()', anchor: a('api/orders.js', 'validateOrder') },
    { from: 'orders', to: 'payments', label: 'charge()', anchor: a('api/payments.js', 'charge') },
    { from: 'payments', to: 'orders', label: 'receipt', kind: 'reply' },
    { from: 'orders', to: 'orders-db', label: 'INSERT order', kind: 'async', note: 'outbox' },
    { from: 'api', to: 'web', label: '201 Created', kind: 'reply' },
    { from: 'web', to: 'shopper', label: 'Thank-you page', kind: 'reply' },
  ],
};

// A flow with fragments: a retry loop holding an alt with an else, and an opt on one step. A long guard exercises wrapping.
const CHECKOUT_RETRY = {
  id: 'checkout-retry', title: 'Checkout with retries', tier: 'schema', type: 'flow', style: 'sequence',
  description: 'The charge is retried until it succeeds or three tries have failed.',
  participants: ['web', 'api', 'orders', 'payments', 'stripe', 'orders-db', 'events'],
  steps: [
    { from: 'web', to: 'api', label: 'POST /orders', anchor: a('api/server.js', 'OrderController.create') },
    { from: 'api', to: 'orders', label: 'validateOrder()', anchor: a('api/orders.js', 'validateOrder') },
    { from: 'orders', to: 'payments', label: 'charge()' },
    { from: 'payments', to: 'stripe', label: 'create PaymentIntent' },
    { from: 'stripe', to: 'payments', label: 'succeeded', kind: 'reply' },
    { from: 'payments', to: 'orders', label: 'receipt', kind: 'reply' },
    { from: 'stripe', to: 'payments', label: 'card_declined', kind: 'reply' },
    { from: 'payments', to: 'payments', label: 'wait and back off', note: 'doubles each try' },
    { from: 'orders', to: 'orders-db', label: 'INSERT order', kind: 'async' },
    { from: 'orders', to: 'events', label: 'publish OrderPlaced', kind: 'async' },
    { from: 'api', to: 'web', label: '201 Created', kind: 'reply' },
  ],
  fragments: [
    { kind: 'loop', label: 'until the charge succeeds or three tries have failed', first: 2, last: 7 },
    { kind: 'alt', label: 'charge succeeded', first: 4, last: 7, else: [{ at: 6, label: 'card declined by the issuer, or Stripe did not answer before the request timed out, so the charge is tried again after a pause' }] },
    { kind: 'opt', label: 'the shopper asked for a receipt mail', first: 9, last: 9 },
  ],
};
const CHECKOUT_RETRY_LANES = { ...CHECKOUT_RETRY, id: 'checkout-retry-lanes', title: 'Checkout with retries (lanes)', style: 'swimlane' };

const ORDER_SWIMLANE = {
  id: 'order-swimlane', title: 'Order fulfilment', tier: 'schema', type: 'flow', style: 'swimlane',
  description: 'Who does what once an order is placed.',
  participants: ['shopper', 'web', 'api', 'events', 'notifier'],
  steps: [
    { from: 'shopper', to: 'web', label: 'Submit cart' },
    { from: 'web', to: 'api', label: 'Create order', anchor: a('api/server.js', 'OrderController.create') },
    { from: 'api', to: 'events', label: 'Publish OrderPlaced', kind: 'async', anchor: a('api/queue.js', 'publish') },
    { from: 'events', to: 'notifier', label: 'Deliver event', kind: 'async' },
    { from: 'notifier', to: 'shopper', label: 'Email the receipt', kind: 'async' },
    { from: 'api', to: 'web', label: 'Order confirmed', kind: 'reply' },
  ],
};

const ORDER_STATES_SRC = `stateDiagram-v2
  [*] --> Pending
  Pending --> Paid: charge ok
  Pending --> Cancelled: timeout
  Paid --> Shipped: picked and packed
  Shipped --> Delivered
  Delivered --> [*]
  Cancelled --> [*]
`;
export const ORDER_STATES = {
  id: 'order-states', title: 'Order states', tier: 'sketch', description: 'The life of one order.',
  nodes: { Pending: { anchor: a('api/orders.js', 'validateOrder') }, Paid: { element: 'payments' }, Shipped: { element: 'notifier' } },
  // After the drift below: the first transition's code is gone (missing), the third's changed, the second's is intact.
  edges: [
    { from: 'Pending', to: 'Paid', label: 'charge ok', anchor: a('api/payments.js', 'charge') },
    { from: 'Paid', to: 'Shipped', label: 'picked and packed', anchor: a('worker/notify.py', 'Notifier.send') },
    { from: 'Shipped', to: 'Delivered', anchor: a('api/orders.js', 'priceOrder') },
  ],
};

const REQUEST_PATH_SRC = `flowchart LR
  Browser[Storefront] --> Api[Order API]
  Api --> Validate{Valid order?}
  Validate -->|yes| Store[(Orders DB)]
  Validate -->|no| Reject[400 Bad Request]
  Store --> Events>Order events]
`;
export const REQUEST_PATH = {
  id: 'request-path', title: 'Request path', tier: 'sketch', description: 'One POST /orders, from the browser to the database.',
  nodes: { Browser: { element: 'web' }, Api: { element: 'api' }, Validate: { element: 'orders' }, Store: { element: 'orders-db' }, Events: { element: 'events' }, Reject: { anchor: a('api/server.js', 'OrderController.create') } },
  edges: [
    { from: 'Api', to: 'Validate', anchor: a('api/server.js', 'OrderController.create') },
    { from: 'Validate', to: 'Store', label: 'yes', anchor: a('api/orders.js', 'OrderRepo') },
    { from: 'Validate', to: 'Reject', label: 'no', anchor: a('api/orders.js', 'validateOrder') },
  ],
};

const RELEASE_BOARD_SRC = `<style>
  /* auto-fit: three columns when there is room, one per row on a phone. */
  .board { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 16px; max-width: 980px; }
  .col { min-width: 0; border: 1px solid var(--border); border-radius: 12px; background: var(--card); padding: 14px; }
  .stack { display: flex; flex-direction: column; gap: 10px; padding: 14px; }
  .col h2 { margin: 0 0 12px; font-size: 12px; letter-spacing: .06em; text-transform: uppercase; color: var(--muted-foreground); }
  .col .atlas-node { margin-bottom: 10px; max-width: none; }
  .note { margin: 0 0 18px; color: var(--muted-foreground); font-size: 13px; }
  h1 { font-size: 18px; margin: 0 0 4px; }
</style>
<h1>Release 2.4 board</h1>
<p class="note">What ships in 2.4, by stage. Each card links to its code; a badge means the code moved since this board was reviewed.</p>
<div class="board">
  <section class="col"><h2>Building</h2>
    <div class="atlas-node" data-kind="module" data-atlas-el="payments"><span class="atlas-node-name">Payments</span><span class="atlas-node-meta">3-D Secure retries</span></div>
    <div class="atlas-node" data-kind="service" data-atlas-el="notifier"><span class="atlas-node-name">Notifier</span><span class="atlas-node-meta">Shipping mail</span></div>
  </section>
  <section class="col"><h2>In review</h2>
    <div class="atlas-node" data-kind="module" data-atlas-el="orders"><span class="atlas-node-name">Orders</span><span class="atlas-node-meta">Price rounding fix</span></div>
    <p class="note">Touches <a data-atlas-anchor="api/orders.js#priceOrder">priceOrder</a> and <a data-atlas-anchor="api/payments.js#refund">refund</a>.</p>
  </section>
  <section class="atlas-group stack" data-kind="boundary"><span class="atlas-group-label" title="Shipped">Shipped</span>
    <div>
      <div class="atlas-node" data-kind="ui" data-atlas-el="web"><span class="atlas-node-name">Storefront</span><span class="atlas-node-meta">New checkout page</span></div>
      <div class="atlas-node" data-kind="service" data-atlas-el="api"><span class="atlas-node-name">Order API</span><span class="atlas-node-meta">Idempotent POST</span></div>
    </div>
  </section>
</div>
`;
const RELEASE_BOARD = { id: 'release-board', title: 'Release 2.4 board', tier: 'canvas', description: 'A hand-made board of what ships next.' };

// One sketch per supported Mermaid diagram type, each with a nodes table (the flowchart and state samples also map edges), plus one unsupported type (sequence): the
// sketch-ids scenario checks every mapped id binds to exactly one rendered node.
export const SAMPLE_SKETCHES = [
  { id: 'sample-flowchart', title: 'Flowchart sample', src: 'flowchart TD\n  Web[Storefront] --> Api(Order API)\n  Api -->|write| Db[(Orders DB)]\n  Api -->|read| Db\n  Api --> Web\n', nodes: { Web: { element: 'web' }, Api: { element: 'api' }, Db: { anchor: a('api/orders.js', 'OrderRepo') } },
    edges: [{ from: 'Api', to: 'Db', label: 'write', anchor: a('api/orders.js', 'OrderRepo') }, { from: 'Api', to: 'Db', label: 'read', anchor: a('api/orders.js', 'validateOrder') }, { from: 'Api', to: 'Web', anchor: a('api/server.js', 'OrderController.list') }] },
  { id: 'sample-state', title: 'State sample', src: 'stateDiagram-v2\n  [*] --> Draft\n  Draft --> Placed: submit\n  Placed --> Paid\n  Paid --> [*]\n', nodes: { Draft: { element: 'web' }, Placed: { element: 'api' }, Paid: { anchor: a('api/orders.js', 'priceOrder') } },
    edges: [{ from: 'Draft', to: 'Placed', label: 'submit', anchor: a('api/server.js', 'OrderController.create') }, { from: 'Placed', to: 'Paid', anchor: a('api/orders.js', 'priceOrder') }] },
  { id: 'sample-class', title: 'Class sample', src: 'classDiagram\n  class Order {\n    +items\n    +total()\n  }\n  class Repo\n  Repo --> Order\n', nodes: { Order: { element: 'api' }, Repo: { anchor: a('api/orders.js', 'OrderRepo') } } },
  { id: 'sample-er', title: 'ER sample', src: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE : contains\n', nodes: { CUSTOMER: { element: 'web' }, ORDER: { element: 'api' }, LINE: { anchor: a('db/schema.sql') } } },
  { id: 'sample-sequence', title: 'Sequence sample (no links)', src: 'sequenceDiagram\n  Web->>Api: POST /orders\n  Api-->>Web: 201\n', nodes: { Web: { element: 'web' } } },
];

// The samples view the wip worktree stamps in `seedWorld`: its anchors resolve in wip, which has the same code as samples.
export const STAMPED_FROM_WIP = SAMPLE_SKETCHES[0].id;

// The `payment-retry` transition of shop: a retry queue for declined charges. The map gains a node and an edge (added),
// shows Orders changed (a description and a built anchor) and an edge whose technology changed, and drops the Notifier
// with its edge (removed); the retry flow swaps a step inside its loop; the order-states sketch and the release board
// change. The retry queue's anchor is code still to build (planned).
export const TRANSITION = { id: 'payment-retry', title: 'Retry declined payments through a queue instead of failing the order at checkout', description: 'A declined charge goes to a retry queue with backoff; the order waits in Retrying.' };
const RETRY_QUEUE = { id: 'retry-queue', kind: 'queue', name: 'Retry queue', technology: 'Redis Streams', description: 'Declined charges waiting for their next try.', anchors: [a('api/retry.js', 'RetryQueue')] };
const ORDERS_AFTER = { ...SHOP_ELEMENTS.find((e) => e.id === 'orders'), description: 'Order validation, pricing, persistence, and the retry hand-off.', anchors: [a('api/orders.js', 'priceOrder'), a('api/orders.js', 'validateOrder'), a('api/orders.js', 'OrderRepo')] };
const SYSTEM_MAP_AFTER = {
  ...SYSTEM_MAP,
  nodes: [...SYSTEM_MAP.nodes.filter((n) => n !== 'notifier'), 'retry-queue'],
  groups: [{ ...SYSTEM_MAP.groups[0], members: ['web', 'api', 'events'], groups: [
    { ...SYSTEM_MAP.groups[0].groups[0], members: ['orders', 'payments', 'retry-queue'] },
    SYSTEM_MAP.groups[0].groups[1],
  ] }],
  edges: [
    ...SYSTEM_MAP.edges.filter((e) => e.to !== 'notifier').map((e) => (e.from === 'web' && e.to === 'api' ? { ...e, technology: 'HTTP/2' } : e)),
    { from: 'payments', to: 'retry-queue', label: 'enqueues declined charges' },
  ],
};
export const RETRY_STEP_REMOVED = 'wait and back off';
export const RETRY_STEP_ADDED = 'enqueue for retry';
const CHECKOUT_RETRY_AFTER = {
  ...CHECKOUT_RETRY,
  participants: [...CHECKOUT_RETRY.participants, 'retry-queue'],
  steps: CHECKOUT_RETRY.steps.map((s) => (s.label === RETRY_STEP_REMOVED ? { from: 'payments', to: 'retry-queue', label: RETRY_STEP_ADDED, kind: 'async', anchor: a('api/retry.js', 'RetryQueue') } : s)),
};
const ORDER_STATES_AFTER_SRC = ORDER_STATES_SRC.replace('  Pending --> Cancelled: timeout\n', '  Pending --> Retrying: declined\n  Retrying --> Paid: retry ok\n  Retrying --> Cancelled: three tries failed\n');
const RELEASE_BOARD_AFTER_SRC = RELEASE_BOARD_SRC
  .replace('3-D Secure retries', 'Declined-charge retries')
  .replace('<span class="atlas-node-meta">Shipping mail</span></div>', '<span class="atlas-node-meta">Shipping mail</span></div>\n    <div class="atlas-node" data-kind="queue" data-atlas-el="retry-queue"><span class="atlas-node-name">Retry queue</span><span class="atlas-node-meta">New</span></div>');
// The cross transition: the landscape gains shop's retry queue, which only feature-x's own transition adds.
export const CROSS_TRANSITION = { id: 'retry-landscape', title: 'Retry queue in the landscape', description: 'Shows where declined charges wait, from the feature-x worktree.' };

async function seedTransitions(ops) {
  const t = { project: 'shop', transition: TRANSITION.id };
  await ops.putTransition({ project: 'shop', ...TRANSITION }, {});
  await ops.putElements({ ...t, elements: [RETRY_QUEUE, ORDERS_AFTER] }, {});
  await ops.putView({ ...t, view: SYSTEM_MAP_AFTER }, {});
  await ops.putView({ ...t, view: CHECKOUT_RETRY_AFTER }, {});
  await ops.putView({ ...t, view: ORDER_STATES, source: ORDER_STATES_AFTER_SRC }, {});
  await ops.putView({ ...t, view: RELEASE_BOARD, source: RELEASE_BOARD_AFTER_SRC }, {});

  // feature-x builds the queue in its own transition; it also carries the landscape's other shop element.
  const fx = { project: 'shop', worktree: 'feature-x', transition: TRANSITION.id };
  await ops.putTransition({ project: 'shop', worktree: 'feature-x', ...TRANSITION }, {});
  await ops.putElements({ ...fx, elements: [RETRY_QUEUE, SHOP_ELEMENTS.find((e) => e.id === 'orders-db')] }, {});

  const ct = { atlas: 'cross', transition: CROSS_TRANSITION.id };
  await ops.putTransition({ atlas: 'cross', ...CROSS_TRANSITION, links: { shop: { worktree: 'feature-x', transition: TRANSITION.id } } }, {});
  const { view } = await ops.getView({ atlas: 'cross', view: 'landscape' }, {});
  await ops.putView({ ...ct, view: {
    ...view,
    nodes: [...view.nodes, 'shop:retry-queue'],
    groups: [{ ...view.groups[0], members: [...view.groups[0].members, 'shop:retry-queue'] }],
    edges: [...view.edges, { from: 'shop:api', to: 'shop:retry-queue', label: 'enqueues declined charges' }],
  } }, {});
}

/** Builds the world under `dir`; returns `{ccUrl, dataDir, fake, close}`. */
export async function seedWorld(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const repo = (name, files) => {
    const root = path.join(dir, name);
    fs.mkdirSync(root, { recursive: true });
    for (const [rel, text] of Object.entries(files)) write(root, rel, text);
    git(root, 'init', '-q');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'init');
    return root;
  };
  const shop = repo('shop', SHOP);
  const featureX = path.join(dir, 'shop-feature-x');
  git(shop, 'worktree', 'add', '-q', '-b', 'feature-x', featureX);
  const billing = repo('billing', { 'src/invoice.js': 'export function invoice() {}\n' });
  const samples = repo('samples', SHOP);
  const samplesWip = path.join(dir, 'samples-wip');
  git(samples, 'worktree', 'add', '-q', '-b', 'wip', samplesWip);
  const drift = repo('drift', DRIFT);
  const ledger = repo('ledger', { 'src/ledger.js': 'export function post() {}\n' });
  const conductor = repo('conductor', CONDUCTOR_FILES);
  const deep = repo('deep', TRAIL_FILES);
  const classes = repo('classes', CLASS_FILES);
  const sequences = repo('sequences', SEQUENCE_FILES);
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  const fake = await fakeCc({
    projects: {
      shop: { dir: shop, worktrees: { 'feature-x': featureX } },
      billing: { dir: billing },
      samples: { dir: samples, worktrees: { wip: samplesWip } },
      drift: { dir: drift },
      ledger: { dir: ledger, system: 'docker', remoteId: 'ledger-box' },
      conductor: { dir: conductor },
      deep: { dir: deep },
      classes: { dir: classes },
      sequences: { dir: sequences },
    },
  });
  const ops = createOps({ ccUrl: fake.url, dataDir, now: () => new Date('2026-12-03T14:20:00.000Z') });
  const shopArgs = { project: 'shop' };

  // Elements first, then the views that show them, then the drill that needs its view.
  await ops.putElements({ ...shopArgs, elements: SHOP_ELEMENTS.map(({ drill, ...e }) => e) }, {});
  for (const [view, source] of [[SYSTEM_MAP], [CHECKOUT_FLOW], [CHECKOUT_RETRY], [CHECKOUT_RETRY_LANES], [ORDER_SWIMLANE], [ORDER_STATES, ORDER_STATES_SRC], [REQUEST_PATH, REQUEST_PATH_SRC], [RELEASE_BOARD, RELEASE_BOARD_SRC]]) {
    await ops.putView({ ...shopArgs, view, ...(source ? { source } : {}) }, {});
  }
  await ops.putElements({ ...shopArgs, elements: SHOP_ELEMENTS.filter((e) => e.drill) }, {});
  await ops.check({ ...shopArgs, stamp: true }, {});
  // Drift after the stamp: one symbol body edited (changed), one symbol deleted (missing).
  write(shop, 'api/orders.js', SHOP['api/orders.js'].replace('return order.items.reduce((sum, i) => sum + i.price * i.qty, 0);', 'const total = order.items.reduce((sum, i) => sum + i.price * i.qty, 0);\n  return Math.round(total * 100) / 100;'));
  write(shop, 'api/payments.js', 'export function refund(id) {\n  return id;\n}\n');
  // A view added after the stamp reads unverified; a sketch whose Mermaid does not parse (put_view refuses it, so it is written to disk) reads invalid.
  await ops.putView({ ...shopArgs, view: { id: 'draft-map', title: 'Draft map', tier: 'schema', type: 'map', nodes: ['shopper', 'web'], edges: [{ from: 'shopper', to: 'web', label: 'browses' }] } }, {});
  write(shop, '.atlas/views/broken-sketch.json', JSON.stringify({ id: 'broken-sketch', title: 'Broken sketch', tier: 'sketch', nodes: {} }, null, 2) + '\n');
  write(shop, '.atlas/views/broken-sketch.mmd', 'flowchart TD\n  B{{unclosed\n');
  // Problems a human should see: an element file broken by a bad merge, and a sketch source left without its view.
  write(shop, '.atlas/elements/legacy-cache.json', '{\n<<<<<<< HEAD\n  "id": "legacy-cache",\n=======\n');
  write(shop, '.atlas/views/old-diagram.mmd', 'flowchart LR\n  A --> B\n');

  // A worktree with its own small atlas.
  const wt = { project: 'shop', worktree: 'feature-x' };
  await ops.putElements({ ...wt, elements: [
    { id: 'web', kind: 'ui', name: 'Storefront', technology: 'React', anchors: [a('web/src/App.tsx', 'App')] },
    { id: 'api', kind: 'service', name: 'Order API', technology: 'Node.js', anchors: [a('api/server.js', 'createServer')] },
    { id: 'flags', kind: 'module', name: 'Feature flags', description: 'Gates the new checkout behind a flag.', anchors: [a('api/server.js', 'OrderController.list')] },
  ] }, {});
  await ops.putView({ ...wt, view: { id: 'feature-map', title: 'Feature X', tier: 'schema', type: 'map', nodes: ['web', 'api', 'flags'], edges: [{ from: 'web', to: 'api', label: 'asks for flags' }, { from: 'api', to: 'flags' }] } }, {});

  // The cross-project atlas: shop's elements by reference, plus its own.
  await ops.putElements({ atlas: 'cross', elements: [
    { id: 'stripe', kind: 'external', name: 'Stripe', technology: 'Payments API', description: 'Card payments for every shop.' },
    { id: 'auditor', kind: 'actor', name: 'Auditor', description: 'Reviews payments every quarter.' },
  ] }, {});
  await ops.putView({ atlas: 'cross', view: {
    id: 'landscape', title: 'Landscape', tier: 'schema', type: 'map', description: 'Every project, and what joins them.',
    nodes: ['shop:web', 'shop:api', 'shop:orders-db', 'stripe', 'auditor'],
    groups: [{ id: 'shop', label: 'shop', kind: 'boundary', members: ['shop:web', 'shop:api', 'shop:orders-db'] }],
    edges: [{ from: 'shop:web', to: 'shop:api', label: 'orders' }, { from: 'shop:api', to: 'shop:orders-db', technology: 'SQL' }, { from: 'shop:api', to: 'stripe', label: 'charges cards', technology: 'HTTPS' }, { from: 'auditor', to: 'stripe', label: 'reviews' }],
  } }, {});

  const sp = { project: 'samples' };
  await ops.putElements({ ...sp, elements: SHOP_ELEMENTS.filter((e) => ['web', 'api'].includes(e.id)).map(({ drill, ...e }) => e) }, {});
  for (const v of SAMPLE_SKETCHES) await ops.putView({ ...sp, view: { id: v.id, title: v.title, tier: 'sketch', nodes: v.nodes, ...(v.edges ? { edges: v.edges } : {}) }, source: v.src }, {});

  // samples is an out-of-tree project: git ignores its real .atlas and the wip worktree links to it. After the writes
  // above, which a checkout without its link would refuse.
  fs.appendFileSync(path.join(samples, '.git/info/exclude'), '/.atlas\n');
  fs.symlinkSync(path.join(samples, '.atlas'), path.join(samplesWip, '.atlas'));
  // A stamp from the wip worktree of that shared atlas: its view records the worktree (`STAMPED_FROM_WIP`).
  await ops.check({ ...sp, worktree: 'wip', views: [STAMPED_FROM_WIP], stamp: true }, {});

  // drift: stamped from committed bytes (so each stamp's blob is in git), then edited.
  const dr = { project: 'drift' };
  const map = (id, title, nodes) => ({ id, title, tier: 'schema', type: 'map', nodes });
  await ops.putElements({ ...dr, elements: [
    { id: 'store', kind: 'store', name: 'Row store', description: 'A large class: one edited line must not read like a rewrite.', anchors: [a('src/store.js', 'Store')] },
    { id: 'reports', kind: 'module', name: 'Reports', anchors: [a('src/report.js', 'build')] },
  ] }, {});
  await ops.putView({ ...dr, view: map('store-map', 'Row store', ['store']) }, {});
  await ops.putView({ ...dr, view: map('report-map', 'Reports', ['reports']) }, {});
  write(drift, 'README.md', '# drift\n\nsecond commit\n');
  git(drift, 'add', '-A');
  git(drift, 'commit', '-q', '-m', 'docs');
  await ops.check({ ...dr, views: ['report-map'], stamp: true }, {});
  git(drift, 'commit', '-q', '--amend', '-m', 'docs (rebased)'); // the stamped commit is now orphaned
  await ops.check({ ...dr, views: ['store-map'], stamp: true }, {});
  write(drift, 'src/report.js', DRIFT['src/report.js'].replace('return { total, rows };', 'const empty = total === 0;\n  return { total, rows, empty };'));
  write(drift, 'src/store.js', DRIFT['src/store.js'].replace(`  ${DRIFT_BIG_METHOD.replace('Store.', '')}(id) {\n`, `  ${DRIFT_BIG_METHOD.replace('Store.', '')}(id) {\n    audit(id);\n`));
  // Stamped while its file is untracked: verifiedAt.dirty.
  write(drift, 'src/audit.js', 'export function record(event) {\n  return event;\n}\n');
  await ops.putElements({ ...dr, elements: [{ id: 'audit', kind: 'module', name: 'Audit log', anchors: [a('src/audit.js', 'record')] }] }, {});
  await ops.putView({ ...dr, view: map('audit-map', 'Audit log', ['audit']) }, {});
  await ops.check({ ...dr, views: ['audit-map'], stamp: true }, {});
  // Stamped, then grouped: stamped but rearranged, so unverified.
  await ops.putView({ ...dr, view: map('moved-map', 'Moved', ['audit']) }, {});
  await ops.check({ ...dr, views: ['moved-map'], stamp: true }, {});
  await ops.putView({ ...dr, view: { ...map('moved-map', 'Moved', ['audit']), groups: [{ id: 'logging', label: 'Logging', kind: 'layer', members: ['audit'] }] } }, {});

  await seedTransitions(ops);
  await seedConductor(ops);
  await seedTrail(ops);
  await seedClassTransition(ops, await seedClasses(ops, classes));
  await seedSequenceTransition(ops, await seedSequences(ops, sequences));

  fake.systemDown('ledger');
  return { ccUrl: fake.url, dataDir, fake, close: () => fake.close() };
}
