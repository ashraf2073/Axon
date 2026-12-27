/**
 * Version 6 of the database rules: a customer never receives stock numbers, the low-stock threshold or
 * cost prices. Run for real against supabase/schema.sql, as signed-in people with row-level security on.
 */
jest.mock('../../src/lib/supabase', () => ({ supabase: require('./client').supabaseProxy }));
jest.mock('../../src/lib/images', () => ({ deleteImageByUrl: async () => undefined, uploadImage: async () => '' }));

import * as customer from '../../src/api/customer';
import * as account from '../../src/api/account';
import * as owner from '../../src/api/owner';
import * as reviews from '../../src/api/reviews';
import { supabaseProxy } from './client';
import type { AdminReview, Product, Store } from '../../src/types';
import { ADMIN_CODE, as, control, sql, startServer, stopServer } from './client';

let farm: Store;
let milk: Product;
let eggs: Product;
let cow: Product;
let o1: string;
let c1: string;

const act = (id: string | null) => {
  as.user = id;
  as.ip = '10.0.0.1';
};
const join = async (role: 'owner' | 'customer', email: string, name: string, phone: string) =>
  (await control<{ id: string }>('signup', { role, email, name, phone })).id;
const item = (over: Partial<Product>) => ({
  name: 'Item', category: 'General', kind: 'good' as const, description: 'Fresh item', unit: 'piece', price: 100, cost: 60,
  stock: 40, track_stock: true, low_alert: 5, image_url: null, active: true, ...over,
});

beforeAll(async () => {
  await startServer();
  o1 = await join('owner', 'owner@shop.test', 'Olivia Owner', '0722000111');
  c1 = await join('customer', 'chris@x.test', 'Chris Customer', '0711111111');
  act(o1);
  farm = await owner.createStore(o1, {
    name: 'Green Farm Shop', kind: 'farm', description: 'Milk and eggs', location: 'Nakuru', phone: '0722000111', currency: 'KES', payment_info: 'Till 1',
  });
  milk = await owner.saveProduct(farm.id, item({ name: 'Fresh milk', category: 'Dairy', unit: 'litre', price: 130, cost: 80, stock: 400, low_alert: 5 }));
  eggs = await owner.saveProduct(farm.id, item({ name: 'Eggs tray', category: 'Eggs', stock: 3, low_alert: 5 }));
  cow = await owner.saveProduct(farm.id, item({ name: 'Cow', kind: 'animal', stock: 0, low_alert: 0 }));
  await owner.saveProduct(farm.id, item({ name: 'Hidden thing', active: false }));
  await owner.saveProduct(farm.id, item({ name: 'Service call', kind: 'service', track_stock: false, stock: 0, low_alert: 0 }));
}, 90000);
afterAll(stopServer);

const NEVER = /"(stock|cost|low_alert|track_stock)"|\b400\b/;

describe('what a customer can and cannot read', () => {
  test('the products table is closed to customers, so stock and cost cannot be read from it', async () => {
    act(c1);
    const direct = await supabaseProxy.from('axon_products').select('*');
    expect(direct.error).toBeNull();
    expect(direct.data).toEqual([]);
    const byColumn = await supabaseProxy.from('axon_products').select('cost,stock').eq('id', milk.id);
    expect(byColumn.data ?? []).toEqual([]);
  });

  test('the items of a business say available, low or out, and carry no number', async () => {
    act(c1);
    const list = await customer.listStoreProducts(farm.id);
    expect(list.map((p) => p.name)).toEqual(['Cow', 'Eggs tray', 'Fresh milk', 'Service call']);
    expect(JSON.stringify(list)).not.toMatch(NEVER);
    const state = Object.fromEntries(list.map((p) => [p.name, p.stock_state]));
    expect(state).toEqual({ Cow: 'out', 'Eggs tray': 'low', 'Fresh milk': 'available', 'Service call': 'available' });
    expect(list.find((p) => p.name === 'Fresh milk')).toMatchObject({ price: 130, unit: 'litre', category: 'Dairy' });
  });

  test('search, one item and the wishlist give the same and no more', async () => {
    act(c1);
    const found = await customer.searchProducts('milk');
    expect(found.map((p) => p.name)).toEqual(['Fresh milk']);
    expect(found[0].store).toMatchObject({ id: farm.id, name: 'Green Farm Shop', currency: 'KES' });
    expect(JSON.stringify(found)).not.toMatch(NEVER);
    // words in the description and the category are searched too, and a hidden item is never found
    expect((await customer.searchProducts('dairy')).map((p) => p.name)).toEqual(['Fresh milk']);
    expect(await customer.searchProducts('hidden')).toEqual([]);

    const one = await customer.getProduct(eggs.id);
    expect(one).toMatchObject({ name: 'Eggs tray', stock_state: 'low' });
    expect(JSON.stringify(one)).not.toMatch(NEVER);
    await expect(customer.getProduct('00000000-0000-0000-0000-000000000000')).rejects.toThrow(/Item not found/);

    await customer.setWished(c1, milk.id, true);
    await customer.setWished(c1, cow.id, true);
    const wished = await customer.listWishlist();
    expect(wished.map((p) => p.name).sort()).toEqual(['Cow', 'Fresh milk']);
    expect(JSON.stringify(wished)).not.toMatch(NEVER);
    await customer.setWished(c1, cow.id, false);
  });

  test('the list of businesses still counts their active items', async () => {
    act(c1);
    const stores = await customer.searchStores('green');
    expect(stores).toHaveLength(1);
    expect(stores[0].products?.[0].count).toBe(4);
    expect((await customer.searchStores(farm.code.toLowerCase())).map((s) => s.name)).toEqual(['Green Farm Shop']);
    expect(await customer.searchStores('nothing like this')).toEqual([]);
  });

  test('the near me search still finds a business by what it sells', async () => {
    act(o1);
    await owner.updateStore(farm.id, { lat: -1.28, lng: 36.82, located_at: new Date().toISOString() } as never);
    act(c1);
    const found = await customer.searchNearby('eggs', -1.28, 36.82, 20);
    expect(found.map((s) => s.name)).toEqual(['Green Farm Shop']);
    expect(found[0].matches).toEqual(['Eggs tray']);
    expect(found[0].item_count).toBe(4);
  });

  test('the owner still reads and edits everything, and can see their own business as a customer would', async () => {
    act(o1);
    const mine = await owner.listProducts(farm.id);
    const m = mine.find((p) => p.id === milk.id)!;
    expect(m).toMatchObject({ stock: 400, cost: 80, low_alert: 5 });
    expect((await owner.getOwnProduct(milk.id)).cost).toBe(80);
    expect(mine).toHaveLength(5);
    expect((await customer.listStoreProducts(farm.id)).map((p) => p.name)).toContain('Fresh milk');
  });

  test('an order for more than there is is refused without saying how much there is', async () => {
    act(c1);
    const base = { storeId: farm.id, payMethod: 'cash' as const, name: 'Customer', phone: '0711000111', notes: '' };
    const err = await customer.placeOrder({ ...base, items: [{ productId: eggs.id, qty: 4 }] }).catch((e) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/does not have enough in stock/);
    expect((err as Error).message).not.toMatch(/\b3\b/);
    // and one that fits goes through; the stock really went down
    await customer.placeOrder({ ...base, items: [{ productId: eggs.id, qty: 2 }] });
    expect((await sql<{ stock: string }>('select stock from axon_products where id = $1', [eggs.id]))[0].stock).toBe('1.000');
  });
});

describe('the admin hides a review', () => {
  const admin = <T>(action: account.AdminAction, args: Record<string, unknown> = {}, code = ADMIN_CODE) => account.adminCall<T>(code, action, args);
  const fails = async (p: Promise<unknown>, re: RegExp) => {
    const e = await p.then(() => null, (x: Error) => x);
    expect(e).not.toBeNull();
    expect(e!.message).toMatch(re);
  };
  let c2: string;
  let r1: string;
  let r2: string;
  let o1Order: string;

  const finishedOrder = async (customerId: string) => {
    act(customerId);
    const o = await customer.placeOrder({ storeId: farm.id, payMethod: 'cash', name: 'Customer', phone: '0711000111', notes: '', items: [{ productId: milk.id, qty: 1 }] });
    await sql("update axon_orders set status = 'complete' where id = $1", [o.id]);
    return o.id;
  };

  beforeAll(async () => {
    c2 = await join('customer', 'dina@x.test', 'Dina Wanjiku', '0733000222');
    o1Order = await finishedOrder(c1);
    await reviews.submitReview(o1Order, 5, 'Lovely milk');
    const o2 = await finishedOrder(c2);
    await reviews.submitReview(o2, 1, 'Rude and offensive text here');
    const rows = await sql<{ id: string; rating: number }>('select id, rating from axon_reviews order by rating desc');
    r1 = rows[0].id;
    r2 = rows[1].id;
  });

  test('only the admin can find, hide or show reviews, with a reason', async () => {
    act(null);
    await fails(admin('list_reviews', {}, 'wrong-code'), /Wrong passcode/);
    await fails(admin('hide_review', { id: r2, reason: 'Abusive' }, 'wrong-code'), /Wrong passcode/);
    await fails(admin('hide_review', { id: r2, reason: 'no' }), /Write the reason/);
    await fails(admin('hide_review', { id: '00000000-0000-0000-0000-000000000000', reason: 'Not there at all' }), /no longer exists/);
    await fails(admin('hide_review', { id: 'nonsense', reason: 'Not a real id' }), /not valid/);
    await fails(admin('show_review', { id: r2 }), /already decided/);
  });

  test('the admin finds reviews by business, words or writer, newest first, with who wrote them', async () => {
    act(null);
    const all = await admin<AdminReview[]>('list_reviews');
    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({ store_name: 'Green Farm Shop', hidden: false });
    expect((await admin<AdminReview[]>('list_reviews', { q: 'offensive' })).map((r) => r.reviewer)).toEqual(['Dina Wanjiku']);
    expect((await admin<AdminReview[]>('list_reviews', { q: 'chris@x.test' })).map((r) => r.comment)).toEqual(['Lovely milk']);
    expect(await admin<AdminReview[]>('list_reviews', { q: 'zebra' })).toEqual([]);
    // a percent sign is a letter to search for, not a wildcard
    expect(await admin<AdminReview[]>('list_reviews', { q: '%' })).toEqual([]);
  });

  test('a hidden review leaves the score, the stars and the list for everyone', async () => {
    act(c1);
    const before = await reviews.storeReviews(farm.id);
    expect(before).toMatchObject({ rating_avg: 3, rating_count: 2 });
    act(null);
    await admin('hide_review', { id: r2, reason: 'Abusive language about staff' });
    await fails(admin('hide_review', { id: r2, reason: 'Abusive language about staff' }), /already decided/);

    act(c1);
    const after = await reviews.storeReviews(farm.id);
    expect(after).toMatchObject({ rating_avg: 5, rating_count: 1 });
    expect(after.stars).toEqual({ '1': 0, '2': 0, '3': 0, '4': 0, '5': 1 });
    expect(after.reviews.map((r) => r.comment)).toEqual(['Lovely milk']);
    expect((await customer.searchStores('green'))[0]).toMatchObject({ rating_avg: 5, rating_count: 1 });
    // the owner sees the same
    act(o1);
    expect((await reviews.storeReviews(farm.id)).reviews.map((r) => r.comment)).toEqual(['Lovely milk']);
  });

  test('its writer still sees it, marked as removed, and cannot change it', async () => {
    act(c2);
    const mine = await reviews.myReviews();
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ rating: 1, hidden: true });
    const o2 = (await sql<{ order_id: string }>('select order_id from axon_reviews where id = $1', [r2]))[0].order_id;
    await fails(reviews.submitReview(o2, 5, 'Sorry, I was upset'), /removed this review, so it cannot be changed/);
    // the other customer's review is not marked
    act(c1);
    expect((await reviews.myReviews())[0].hidden).toBe(false);
  });

  test('the admin sees it as hidden with the reason, and can show it again', async () => {
    act(null);
    const [h] = (await admin<AdminReview[]>('list_reviews', { q: 'offensive' }));
    expect(h).toMatchObject({ hidden: true, hidden_reason: 'Abusive language about staff' });
    await admin('show_review', { id: r2 });
    act(c1);
    expect(await reviews.storeReviews(farm.id)).toMatchObject({ rating_avg: 3, rating_count: 2 });
    act(null);
    expect((await admin<AdminReview[]>('list_reviews', { q: 'offensive' }))[0]).toMatchObject({ hidden: false, hidden_reason: '' });
  });

  test('hiding a customer\'s newest review takes them out of the score; it does not bring back an older one', async () => {
    // Dina rates a second order with 4 stars: her newest review now counts
    const second = await finishedOrder(c2);
    act(c2);
    await reviews.submitReview(second, 4, 'Better this time');
    act(c1);
    expect(await reviews.storeReviews(farm.id)).toMatchObject({ rating_avg: 4.5, rating_count: 2 });
    const newest = (await sql<{ id: string }>('select id from axon_reviews where order_id = $1', [second]))[0].id;
    act(null);
    await admin('hide_review', { id: newest, reason: 'Posted by the owner\'s friend' });
    act(c1);
    expect(await reviews.storeReviews(farm.id)).toMatchObject({ rating_avg: 5, rating_count: 1 });
    expect(r1).toBeTruthy();
  });
});

describe('a shop helps a customer who forgot their in-shop password', () => {
  const fails = async (p: Promise<unknown>, re: RegExp) => {
    const e = await p.then(() => null, (x: Error) => x);
    expect(e).not.toBeNull();
    expect(e!.message).toMatch(re);
  };
  const PHONE = '254700111222';
  let w1: string;
  let w2: string;
  let o2: string;
  let other: Store;
  const check = async (pin: string) =>
    (await sql<{ r: { status: string; must_change?: boolean; left?: number } }>('select public.axon_walkin_check($1, $2) as r', [PHONE, pin]))[0].r;

  const walkin = async (email: string, name: string, phone: string) => {
    const id = (await control<{ id: string }>('signup', { role: 'customer', email, name, walkin: true })).id;
    await sql('select public.axon_walkin_register($1, $2, $3)', [phone, 'milk-1234', id]);
    return id;
  };
  const buy = async (id: string, storeId: string, productId: string) => {
    act(id);
    return customer.placeOrder({ storeId, payMethod: 'cash', name: 'Peter', phone: '0700111222', notes: '', items: [{ productId, qty: 1 }] });
  };

  beforeAll(async () => {
    w1 = await walkin(`w${PHONE}@walkin.test`, 'Peter Otieno', PHONE);
    w2 = await walkin('w254700333444@walkin.test', 'Never Ordered', '254700333444');
    o2 = await join('owner', 'other@shop.test', 'Other Owner', '0755000999');
    act(o2);
    other = await owner.createStore(o2, {
      name: 'Far Dukas', kind: 'shop', description: 'Things', location: 'Mombasa', phone: '0755000999', currency: 'KES', payment_info: 'Till 2',
    });
    const rice = await owner.saveProduct(other.id, item({ name: 'Rice' }));
    // one in-shop customer ordered at the farm, and the other only at the other shop
    await buy(w1, farm.id, milk.id);
    await buy(w2, other.id, rice.id);
  });

  test('a shop sees the in-shop customers who ordered from it, and nobody else', async () => {
    act(o1);
    const list = await owner.listWalkInCustomers(farm.id);
    expect(list.map((c) => c.name)).toEqual(['Peter Otieno']);
    expect(list[0]).toMatchObject({ id: w1, waiting: false, last_reset_at: null });
    expect(list[0].customer_code).toMatch(/^C-[0-9A-Z]{6}$/);
    act(o2);
    expect((await owner.listWalkInCustomers(other.id)).map((c) => c.name)).toEqual(['Never Ordered']);
    // not someone else's shop, not a customer
    await fails(owner.listWalkInCustomers(farm.id), /not your business/);
    act(c1);
    await fails(owner.listWalkInCustomers(farm.id), /not your business/);
    act(null);
    await fails(owner.listWalkInCustomers(farm.id), /permission/);
  });

  test('the rules: only in-shop customers, only from a shop they ordered at, only that shop\'s owner', async () => {
    act(o1);
    await fails(owner.resetWalkInPassword(farm.id, c1), /joined online/);
    await fails(owner.resetWalkInPassword(farm.id, w2), /has not ordered from your business/);
    act(o2);
    await fails(owner.resetWalkInPassword(farm.id, w1), /not your business/);
    await fails(owner.resetWalkInPassword(other.id, w1), /has not ordered from your business/);
    act(c1);
    await fails(owner.resetWalkInPassword(farm.id, w1), /not your business/);
    // a customer cannot reach the helpers either
    act(w1);
    expect((await supabaseProxy.rpc('axon_walkin_set_pin', { p_phone: PHONE, p_pin: 'hacked-1234' })).error).toBeTruthy();
    expect((await check('milk-1234')).status).toBe('ok');
  });

  test('a temporary password works once, and the customer must choose their own', async () => {
    act(o1);
    const given = await owner.resetWalkInPassword(farm.id, w1);
    expect(given.pin).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
    expect(given).toMatchObject({ name: 'Peter Otieno' });
    expect(Date.parse(given.expires_at) - Date.now()).toBeGreaterThan(23.9 * 3600000);
    // the list says a temporary password is waiting
    expect((await owner.listWalkInCustomers(farm.id))[0]).toMatchObject({ waiting: true });
    // the old password is gone, the temporary one says it must be changed
    expect((await check('milk-1234')).status).toBe('wrong');
    expect(await check(given.pin)).toMatchObject({ status: 'ok', must_change: true });
    // choosing the new one ends it: the temporary one no longer works
    await sql('select public.axon_walkin_set_pin($1, $2)', [PHONE, 'my-own-pass1']);
    expect((await check(given.pin)).status).toBe('wrong');
    expect(await check('my-own-pass1')).toMatchObject({ status: 'ok', must_change: false });
    expect((await owner.listWalkInCustomers(farm.id))[0]).toMatchObject({ waiting: false });
    expect((await owner.listWalkInCustomers(farm.id))[0].last_reset_at).toBeTruthy();
    // a short new password is refused
    await expect(sql('select public.axon_walkin_set_pin($1, $2)', [PHONE, 'abc'])).rejects.toThrow(/at least 6/);
  });

  test('a temporary password stops working after 24 hours', async () => {
    act(o1);
    const given = await owner.resetWalkInPassword(farm.id, w1);
    await sql("update axon_walkins set reset_at = now() - interval '25 hours' where phone = $1", [PHONE]);
    expect((await check(given.pin)).status).toBe('expired');
    // a wrong guess is still just wrong, and a new reset starts a new day's password
    expect((await check('nothing')).status).toBe('wrong');
    await sql("update axon_walkin_resets set created_at = now() - interval '2 days'");
    const again = await owner.resetWalkInPassword(farm.id, w1);
    expect((await check(again.pin)).status).toBe('ok');
  });

  test('three resets a day at most, each one written to a log', async () => {
    act(o1);
    await sql("update axon_walkin_resets set created_at = now() - interval '2 days'");
    for (let i = 0; i < 3; i++) await owner.resetWalkInPassword(farm.id, w1);
    await fails(owner.resetWalkInPassword(farm.id, w1), /already reset 3 times today/);
    const log = await sql<{ owner_id: string; store_id: string; user_id: string }>(
      "select owner_id, store_id, user_id from axon_walkin_resets where created_at > now() - interval '1 day'",
    );
    expect(log).toHaveLength(3);
    expect(log.every((r) => r.owner_id === o1 && r.store_id === farm.id && r.user_id === w1)).toBe(true);
  });

  test('a shop whose own account is under an action cannot do it', async () => {
    await sql("update axon_walkin_resets set created_at = now() - interval '2 days'");
    act(null);
    await account.adminCall(ADMIN_CODE, 'sanction', { user_id: o1, kind: 'restrict', reason: 'Testing the rule' });
    act(o1);
    await fails(owner.resetWalkInPassword(farm.id, w1), /cannot do this right now/);
  });

  test('the log and the in-shop table are closed to the app', async () => {
    for (const who of [null, c1, w1, o1]) {
      act(who);
      const a = await supabaseProxy.from('axon_walkin_resets').select('*');
      expect(a.error || (a.data ?? []).length === 0).toBeTruthy();
      const b = await supabaseProxy.from('axon_walkins').select('*');
      expect(b.error || (b.data ?? []).length === 0).toBeTruthy();
    }
    act(null);
  });
});
