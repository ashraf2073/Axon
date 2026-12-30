// The notification about an order. Kept apart so it can be tested.

export interface OrderPushTarget {
  title: string;
  body: string;
  order_id: string;
  store_id: string;
  role: 'owner' | 'customer';
}

export function buildOrderMessage(token: string, t: OrderPushTarget): Record<string, unknown> {
  const tag = `order-${t.order_id}`;
  return {
    message: {
      token,
      notification: { title: t.title, body: t.body },
      data: { type: 'order', order_id: t.order_id, store_id: t.store_id, role: t.role, title: t.title },
      android: {
        priority: 'HIGH',
        ttl: '86400s',
        collapse_key: tag,
        notification: { channel_id: 'chat', tag, sound: 'default', default_vibrate_timings: true, visibility: 'PRIVATE' },
      },
    },
  };
}
