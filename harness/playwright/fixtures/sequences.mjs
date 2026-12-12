// A project of calls for the sequence-view scenarios: a TypeScript checkout, a Go gateway and a Kotlin mailer (read by the text
// fallback, so its calls are unsupported and approximate), a class view of their four types, and two sequence views over them:
// `checkout-calls` (eight participants of every kind, thirty-odd messages, a loop nested in an alt with an else, self-calls, async
// and returns) and `wide-calls` (fourteen participants, wider than any stage). After the stamp the code drifts: placeOrder stops
// calling validate (differs) and retryCharge is deleted (its messages' caller reads missing). Synthetic text; seed.mjs imports
// SEQUENCE_FILES (the checkout) and seedSequences (the atlas, and its transition `sequence-change`).
import { write } from '../../../tests/_fixtures.js';

export const SEQUENCE_FILES = {
  'src/checkout.ts': `export class CheckoutService {
  constructor(private gateway: Gateway, private store: OrderStore, private mailer: Mailer) {}

  placeOrder(cart: Cart): Receipt {
    const order = this.store.create(cart);
    this.validate(order);
    const total = this.price(order);
    const result = this.gateway.charge(order.id, total);
    if (result.ok) {
      this.store.markPaid(order.id);
      this.mailer.sendReceipt(order);
    } else {
      this.store.markFailed(order.id);
      this.retryCharge(order.id, total);
    }
    return new Receipt(order.id, total);
  }

  status(id: string): string {
    return this.store.find(id).status;
  }

  validate(order: Order): void {
    if (!order.lines.length) throw new Error('empty order');
  }

  price(order: Order): number {
    return order.lines.reduce((sum, l) => sum + l.qty * l.unit, 0);
  }

  retryCharge(id: string, total: number): void {
    for (let i = 0; i < 3; i++) {
      if (this.gateway.charge(id, total).ok) return;
      this.backoff(i);
    }
  }

  backoff(n: number): void {
    void n;
  }
}

export class OrderStore {
  create(cart: Cart): Order {
    return { id: cart.id, lines: cart.lines, status: 'open' };
  }

  find(id: string): Order {
    return { id, lines: [], status: 'open' };
  }

  markPaid(id: string): void {
    void id;
  }

  markFailed(id: string): void {
    void id;
  }
}
`,
  'pay/gateway.go': `package pay

type Result struct {
	OK bool
}

type Client struct{}

func (c *Client) Tokenize(id string) string {
	return id
}

func (c *Client) Capture(token string, cents int64) Result {
	return Result{OK: token != ""}
}

type Gateway struct {
	client *Client
}

func (g *Gateway) Charge(orderID string, cents int64) Result {
	token := g.client.Tokenize(orderID)
	return g.client.Capture(token, cents)
}
`,
  'mail/Mailer.kt': `class Mailer(val smtp: Smtp) {
    fun sendReceipt(order: Order) {
        smtp.deliver(render(order))
    }

    fun render(order: Order): String {
        return order.id
    }
}
`,
};

export const SEQUENCE_VIEW = 'checkout-calls';
export const WIDE_VIEW = 'wide-calls';
export const SEQUENCE_CLASSES = 'payment-classes';
export const SEQUENCE_TRANSITION = { id: 'sequence-change', title: 'Audit the checkout', description: 'Audits every order, keys each charge and stops writing the paid status twice.' };

const a = (path, symbol) => ({ path, symbol });
const PLACE = a('src/checkout.ts', 'CheckoutService.placeOrder');
const RETRY = a('src/checkout.ts', 'CheckoutService.retryCharge');
const STATUS = a('src/checkout.ts', 'CheckoutService.status');
const CHARGE = a('pay/gateway.go', 'Gateway.Charge');
const SEND = a('mail/Mailer.kt', 'Mailer.sendReceipt');

const CLASSES = {
  id: SEQUENCE_CLASSES, title: 'Payment classes', tier: 'schema', type: 'class', description: 'The four types the checkout calls through.',
  types: [
    { id: 'checkout', name: 'CheckoutService', kind: 'class', anchor: a('src/checkout.ts', 'CheckoutService') },
    { id: 'store', name: 'OrderStore', kind: 'class', anchor: a('src/checkout.ts', 'OrderStore') },
    { id: 'gateway', name: 'Gateway', kind: 'struct', anchor: a('pay/gateway.go', 'Gateway') },
    { id: 'mailer', name: 'Mailer', kind: 'class', anchor: a('mail/Mailer.kt', 'Mailer') },
  ],
  relations: [{ from: 'checkout', to: 'store', kind: 'uses' }, { from: 'checkout', to: 'gateway', kind: 'uses' }, { from: 'checkout', to: 'mailer', kind: 'uses' }],
};

const type = (id) => ({ id, type: { view: SEQUENCE_CLASSES, type: id } });
const CALLS = {
  id: SEQUENCE_VIEW, title: 'Checkout calls', tier: 'schema', type: 'sequence',
  description: 'Who calls whom when an order is placed, and when its status is asked for.',
  participants: [{ id: 'shopper', name: 'Shopper' }, { id: 'web', element: 'web' }, { id: 'api', element: 'api' }, type('checkout'), type('store'), type('gateway'), type('mailer'), { id: 'db', element: 'orders-db' }, { id: 'smtp', name: 'SMTP relay' }],
  messages: [
    { from: 'shopper', to: 'web', label: 'Place order' },
    { from: 'web', to: 'api', label: 'POST /orders' },
    { from: 'api', to: 'checkout', label: 'placeOrder(cart)' },
    { from: 'checkout', to: 'store', label: 'create the order', call: 'create', anchor: PLACE },
    { from: 'store', to: 'db', label: 'INSERT order', kind: 'async', note: 'through the outbox' },
    { from: 'store', to: 'checkout', label: 'order', kind: 'return' },
    { from: 'checkout', to: 'checkout', label: 'validate the lines', call: 'validate', anchor: PLACE },
    { from: 'checkout', to: 'checkout', label: 'price the lines', call: 'price', anchor: PLACE, note: 'quantity times unit price' },
    { from: 'checkout', to: 'gateway', label: 'charge(order, total)', call: 'charge', anchor: PLACE },
    { from: 'gateway', to: 'gateway', label: 'tokenize the card', call: 'Tokenize', anchor: CHARGE },
    { from: 'gateway', to: 'gateway', label: 'capture', call: 'Capture', anchor: CHARGE },
    { from: 'gateway', to: 'checkout', label: 'result', kind: 'return' },
    { from: 'checkout', to: 'store', label: 'mark paid', call: 'markPaid', anchor: PLACE },
    { from: 'store', to: 'db', label: 'UPDATE status = paid' },
    { from: 'checkout', to: 'mailer', label: 'send the receipt', kind: 'async', call: 'sendReceipt', anchor: PLACE },
    { from: 'mailer', to: 'mailer', label: 'render the receipt', call: 'render', anchor: SEND },
    { from: 'mailer', to: 'smtp', label: 'deliver', call: 'deliver', anchor: SEND },
    { from: 'smtp', to: 'shopper', label: 'receipt mail', kind: 'async' },
    { from: 'checkout', to: 'store', label: 'mark failed', call: 'markFailed', anchor: PLACE },
    { from: 'checkout', to: 'checkout', label: 'retry the charge', call: 'retryCharge', anchor: PLACE },
    // Long enough that its `missing` badge wraps below the text (sequence-view's wrapped-badge row).
    { from: 'checkout', to: 'gateway', label: 'charge the card again with the same idempotency key', call: 'charge', anchor: RETRY },
    { from: 'gateway', to: 'checkout', label: 'result', kind: 'return' },
    { from: 'checkout', to: 'checkout', label: 'back off', call: 'backoff', anchor: RETRY, note: 'doubles each try' },
    { from: 'checkout', to: 'api', label: 'receipt', kind: 'return' },
    { from: 'api', to: 'web', label: '201 Created', kind: 'return' },
    { from: 'web', to: 'shopper', label: 'Thank-you page', kind: 'return' },
    { from: 'web', to: 'api', label: 'GET /orders/:id', note: 'polled until paid' },
    { from: 'api', to: 'checkout', label: 'status(id)' },
    { from: 'checkout', to: 'store', label: 'find the order', call: 'find', anchor: STATUS },
    { from: 'store', to: 'db', label: 'SELECT order' },
    { from: 'store', to: 'checkout', label: 'order', kind: 'return' },
    { from: 'checkout', to: 'api', label: 'status', kind: 'return' },
    { from: 'api', to: 'web', label: '200 OK', kind: 'return' },
  ],
  fragments: [
    { kind: 'alt', label: 'the charge succeeded', first: 12, last: 22, else: [{ at: 18, label: 'the card was declined' }] },
    { kind: 'loop', label: 'up to three tries', first: 20, last: 22 },
    { kind: 'opt', label: 'the page is still open', first: 26, last: 32 },
  ],
};

const WIDE_PARTS = ['Shopper', 'Browser', 'CDN', 'Gateway', 'Auth', 'Orders', 'Pricing', 'Stock', 'Payments', 'Fraud', 'Bank', 'Ledger', 'Mail', 'Audit'];
const slug = (s) => s.toLowerCase();
const WIDE = {
  id: WIDE_VIEW, title: 'Every hop of an order', tier: 'schema', type: 'sequence',
  description: 'Fourteen services, each hop of one order.',
  participants: WIDE_PARTS.map((name) => ({ id: slug(name), name })),
  messages: [
    ...WIDE_PARTS.slice(1).map((name, i) => ({ from: slug(WIDE_PARTS[i]), to: slug(name), label: `hand to ${name}` })),
    { from: 'audit', to: 'shopper', label: 'all done', kind: 'return' },
  ],
};

/** Elements, the class view, both sequence views, then the stamp; then the drift. Returns the stamped checkout-calls view. */
export async function seedSequences(ops, root) {
  const p = { project: 'sequences' };
  await ops.putElements({ ...p, elements: [
    { id: 'web', kind: 'ui', name: 'Storefront', description: 'The checkout page.' },
    { id: 'api', kind: 'service', name: 'Order API', description: 'Takes orders over HTTP.' },
    { id: 'orders-db', kind: 'store', name: 'Orders DB', description: 'Orders and their status.' },
  ] }, {});
  await ops.putView({ ...p, view: CLASSES }, {});
  await ops.putView({ ...p, view: CALLS }, {});
  await ops.putView({ ...p, view: WIDE }, {});
  await ops.check({ ...p, stamp: true }, {});
  const code = SEQUENCE_FILES['src/checkout.ts']
    .replace('    this.validate(order);\n', '')
    .replace(/\n {2}retryCharge\(id: string, total: number\): void \{[\s\S]*?\n {2}\}\n/, '\n');
  write(root, 'src/checkout.ts', code);
  return CALLS;
}

/** `sequence-change`: an added message (a call not built yet), an edited one (a note) and a removed one. */
export async function seedSequenceTransition(ops, view) {
  await ops.putTransition({ project: 'sequences', ...SEQUENCE_TRANSITION }, {});
  const messages = view.messages.flatMap((m, i) => {
    if (i === 13) return []; // UPDATE status = paid: removed
    if (i === 8) return [{ ...m, note: 'with an idempotency key' }];
    if (i === 3) return [m, { from: 'checkout', to: 'store', label: 'audit the order', call: 'audit', anchor: PLACE }];
    return [m];
  });
  // Indexes after the added message (4) and before the removed one (14) shift by one; past both they are unchanged.
  const shift = (n) => (n <= 3 ? n : n <= 13 ? n + 1 : n);
  const fragments = view.fragments.map((f) => ({ ...f, first: shift(f.first), last: shift(f.last), ...(f.else ? { else: f.else.map((e) => ({ ...e, at: shift(e.at) })) } : {}) }));
  await ops.putView({ project: 'sequences', transition: SEQUENCE_TRANSITION.id, view: { ...view, messages, fragments } }, {});
}
