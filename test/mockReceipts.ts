/** A small stand-in for src/api/receipts. The database rules themselves are tested in test/contract/v7.test.ts. */
import type * as Real from '../src/api/receipts';
import type { Receipt } from '../src/types';
import { backend } from './fakeBackend';

export const receipts = { used: new Set<string>(), pins: new Map<string, string>(), stockAdded: [] as { productId: string; qty: number }[], down: false };

export function resetReceipts() {
  receipts.used.clear();
  receipts.pins.clear();
  receipts.stockAdded = [];
  receipts.down = false;
}

export const codeFor = (orderId: string) => orderId.replace(/[^a-z0-9]/gi, '').toUpperCase().padEnd(12, 'X').slice(0, 12);

function ofOrder(orderId: string): Receipt {
  const o = backend.orders.find((x) => x.id === orderId);
  if (!o) throw new Error('Receipt not found');
  const s = backend.stores.find((x) => x.id === o.store_id)!;
  return {
    code: codeFor(o.id), issued_at: o.created_at, passed_at: receipts.used.has(o.id) ? o.created_at : null,
    store_id: s.id, store_name: s.name, store_phone: s.phone, store_location: s.location, order_id: o.id, reference: o.code,
    customer_name: o.customer_name, customer_code: '', pay_method: o.pay_method, currency: o.currency, total: o.total, delivery_fee: 0,
    status: o.status === 'cancelled' ? 'cancelled' : o.payment_status === 'approved' ? 'paid' : 'pending',
    paid_at: o.payment_approved_at, items: [{ name: 'Item', unit: 'piece', qty: 1, price: o.total }],
  };
}
function ofSale(saleId: string): Receipt {
  const x = backend.sales.find((y) => y.id === saleId);
  if (!x) throw new Error('Receipt not found');
  const s = backend.stores.find((st) => st.id === x.store_id)!;
  const total = Number(x.total);
  return {
    code: codeFor(x.id), issued_at: x.sold_at, passed_at: null, store_id: s.id, store_name: s.name, store_phone: s.phone,
    store_location: s.location, order_id: null, reference: x.txn_id, customer_name: x.customer, customer_code: '',
    pay_method: null, currency: s.currency, total, delivery_fee: 0, status: 'paid', paid_at: x.sold_at,
    items: [{ name: x.product_name, unit: x.unit, qty: Number(x.qty), price: Number(x.unit_price) }],
  };
}
const byCode = (code: string) => backend.orders.find((o) => codeFor(o.id) === code);

export const receiptsApi: typeof Real = {
  getReceipt: async ({ orderId, saleId }) => {
    if (receipts.down) throw new Error('Could not find the function public.axon_receipt_get');
    return saleId ? ofSale(saleId) : ofOrder(orderId ?? '');
  },
  verifyReceipt: async (code) => {
    const o = byCode(code);
    if (!o) return { found: false };
    const mine = backend.stores.some((s) => s.id === o.store_id && s.owner_id === backend.session?.user.id);
    return { found: true, can_pass: mine, receipt: ofOrder(o.id) };
  },
  passReceipt: async (code, pin) => {
    const o = byCode(code);
    if (!o) return { status: 'not_found' };
    const mine = backend.stores.some((s) => s.id === o.store_id && s.owner_id === backend.session?.user.id);
    if (!mine && receipts.pins.get(o.store_id) !== pin) return { status: 'bad_pin' };
    if (o.payment_status !== 'approved') return { status: 'unpaid' };
    if (receipts.used.has(o.id)) return { status: 'already' };
    receipts.used.add(o.id);
    return { status: 'passed' };
  },
  setGatePin: async (storeId, pin) => void (pin ? receipts.pins.set(storeId, pin) : receipts.pins.delete(storeId)),
  hasGatePin: async (storeId) => receipts.pins.has(storeId),
  findByBarcode: async (storeId, code) => {
    const p = backend.products.find((x) => x.store_id === storeId && x.barcode === code && x.active);
    if (!p) return null;
    const { stock: _s, cost: _c, low_alert: _l, track_stock: _t, barcode: _b, ...rest } = p;
    return { ...rest, stock_state: 'available' };
  },
  addStock: async (_storeId, items) => {
    for (const i of items) {
      backend.products.find((p) => p.id === i.productId)!.stock += i.qty;
      receipts.stockAdded.push(i);
    }
  },
  myExport: async () => ({ exported_at: new Date().toISOString(), profile: backend.profiles.find((p) => p.id === backend.session?.user.id) }),
};
