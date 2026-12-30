/**
 * The order trail, delivery codes, payment codes, returns, report decisions, visits and receipt emails,
 * run for real against supabase/schema.sql.
 */
jest.mock('../../src/lib/supabase', () => ({ supabase: require('./client').supabaseProxy }));
jest.mock('../../src/lib/images', () => ({ deleteImageByUrl: async () => undefined, uploadImage: async () => '' }));

import * as chat from '../../src/api/chat';
import * as customer from '../../src/api/customer';
import * as owner from '../../src/api/owner';
import type { Product, Store } from '../../src/types';
import { ADMIN_CODE, as, control, sql, startServer, stopServer, supabaseProxy } from './client';

let shop: Store;
let milk: Product;
let o1: string;
let c1: string;
let c2: string;

const act = (id: string | null) => {
  as.user = id;
};
const join = async (role: 'owner' | 'customer', email: string, name: string, phone: string) =>
  (await control<{ id: string }>('signup', { role, email, name, phone })).id;
const rpc = async <T = any>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const r = await supabaseProxy.rpc(fn, args);
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};
const order = (who: string, extra: Partial<Parameters<typeof customer.placeOrder>[0]> = {}) => {
  act(who);
  return customer.placeOrder({ storeId: shop.id, items: [{ productId: milk.id, qty: 2 }], payMethod: 'mpesa', name: 'Customer', phone: '0711000111', notes: '', ...extra });
};
const stock = async () => Number((await sql<{ stock: string }>('select stock from public.axon_products where id = $1', [milk.id]))[0].stock);
const steps = async (id: string) =>
  (await sql<{ step: string }>('select step from public.axon_order_events where order_id = $1 order by id', [id])).map((r) => r.step);

beforeAll(async () => {
  await startServer();
  o1 = await join('owner', 'owner@shop.test', 'Olivia Owner', '0722000111');
  c1 = await join('customer', 'chris@x.test', 'Chris Customer', '0711111111');
  c2 = await join('customer', 'casey@x.test', 'Casey Customer', '0711222222');
  act(o1);
  shop = await owner.createStore(o1, {
    name: 'Green Shop', kind: 'shop', description: '', location: 'Nakuru', phone: '0722000111', currency: 'KES', payment_info: 'Till 1',
  });
  await owner.updateStore(shop.id, { delivery_mode: 'free', return_days: 7, return_note: 'Unopened only' } as never);
  milk = await owner.saveProduct(shop.id, {
    name: 'Milk', category: 'Dairy', kind: 'good', description: '', unit: 'litre', price: 100, cost: 80,
    stock: 500, track_stock: true, low_alert: 5, image_url: null, active: true,
  });
}, 90000);
afterAll(stopServer);

describe('following a delivery from order to door', () => {
  let id: string;
  test('each step is written down, only forwards, and only by the shop', async () => {
    id = (await order(c1, { fulfilment: 'delivery', address: 'Section 58, house 4' })).id;
    await expect(rpc('axon_order_advance', { p_order: id, p_stage: 'out' })).rejects.toThrow(/Not allowed/);
    act(o1);
    await expect(rpc('axon_order_advance', { p_order: id, p_stage: 'ready' })).rejects.toThrow(/does not fit/);
    await owner.approvePayment(id);
    await rpc('axon_order_advance', { p_order: id, p_stage: 'preparing' });
    await rpc('axon_order_advance', { p_order: id, p_stage: 'out' });
    await expect(rpc('axon_order_advance', { p_order: id, p_stage: 'preparing' })).rejects.toThrow(/already past/);
    expect(await steps(id)).toEqual(['placed', 'paid', 'preparing', 'out']);
  });

  test('the delivery code is seen by the buyer only, and proves the handover', async () => {
    act(o1);
    expect((await supabaseProxy.from('axon_delivery_codes').select('code').eq('order_id', id)).data).toEqual([]);
    act(c2);
    expect((await supabaseProxy.from('axon_delivery_codes').select('code').eq('order_id', id)).data).toEqual([]);
    act(c1);
    const code = ((await supabaseProxy.from('axon_delivery_codes').select('code').eq('order_id', id)).data as { code: string }[])[0].code;
    expect(code).toMatch(/^\d{6}$/);
    act(o1);
    const wrong = code === '000000' ? '111111' : '000000';
    expect(await rpc('axon_order_advance', { p_order: id, p_stage: 'done', p_delivery_code: wrong })).toEqual({ status: 'bad_code' });
    expect(await rpc('axon_order_advance', { p_order: id, p_stage: 'done', p_delivery_code: code })).toEqual({ status: 'ok' });
    const [row] = await sql<{ status: string; stage: string; note: string }>(
      `select o.status, o.stage, e.note from public.axon_orders o join public.axon_order_events e on e.order_id = o.id and e.step = 'done' where o.id = $1`, [id]);
    expect(row).toEqual({ status: 'complete', stage: 'done', note: 'Confirmed with the delivery code' });
  });

  test('the buyer and the shop read the trail, a stranger does not', async () => {
    for (const [who, n] of [[c1, 5], [o1, 5], [c2, 0]] as const) {
      act(who);
      expect((await supabaseProxy.from('axon_order_events').select('*').eq('order_id', id)).data).toHaveLength(n);
    }
  });

  test('returns follow the shop policy and record the refund', async () => {
    act(c1);
    const [item] = await sql<{ id: string }>('select id from public.axon_order_items where order_id = $1', [id]);
    await expect(rpc('axon_return_request', { p_order: id, p_items: [{ item_id: item.id, qty: 3 }], p_reason: 'sour milk' })).rejects.toThrow(/more Milk/);
    const rid = await rpc<string>('axon_return_request', { p_order: id, p_items: [{ item_id: item.id, qty: 1 }], p_reason: 'sour milk' });
    await expect(rpc('axon_return_request', { p_order: id, p_items: [{ item_id: item.id, qty: 1 }], p_reason: 'sour milk' })).rejects.toThrow(/already open/);
    await expect(rpc('axon_return_refund', { p_return: rid })).rejects.toThrow(/Not allowed/);
    act(o1);
    await expect(rpc('axon_return_decide', { p_return: rid, p_approve: false, p_answer: '' })).rejects.toThrow(/why/);
    await rpc('axon_return_decide', { p_return: rid, p_approve: true, p_answer: 'Bring it in' });
    const before = await stock();
    await rpc('axon_return_refund', { p_return: rid, p_restock: true });
    expect(await stock()).toBe(before + 1);
    const [e] = await sql<{ category: string; amount: string }>(`select category, amount from public.axon_expenses where store_id = $1`, [shop.id]);
    expect([e.category, Number(e.amount)]).toEqual(['Refunds', 100]);
    act(c1);
    await expect(rpc('axon_return_request', { p_order: id, p_items: [{ item_id: item.id, qty: 2 }], p_reason: 'sour milk' })).rejects.toThrow(/more Milk/);
  });

  test('a shop cannot shrink the return days after the sale, and late returns are refused', async () => {
    act(o1);
    await owner.updateStore(shop.id, { return_days: 0 } as never);
    const [o] = await sql<{ return_days: number }>('select return_days from public.axon_orders where id = $1', [id]);
    expect(o.return_days).toBe(7);
    await sql(`update public.axon_order_events set at = now() - interval '8 days' where order_id = $1 and step = 'done'`, [id]);
    act(c1);
    const [item] = await sql<{ id: string }>('select id from public.axon_order_items where order_id = $1', [id]);
    await expect(rpc('axon_return_request', { p_order: id, p_items: [{ item_id: item.id, qty: 1 }], p_reason: 'too late now' })).rejects.toThrow(/passed/);
  });
});

describe('payment codes and unpaid orders', () => {
  const send = (id: string, ref: string, amount = 200, name = 'Chris Customer') =>
    rpc('axon_order_payment_ref', { p_order: id, p_ref: ref, p_amount: amount, p_name: name });

  test('one transaction code cannot pay twice', async () => {
    const a = await order(c1);
    const b = await order(c2);
    act(c2);
    await expect(send(a.id, 'TKQ1ABCD23')).rejects.toThrow(/not found/);
    act(c1);
    await expect(send(a.id, 'TKQ1ABCD23', 0)).rejects.toThrow(/amount/);
    await expect(send(a.id, 'TKQ1ABCD23', 200, ' ')).rejects.toThrow(/name/);
    expect(await send(a.id, 'tkq1 abcd23')).toEqual({ status: 'ok' });
    const [row] = await sql<{ pay_ref: string; pay_amount: string; pay_name: string }>('select pay_ref, pay_amount, pay_name from public.axon_orders where id = $1', [a.id]);
    expect([row.pay_ref, Number(row.pay_amount), row.pay_name]).toEqual(['TKQ1ABCD23', 200, 'Chris Customer']);
    act(c2);
    expect(await send(b.id, 'TKQ1ABCD23')).toEqual({ status: 'used' });
  });

  test('the shop says it cannot find the money, the buyer is told and sends it again', async () => {
    const a = await order(c1);
    const push = async (caller: string) =>
      (await sql<{ r: { body: string } | null }>('select public.axon_order_push_targets($1, $2) as r', [a.id, caller]))[0].r;
    act(c1);
    await send(a.id, 'RRR1ABCD23', 150);
    expect(await push(c1)).toMatchObject({ body: expect.stringContaining('Check a payment') });
    await expect(rpc('axon_order_payment_reject', { p_order: a.id, p_note: 'Not found' })).rejects.toThrow(/Not allowed/);
    act(o1);
    await expect(rpc('axon_order_payment_reject', { p_order: a.id, p_note: 'no' })).rejects.toThrow(/what is wrong/);
    await rpc('axon_order_payment_reject', { p_order: a.id, p_note: 'No such code in our account' });
    expect(await push(o1)).toMatchObject({ body: expect.stringContaining('could not confirm') });
    act(c1);
    expect((await customer.getOrderState(a.id))).toMatchObject({ pay_ref: '', pay_note: 'No such code in our account' });
    expect(await send(a.id, 'RRR1ABCD23', 200)).toEqual({ status: 'ok' });
    expect(await push(c1)).toMatchObject({ body: expect.stringContaining('Check a payment') });
    act(o1);
    await owner.approvePayment(a.id);
    act(c1);
    expect((await customer.getOrderState(a.id)).pay_note).toBe('');
  });

  test('the receipt shows the confirmed code, but not to a stranger who scans it', async () => {
    const a = await order(c1);
    act(c1);
    await send(a.id, 'REC1ABCD23');
    expect(await rpc<any>('axon_receipt_get', { p_order: a.id })).toMatchObject({ pay_ref: '', pay_name: '' });
    act(o1);
    await owner.approvePayment(a.id);
    const r = await rpc<any>('axon_receipt_get', { p_order: a.id });
    expect(r).toMatchObject({ pay_ref: 'REC1ABCD23', pay_name: 'Chris Customer', status: 'paid' });
    act(null);
    const seen = await rpc<any>('axon_receipt_verify', { p_code: r.code });
    expect(seen.receipt).toMatchObject({ pay_ref: '', pay_name: '', status: 'paid' });
  });

  test('a shop paid before delivery: no cash, and nothing leaves until the money is confirmed', async () => {
    act(o1);
    await owner.updateStore(shop.id, { delivery_pay: 'before' } as never);
    const to = { fulfilment: 'delivery' as const, address: 'Section 58, house 4' };
    await expect(order(c1, { ...to, payMethod: 'cash' })).rejects.toThrow(/before delivery/);
    const a = await order(c1, to);
    act(o1);
    await rpc('axon_order_advance', { p_order: a.id, p_stage: 'preparing' });
    await expect(rpc('axon_order_advance', { p_order: a.id, p_stage: 'out' })).rejects.toThrow(/Confirm the payment first/);
    await expect(rpc('axon_order_advance', { p_order: a.id, p_stage: 'done' })).rejects.toThrow(/Confirm the payment first/);
    await expect(owner.setOrderStatus(a.id, 'complete')).rejects.toThrow(/Confirm the payment first/);
    await owner.approvePayment(a.id);
    await rpc('axon_order_advance', { p_order: a.id, p_stage: 'out' });
  });

  test('a shop paid on delivery: pay later, and the code may be sent at the door', async () => {
    act(o1);
    await owner.updateStore(shop.id, { delivery_pay: 'on_delivery' } as never);
    const to = { fulfilment: 'delivery' as const, address: 'Section 58, house 4' };
    await expect(order(c1, to)).rejects.toThrow(/when the goods arrive/);
    const a = await order(c1, { ...to, payMethod: 'cash' });
    act(o1);
    await rpc('axon_order_advance', { p_order: a.id, p_stage: 'out' });
    act(c1);
    expect(await send(a.id, 'DOOR1ABC23')).toEqual({ status: 'ok' });
    act(o1);
    await owner.updateStore(shop.id, { delivery_pay: 'either' } as never);
  });

  test('nobody can hold stock with a pile of unpaid orders', async () => {
    for (let n = 0; n < 9; n += 1) await order(c2);
    await expect(order(c2)).rejects.toThrow(/10 orders/);
  });

  test('each new state nudges the other side once', async () => {
    const a = await order(c1);
    const push = async (caller: string) =>
      (await sql<{ r: { body: string; role: string } | null }>('select public.axon_order_push_targets($1, $2) as r', [a.id, caller]))[0].r;
    expect(await push(c1)).toMatchObject({ role: 'owner', body: expect.stringContaining('New order') });
    expect(await push(c1)).toBeNull();
    act(o1);
    await rpc('axon_order_advance', { p_order: a.id, p_stage: 'ready' });
    expect(await push(o1)).toMatchObject({ role: 'customer', body: expect.stringContaining('ready for pickup') });
    expect(await push(c2)).toBeNull();
  });
});

describe('a visitor inside the shop', () => {
  let v: string;
  test('has no chat, gets the receipt by email once paid, and is erased on leaving', async () => {
    v = await join('customer', 'visit-1@internal.test', 'Wanjiru', '');
    await sql('update public.axon_profiles set walkin = true where id = $1', [v]);
    await sql('select public.axon_visit_open($1, $2)', [v, 'Wanjiru@Mail.test']);
    const o = await order(v, { payMethod: 'cash', phone: '', name: 'Wanjiru Kamau' });
    act(v);
    await expect(chat.openChat(shop.id)).rejects.toThrow(/no chat/);
    await expect(rpc('axon_receipt_mail_claim', { p_order: o.id })).rejects.toThrow();
    const claim = async () => (await sql<{ r: any }>('select public.axon_receipt_mail_claim($1) as r', [o.id]))[0].r;
    expect((await claim()).state).toBe('not_paid');
    act(o1);
    await owner.approvePayment(o.id);
    expect(await claim()).toMatchObject({ state: 'send', email: 'wanjiru@mail.test' });
    expect((await claim()).state).toBe('busy');
    await sql('select public.axon_receipt_mail_done($1, true)', [o.id]);
    expect((await claim()).state).toBe('sent');

    act(v);
    expect(await rpc('axon_visit_leave', {})).toBe(true);
    const [row] = await sql<{ customer_name: string; customer_id: string | null }>('select customer_name, customer_id from public.axon_orders where id = $1', [o.id]);
    // the shop keeps the name on a paid order; the account and email are gone
    expect(row).toEqual({ customer_name: 'Wanjiru Kamau', customer_id: null });
    expect(await sql('select 1 from auth.users where id = $1', [v])).toHaveLength(0);
    const left = await sql<{ email: string }>(`select email from public.axon_receipt_mail where email <> ''`);
    expect(left).toEqual([]);
  });

  test('a real account is never erased by leaving', async () => {
    act(c1);
    expect(await rpc('axon_visit_leave', {})).toBe(false);
  });

  test('whoever walks away is swept, and unpaid items go back on the shelf', async () => {
    const w = await join('customer', 'visit-2@internal.test', 'Otieno', '');
    await sql('update public.axon_profiles set walkin = true where id = $1', [w]);
    await sql('select public.axon_visit_open($1, $2)', [w, 'o@mail.test']);
    const before = await stock();
    const o = await order(w, { payMethod: 'cash', phone: '', name: 'Otieno' });
    await sql(`update public.axon_visits set created_at = now() - interval '13 hours' where user_id = $1`, [w]);
    await sql(`update public.axon_orders set created_at = now() - interval '25 hours' where id = $1`, [o.id]);
    const [{ n }] = await sql<{ n: number }>('select public.axon_visit_sweep() as n');
    expect(n).toBe(1);
    expect(await stock()).toBe(before);
    const [row] = await sql<{ status: string }>('select status from public.axon_orders where id = $1', [o.id]);
    expect(row.status).toBe('cancelled');
  });

  test('a shopper who says they paid is not cancelled, and their name is kept for the check', async () => {
    const w = await join('customer', 'visit-3@internal.test', 'Akinyi Odhiambo', '0711333444');
    await sql('update public.axon_profiles set walkin = true where id = $1', [w]);
    await sql('select public.axon_visit_open($1, $2)', [w, 'a@mail.test']);
    const paid = await order(w, { phone: '0711333444', name: 'Akinyi Odhiambo' });
    const unpaid = await order(w, { phone: '0711333444', name: 'Akinyi Odhiambo' });
    act(w);
    await rpc('axon_order_payment_ref', { p_order: paid.id, p_ref: 'WAIT1ABC23', p_amount: 200, p_name: 'AKINYI ODHIAMBO' });
    await sql(`update public.axon_visits set created_at = now() - interval '13 hours' where user_id = $1`, [w]);
    await sql(`update public.axon_orders set created_at = now() - interval '25 hours' where id in ($1, $2)`, [paid.id, unpaid.id]);
    await sql('select public.axon_visit_sweep()');
    const rows = await sql<{ id: string; status: string; customer_name: string; customer_phone: string }>(
      'select id, status, customer_name, customer_phone from public.axon_orders where id in ($1, $2)', [paid.id, unpaid.id]);
    expect(rows.find((r) => r.id === paid.id)).toMatchObject({ status: 'placed', customer_name: 'Akinyi Odhiambo', customer_phone: '0711333444' });
    expect(rows.find((r) => r.id === unpaid.id)).toMatchObject({ status: 'cancelled', customer_name: 'Walk-in customer', customer_phone: '' });
  });
});

describe('the team answers a chat report', () => {
  const report = async (who: string) => {
    act(who);
    const conv = await chat.openChat(shop.id);
    await rpc('axon_chat_send', { p_conversation: conv, p_body: 'hello there' });
    await rpc('axon_chat_report', { p_conversation: conv, p_reason: 'rude messages' });
    const [r] = await sql<{ id: string }>(`select id from public.axon_chat_reports where conversation_id = $1 order by created_at desc limit 1`, [conv]);
    return { conv, id: r.id };
  };
  const decide = (args: Record<string, unknown>) => rpc<any>('axon_admin_report', { p_code: ADMIN_CODE, p_args: args });

  test('dropping the charges answers the reporter and touches nobody', async () => {
    const r = await report(c1);
    expect(await decide({ id: r.id, outcome: 'drop', reply: '' })).toMatchObject({ ok: false, error: 'reply_needed' });
    expect(await decide({ id: r.id, outcome: 'drop', reply: 'Everything was in order.' })).toMatchObject({ ok: true, data: { status: 'dismissed' } });
    expect(await decide({ id: r.id, outcome: 'ban', reply: 'Changed my mind.', reason: 'rudeness' })).toMatchObject({ error: 'already_decided' });
    act(c1);
    const d = await rpc<any>('axon_chat_messages', { p_conversation: r.conv });
    expect(d.report).toMatchObject({ outcome: 'drop', reply: 'Everything was in order.' });
    act(o1);
    expect((await rpc<any>('axon_chat_messages', { p_conversation: r.conv })).report).toBeNull();
    expect(await sql('select 1 from public.axon_sanctions where user_id = $1', [o1])).toHaveLength(0);
  });

  test('suspending acts on the other side of the chat', async () => {
    const r = await report(c2);
    expect(await decide({ id: r.id, outcome: 'suspend', reply: 'We acted on it.', days: 3, reason: 'rude to a customer' })).toMatchObject({ ok: true, data: { status: 'closed' } });
    const [s] = await sql<{ kind: string }>('select kind from public.axon_sanctions where user_id = $1', [o1]);
    expect(s.kind).toBe('suspend');
  });
});
