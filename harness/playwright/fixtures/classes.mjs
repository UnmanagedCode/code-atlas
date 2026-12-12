// A project of classes in four languages for the class-view scenarios: about a dozen types and seventy members, long signatures, an
// overload pair, a Kotlin file (read by the text fallback, so its items are approximate) and every relation kind.
// After its stamp the code drifts: a changed signature (differs), a deleted member (missing) and an edited body (the class view stays ok; the
// element on the same class reads changed). Synthetic text; seed.mjs imports CLASS_FILES (the checkout) and seedClasses (the atlas, and its transition `class-change`).

export const CLASS_FILES = {
  'src/model.ts': `export interface Priced {
  price(): number;
}

export interface Repository<T> {
  find(id: string): T | undefined;
  save(item: T): void;
  remove(id: string): boolean;
}

export abstract class Entity {
  readonly id: string = '';
  protected createdAt: number = 0;

  protected touch(): void {
    this.createdAt = 1;
  }

  abstract describe(): string;
}

export class Money {
  constructor(public amount: number, public currency: string) {}

  add(other: Money): Money {
    return new Money(this.amount + other.amount, this.currency);
  }

  format(): string {
    return this.currency + this.amount;
  }
}

export class OrderLine {
  sku: string = '';
  quantity: number = 0;
  unit: Money = new Money(0, 'EUR');

  subtotal(): Money {
    return new Money(this.unit.amount * this.quantity, this.unit.currency);
  }
}

export class Order extends Entity implements Priced {
  lines: OrderLine[] = [];
  status: string = 'open';
  private discount: Money | undefined;

  constructor(readonly customer: string) {
    super();
  }

  describe(): string {
    return 'order ' + this.id;
  }

  price(): number {
    return this.lines.length;
  }

  total(): Money {
    return new Money(0, 'EUR');
  }

  addLine(sku: string, quantity: number, unit: Money): OrderLine {
    return new OrderLine();
  }

  applyDiscount(code: string, options: { stackable: boolean; maxPercent: number; reason?: string }): Money {
    return new Money(0, 'EUR');
  }

  ship(carrier: string, when: Date): void {
    this.status = 'shipped';
  }
}

export class OrderStore implements Repository<Order> {
  private orders: Map<string, Order> = new Map();

  find(id: string): Order | undefined;
  find(id: string, fresh: boolean): Order | undefined;
  find(id: string, fresh?: boolean): Order | undefined {
    return this.orders.get(id);
  }

  save(item: Order): void {
    this.orders.set(item.id, item);
  }

  remove(id: string): boolean {
    return this.orders.delete(id);
  }

  count(): number {
    return this.orders.size;
  }
}
`,
  'worker/notify.py': `class Notifier:
    channel = 'none'

    def __init__(self, sender: str):
        self.sender = sender

    def send(self, event, retries: int = 3) -> bool:
        return True

    def retry(self, event) -> bool:
        return self.send(event)

    def _render(self, event) -> str:
        return str(event)


class EmailNotifier(Notifier):
    channel = 'email'

    def send(self, event, retries: int = 3) -> bool:
        return self._deliver(event)

    def _deliver(self, event) -> bool:
        return True
`,
  'billing/ledger.go': `package billing

type Entry struct {
	Account string
	Cents   int64
}

type Poster interface {
	Post(entry Entry) error
}

type Ledger struct {
	entries []Entry
	poster  Poster
}

func (l *Ledger) Post(entry Entry) error {
	l.entries = append(l.entries, entry)
	return nil
}

func (l *Ledger) Balance(account string) int64 {
	return 0
}

func (l *Ledger) Close() {
	l.entries = nil
}
`,
  'app/Cart.kt': `interface Discount {
    fun apply(total: Long): Long
}

class Cart(val owner: String) {
    val items = mutableListOf<String>()
    var discount: Discount? = null

    fun add(item: String) {
        items.add(item)
    }

    fun checkout(): Long {
        return items.size.toLong()
    }
}
`,
};

import { write } from '../../../tests/_fixtures.js';

export const CLASS_VIEW = 'class-model';
export const CLASS_TRANSITION = { id: 'class-change', title: 'Invoices and a quicker total', description: 'Adds an Invoice type, speeds up Order.total and drops the ledger close.' };
export const CLASS_PATHS = ['src/model.ts', 'worker/notify.py', 'billing/ledger.go', 'app/Cart.kt'];

const a = (path, symbol) => ({ path, symbol });

/** Elements first, the drafted view (with one hand-added `aggregates` relation), the module that drills to it, then the stamp. */
export async function seedClasses(ops, root) {
  const p = { project: 'classes' };
  const drafted = await ops.draftClassView({ ...p, view: CLASS_VIEW, title: 'Order model', paths: CLASS_PATHS }, {});
  const view = { ...drafted.view, description: 'The order model, its notifiers and the ledger, drafted from the code.' };
  view.relations = [...(view.relations ?? []), { from: 'cart', to: 'order', kind: 'aggregates', label: 'holds until checkout' }];
  await ops.putView({ ...p, view }, {});
  await ops.putElements({ ...p, elements: [
    { id: 'order-model', kind: 'module', name: 'Order model', description: 'Orders, lines and money.', anchors: [a('src/model.ts', 'Order')], drill: CLASS_VIEW },
    { id: 'cart-ui', kind: 'ui', name: 'Cart', description: 'Read by text only: no parser for Kotlin.', anchors: [a('app/Cart.kt', 'Cart')] },
  ] }, {});
  await ops.putView({ ...p, view: { id: 'classes-map', title: 'Classes map', tier: 'schema', type: 'map', nodes: ['order-model', 'cart-ui'], edges: [{ from: 'cart-ui', to: 'order-model', label: 'places orders' }] } }, {});
  await ops.check({ ...p, stamp: true }, {});
  // A second base view that already claims an `Order.refund()` the code lacks: the transition's new `refund` stays planned all the same.
  await ops.putView({ ...p, view: { id: 'order-probe', title: 'Order probe', tier: 'schema', type: 'class', types: [{ id: 'order', name: 'Order', kind: 'class', anchor: a('src/model.ts', 'Order'), members: [{ name: 'refund', kind: 'method', visibility: 'public', signature: 'refund(): void' }] }], relations: [] } }, {});
  const code = CLASS_FILES['src/model.ts']
    .replace('addLine(sku: string, quantity: number, unit: Money): OrderLine {', 'addLine(sku: string, quantity: number): OrderLine {')
    .replace(/\n  count\(\): number \{\n    return this.orders.size;\n  \}\n/, '\n')
    .replace("this.status = 'shipped';", "this.status = 'sent';");
  write(root, 'src/model.ts', code);
  return view;
}

/** `class-change`: an added type, two added members (one also claimed by the base view `order-probe`), a changed signature, a removed member, an added relation and a removed relation. */
export async function seedClassTransition(ops, view) {
  const t = { project: 'classes', transition: CLASS_TRANSITION.id };
  await ops.putTransition({ project: 'classes', ...CLASS_TRANSITION }, {});
  const types = view.types.map((ty) => {
    if (ty.id === 'order') {
      return {
        ...ty,
        members: [
          ...ty.members.filter((m) => m.name !== 'price').map((m) => (m.name === 'total' ? { ...m, signature: 'total(includeTax: boolean): Money' } : m)),
          { name: 'invoice', kind: 'method', visibility: 'public', signature: 'invoice(): Invoice', anchor: a('src/model.ts', 'Order.invoice') },
          { name: 'refund', kind: 'method', visibility: 'public', signature: 'refund(): void' },
        ],
      };
    }
    if (ty.id === 'ledger') return { ...ty, members: ty.members.filter((m) => m.name !== 'Close') };
    return ty;
  });
  types.push({
    id: 'invoice', name: 'Invoice', kind: 'class', description: 'A bill for one order.', anchor: a('src/invoice.ts', 'Invoice'),
    members: [{ name: 'number', kind: 'field', visibility: 'public', signature: 'number: string', anchor: a('src/invoice.ts', 'Invoice.number') }, { name: 'issue', kind: 'method', visibility: 'public', signature: 'issue(order: Order): void', anchor: a('src/invoice.ts', 'Invoice.issue') }],
  });
  const relations = view.relations.filter((r) => !(r.kind === 'uses' && r.from === 'poster')).concat([{ from: 'invoice', to: 'order', kind: 'uses', label: 'bills' }]);
  await ops.putView({ ...t, view: { ...view, types, relations } }, {});
}
