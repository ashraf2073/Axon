import type { Order, OrderStage } from '../types';

export interface TrailStep {
  key: string;
  label: string;
  done: boolean;
  at?: string;
  note?: string;
}

const RANK: Record<OrderStage, number> = { placed: 0, preparing: 1, ready: 2, out: 3, done: 4 };

/** The next step the shop can take, or null when the order is closed. */
export function nextStage(o: Pick<Order, 'status' | 'stage' | 'fulfilment'>): { stage: Exclude<OrderStage, 'placed'>; label: string } | null {
  if (o.status === 'complete' || o.status === 'cancelled') return null;
  const delivery = o.fulfilment === 'delivery';
  if (RANK[o.stage ?? 'placed'] < RANK.preparing) return { stage: 'preparing', label: 'Start preparing' };
  if (delivery && RANK[o.stage] < RANK.out) return { stage: 'out', label: 'Send out for delivery' };
  if (!delivery && RANK[o.stage] < RANK.ready) return { stage: 'ready', label: 'Ready for pickup' };
  return { stage: 'done', label: delivery ? 'Mark delivered' : 'Mark collected' };
}

/**
 * The journey of one order as the customer sees it, from the cart to their hands. Cash is paid at
 * the end, so its payment step sits last. A step the shop skipped counts as done once a later one is.
 */
export function orderTrail(o: Order): TrailStep[] {
  const event = (step: string) => (o.events ?? []).find((e) => e.step === step);
  const complete = o.status === 'complete';
  const paid = o.payment_status === 'approved';
  const reached = complete ? RANK.done : RANK[o.stage ?? 'placed'];
  const delivery = o.fulfilment === 'delivery';
  const step = (key: string, label: string, done: boolean, from = key): TrailStep => ({
    key,
    label,
    done,
    at: done ? event(from)?.at : undefined,
    note: done && from !== 'paid' ? event(from)?.note || undefined : undefined,
  });

  const cash = o.pay_method === 'cash';
  const steps: TrailStep[] = [
    { key: 'cart', label: 'Added to cart', done: true },
    { key: 'placed', label: 'Order placed', done: true, at: event('placed')?.at ?? o.created_at },
  ];
  if (!cash) steps.push(step('paid', 'Payment confirmed', paid));
  steps.push(step('preparing', 'Being prepared', reached >= RANK.preparing));
  steps.push(
    delivery ? step('out', 'Out for delivery', reached >= RANK.out) : step('ready', 'Ready for pickup', reached >= RANK.ready),
  );
  steps.push(step('done', delivery ? 'Delivered' : 'Collected', complete));
  if (cash) steps.push(step('paid', 'Cash payment confirmed', paid));

  if (o.status === 'cancelled') {
    return [...steps.filter((s) => s.done), { key: 'cancelled', label: 'Cancelled', done: true, at: event('cancelled')?.at }];
  }
  return steps;
}

export function deliveryCodeOf(o: Order): string | null {
  const d = Array.isArray(o.delivery) ? o.delivery[0] : o.delivery;
  return d?.code ?? null;
}

/** The return that still needs someone to do something, if any. */
export function openReturn(o: Order) {
  return (o.returns ?? []).find((r) => r.status === 'requested' || r.status === 'approved') ?? null;
}

/** When returns close for this order, or null when it cannot be returned at all. */
export function returnDeadline(o: Order): Date | null {
  if (o.status !== 'complete' || o.in_shop || !(o.return_days > 0)) return null;
  const done = (o.events ?? []).find((e) => e.step === 'done')?.at ?? o.updated_at;
  return new Date(new Date(done).getTime() + o.return_days * 86400000);
}

/** How many of each item can still be returned. */
export function returnable(o: Order): { itemId: string; name: string; max: number; price: number }[] {
  const back = new Map<string, number>();
  for (const r of o.returns ?? []) {
    if (r.status !== 'refunded') continue;
    for (const i of r.items) back.set(i.item_id, (back.get(i.item_id) ?? 0) + Number(i.qty));
  }
  return (o.items ?? [])
    .map((i) => ({ itemId: i.id, name: i.name, max: Number(i.qty) - (back.get(i.id) ?? 0), price: Number(i.price) }))
    .filter((i) => i.max > 0);
}
