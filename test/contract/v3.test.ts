/**
 * Version 3 of the database rules (customers who are in the shop, their own customer ID, the shop
 * picker, delivery), run for real against supabase/schema.sql. Run with: npm run test:contract
 */
jest.mock('../../src/lib/supabase', () => ({ supabase: require('./client').supabaseProxy }));
jest.mock('../../src/lib/images', () => ({ deleteImageByUrl: async () => undefined, uploadImage: async () => '' }));

import * as customer from '../../src/api/customer';
import * as owner from '../../src/api/owner';
import type { Product, Store } from '../../src/types';
import { as, control, signup, sql, startServer, stopServer, supabaseProxy } from './client';

let o1: string;
let o2: string;
let c1: string;
let w1: string; // a customer who joined in the shop
let shopA: Store;
let shopB: Store;
let milk: Product;

const act = (id: string | null, ip = '10.0.0.1') => {
  as.user = id;
  as.ip = ip;
};
const base = { description: '', location: '', phone: '0700111222', currency: 'KES' as const, payment_info: 'Till 555' };
const shop = (name: string, extra: Partial<owner.StoreInput> = {}): owner.StoreInput => ({ ...base, name, kind: 'shop', ...extra });
const order = (storeId: string, qty = 1, extra: Partial<Parameters<typeof customer.placeOrder>[0]> = {}) =>
  customer.placeOrder({
    storeId,
    items: [{ productId: milk.id, qty }],
    payMethod: 'mpesa',
    name: 'Peter Otieno',
    phone: '0712345678',
    notes: '',
    ...extra,
  });

beforeAll(async () => {
  await startServer();
  o1 = await signup('owner', 'owner1@shop.test', 'Olivia Owner');
  o2 = await signup('owner', 'owner2@shop.test', 'Other Owner');
  c1 = await signup('customer', 'cust1@x.test', 'Chris Customer');
  w1 = (await control<{ id: string }>('signup', { role: 'customer', email: 'w254712345678@walkin.test', name: 'Peter Otieno', walkin: true })).id;
  act(o1);
  shopA = await owner.createStore(o1, shop('Water Point', { location: 'Westlands', lat: -1.2676, lng: 36.8108 }));
  act(o2);
  shopB = await owner.createStore(o2, shop('Far Dukas', { location: 'Mombasa', lat: -4.0435, lng: 39.6682 }));
  act(o1);
  milk = await owner.saveProduct(shopA.id, {
    name: 'Fresh milk', category: 'Dairy', kind: 'good', description: '', unit: 'litre', price: 130, cost: 80,
    stock: 40, track_stock: true, low_alert: 5, image_url: null, active: true,
  });
}, 90000);
afterAll(stopServer);

describe('every customer has an ID of their own', () => {
  test('customers get one, owners do not, and the walk-in flag is set only for people who joined in the shop', async () => {
    const rows = await sql<{ id: string; role: string; customer_code: string | null; walkin: boolean }>(
      'select id, role, customer_code, walkin from axon_profiles',
    );
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId[c1].customer_code).toMatch(/^C-[A-Z0-9]{6}$/);
    expect(byId[c1].walkin).toBe(false);
    expect(byId[w1].customer_code).toMatch(/^C-[A-Z0-9]{6}$/);
    expect(byId[w1].walkin).toBe(true);
    expect(byId[o1].customer_code).toBeNull();
    expect(byId[o1].walkin).toBe(false);
  });

  test('IDs never repeat, and the database refuses a repeat even if one were forced', async () => {
    for (let i = 0; i < 25; i += 1) await signup('customer', `bulk${i}@x.test`, `Bulk ${i}`);
    const codes = (await sql<{ customer_code: string }>('select customer_code from axon_profiles where customer_code is not null')).map(
      (r) => r.customer_code,
    );
    expect(new Set(codes).size).toBe(codes.length);
    const [{ customer_code }] = await sql<{ customer_code: string }>('select customer_code from axon_profiles where id = $1', [c1]);
    await expect(sql('update axon_profiles set customer_code = $1 where id = $2', [customer_code, w1])).rejects.toThrow();
  });

  test('a customer cannot change their own ID or the walk-in flag', async () => {
    const [{ customer_code }] = await sql<{ customer_code: string }>('select customer_code from axon_profiles where id = $1', [c1]);
    act(c1);
    await supabaseProxy.from('axon_profiles').update({ customer_code: 'C-AAAAAA', walkin: true }).eq('id', c1);
    const [after] = await sql<{ customer_code: string; walkin: boolean }>('select customer_code, walkin from axon_profiles where id = $1', [c1]);
    expect(after).toEqual({ customer_code, walkin: false });
  });
});

describe('in-shop sign-in: the phone number is the account', () => {
  const PHONE = '254712345678';
  const check = async (pin: string, phone = PHONE) =>
    (await sql<{ r: { status: string; left?: number; minutes?: number; user_id?: string } }>('select public.axon_walkin_check($1, $2) as r', [phone, pin]))[0].r;

  test('an unknown number is new; registering needs a real password', async () => {
    expect((await check('milk-1234')).status).toBe('new');
    await expect(sql('select public.axon_walkin_register($1, $2, $3)', [PHONE, '123', w1])).rejects.toThrow(/at least 6/);
    await sql('select public.axon_walkin_register($1, $2, $3)', [PHONE, 'milk-1234', w1]);
    // the password is stored as a hash, never as typed
    const [row] = await sql<{ pin_hash: string }>('select pin_hash from axon_walkins where phone = $1', [PHONE]);
    expect(row.pin_hash).not.toContain('milk-1234');
    expect(row.pin_hash).toMatch(/^\$2[aby]\$/);
  });

  test('one number can never be two accounts, and one account never two numbers', async () => {
    const other = await signup('customer', 'w254799999999@walkin.test', 'Someone Else');
    await expect(sql('select public.axon_walkin_register($1, $2, $3)', [PHONE, 'another-pass', other])).rejects.toThrow();
    await expect(sql('select public.axon_walkin_register($1, $2, $3)', ['254799999999', 'another-pass', w1])).rejects.toThrow();
    await expect(sql('select public.axon_walkin_register($1, $2, $3)', ['abc', 'another-pass', other])).rejects.toThrow();
  });

  test('the right password brings back the same account', async () => {
    const r = await check('milk-1234');
    expect(r).toMatchObject({ status: 'ok', user_id: w1 });
  });

  test('wrong tries are counted, the fifth locks the number, and the lock holds against the right password', async () => {
    expect(await check('nope-1')).toMatchObject({ status: 'wrong', left: 4 });
    expect(await check('nope-2')).toMatchObject({ status: 'wrong', left: 3 });
    // a right password in between clears the count
    expect((await check('milk-1234')).status).toBe('ok');
    for (let i = 0; i < 4; i += 1) expect((await check(`bad-${i}`)).status).toBe('wrong');
    expect(await check('bad-last')).toMatchObject({ status: 'locked', minutes: 15 });
    expect(await check('milk-1234')).toMatchObject({ status: 'locked' });
    // the lock ends by itself
    await sql("update axon_walkins set locked_until = now() - interval '1 minute' where phone = $1", [PHONE]);
    expect((await check('milk-1234')).status).toBe('ok');
  });

  test('the app itself, signed in or not, cannot reach any of it', async () => {
    for (const who of [null, c1, w1]) {
      act(who);
      const a = await supabaseProxy.rpc('axon_walkin_check', { p_phone: PHONE, p_pin: 'milk-1234' });
      expect(a.error).toBeTruthy();
      const b = await supabaseProxy.rpc('axon_walkin_register', { p_phone: '254700000009', p_pin: 'abcdef', p_user: c1 });
      expect(b.error).toBeTruthy();
      const c = await supabaseProxy.rpc('axon_walkin_hit', { p_ip: '1.2.3.4', p_kind: 'enter' });
      expect(c.error).toBeTruthy();
      const d = await supabaseProxy.from('axon_walkins').select('*');
      expect(d.error || (d.data ?? []).length === 0).toBeTruthy();
    }
    act(null);
  });

  test('one internet address is capped: 60 tries and 15 new accounts an hour', async () => {
    const hit = async (ip: string, kind: string) => (await sql<{ r: boolean }>('select public.axon_walkin_hit($1, $2) as r', [ip, kind]))[0].r;
    for (let i = 0; i < 15; i += 1) expect(await hit('9.9.9.9', 'new')).toBe(true);
    expect(await hit('9.9.9.9', 'new')).toBe(false);
    // other addresses are not affected
    expect(await hit('8.8.8.8', 'new')).toBe(true);
    // 'enter' is counted separately and allows more
    for (let i = 0; i < 60; i += 1) expect(await hit('7.7.7.7', 'enter')).toBe(true);
    expect(await hit('7.7.7.7', 'enter')).toBe(false);
    expect(await hit('9.9.9.9', 'enter')).toBe(true);
  });
});

describe('the shop picker before anyone has signed in', () => {
  test('lists shops by name or code, and gives out only the front door', async () => {
    act(null);
    const all = await customer.pickShops('');
    expect(all.map((s) => s.name).sort()).toEqual(['Far Dukas', 'Water Point']);
    for (const s of all) {
      expect(Object.keys(s).sort()).toEqual(['code', 'distance_km', 'id', 'kind', 'location', 'logo_url', 'name', 'rating_avg', 'rating_count', 'verified']);
    }
    expect((await customer.pickShops('water')).map((s) => s.name)).toEqual(['Water Point']);
    expect((await customer.pickShops('mombasa')).map((s) => s.name)).toEqual(['Far Dukas']);
    expect((await customer.pickShops(shopB.code.toLowerCase())).map((s) => s.name)).toEqual(['Far Dukas']);
    expect(await customer.pickShops('zzz-nothing')).toEqual([]);
  });

  test('the nearest shop comes first, with its distance', async () => {
    act(null);
    const near = await customer.pickShops('', { lat: -1.2864, lng: 36.8172 });
    expect(near[0].name).toBe('Water Point');
    expect(near[0].distance_km).toBeGreaterThan(0);
    expect(near[0].distance_km!).toBeLessThan(5);
    expect(near[1].distance_km!).toBeGreaterThan(400);
  });

  test('the shop table itself stays closed to people who are not signed in', async () => {
    act(null);
    const res = await supabaseProxy.from('axon_stores').select('payment_info,phone');
    expect((res.data ?? []).length).toBe(0);
  });
});

describe('delivery rules', () => {
  const set = async (extra: Partial<owner.StoreInput>) => {
    act(o1);
    await owner.updateStore(shopA.id, extra);
  };

  test('only the owner can change how a business delivers, and nonsense is refused', async () => {
    await set({ delivery_mode: 'paid', delivery_fee: 100, delivery_free_over: 1000, delivery_note: 'Within Nairobi' });
    const [s] = await sql<Store>('select * from axon_stores where id = $1', [shopA.id]);
    expect(s).toMatchObject({ delivery_mode: 'paid', delivery_note: 'Within Nairobi' });
    expect(Number(s.delivery_fee)).toBe(100);

    // another owner and a customer change nothing
    for (const who of [o2, c1]) {
      act(who);
      await supabaseProxy.from('axon_stores').update({ delivery_mode: 'free' }).eq('id', shopA.id);
    }
    expect((await sql<{ delivery_mode: string }>('select delivery_mode from axon_stores where id = $1', [shopA.id]))[0].delivery_mode).toBe('paid');

    act(o1);
    await expect(owner.updateStore(shopA.id, { delivery_mode: 'teleport' as never })).rejects.toBeTruthy();
    await expect(owner.updateStore(shopA.id, { delivery_fee: -5 })).rejects.toBeTruthy();
    await expect(owner.updateStore(shopA.id, { delivery_note: 'x'.repeat(301) })).rejects.toBeTruthy();
  });

  test('pickup costs nothing extra', async () => {
    act(c1);
    const o = await order(shopA.id, 2);
    expect(o).toMatchObject({ fulfilment: 'pickup', delivery_address: '', in_shop: false });
    expect(Number(o.total)).toBe(260);
    expect(Number(o.delivery_fee)).toBe(0);
  });

  test('a paid delivery adds the fee, computed by the database; a big order is free', async () => {
    await set({ delivery_mode: 'paid', delivery_fee: 100, delivery_free_over: 1000 });
    act(c1);
    const small = await order(shopA.id, 2, { fulfilment: 'delivery', address: 'Milimani, house 12' });
    expect(small).toMatchObject({ fulfilment: 'delivery', delivery_address: 'Milimani, house 12' });
    expect(Number(small.delivery_fee)).toBe(100);
    expect(Number(small.total)).toBe(360);

    const big = await order(shopA.id, 8, { fulfilment: 'delivery', address: 'Milimani, house 12' }); // 1040
    expect(Number(big.delivery_fee)).toBe(0);
    expect(Number(big.total)).toBe(1040);
  });

  test('free and agreed-in-chat delivery add nothing; no delivery refuses a delivery order; an address is required', async () => {
    act(o1);
    await set({ delivery_mode: 'free' });
    act(c1);
    const free = await order(shopA.id, 1, { fulfilment: 'delivery', address: 'Kilimani, Argwings Kodhek' });
    expect(Number(free.total)).toBe(130);

    await set({ delivery_mode: 'arrange' });
    act(c1);
    const arranged = await order(shopA.id, 1, { fulfilment: 'delivery', address: 'Kilimani, Argwings Kodhek' });
    expect(Number(arranged.total)).toBe(130);
    await expect(order(shopA.id, 1, { fulfilment: 'delivery', address: '' })).rejects.toThrow(/place to deliver/);

    await set({ delivery_mode: 'none' });
    act(c1);
    await expect(order(shopA.id, 1, { fulfilment: 'delivery', address: 'Kilimani, Argwings Kodhek' })).rejects.toThrow(/does not deliver/);
  });

  test('the fee a customer sends is ignored: the client cannot name its own price', async () => {
    await set({ delivery_mode: 'paid', delivery_fee: 100, delivery_free_over: 0 });
    act(c1);
    const res = await supabaseProxy.rpc('axon_place_order', {
      p_store: shopA.id,
      p_items: [{ product_id: milk.id, qty: 1 }],
      p_pay_method: 'cash',
      p_name: 'Chris',
      p_phone: '0711000111',
      p_notes: '',
      p_fulfilment: 'delivery',
      p_address: 'Somewhere far, 1',
      p_fee: 0,
    });
    expect(res.error).toBeTruthy(); // there is no such argument
    const [row] = await sql<{ n: string }>("select count(*)::text as n from axon_orders where delivery_address = 'Somewhere far, 1'");
    expect(row.n).toBe('0');
  });

  test('a person who joined in the shop always collects, and the order says who and where from', async () => {
    await set({ delivery_mode: 'free' });
    act(w1);
    const o = await order(shopA.id, 1, { fulfilment: 'delivery', address: 'Kilimani, Argwings Kodhek' });
    const [code] = await sql<{ customer_code: string }>('select customer_code from axon_profiles where id = $1', [w1]);
    expect(o).toMatchObject({ fulfilment: 'pickup', delivery_address: '', in_shop: true, customer_code: code.customer_code });
  });

  test('the shop sees the delivery details; delivery money is not counted as sales of goods', async () => {
    await set({ delivery_mode: 'paid', delivery_fee: 100, delivery_free_over: 0 });
    act(c1);
    const o = await order(shopA.id, 1, { fulfilment: 'delivery', address: 'Kilimani, Argwings Kodhek' });
    act(o1);
    const mine = await owner.listStoreOrders(shopA.id);
    expect(mine.find((x) => x.id === o.id)).toMatchObject({ fulfilment: 'delivery', delivery_address: 'Kilimani, Argwings Kodhek' });

    await owner.setOrderStatus(o.id, 'complete');
    const sales = await sql<{ total: string }>('select total from axon_sales where order_id = $1', [o.id]);
    expect(sales.map((r) => Number(r.total))).toEqual([130]);
    expect(Number(o.total)).toBe(230);
  });

  test('a stock error never reveals the exact stock', async () => {
    act(c1);
    const err = await order(shopA.id, 9999).then(
      () => null,
      (e: Error) => e.message,
    );
    expect(err).toMatch(/does not have enough in stock/);
    expect(err).not.toMatch(/\d/);
  });
});
