/**
 * Version 7 of the database rules: receipts, the exit check, barcodes, scanned stock, message status
 * and "download my data". Run for real against supabase/schema.sql with row-level security on.
 */
jest.mock('../../src/lib/supabase', () => ({ supabase: require('./client').supabaseProxy }));
jest.mock('../../src/lib/images', () => ({ deleteImageByUrl: async () => undefined, uploadImage: async () => '' }));

import * as chat from '../../src/api/chat';
import * as customer from '../../src/api/customer';
import * as owner from '../../src/api/owner';
import * as receipts from '../../src/api/receipts';
import type { Product, Store } from '../../src/types';
import { ADMIN_CODE, as, control, sql, startServer, stopServer } from './client';

let shop: Store;
let milk: Product;
let o1: string;
let o2: string;
let c1: string;
let c2: string;

const act = (id: string | null) => {
  as.user = id;
  as.ip = '10.0.0.1';
};
const join = async (role: 'owner' | 'customer', email: string, name: string, phone: string) =>
  (await control<{ id: string }>('signup', { role, email, name, phone })).id;
const item = (over: Partial<Product>) => ({
  name: 'Item', category: 'General', kind: 'good' as const, description: '', unit: 'piece', price: 100, cost: 60,
  stock: 40, track_stock: true, low_alert: 5, image_url: null, active: true, ...over,
});
const order = () =>
  customer.placeOrder({ storeId: shop.id, items: [{ productId: milk.id, qty: 2 }], payMethod: 'cash', name: 'Chris Customer', phone: '0711111111', notes: '' });

beforeAll(async () => {
  await startServer();
  o1 = await join('owner', 'owner@shop.test', 'Olivia Owner', '0722000111');
  o2 = await join('owner', 'other@shop.test', 'Otto Other', '0722000222');
  c1 = await join('customer', 'chris@x.test', 'Chris Customer', '0711111111');
  c2 = await join('customer', 'cara@x.test', 'Cara Customer', '0733333333');
  act(o1);
  shop = await owner.createStore(o1, {
    name: 'Green Shop', kind: 'shop', description: '', location: 'Nakuru', phone: '0722000111', currency: 'KES', payment_info: 'Till 1',
  });
  milk = await owner.saveProduct(shop.id, item({ name: 'Fresh milk', price: 130, stock: 10, barcode: '6161100000017' }));
}, 90000);
afterAll(stopServer);

describe('receipts', () => {
  test('an order has a receipt at once, pending until the shop approves the money', async () => {
    act(c1);
    const o = await order();
    const r = await receipts.getReceipt({ orderId: o.id });
    expect(r.code).toMatch(/^[A-Z2-9]{12}$/);
    expect(r).toMatchObject({ status: 'pending', total: 260, store_name: 'Green Shop', reference: o.code });
    expect(r.items).toEqual([{ name: 'Fresh milk', unit: 'piece', qty: 2, price: 130 }]);

    act(null); // security at the door, not signed in
    const seen = await receipts.verifyReceipt(r.code.toLowerCase());
    expect(seen).toMatchObject({ found: true, can_pass: false, receipt: { status: 'pending', customer_name: 'Chris', order_id: null } });
    expect(await receipts.verifyReceipt('ZZZZZZZZZZZZ')).toEqual({ found: false });
    expect(await receipts.passReceipt(r.code, '1234')).toEqual({ status: 'no_pin' });

    act(o1);
    expect(await receipts.passReceipt(r.code)).toEqual({ status: 'unpaid' });
    await owner.approvePayment(o.id);
    await receipts.setGatePin(shop.id, '4455');
    expect(await receipts.hasGatePin(shop.id)).toBe(true);

    act(null);
    expect(await receipts.passReceipt(r.code, '0000')).toEqual({ status: 'bad_pin' });
    expect((await receipts.passReceipt(r.code, '4455')).status).toBe('passed');
    expect((await receipts.passReceipt(r.code, '4455')).status).toBe('already');
  });

  test('nobody else can read a receipt or mark it, and five wrong PINs lock the gate', async () => {
    act(c1);
    const o = await order();
    const r = await receipts.getReceipt({ orderId: o.id });
    act(c2);
    await expect(receipts.getReceipt({ orderId: o.id })).rejects.toThrow('Receipt not found');
    act(o2);
    await expect(receipts.getReceipt({ orderId: o.id })).rejects.toThrow('Receipt not found');
    await expect(receipts.setGatePin(shop.id, '1111')).rejects.toThrow('not your business');
    expect((await receipts.passReceipt(r.code, '9999')).status).toBe('bad_pin');
    act(null);
    for (let i = 0; i < 4; i++) await receipts.passReceipt(r.code, '9999');
    expect((await receipts.passReceipt(r.code, '4455')).status).toBe('locked');
  });

  test('a counter sale gets one receipt, only for its shop', async () => {
    act(o1);
    const sale = await owner.recordSale({ storeId: shop.id, productId: milk.id, qty: 1, price: 130, customer: '', note: '', soldAt: null, clientId: null } as never);
    const a = await receipts.getReceipt({ saleId: (sale as { id: string }).id });
    const b = await receipts.getReceipt({ saleId: (sale as { id: string }).id });
    expect(a.code).toBe(b.code);
    expect(a.status).toBe('paid');
    act(o2);
    await expect(receipts.getReceipt({ saleId: (sale as { id: string }).id })).rejects.toThrow('Receipt not found');
  });
});

describe('barcodes', () => {
  test('a scan finds the item without its stock number, and barcodes cannot repeat', async () => {
    act(c1);
    const found = await receipts.findByBarcode(shop.id, '6161100000017');
    expect(found).toMatchObject({ name: 'Fresh milk', stock_state: expect.any(String) });
    expect(found).not.toHaveProperty('stock');
    expect(await receipts.findByBarcode(shop.id, '000000')).toBeNull();
    act(o1);
    await expect(owner.saveProduct(shop.id, item({ name: 'Copy', barcode: '6161100000017' }))).rejects.toThrow('already has that barcode');
  });

  test('scanned stock is added by the owner only', async () => {
    act(o1);
    const before = (await owner.getOwnProduct(milk.id)).stock;
    await receipts.addStock(shop.id, [{ productId: milk.id, qty: 6 }]);
    expect((await owner.getOwnProduct(milk.id)).stock).toBe(before + 6);
    act(o2);
    await expect(receipts.addStock(shop.id, [{ productId: milk.id, qty: 6 }])).rejects.toThrow('do not own');
  });
});

describe('message status', () => {
  test('sent, then delivered when the other app fetches it, then seen when opened', async () => {
    act(c2);
    const conv = await chat.openChat(shop.id);
    await chat.sendChat(conv, 'Hello');
    const mine = async () => (await chat.loadChat(conv)).messages.find((m) => m.body === 'Hello')!.status;
    expect(await mine()).toBe('sent');
    act(o1);
    await chat.chatUnread();
    act(c2);
    expect(await mine()).toBe('delivered');
    act(o1);
    await chat.markChatRead(conv);
    act(c2);
    expect(await mine()).toBe('seen');
  });
});

describe('download my data', () => {
  test('a banned person still gets their own data, and nobody else’s', async () => {
    act(c2);
    await sql(`insert into public.axon_sanctions (user_id, kind, reason) values ('${c1}', 'ban', 'Testing the download')`);
    act(c1);
    const data = await receipts.myExport();
    expect(data.profile).toMatchObject({ full_name: 'Chris Customer' });
    expect((data.orders as unknown[]).length).toBe(2);
    expect(JSON.stringify(data)).toContain('Testing the download');
    expect(JSON.stringify(data)).not.toContain('Cara');
    act(o1);
    const theirs = await receipts.myExport();
    expect((theirs.businesses as { items: unknown[] }[])[0].items.length).toBeGreaterThan(0);
    act(null);
    await expect(receipts.myExport()).rejects.toThrow();
  });

  test('a closed business keeps its records but not its customers’ phone numbers, and cannot pass receipts itself', async () => {
    act(o1);
    const mine = () => receipts.myExport().then((d) => JSON.stringify((d.businesses as { customer_orders: unknown }[])[0].customer_orders));
    expect(await mine()).toContain('0711111111');
    const orderId = ((await sql(`select id from public.axon_orders limit 1`)) as { id: string }[])[0].id;
    const { code } = await receipts.getReceipt({ orderId });
    expect(await receipts.verifyReceipt(code)).toMatchObject({ can_pass: true });
    await sql(`insert into public.axon_sanctions (user_id, kind, reason, ends_at) values ('${o1}', 'suspend', 'Testing the download', now() + interval '7 days')`);
    act(o1);
    expect(await mine()).not.toContain('0711111111');
    expect(await mine()).toContain('Chris Customer');
    expect(await receipts.verifyReceipt(code)).toMatchObject({ can_pass: false });

    // restricted is locked the same way
    await sql(`update public.axon_sanctions set lifted_at = now() where user_id = '${o1}'`);
    expect(await mine()).toContain('0711111111');
    await sql(`insert into public.axon_sanctions (user_id, kind, reason) values ('${o1}', 'restrict', 'Testing the download')`);
    act(o1);
    expect(await mine()).not.toContain('0711111111');
    const item = ((await sql(`select p.id, p.store_id from public.axon_products p join public.axon_stores s on s.id = p.store_id where s.owner_id = '${o1}' limit 1`)) as { id: string; store_id: string }[])[0];
    await expect(receipts.addStock(item.store_id, [{ productId: item.id, qty: 1 }])).rejects.toThrow(/only download your data and ask for a review/);
  });
});
void ADMIN_CODE;
