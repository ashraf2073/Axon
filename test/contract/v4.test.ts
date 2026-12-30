/**
 * Version 4 of the database rules: chat between customers and businesses, push phones, reports, and
 * what the AXON administrators may read. Run for real against supabase/schema.sql.
 */
jest.mock('../../src/lib/supabase', () => ({ supabase: require('./client').supabaseProxy }));
jest.mock('../../src/lib/images', () => ({ deleteImageByUrl: async () => undefined, uploadImage: async () => '' }));

import * as account from '../../src/api/account';
import * as chat from '../../src/api/chat';
import * as customer from '../../src/api/customer';
import * as owner from '../../src/api/owner';
import type { ChatAuditRow, Product, Store } from '../../src/types';
import type { AdminChatRead, AdminChatReport } from '../adminTypes';
import { ADMIN_CODE, as, signup, sql, startServer, stopServer, supabaseProxy } from './client';
import * as adminApi from './adminApi';

let o1: string;
let o2: string;
let c1: string;
let c2: string;
let farm: Store;
let milk: Product;
let conv: string;
let orderId: string;

const act = (id: string | null, ip = '10.0.0.1') => {
  as.user = id;
  as.ip = ip;
};
const fails = async (p: Promise<unknown>, re: RegExp) => expect(p).rejects.toThrow(re);

beforeAll(async () => {
  await startServer();
  o1 = await signup('owner', 'owner1@shop.test', 'Olivia Owner');
  o2 = await signup('owner', 'owner2@shop.test', 'Other Owner');
  c1 = await signup('customer', 'cust1@x.test', 'Chris Customer');
  c2 = await signup('customer', 'cust2@x.test', 'Casey Customer');
  act(o1);
  farm = await owner.createStore(o1, {
    name: 'Green Farm Shop', kind: 'farm', description: '', location: 'Nakuru', phone: '0722000111', currency: 'KES',
    payment_info: 'M-Pesa Till 123456',
  });
  milk = await owner.saveProduct(farm.id, {
    name: 'Fresh milk', category: 'Dairy', kind: 'good', description: '', unit: 'litre', price: 130, cost: 80,
    stock: 40, track_stock: true, low_alert: 5, image_url: null, active: true,
  });
}, 90000);
afterAll(stopServer);

describe('an order writes nothing in a chat; a chat starts when a person writes', () => {
  test('placing an order makes no chat and nothing for the business to read', async () => {
    act(c1);
    const order = await customer.placeOrder({
      storeId: farm.id, items: [{ productId: milk.id, qty: 2 }], payMethod: 'mpesa', name: 'Chris', phone: '0711000111', notes: '',
    });
    orderId = order.id;
    expect(await chat.listChats()).toEqual([]);
    act(o1);
    expect(await chat.listChats(farm.id)).toEqual([]);
    expect(await chat.chatUnread()).toBe(0);
    expect(await sql('select 1 from axon_messages')).toHaveLength(0);
  });

  test('opening the chat is not enough; it shows once the customer has written', async () => {
    act(c1);
    conv = await chat.openChat(farm.id);
    act(o1);
    expect(await chat.listChats(farm.id)).toEqual([]);
    act(c1);
    await chat.sendChat(conv, 'Please deliver it to the gate.');
    act(o1);
    const list = await chat.listChats(farm.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: conv, store_name: 'Green Farm Shop', customer_id: c1, customer_name: 'Chris Customer', unread: 1, last_sender: 'customer' });
    expect(list[0].customer_code).toMatch(/^C-/);
    expect(await chat.chatUnread()).toBe(1);

    const first = await chat.loadChat(conv);
    expect(first.conversation).toMatchObject({ role: 'owner', store_payment_info: 'M-Pesa Till 123456' });
    expect(first.messages.map((m) => m.body)).toEqual(['Please deliver it to the gate.']);

    // a second order adds nothing
    act(c1);
    await customer.placeOrder({
      storeId: farm.id, items: [{ productId: milk.id, qty: 1 }], payMethod: 'cash', name: 'Chris', phone: '0711000111', notes: '',
    });
    expect((await chat.loadChat(conv)).messages).toHaveLength(1);
  });

  test('opening a chat is the same chat every time; only customers can start one', async () => {
    act(c1);
    expect(await chat.openChat(farm.id)).toBe(conv);
    act(c2);
    const other = await chat.openChat(farm.id);
    expect(other).not.toBe(conv);
    act(o1);
    await fails(chat.openChat(farm.id), /Only customers/);
    // an owner can reach a customer who ordered from them, and nobody else
    expect(await chat.openChat(farm.id, c1)).toBe(conv);
    await fails(chat.openChat(farm.id, c2), /has not ordered/);
    act(o2);
    await fails(chat.openChat(farm.id, c1), /Only customers/);
    act(c1);
    await fails(chat.openChat('00000000-0000-4000-8000-000000000000'), /Store not found/);
    act(null);
    await fails(chat.openChat(farm.id), /./);
  });
});

describe('only the two people in a chat can use it', () => {
  test('another customer, another owner and a signed-out visitor are all turned away', async () => {
    for (const who of [c2, o2, null]) {
      act(who);
      await fails(chat.loadChat(conv), /./);
      await fails(chat.sendChat(conv, 'hello'), /./);
      await fails(chat.markChatRead(conv), /./);
      await fails(chat.reportChat(conv, 'this is a test report'), /./);
    }
    act(o2);
    await fails(chat.listChats(farm.id), /do not own/);
    expect(await chat.listChats()).toEqual([]);
    act(c2);
    expect((await chat.listChats()).map((c) => c.id)).not.toContain(conv);
  });

  test('the tables cannot be read directly, only through the checked functions', async () => {
    for (const who of [c1, o1, null]) {
      act(who);
      for (const table of ['axon_messages', 'axon_conversations', 'axon_chat_reports', 'axon_chat_audit', 'axon_push_tokens']) {
        const res = await supabaseProxy.from(table).select('*');
        expect(res.error || (res.data ?? []).length === 0).toBeTruthy();
      }
    }
    act(c1);
    const ins = await supabaseProxy.from('axon_messages').insert({ conversation_id: conv, sender_id: c1, sender_role: 'customer', body: 'sneaky' });
    expect(ins.error).toBeTruthy();
  });
});

describe('sending, reading and deleting', () => {
  let paidId: string;
  let ownerMsg: string;

  test('messages are checked, and a payment message links to the right order', async () => {
    act(c1);
    await fails(chat.sendChat(conv, '   '), /Write a message first/);
    await fails(chat.sendChat(conv, 'x'.repeat(2001)), /too long/);
    await fails(chat.sendChat(conv, 'hi', { orderId: '00000000-0000-4000-8000-000000000000' }), /does not belong/);
    const paid = await chat.sendChat(conv, 'I have paid KES 260. Code QWE123RTY.', { kind: 'payment', orderId });
    paidId = paid.id;
    const detail = await chat.loadChat(conv);
    const last = detail.messages[detail.messages.length - 1];
    expect(last).toMatchObject({ kind: 'payment', mine: true, order_id: orderId, sender_role: 'customer' });

    act(o1);
    await fails(chat.sendChat(conv, 'I paid', { kind: 'payment' }), /Only the customer/);
    await fails(chat.sendChat(conv, 'hi', { kind: 'order' as never }), /Unknown message type/);
    // the customer's other order cannot be attached to someone else's chat
    act(c2);
    const c2conv = await chat.openChat(farm.id);
    await fails(chat.sendChat(c2conv, 'hi', { orderId }), /does not belong/);
  });

  test('unread counts follow who wrote last, and reading clears them', async () => {
    act(o1);
    expect((await chat.listChats(farm.id)).find((c) => c.id === conv)!.unread).toBe(2);
    await chat.markChatRead(conv);
    expect((await chat.listChats(farm.id)).find((c) => c.id === conv)!.unread).toBe(0);
    ownerMsg = (await chat.sendChat(conv, 'Received. Your milk is on its way.')).id;
    expect((await chat.listChats(farm.id)).find((c) => c.id === conv)!.unread).toBe(0);

    act(c1);
    const row = (await chat.listChats()).find((c) => c.id === conv)!;
    expect(row).toMatchObject({ unread: 1, last_body: 'Received. Your milk is on its way.', last_sender: 'owner' });
    expect(await chat.chatUnread()).toBe(1);
    await chat.markChatRead(conv);
    expect(await chat.chatUnread()).toBe(0);
  });

  test('deleting hides a message from both people, only its writer can do it, and system messages stay', async () => {
    // a note from AXON itself, older than the rest
    const [note] = await sql<{ id: string }>(
      "insert into axon_messages (conversation_id, sender_role, kind, body, created_at) values ($1, 'system', 'system', 'A note from AXON.', now() - interval '1 day') returning id",
      [conv],
    );
    act(o1);
    await fails(chat.deleteChatMessage(paidId), /only delete your own/);
    await fails(chat.deleteChatMessage(note.id), /only delete your own/);
    act(c1);
    await fails(chat.deleteChatMessage(ownerMsg), /only delete your own/);
    await fails(chat.deleteChatMessage(note.id), /only delete your own/);
    await chat.deleteChatMessage(paidId);
    await chat.deleteChatMessage(paidId); // twice is harmless

    for (const who of [c1, o1]) {
      act(who);
      const gone = (await chat.loadChat(conv)).messages.find((m) => m.id === paidId)!;
      expect(gone).toMatchObject({ deleted: true, body: null });
    }
  });

  test('a deleted last message shows as deleted in the list and no longer counts as unread', async () => {
    act(c1);
    const m = await chat.sendChat(conv, 'sorry, wrong chat');
    act(o1);
    expect((await chat.listChats(farm.id)).find((c) => c.id === conv)).toMatchObject({ unread: 1, last_body: 'sorry, wrong chat' });
    act(c1);
    await chat.deleteChatMessage(m.id);
    act(o1);
    expect((await chat.listChats(farm.id)).find((c) => c.id === conv)).toMatchObject({ unread: 0, last_body: 'Message deleted' });
  });

  test('older messages load in pages', async () => {
    act(o1);
    const all = await chat.loadChat(conv, null, 200);
    const page = await chat.loadChat(conv, null, 2);
    expect(page.messages).toHaveLength(2);
    expect(page.has_more).toBe(true);
    expect(page.messages.map((m) => m.id)).toEqual(all.messages.slice(-2).map((m) => m.id));
    const older = await chat.loadChat(conv, page.messages[0].created_at, 200);
    expect(older.messages.length).toBe(all.messages.length - 2);
    expect(older.has_more).toBe(false);
  });

  test('a person cannot flood a chat: 20 messages a minute', async () => {
    act(c2);
    const c2conv = await chat.openChat(farm.id);
    for (let i = 0; i < 20; i += 1) await chat.sendChat(c2conv, `message ${i}`);
    await fails(chat.sendChat(c2conv, 'one too many'), /too fast/);
  });
});

describe('reports, and what the administrators can read', () => {
  let report: AdminChatReport;
  const admin = <T>(action: adminApi.AdminAction, args: Record<string, unknown> = {}, code = ADMIN_CODE) => adminApi.adminCall<T>(code, action, args);

  test('either person can report, with a reason, once at a time', async () => {
    act(c1);
    await fails(chat.reportChat(conv, 'bad'), /few words/);
    await chat.reportChat(conv, 'The business asked me to pay to a different number.');
    await fails(chat.reportChat(conv, 'Reporting again for the same thing'), /already reported/);
    act(o1);
    await chat.reportChat(conv, 'This customer sent abusive messages.');
  });

  test('the admin sees reports but not the chat, and the wrong passcode sees nothing', async () => {
    act(null);
    await fails(admin('list_chat_reports', {}, 'not-the-passcode'), /Wrong passcode/);
    const list = await admin<AdminChatReport[]>('list_chat_reports');
    expect(list).toHaveLength(2);
    report = list.find((r) => r.reporter_role === 'customer')!;
    expect(report).toMatchObject({ status: 'open', store_name: 'Green Farm Shop', customer_name: 'Chris Customer' });
    expect(report.message_count).toBeGreaterThan(3);
    // the listing carries no message text
    expect(JSON.stringify(list)).not.toContain('Your milk is on its way');
    await fails(admin('read_chat', { id: report.id }), /authorized/);
  });

  test('the people in the chat cannot reach any admin function', async () => {
    for (const who of [c1, o1]) {
      act(who);
      await fails(admin('read_chat', { id: report.id }, 'guess-1'), /Wrong passcode/);
    }
  });

  test('authorizing opens the chat to the admin, deleted messages included, and tells both people', async () => {
    act(null);
    await admin('decide_chat_report', { id: report.id, decision: 'authorize', note: 'Looks serious.' });
    await fails(admin('decide_chat_report', { id: report.id, decision: 'dismiss' }), /already decided/);

    const read = await admin<AdminChatRead>('read_chat', { id: report.id });
    expect(read).toMatchObject({ store_name: 'Green Farm Shop', customer_name: 'Chris Customer' });
    const bodies = read.messages.map((m) => m.body);
    expect(bodies).toContain('I have paid KES 260. Code QWE123RTY.'); // deleted by its writer, still readable here
    expect(bodies).toContain('sorry, wrong chat');
    expect(read.messages.find((m) => m.body === 'sorry, wrong chat')!.deleted_at).not.toBeNull();
    expect(read.messages.find((m) => m.body.startsWith('Received.'))!.deleted_at).toBeNull();

    // both people are told it can be read now
    for (const who of [c1, o1]) {
      act(who);
      const msgs = (await chat.loadChat(conv)).messages;
      expect(msgs[msgs.length - 1]).toMatchObject({ sender_role: 'system', kind: 'system' });
      expect(msgs[msgs.length - 1].body).toContain('AXON administrators may now read it');
    }
  });

  test('every step is in the audit log, including each read', async () => {
    act(null);
    await admin('read_chat', { id: report.id });
    const log = await admin<ChatAuditRow[]>('chat_audit', { id: report.id });
    expect(log.map((r) => r.action)).toEqual(['report_filed', 'authorized', 'read', 'read']);
    expect(log[1].detail).toBe('Looks serious.');
  });

  test('closing the report ends the access, and a dismissed report never gave any', async () => {
    act(null);
    await admin('close_chat_report', { id: report.id, note: 'Resolved with both sides.' });
    await fails(admin('read_chat', { id: report.id }), /authorized/);
    const other = (await admin<AdminChatReport[]>('list_chat_reports')).find((r) => r.reporter_role === 'owner')!;
    await admin('decide_chat_report', { id: other.id, decision: 'dismiss', note: 'Not enough.' });
    await fails(admin('read_chat', { id: other.id }), /authorized/);
    expect((await admin<ChatAuditRow[]>('chat_audit', { id: report.id })).map((r) => r.action).slice(-1)).toEqual(['closed']);
    // after a report is closed, the same person can report again
    act(c1);
    await chat.reportChat(conv, 'A new problem with the same business.');
  });

  test('bad requests are answered, not crashed', async () => {
    act(null);
    await fails(admin('read_chat', { id: 'nope' }), /not valid/);
    await fails(admin('read_chat', { id: '00000000-0000-4000-8000-000000000000' }), /no longer exists/);
    await fails(admin('decide_chat_report', { id: report.id, decision: 'maybe' }), /not valid/);
  });
});

describe('phones that get told about new messages', () => {
  const TOKEN = (n: number) => `fcm-token-for-test-phone-number-${String(n).padStart(3, '0')}-abcdefghij`;
  const targets = async (message: string, caller: string) =>
    (await sql<{ r: { tokens: string[]; title: string; body: string; conversation_id: string; role: string } | null }>(
      'select public.axon_push_targets($1, $2) as r', [message, caller]))[0].r;

  test('a person keeps their five newest phones, and signing out removes this one', async () => {
    act(o1);
    for (let i = 1; i <= 7; i += 1) await chat.registerPushToken(TOKEN(i), 'android');
    const left = (await sql<{ token: string }>('select token from axon_push_tokens where user_id = $1 order by token', [o1])).map((r) => r.token);
    expect(left).toEqual([3, 4, 5, 6, 7].map(TOKEN));
    await chat.registerPushToken(TOKEN(8), 'android');
    expect(await sql('select 1 from axon_push_tokens where user_id = $1', [o1])).toHaveLength(5);
    await chat.unregisterPushToken(TOKEN(8));
    expect(await sql('select 1 from axon_push_tokens where token = $1', [TOKEN(8)])).toHaveLength(0);
    // someone else cannot remove it
    act(c1);
    await chat.unregisterPushToken(TOKEN(7));
    expect(await sql('select 1 from axon_push_tokens where token = $1', [TOKEN(7)])).toHaveLength(1);
    await chat.registerPushToken(TOKEN(20), 'android');
  });

  test('the push helper learns who to tell: the other person only, once, for a fresh message of the sender', async () => {
    act(c1);
    const sent = await chat.sendChat(conv, 'Is the milk fresh today?');
    expect(await targets(sent.id, o2)).toBeNull(); // not the sender
    const t = await targets(sent.id, c1);
    expect(t).toMatchObject({ title: 'Chris Customer (Green Farm Shop)', body: 'Is the milk fresh today?', conversation_id: conv, role: 'owner' });
    expect(t!.tokens.length).toBeGreaterThan(0);
    expect(t!.tokens).not.toContain(TOKEN(20)); // the customer's own phone is not told
    expect(await targets(sent.id, c1)).toBeNull(); // once only

    act(o1);
    const reply = await chat.sendChat(conv, 'Yes, milked this morning.');
    const back = await targets(reply.id, o1);
    expect(back).toMatchObject({ title: 'Green Farm Shop', role: 'customer', tokens: [TOKEN(20)] });
  });

  test('nothing is sent for deleted, old or system messages, and dead phones are forgotten', async () => {
    act(c1);
    const gone = await chat.sendChat(conv, 'oops');
    await chat.deleteChatMessage(gone.id);
    expect(await targets(gone.id, c1)).toBeNull();
    const old = await chat.sendChat(conv, 'an old one');
    await sql("update axon_messages set created_at = now() - interval '10 minutes' where id = $1", [old.id]);
    expect(await targets(old.id, c1)).toBeNull();
    const [sys] = await sql<{ id: string }>("select id from axon_messages where kind = 'system' limit 1");
    expect(await targets(sys.id, c1)).toBeNull();

    await sql('select public.axon_push_forget($1)', [[TOKEN(20)]]);
    expect(await sql('select 1 from axon_push_tokens where token = $1', [TOKEN(20)])).toHaveLength(0);
  });

  test('the app itself cannot call the helper-only functions', async () => {
    for (const who of [c1, o1, null]) {
      act(who);
      const a = await supabaseProxy.rpc('axon_push_targets', { p_message: conv, p_caller: c1 });
      expect(a.error).toBeTruthy();
      const b = await supabaseProxy.rpc('axon_push_forget', { p_tokens: [TOKEN(1)] });
      expect(b.error).toBeTruthy();
    }
  });
});

describe('closing an account takes its chats with it', () => {
  test('deleting a customer removes the chat they were in', async () => {
    const lonely = await signup('customer', 'leaving@x.test', 'Leaving Customer');
    act(lonely);
    const id = await chat.openChat(farm.id);
    await chat.sendChat(id, 'goodbye');
    await account.deleteMyAccount([]);
    expect(await sql('select 1 from axon_conversations where id = $1', [id])).toHaveLength(0);
    expect(await sql('select 1 from axon_messages where conversation_id = $1', [id])).toHaveLength(0);
  });
});
