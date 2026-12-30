/**
 * Version 5 of the database rules: ban, suspend and restrict, the 30 day rule for the same email or
 * phone number, review requests, and star ratings. Run for real against supabase/schema.sql.
 */
jest.mock('../../src/lib/supabase', () => ({ supabase: require('./client').supabaseProxy }));
jest.mock('../../src/lib/images', () => ({ deleteImageByUrl: async () => undefined, uploadImage: async () => '' }));

import * as account from '../../src/api/account';
import * as chat from '../../src/api/chat';
import * as customer from '../../src/api/customer';
import * as moderation from '../../src/api/moderation';
import * as owner from '../../src/api/owner';
import * as reviews from '../../src/api/reviews';
import type { Product, Store } from '../../src/types';
import type { AdminAccount, AdminAppeal, AdminSanction } from '../adminTypes';
import { ADMIN_CODE, as, control, signup, sql, startServer, stopServer } from './client';
import * as adminApi from './adminApi';

let farm: Store;
let milk: Product;
let o1: string;
let c1: string;
let c2: string;

const act = (id: string | null, ip = '10.0.0.1') => {
  as.user = id;
  as.ip = ip;
};
const fails = async (p: Promise<unknown>, re: RegExp) => expect(p).rejects.toThrow(re);
const admin = <T>(action: adminApi.AdminAction, args: Record<string, unknown> = {}, code = ADMIN_CODE) => adminApi.adminCall<T>(code, action, args);
const join = async (role: 'owner' | 'customer', email: string, name: string, phone: string) =>
  (await control<{ id: string }>('signup', { role, email, name, phone })).id;

const order = (qty = 1) =>
  customer.placeOrder({ storeId: farm.id, items: [{ productId: milk.id, qty }], payMethod: 'cash', name: 'Customer', phone: '0711000111', notes: '' });

beforeAll(async () => {
  await startServer();
  o1 = await join('owner', 'owner@shop.test', 'Olivia Owner', '0722000111');
  c1 = await join('customer', 'chris@x.test', 'Chris Customer', '0711111111');
  c2 = await join('customer', 'casey@x.test', 'Casey Customer', '0711222222');
  act(o1);
  farm = await owner.createStore(o1, {
    name: 'Green Farm Shop', kind: 'farm', description: '', location: 'Nakuru', phone: '0722000111', currency: 'KES', payment_info: 'Till 1',
  });
  milk = await owner.saveProduct(farm.id, {
    name: 'Fresh milk', category: 'Dairy', kind: 'good', description: '', unit: 'litre', price: 130, cost: 80,
    stock: 400, track_stock: true, low_alert: 5, image_url: null, active: true,
  });
}, 90000);
afterAll(stopServer);

describe('phone numbers and email addresses are compared the way people really write them', () => {
  test('the same phone number in different shapes, and the same mailbox with dots and a +tag', async () => {
    const [a] = await sql<{ k: string }>(`select public.axon_phone_key('0712 345 678') as k`);
    expect(a.k).toBe('254712345678');
    for (const same of ['+254 712 345 678', '712345678', '254712345678', '0254712345678'.slice(1)]) {
      const [r] = await sql<{ k: string }>(`select public.axon_phone_key($1) as k`, [same]);
      expect(r.k).toBe('254712345678');
    }
    const [bad] = await sql<{ k: string }>(`select public.axon_phone_key('abc') as k`);
    expect(bad.k).toBe('');
    const rows = await sql<{ k: string }>(
      `select public.axon_email_key(e) as k from unnest(array['N.a.me+shop@Gmail.com','name@googlemail.com','Name@other.com','bad']) e`,
    );
    expect(rows.map((r) => r.k)).toEqual(['name@gmail.com', 'name@gmail.com', 'name@other.com', '']);
  });
});

describe('the admin finds an account and takes action', () => {
  test('search finds people by name, email, phone, customer ID or business, and needs three letters', async () => {
    await fails(admin('find_accounts', { q: 'ch' }), /not valid/);
    for (const q of ['chris', 'chris@x.test', '0711111111', '+254 711 111 111', 'green farm']) {
      const found = await admin<AdminAccount[]>('find_accounts', { q });
      expect(found.map((f) => f.id)).toEqual(expect.arrayContaining([q === 'green farm' ? o1 : c1]));
    }
    const [{ customer_code }] = await sql<{ customer_code: string }>(`select customer_code from public.axon_profiles where id = $1`, [c1]);
    expect((await admin<AdminAccount[]>('find_accounts', { q: customer_code }))[0]).toMatchObject({ id: c1, standing: 'good', actions: 0 });
    await fails(admin('find_accounts', { q: 'chris' }, 'wrong-code'), /Wrong passcode/);
  });

  test('nobody but the admin can use the admin door, and the app users cannot read the tables', async () => {
    act(c1);
    await fails(admin('sanction', { user_id: c2, kind: 'ban', reason: 'trying it' }, 'guess'), /Wrong passcode/);
    await fails(Promise.resolve().then(async () => {
      const { supabaseProxy } = await import('./client');
      const r = await supabaseProxy.from('axon_sanctions').select('*');
      if (r.error) throw new Error(r.error.message);
    }), /./);
    act(null);
  });

  test('a reason is needed, a suspension needs its days, and the days are bounded', async () => {
    await fails(admin('sanction', { user_id: c2, kind: 'ban', reason: 'no' }), /Write the reason/);
    await fails(admin('sanction', { user_id: c2, kind: 'suspend', reason: 'Spamming the chat' }), /how many days/);
    await fails(admin('sanction', { user_id: c2, kind: 'suspend', days: 400, reason: 'Spamming the chat' }), /not valid/);
    await fails(admin('sanction', { user_id: c2, kind: 'kick', reason: 'Spamming the chat' }), /not valid/);
    await fails(admin('sanction', { user_id: '00000000-0000-4000-8000-000000000000', kind: 'ban', reason: 'Spamming the chat' }), /no longer exists/);
    expect(await sql(`select 1 from public.axon_sanctions`)).toHaveLength(0);
  });
});

describe('restrict: look around, but change nothing', () => {
  test('a restricted customer can read but cannot order, chat, rate or cancel', async () => {
    act(c2);
    const first = await order();
    const conv = await chat.openChat(farm.id);
    await chat.sendChat(conv, 'Is my order ready?');
    expect((await chat.listChats()).length).toBe(1);

    await admin('sanction', { user_id: c2, kind: 'restrict', days: 7, reason: 'Rude messages to a business' });
    expect((await moderation.myStanding()).standing).toBe('restricted');
    const mine = await moderation.myStanding();
    expect(mine.sanctions[0]).toMatchObject({ kind: 'restrict', reason: 'Rude messages to a business', can_appeal: true, evasion: false });

    // reading still works
    expect(await customer.listMyOrders(c2)).toHaveLength(1);
    expect(await chat.loadChat(conv)).toBeTruthy();
    expect(await customer.searchStores('')).toBeTruthy();
    // changing things does not
    await fails(order(), /account is restricted/);
    await fails(chat.sendChat(conv, 'hello'), /account is restricted/);
    await fails(customer.cancelMyOrder(first.id), /account is restricted/);
    await fails(reviews.skipReview(first.id), /account is restricted/);
    // wishlist and the review request are not blocked
    expect(await sql(`select 1 from public.axon_orders where customer_id = $1`, [c2])).toHaveLength(1);
  });

  test('the restriction can end by itself, and the customer is back to normal', async () => {
    await sql(`update public.axon_sanctions set ends_at = now() - interval '1 minute' where user_id = $1`, [c2]);
    expect((await moderation.myStanding()).standing).toBe('good');
    expect(await order()).toBeTruthy();
  });

  test('a restricted owner cannot add products, record sales or answer chats, and the business takes no new orders', async () => {
    act(c1);
    await order();
    const conv = await chat.openChat(farm.id);
    await chat.sendChat(conv, 'Is my order ready?');
    await admin('sanction', { user_id: o1, kind: 'restrict', reason: 'Selling something that is not allowed' });
    act(o1);
    expect((await moderation.myStanding()).standing).toBe('restricted');
    await fails(owner.saveProduct(farm.id, {
      name: 'Eggs', category: 'Eggs', kind: 'good', description: '', unit: 'tray', price: 450, cost: 300, stock: 5,
      track_stock: true, low_alert: 1, image_url: null, active: true,
    }), /account is restricted/);
    await fails(chat.sendChat(conv, 'Your milk is ready'), /account is restricted/);
    await fails(
      owner.recordSale({ storeId: farm.id, productId: milk.id, qty: 1, price: 130, customer: '', note: '', soldAt: null, clientId: '00000000-0000-4000-8000-0000000000c1' }),
      /account is restricted/,
    );
    // customers no longer see the business, and it cannot take new orders while its owner is under any action
    act(c1);
    expect((await customer.searchStores('')).map((s) => s.id)).not.toContain(farm.id);
    expect(await customer.pickShops('green')).toHaveLength(0);
    expect((await customer.listStoreProducts(farm.id)).length).toBe(0);
    await fails(order(), /cannot take orders right now/);
    // lifting it puts everything back
    const live = (await admin<AdminSanction[]>('list_sanctions')).find((s) => s.user_id === o1 && s.live)!;
    await admin('lift_sanction', { id: live.id, note: 'Checked, all fine' });
    expect((await customer.searchStores('')).map((s) => s.id)).toContain(farm.id);
    expect(await order()).toBeTruthy();
    act(o1);
    expect((await moderation.myStanding()).standing).toBe('good');
  });
});

describe('suspend and ban: closed, hidden, and remembered for 30 days', () => {
  test('a suspended owner is hidden from customers and cannot sell; the suspension ends by itself', async () => {
    await admin('sanction', { user_id: o1, kind: 'suspend', days: 3, reason: 'Complaints about fake items' });
    act(o1);
    const mine = await moderation.myStanding();
    expect(mine.standing).toBe('suspended');
    expect(mine.sanctions[0].ends_at).not.toBeNull();
    // the owner still sees their own business and data
    expect((await owner.listMyStores(o1)).map((s) => s.id)).toContain(farm.id);

    act(c1);
    expect((await customer.searchStores('')).map((s) => s.id)).not.toContain(farm.id);
    expect(await customer.pickShops('green')).toHaveLength(0);
    expect((await customer.listStoreProducts(farm.id)).length).toBe(0);
    await fails(order(), /cannot take orders right now/);

    await sql(`update public.axon_sanctions set ends_at = now() - interval '1 second' where user_id = $1 and kind = 'suspend'`, [o1]);
    expect((await customer.searchStores('')).map((s) => s.id)).toContain(farm.id);
    act(o1);
    expect((await moderation.myStanding()).standing).toBe('good');
  });

  test('a stronger action replaces a weaker one, and an equal or weaker one is refused', async () => {
    await admin('sanction', { user_id: c2, kind: 'restrict', reason: 'Rude messages again' });
    await fails(admin('sanction', { user_id: c2, kind: 'restrict', reason: 'Rude messages again' }), /equal or stronger/);
    await admin('sanction', { user_id: c2, kind: 'ban', reason: 'Threatening a business owner' });
    await fails(admin('sanction', { user_id: c2, kind: 'suspend', days: 2, reason: 'Threatening a business owner' }), /equal or stronger/);
    const rows = await sql<{ kind: string; live: boolean }>(
      `select kind, (lifted_at is null and (ends_at is null or ends_at > now())) as live from public.axon_sanctions where user_id = $1 order by created_at`, [c2]);
    expect(rows.filter((r) => r.live).map((r) => r.kind)).toEqual(['ban']);
    act(c2);
    expect((await moderation.myStanding()).standing).toBe('banned');
    await fails(order(), /account is banned/);
  });

  test('a new account with the same email or phone number inside 30 days is banned from the start', async () => {
    const [{ phone }] = await sql<{ phone: string }>(`select phone from public.axon_profiles where id = $1`, [c2]);
    expect(phone).toBe('0711222222');
    // same phone number written another way, different email
    const again = await join('customer', 'someone.else@x.test', 'Casey Again', '+254 711 222 222');
    act(again);
    const st = await moderation.myStanding();
    expect(st.standing).toBe('banned');
    expect(st.sanctions[0]).toMatchObject({ kind: 'ban', evasion: true, can_appeal: true });
    expect(st.sanctions[0].reason).toMatch(/banned or suspended in the last 30 days/);
    await fails(order(), /account is banned/);

    // the same mailbox with dots and a +tag after the account was deleted
    act(c2);
    await account.deleteMyAccount([]);
    const sameMail = await join('customer', 'casey+new@x.test', 'Casey Third', '0799000111');
    act(sameMail);
    expect((await moderation.myStanding()).standing).toBe('banned');

    // an unrelated person is untouched
    const stranger = await join('customer', 'stranger@x.test', 'Stranger', '0799888777');
    act(stranger);
    expect((await moderation.myStanding()).standing).toBe('good');
  });

  test('after 30 days the same phone number or email is free again, and a restriction never blocks a new account', async () => {
    await sql(`update public.axon_sanctions set evade_until = now() - interval '1 day' where kind = 'ban'`);
    const later = await join('customer', 'casey+late@x.test', 'Casey Late', '0711222222');
    act(later);
    expect((await moderation.myStanding()).standing).toBe('good');

    // a restriction has no 30 day rule: only a ban or a suspension has
    act(c1);
    await admin('sanction', { user_id: c1, kind: 'restrict', reason: 'Too many cancelled orders' });
    await account.deleteMyAccount([]);
    const back = await join('customer', 'chris@x.test', 'Chris Back', '0711111111');
    act(back);
    expect((await moderation.myStanding()).standing).toBe('good');
  });

  test('people who joined in a shop are matched on the phone number only, never on the shared private address', async () => {
    const w1 = (await control<{ id: string }>('signup', { role: 'customer', email: 'shop+w254733000111@gmail.com', name: 'Walk One', phone: '254733000111', walkin: true })).id;
    await admin('sanction', { user_id: w1, kind: 'ban', reason: 'Stealing from a shop' });
    const [{ email_key, phone_key }] = await sql<{ email_key: string; phone_key: string }>(
      `select email_key, phone_key from public.axon_sanctions where user_id = $1`, [w1]);
    expect(email_key).toBe('');
    expect(phone_key).toBe('254733000111');
    // another walk-in with a different phone number has the same kind of private address: not affected
    const w2 = (await control<{ id: string }>('signup', { role: 'customer', email: 'shop+w254733000222@gmail.com', name: 'Walk Two', phone: '254733000222', walkin: true })).id;
    act(w2);
    expect((await moderation.myStanding()).standing).toBe('good');
    // the same phone number again is banned
    const w3 = (await control<{ id: string }>('signup', { role: 'customer', email: 'other@x.test', name: 'Walk Three', phone: '0733 000 111' })).id;
    act(w3);
    expect((await moderation.myStanding()).standing).toBe('banned');
  });
});

describe('asking for a review', () => {
  let target: string;
  let sanctionId: string;

  test('a banned person writes a request, once, and the admin sees it', async () => {
    target = await join('customer', 'appeal@x.test', 'Appeal Person', '0744000111');
    await admin('sanction', { user_id: target, kind: 'suspend', days: 10, reason: 'Reported by two businesses' });
    act(target);
    const st = await moderation.myStanding();
    sanctionId = st.sanctions[0].id;
    await fails(moderation.requestReview(sanctionId, 'too short'), /at least 10/);
    await moderation.requestReview(sanctionId, 'I think this is a mistake. I did not do it.');
    await fails(moderation.requestReview(sanctionId, 'Please look again at what happened'), /already asked/);
    const after = await moderation.myStanding();
    expect(after.sanctions[0].appeal).toMatchObject({ status: 'open', message: 'I think this is a mistake. I did not do it.' });
    expect(after.sanctions[0].can_appeal).toBe(false);

    const open = (await admin<AdminAppeal[]>('list_appeals')).filter((a) => a.status === 'open');
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ kind: 'suspend', full_name: 'Appeal Person', email: 'appeal@x.test', evasion: false });
  });

  test('only the person the action is about can ask for its review', async () => {
    act(c1);
    await fails(moderation.requestReview(sanctionId, 'This is not even my account'), /nothing to review/);
    act(null);
    await fails(moderation.requestReview(sanctionId, 'This is not even my account'), /./);
  });

  test('when the review is denied they must wait 7 days, then can ask again; the admin note reaches them', async () => {
    const [{ id }] = (await admin<AdminAppeal[]>('list_appeals')).filter((a) => a.status === 'open');
    await admin('decide_appeal', { id, decision: 'deny', note: 'The reports were checked and are right.' });
    await fails(admin('decide_appeal', { id, decision: 'grant' }), /already decided/);
    act(target);
    const st = await moderation.myStanding();
    expect(st.sanctions[0].appeal).toMatchObject({ status: 'denied', decision_note: 'The reports were checked and are right.' });
    expect(st.sanctions[0].can_appeal).toBe(false);
    expect(st.sanctions[0].next_appeal_at).not.toBeNull();
    await fails(moderation.requestReview(sanctionId, 'Please look at it one more time'), /ask again after/);

    await sql(`update public.axon_appeals set decided_at = now() - interval '8 days'`);
    expect((await moderation.myStanding()).sanctions[0].can_appeal).toBe(true);
    await moderation.requestReview(sanctionId, 'I have more to say about what happened');
  });

  test('granting a review lifts the action at once; lifting by the admin closes a waiting request too', async () => {
    const [{ id }] = (await admin<AdminAppeal[]>('list_appeals')).filter((a) => a.status === 'open');
    await admin('decide_appeal', { id, decision: 'grant', note: 'Sorry, our mistake.' });
    act(target);
    expect((await moderation.myStanding()).standing).toBe('good');
    const row = (await admin<AdminSanction[]>('list_sanctions')).find((s) => s.id === sanctionId)!;
    expect(row).toMatchObject({ live: false });
    expect(row.lifted_note).toBe('Review granted: Sorry, our mistake.');

    const other = await join('customer', 'lift@x.test', 'Lift Person', '0744000222');
    await admin('sanction', { user_id: other, kind: 'ban', reason: 'Fake orders from many numbers' });
    act(other);
    const sid = (await moderation.myStanding()).sanctions[0].id;
    await moderation.requestReview(sid, 'Please check, I did nothing wrong');
    await admin('lift_sanction', { id: sid, note: 'Lifted on the admin side' });
    expect((await admin<AdminAppeal[]>('list_appeals')).find((a) => a.sanction_id === sid)).toMatchObject({ status: 'granted' });
    await fails(admin('lift_sanction', { id: sid }), /already decided/);
  });

  test('an automatic ban can be reviewed too, and lifting it lets the person in', async () => {
    const ghost = await join('customer', 'evader@x.test', 'Evader', '0744000111');
    // the earlier suspension was lifted, so the phone number is free; ban the target for real now
    act(ghost);
    expect((await moderation.myStanding()).standing).toBe('good');
    await admin('sanction', { user_id: target, kind: 'ban', reason: 'Selling stolen goods' });
    const copy = await join('customer', 'evader2@x.test', 'Evader Two', '0744000111');
    act(copy);
    const st = await moderation.myStanding();
    expect(st.standing).toBe('banned');
    expect(st.sanctions[0].evasion).toBe(true);
    await moderation.requestReview(st.sanctions[0].id, 'This is a new phone and I share the number with family');
    const appeal = (await admin<AdminAppeal[]>('list_appeals')).find((a) => a.status === 'open' && a.evasion)!;
    expect(appeal).toBeTruthy();
    await admin('decide_appeal', { id: appeal.id, decision: 'grant' });
    expect((await moderation.myStanding()).standing).toBe('good');
  });
});

describe('star ratings', () => {
  let storeId: string;
  let owner2: string;
  let ids: string[] = [];

  test('only a complete order can be rated, once for each order, and a rating can be changed', async () => {
    owner2 = await join('owner', 'owner2@shop.test', 'Second Owner', '0733777111');
    act(owner2);
    const shop2 = await owner.createStore(owner2, { name: 'Blue Duka', kind: 'shop', description: '', location: 'Thika', phone: '0733777111', currency: 'KES', payment_info: '' });
    storeId = shop2.id;
    const item = await owner.saveProduct(storeId, {
      name: 'Bread', category: 'Bakery', kind: 'good', description: '', unit: 'loaf', price: 60, cost: 40, stock: 100,
      track_stock: true, low_alert: 5, image_url: null, active: true,
    });
    const people: string[] = [];
    for (let i = 0; i < 4; i++) people.push(await join('customer', `buyer${i}@x.test`, `Buyer ${i} Name`, `07550000${i}${i}`));
    const orderIds: string[] = [];
    for (const p of people) {
      act(p);
      const o = await customer.placeOrder({ storeId, items: [{ productId: item.id, qty: 1 }], payMethod: 'cash', name: 'Buyer', phone: '0755000000', notes: '' });
      orderIds.push(o.id);
    }
    ids = people;

    act(people[0]);
    await fails(reviews.submitReview(orderIds[0], 5, 'Great'), /once your order is complete/);
    expect(await reviews.reviewableOrders()).toHaveLength(0);

    act(owner2);
    for (const id of orderIds) {
      await owner.setOrderStatus(id, 'processing');
      await owner.setOrderStatus(id, 'complete');
    }

    act(people[0]);
    const prompt = await reviews.reviewableOrders();
    expect(prompt).toHaveLength(1);
    expect(prompt[0]).toMatchObject({ order_id: orderIds[0], store_name: 'Blue Duka' });
    await fails(reviews.submitReview(orderIds[0], 0, ''), /1 to 5 stars/);
    await fails(reviews.submitReview(orderIds[0], 6, ''), /1 to 5 stars/);
    await fails(reviews.submitReview(orderIds[0], 5, 'x'.repeat(501)), /under 500/);
    // somebody else's order cannot be rated
    act(people[1]);
    await fails(reviews.submitReview(orderIds[0], 5, 'Fake'), /only rate a business you ordered from/);

    act(people[0]);
    expect(await reviews.submitReview(orderIds[0], 5, 'Fresh bread, fast.')).toMatchObject({ rating_avg: 5, rating_count: 1 });
    expect(await reviews.reviewableOrders()).toHaveLength(0);
    // sending again changes the review, it does not add one
    expect(await reviews.submitReview(orderIds[0], 4, 'Fresh bread, a bit slow.')).toMatchObject({ rating_avg: 4, rating_count: 1 });
    expect(await reviews.myReviews()).toEqual([expect.objectContaining({ order_id: orderIds[0], rating: 4, comment: 'Fresh bread, a bit slow.' })]);

    // "not now" stops the prompt for that order but the order can still be rated later
    act(people[1]);
    expect(await reviews.reviewableOrders()).toHaveLength(1);
    await reviews.skipReview(orderIds[1]);
    expect(await reviews.reviewableOrders()).toHaveLength(0);
    await reviews.submitReview(orderIds[1], 2, 'Cold');

    act(people[2]);
    await reviews.submitReview(orderIds[2], 5, '');
    act(people[3]);
    await reviews.submitReview(orderIds[3], 3, 'Okay');
  });

  test('the score counts each customer once and the list shows first names only', async () => {
    act(owner2);
    const r = await reviews.storeReviews(storeId);
    // 4 + 2 + 5 + 3 over four customers
    expect(r).toMatchObject({ rating_avg: 3.5, rating_count: 4 });
    expect(r.stars).toEqual({ '1': 0, '2': 1, '3': 1, '4': 1, '5': 1 });
    expect(r.reviews).toHaveLength(4);
    expect(r.reviews.map((x) => x.name).sort()).toEqual(['Buyer', 'Buyer', 'Buyer', 'Buyer']);
    expect(JSON.stringify(r)).not.toMatch(/@x\.test|0755/);

    // the same customer ordering and rating again does not add a second vote
    act(ids[0]);
    const again = await customer.placeOrder({
      storeId, items: [{ productId: (await customer.listStoreProducts(storeId))[0].id, qty: 1 }], payMethod: 'cash', name: 'Buyer', phone: '0755000000', notes: '',
    });
    act(owner2);
    await owner.setOrderStatus(again.id, 'processing');
    await owner.setOrderStatus(again.id, 'complete');
    act(ids[0]);
    expect(await reviews.submitReview(again.id, 1, 'Worse this time')).toMatchObject({ rating_avg: 2.75, rating_count: 4 });
    // the stores list carries the score
    expect((await customer.searchStores('')).find((s) => s.id === storeId)).toMatchObject({ rating_avg: 2.75, rating_count: 4 });
    // so does the item page, under the name of the business
    const itemId = (await customer.listStoreProducts(storeId))[0].id;
    expect((await customer.getProduct(itemId)).store).toMatchObject({ rating_avg: 2.75, rating_count: 4 });
  });

  test('nobody can write to the reviews table, and a restricted customer cannot rate', async () => {
    act(ids[1]);
    await fails(
      Promise.resolve().then(async () => {
        const { supabaseProxy } = await import('./client');
        const r = await supabaseProxy.from('axon_reviews').insert({ store_id: storeId, customer_id: ids[1], order_id: ids[1], rating: 5 });
        if (r.error) throw new Error(r.error.message);
      }),
      /./,
    );
    await admin('sanction', { user_id: ids[2], kind: 'restrict', reason: 'Fake reviews on other shops' });
    act(ids[2]);
    const [{ id }] = await sql<{ id: string }>(`select id from public.axon_orders where customer_id = $1 limit 1`, [ids[2]]);
    await fails(reviews.submitReview(id, 1, 'Changed my mind'), /account is restricted/);
  });

  test('deleting an account removes its reviews and the score follows', async () => {
    act(ids[3]);
    await account.deleteMyAccount([]);
    act(owner2);
    const r = await reviews.storeReviews(storeId);
    expect(r.rating_count).toBe(3);
    expect(r.reviews).toHaveLength(3);
  });

  test('a suspended business has no reviews page for customers', async () => {
    await admin('sanction', { user_id: owner2, kind: 'suspend', days: 2, reason: 'Selling fake goods' });
    act(ids[0]);
    await fails(reviews.storeReviews(storeId), /Store not found/);
    act(owner2);
    expect((await reviews.storeReviews(storeId)).rating_count).toBe(3);
  });
});

describe('the passcode lock and the list of actions', () => {
  test('the list shows live and recent actions with who they are about, even when the account is gone', async () => {
    const list = await admin<AdminSanction[]>('list_sanctions');
    expect(list.length).toBeGreaterThan(3);
    expect(list.some((s) => s.account_deleted)).toBe(true);
    expect(list.filter((s) => s.live).every((s) => s.lifted_at === null)).toBe(true);
    await fails(admin('list_sanctions', {}, 'wrong'), /Wrong passcode/);
  });
});
