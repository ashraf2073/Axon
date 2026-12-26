import type { Currency, DeliveryMode, Store } from '../types';
import { money } from './format';

export const DELIVERY_MODES: { key: DeliveryMode; label: string; hint: string }[] = [
  { key: 'none', label: 'No delivery', hint: 'Customers collect from the business.' },
  { key: 'free', label: 'Free delivery', hint: 'You deliver and the customer pays nothing extra.' },
  { key: 'paid', label: 'Customer pays', hint: 'A fixed delivery fee is added to the order.' },
  { key: 'arrange', label: 'Agree in chat', hint: 'Price and way of delivery are agreed with the customer after the order.' },
];

export function deliveryModeLabel(mode: DeliveryMode): string {
  return DELIVERY_MODES.find((m) => m.key === mode)?.label ?? mode;
}

type DeliveryShape = Pick<Store, 'delivery_mode' | 'delivery_fee' | 'delivery_free_over'>;

/** What delivery adds to an order. This is only for showing the customer: the database works out the real fee when the order is placed. */
export function deliveryFee(store: DeliveryShape, subtotal: number): number {
  if (store.delivery_mode !== 'paid') return 0;
  const fee = Number(store.delivery_fee) || 0;
  const over = Number(store.delivery_free_over) || 0;
  if (over > 0 && subtotal >= over) return 0;
  return Math.round(fee * 100) / 100;
}

export function deliversAtAll(store: Pick<Store, 'delivery_mode'> | null | undefined): boolean {
  return !!store && store.delivery_mode !== 'none';
}

/** One plain sentence about how this business delivers. */
export function deliverySummary(store: DeliveryShape, cur: Currency | string): string {
  switch (store.delivery_mode) {
    case 'free':
      return 'Free delivery.';
    case 'paid': {
      const fee = Number(store.delivery_fee) || 0;
      const over = Number(store.delivery_free_over) || 0;
      const base = `Delivery costs ${money(fee, cur)}.`;
      return over > 0 ? `${base} Free for orders of ${money(over, cur)} or more.` : base;
    }
    case 'arrange':
      return 'Delivery is available. The price is agreed with the business after you order.';
    default:
      return 'No delivery. Collect from the business.';
  }
}
