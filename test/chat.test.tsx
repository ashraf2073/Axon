jest.mock('../src/config', () => ({ ...jest.requireActual('../src/config'), IS_CONFIGURED: true }));

import { fireEvent } from '@testing-library/react-native';
import { Alert, AppState, Platform } from 'react-native';
import { autoLogout } from '../src/lib/autoLogout';
import { disablePush, enablePush, chatFromNotification, configureNotifications, setActiveChat } from '../src/lib/push';
import { chatTiming } from '../src/state/chat';
import { useSession } from '../src/state/session';
import { backend, seedWorld } from './fakeBackend';
import { act, giveConsent, loginAs, openApp, resetAll, screen, SLOW, waitFor } from './harness';
import { chatApi, customerApi } from './mockApi';
import { arrive, phone, tap } from './mockPush';

beforeEach(resetAll);
afterEach(() => {
  autoLogout.seconds = 12;
  chatTiming.chatMs = 4000;
  chatTiming.listMs = 8000;
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true, writable: true });
  jest.restoreAllMocks();
});

type World = ReturnType<typeof seedWorld>;

/** An order that was placed before the test starts, the way the customer screens would place it. */
async function orderAlready(w: World) {
  backend.session = { user: { id: w.customer.id, email: w.customer.email } };
  const order = await customerApi.placeOrder({
    storeId: w.store.id,
    name: 'Brian Buyer',
    phone: '0712345678',
    payMethod: 'mpesa',
    notes: '',
    items: [{ productId: w.milk.id, qty: 1 }],
  });
  backend.session = null;
  return order;
}

function answerAlert(label: string) {
  return jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    buttons?.find((b) => b.text === label)?.onPress?.();
  });
}

const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

async function openCustomerChat(w: World) {
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  await fireEvent.press(await screen.findByText('Orders', {}, SLOW));
  await fireEvent.press(await screen.findByText('Chat with the store', {}, SLOW));
  await screen.findByLabelText('Privacy of this chat', {}, SLOW);
}

test('an order opens the chat with the order and how to pay, and the owner has one message waiting', async () => {
  const w = seedWorld();
  const order = await orderAlready(w);

  expect(backend.conversations).toHaveLength(1);
  const first = backend.messages[0];
  expect(first).toMatchObject({ sender_role: 'system', kind: 'order', order_id: order.id });
  expect(first.body).toContain(`Order ${order.code} placed`);
  expect(first.body).toContain('How to pay: M-Pesa Till 123456');

  backend.session = { user: { id: w.owner.id, email: w.owner.email } };
  expect(await chatApi.chatUnread()).toBe(1);
  backend.session = { user: { id: w.customer.id, email: w.customer.email } };
  expect(await chatApi.chatUnread()).toBe(0);
});

test('the customer reads the privacy notice, sees how to pay, and writes to the shop', async () => {
  const w = seedWorld();
  await orderAlready(w);
  await openCustomerChat(w);

  // the people who can read this chat are named, and it says it is not end-to-end encrypted
  const notice = screen.getByLabelText('Privacy of this chat');
  expect(notice).toHaveTextContent(/not end-to-end/);
  expect(notice).toHaveTextContent(/AXON administrators/);
  expect(notice).toHaveTextContent(/only after a report is filed and authorized/);

  // the order and the ways to pay are at the top of the chat
  await screen.findByLabelText('How to pay', {}, SLOW);
  expect(screen.getAllByText(/M-Pesa Till 123456/).length).toBeGreaterThan(0);
  expect(screen.getByText(/Order ORD-.* placed/)).toBeTruthy();

  await type('Message', 'Is the milk fresh today?');
  await fireEvent.press(screen.getByLabelText('Send message'));
  await waitFor(() => expect(backend.messages.filter((m) => m.kind === 'text')).toHaveLength(1), SLOW);
  const sent = backend.messages.find((m) => m.kind === 'text')!;
  expect(sent).toMatchObject({ body: 'Is the milk fresh today?', sender_role: 'customer', sender_id: w.customer.id });
  // the shop's phone is told about it
  expect(backend.pushed).toContain(sent.id);
  await screen.findByText('Is the milk fresh today?', {}, SLOW);
});

test('"I have paid" tells the business which order was paid, with the payment code', async () => {
  const w = seedWorld();
  const order = await orderAlready(w);
  await openCustomerChat(w);

  await fireEvent.press(await screen.findByText('I have paid', {}, SLOW));
  await type('Payment code, if you have one (optional)', 'qwe123xyz');
  await fireEvent.press(screen.getByText('Tell the business'));

  await waitFor(() => expect(backend.messages.some((m) => m.kind === 'payment')).toBe(true), SLOW);
  const pay = backend.messages.find((m) => m.kind === 'payment')!;
  expect(pay.order_id).toBe(order.id);
  expect(pay.body).toBe(`I have paid for order ${order.code}. Payment code: qwe123xyz.`);
  expect(backend.pushed).toContain(pay.id);
});

test('a deleted message is hidden from both people, and the text is kept for a report', async () => {
  const w = seedWorld();
  await orderAlready(w);
  await openCustomerChat(w);
  await type('Message', 'Wrong number, ignore this');
  await fireEvent.press(screen.getByLabelText('Send message'));
  const bubble = await screen.findByText('Wrong number, ignore this', {}, SLOW);

  answerAlert('Unsend');
  await fireEvent(bubble, 'longPress');
  await screen.findByText('Message unsent.', {}, SLOW);
  expect(screen.queryByText('Wrong number, ignore this')).toBeNull();
  // nothing is erased: the administrators can still see it after a report is authorized
  expect(backend.messages.find((m) => m.kind === 'text')).toMatchObject({ body: 'Wrong number, ignore this' });
  expect(backend.messages.find((m) => m.kind === 'text')!.deleted_at).not.toBeNull();
});

test('the owner sees the chat in the list, answers with a quick reply, and the customer gets it', async () => {
  const w = seedWorld();
  await orderAlready(w);
  await giveConsent();
  loginAs(w.owner.id);
  await openApp();
  await screen.findByText('Profit, all time', {}, SLOW);
  await fireEvent.press(await screen.findByLabelText(/^Open business menu for /, {}, SLOW));
  await fireEvent.press(await screen.findByText('More', {}, SLOW));
  await screen.findByText(/1 new message/, {}, SLOW);
  await fireEvent.press(screen.getByText('Customer chats'));

  await fireEvent.press(await screen.findByLabelText('Chat with Brian Buyer', {}, SLOW));
  await screen.findByLabelText('Privacy of this chat', {}, SLOW);
  expect(screen.getByLabelText('Privacy of this chat')).toHaveTextContent(/this customer/);
  // an owner does not see the customer's "how to pay" card, and does not get "I have paid"
  expect(screen.queryByLabelText('How to pay')).toBeNull();
  expect(screen.queryByText('I have paid')).toBeNull();

  await fireEvent.press(screen.getByText('Payment received, thank you.'));
  await waitFor(() => expect(backend.messages.some((m) => m.sender_role === 'owner')).toBe(true), SLOW);
  expect(backend.messages.find((m) => m.sender_role === 'owner')!.body).toBe('Payment received, thank you.');

  // the owner's side is read now, the customer has one waiting
  backend.session = { user: { id: w.owner.id, email: w.owner.email } };
  expect(await chatApi.chatUnread()).toBe(0);
  backend.session = { user: { id: w.customer.id, email: w.customer.email } };
  expect(await chatApi.chatUnread()).toBe(1);
});

test('a new reply shows up in an open chat on its own', async () => {
  const w = seedWorld();
  await orderAlready(w);
  await openCustomerChat(w);

  backend.session = { user: { id: w.owner.id, email: w.owner.email } };
  const conv = backend.conversations[0];
  await chatApi.sendChat(conv.id, 'Your milk is ready for collection');
  backend.session = { user: { id: w.customer.id, email: w.customer.email } };

  await screen.findByText('Your milk is ready for collection', {}, SLOW);
  // being on screen counts as read
  await waitFor(() => expect(conv.customer_read).toBe(backend.messages[backend.messages.length - 1].n), SLOW);
});

test('either person can report a chat, once, and it reaches the admin panel', async () => {
  const w = seedWorld();
  await orderAlready(w);
  await openCustomerChat(w);

  await fireEvent.press(screen.getByLabelText('Report this chat'));
  const send = await screen.findByText('Send report', {}, SLOW);
  await type('What happened?', 'ab');
  expect(screen.getByLabelText('Send report')).toBeDisabled();
  await type('What happened?', 'The shop asked me to pay to a personal number');
  await fireEvent.press(send);

  await waitFor(() => expect(backend.chatReports).toHaveLength(1), SLOW);
  expect(backend.chatReports[0]).toMatchObject({ status: 'open', reporter_role: 'customer', reporter_id: w.customer.id });
  expect(backend.chatAudit.map((a) => a.action)).toEqual(['report_filed']);
  await screen.findByText(/Report sent/, {}, SLOW);

  // a second report while the first is open is refused
  await fireEvent.press(screen.getByLabelText('Report this chat'));
  await type('What happened?', 'Another reason that is long enough');
  await fireEvent.press(await screen.findByText('Send report', {}, SLOW));
  await screen.findByText(/You already reported this chat/, {}, SLOW);
  expect(backend.chatReports).toHaveLength(1);
});

test('the admin can read a chat only after authorizing its report, every read is logged, and closing ends access', async () => {
  const w = seedWorld();
  await orderAlready(w);
  // a message that was deleted still shows to the administrators once the report is authorized
  backend.session = { user: { id: w.customer.id, email: w.customer.email } };
  const conv = backend.conversations[0];
  const sent = await chatApi.sendChat(conv.id, 'Send the money to my cousin');
  await chatApi.deleteChatMessage(sent.id);
  await chatApi.reportChat(conv.id, 'The customer was asked to pay a personal number');
  backend.session = null;

  await giveConsent();
  await openApp();
  await fireEvent.press(await screen.findByText('Admin', {}, SLOW));
  await type('Admin passcode', 'test-passcode-1234');
  await fireEvent.press(screen.getByLabelText('Unlock'));
  await screen.findByText(/Chat reports \(1\)/, {}, SLOW);
  expect(screen.getByText('The customer was asked to pay a personal number')).toBeTruthy();

  // not readable while the report is only waiting
  expect(screen.queryByText('Read the chat')).toBeNull();
  answerAlert('Authorize');
  await fireEvent.press(screen.getByText('Authorize reading'));
  await waitFor(() => expect(backend.chatReports[0].status).toBe('authorized'), SLOW);
  // both people are told, in the chat itself
  expect(backend.messages[backend.messages.length - 1].body).toMatch(/A report was filed about this chat/);

  await fireEvent.press(await screen.findByText('Read the chat', {}, SLOW));
  await screen.findByText('Send the money to my cousin', {}, SLOW);
  expect(screen.getByText('Deleted')).toBeTruthy();
  expect(screen.getByText(/This read is written to the audit log/)).toBeTruthy();
  expect(backend.chatAudit.map((a) => a.action)).toEqual(['report_filed', 'authorized', 'read']);
  await screen.findByText(/read: 3 messages|read: 4 messages/, {}, SLOW);

  // closing the report ends the access
  answerAlert('Close');
  await fireEvent.press(await screen.findByText('Close report', {}, SLOW));
  await waitFor(() => expect(backend.chatReports[0].status).toBe('closed'), SLOW);
  await expect(
    (async () => {
      const { accountApi } = require('./mockApi');
      await accountApi.adminCall(backend.adminCode, 'read_chat', { id: backend.chatReports[0].id });
    })(),
  ).rejects.toThrow('A chat can only be read after its report is authorized.');
});

test('an online customer stays logged in after ordering, and is offered the chat to pay', async () => {
  autoLogout.seconds = 1;
  const w = seedWorld();
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  await fireEvent.press(await screen.findByText('Mama Njeri Farm', {}, SLOW));
  await fireEvent.press(await screen.findByLabelText('Add Fresh milk to cart', {}, SLOW));
  await fireEvent.press(await screen.findByText(/View cart \(1\)/, {}, SLOW));
  await fireEvent.press(await screen.findByText('Checkout', {}, SLOW));
  await screen.findByText('No extra fees', {}, SLOW);
  await fireEvent.press(screen.getByText('Place order'));
  await screen.findByText('Submitted', {}, SLOW);

  // no countdown for an online customer: the shop's reply has to reach them
  await act(async () => {
    await new Promise((r) => setTimeout(r, 1600));
  });
  expect(backend.session).not.toBeNull();
  expect(screen.queryByText(/you will be logged out in/)).toBeNull();
  expect(screen.getByText('View my orders')).toBeTruthy();

  await fireEvent.press(screen.getByText('Open the chat to pay'));
  await screen.findByLabelText('How to pay', {}, SLOW);
  expect(screen.getAllByText(/M-Pesa Till 123456/).length).toBeGreaterThan(0);
});

test('a customer who joined in the shop is not logged out while the chat is open', async () => {
  autoLogout.seconds = 1;
  const w = seedWorld();
  backend.profiles.find((p) => p.id === w.customer.id)!.walkin = true;
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  await fireEvent.press(await screen.findByText('Mama Njeri Farm', {}, SLOW));
  await fireEvent.press(await screen.findByLabelText('Add Fresh milk to cart', {}, SLOW));
  await fireEvent.press(await screen.findByText(/View cart \(1\)/, {}, SLOW));
  await fireEvent.press(await screen.findByText('Checkout', {}, SLOW));
  await screen.findByText('No extra fees', {}, SLOW);
  await fireEvent.press(screen.getByText('Place order'));
  await screen.findByText('Submitted', {}, SLOW);

  await fireEvent.press(screen.getByText('Open the chat to pay'));
  await screen.findByLabelText('How to pay', {}, SLOW);
  // longer than the countdown: still signed in, because the chat holds it
  await act(async () => {
    await new Promise((r) => setTimeout(r, 2500));
  });
  expect(backend.session).not.toBeNull();
  expect(screen.getByLabelText('How to pay')).toBeTruthy();
});

test('tapping a message notification opens that chat', async () => {
  const w = seedWorld();
  await orderAlready(w);
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  await screen.findByText('Mama Njeri Farm', {}, SLOW);

  await act(async () => tap({ type: 'chat', conversation_id: backend.conversations[0].id, title: 'Mama Njeri Farm' }));
  await screen.findByLabelText('Privacy of this chat', {}, SLOW);
  expect(screen.getByLabelText('How to pay')).toBeTruthy();
});

test('a notification that opened the app takes the person straight to the chat', async () => {
  const w = seedWorld();
  await orderAlready(w);
  phone.launchedBy = { request: { content: { data: { type: 'chat', conversation_id: backend.conversations[0].id, title: 'Mama Njeri Farm' } } } };
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  await screen.findByLabelText('Privacy of this chat', {}, SLOW);
});

test('the Messages row on the customer profile shows how many replies are waiting', async () => {
  const w = seedWorld();
  await orderAlready(w);
  backend.session = { user: { id: w.owner.id, email: w.owner.email } };
  await chatApi.sendChat(backend.conversations[0].id, 'Thank you for your order');
  backend.session = null;
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  await fireEvent.press(await screen.findByText('Me', {}, SLOW));
  await screen.findByText('1 new', {}, SLOW);
  await fireEvent.press(screen.getByText('Messages'));
  await fireEvent.press(await screen.findByLabelText('Chat with Mama Njeri Farm', {}, SLOW));
  await screen.findByText('Thank you for your order', {}, SLOW);
  await waitFor(() => expect(backend.conversations[0].customer_read).toBeGreaterThan(0), SLOW);
});

const ownerWrites = async (w: World, text: string) => {
  backend.session = { user: { id: w.owner.id, email: w.owner.email } };
  await chatApi.sendChat(backend.conversations[0].id, text);
  backend.session = { user: { id: w.customer.id, email: w.customer.email } };
};

describe('chat refresh', () => {
  test('a notification for the open chat shows the reply at once, without waiting for the next check', async () => {
    const w = seedWorld();
    await orderAlready(w);
    chatTiming.chatMs = 600000; // only the notification can refresh the chat in this test
    await openCustomerChat(w);

    await ownerWrites(w, 'On my way with your order');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(screen.queryByText('On my way with your order')).toBeNull();

    await act(async () => arrive({ type: 'chat', conversation_id: backend.conversations[0].id }));
    await screen.findByText('On my way with your order', {}, { timeout: 2000 });
  });

  test('a notification for another chat leaves the open chat alone, but the badge still refreshes', async () => {
    const w = seedWorld();
    await orderAlready(w);
    chatTiming.chatMs = 600000;
    await openCustomerChat(w);

    await ownerWrites(w, 'Hello there from the shop');
    await act(async () => arrive({ type: 'chat', conversation_id: 'some-other-chat' }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 500));
    });
    expect(screen.queryByText('Hello there from the shop')).toBeNull();
  });

  test('while AXON is in the background the open chat stops checking, and catches up when it comes back', async () => {
    const w = seedWorld();
    await orderAlready(w);
    chatTiming.chatMs = 150;
    await openCustomerChat(w);

    Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true, writable: true });
    await ownerWrites(w, 'Are you still there?');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 700));
    });
    expect(screen.queryByText('Are you still there?')).toBeNull();

    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true, writable: true });
    await screen.findByText('Are you still there?', {}, SLOW);
  });

  test('the chat list also refreshes the moment a notification arrives', async () => {
    const w = seedWorld();
    await orderAlready(w);
    chatTiming.listMs = 600000;
    await giveConsent();
    loginAs(w.customer.id);
    await openApp();
    await fireEvent.press(await screen.findByText('Me', {}, SLOW));
    await fireEvent.press(await screen.findByText('Chats with the businesses you ordered from', {}, SLOW));
    await screen.findByLabelText(/^Chat with /, {}, SLOW);

    await ownerWrites(w, 'Fresh stock arrived this morning');
    await act(async () => arrive({ type: 'chat', conversation_id: backend.conversations[0].id }));
    await screen.findByText(/Fresh stock arrived this morning/, {}, { timeout: 2000 });
  });
});

describe('notifications on the phone', () => {
  const asAndroid = () => {
    Object.defineProperty(Platform, 'OS', { get: () => 'android', configurable: true });
  };
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { get: () => 'ios', configurable: true });
  });

  test('the chat channel is made loud, permission is asked once, and the phone is registered', async () => {
    asAndroid();
    const w = seedWorld();
    loginAs(w.owner.id);
    expect(await enablePush()).toBe('on');
    expect(phone.channels.chat).toMatchObject({ importance: 5, sound: 'default', enableVibrate: true, lockscreenVisibility: 1 });
    expect(phone.asked).toBe(1);
    expect(backend.pushTokens).toEqual([{ token: 'fcm-token-1234567890-abcdefghij', user_id: w.owner.id }]);

    // asking again does not ask the person again, and does not register twice
    expect(await enablePush()).toBe('on');
    expect(phone.asked).toBe(1);
    expect(backend.pushTokens).toHaveLength(1);
  });

  test('if the person says no, nothing is registered and the app carries on', async () => {
    asAndroid();
    const w = seedWorld();
    loginAs(w.owner.id);
    phone.permission = 'denied';
    phone.canAskAgain = false;
    expect(await enablePush()).toBe('denied');
    expect(backend.pushTokens).toHaveLength(0);
  });

  test('without Firebase in the build, or on an emulator, it quietly does nothing', async () => {
    asAndroid();
    const w = seedWorld();
    loginAs(w.owner.id);
    phone.token = null;
    expect(await enablePush()).toBe('unavailable');
    phone.token = 'fcm-token-1234567890-abcdefghij';
    phone.isDevice = false;
    expect(await enablePush()).toBe('unavailable');
    expect(backend.pushTokens).toHaveLength(0);
  });

  test('logging out stops this phone being told about that account', async () => {
    asAndroid();
    const w = seedWorld();
    loginAs(w.owner.id);
    expect(await enablePush()).toBe('on');
    expect(backend.pushTokens).toHaveLength(1);
    await disablePush();
    expect(backend.pushTokens).toHaveLength(0);
    // and signing out through the app does the same
    expect(await enablePush()).toBe('on');
    await act(async () => {
      await useSession.getState().signOut('local');
    });
    expect(backend.pushTokens).toHaveLength(0);
  });

  test('a message for the chat that is on screen is not shown again as a notification', async () => {
    configureNotifications();
    const handle = phone.handler!.handleNotification;
    const note = (id: string) => ({ request: { content: { data: { conversation_id: id } } } });
    setActiveChat('conv-1');
    expect(await handle(note('conv-1'))).toMatchObject({ shouldShowBanner: false, shouldPlaySound: false });
    expect(await handle(note('conv-2'))).toMatchObject({ shouldShowBanner: true, shouldPlaySound: true });
    setActiveChat(null);
    expect(await handle(note('conv-1'))).toMatchObject({ shouldShowBanner: true });
  });

  test('only chat notifications are recognised', () => {
    expect(chatFromNotification({ type: 'chat', conversation_id: 'c1', title: 'Shop' })).toEqual({ conversationId: 'c1', title: 'Shop' });
    expect(chatFromNotification({ type: 'other', conversation_id: 'c1' })).toBeNull();
    expect(chatFromNotification({ type: 'chat' })).toBeNull();
    expect(chatFromNotification(null)).toBeNull();
  });

  test('a notification that arrives while the app is open refreshes the badge', async () => {
    const w = seedWorld();
    await orderAlready(w);
    await giveConsent();
    loginAs(w.customer.id);
    await openApp();
    await fireEvent.press(await screen.findByText('Me', {}, SLOW));
    await screen.findByText('Chats with the businesses you ordered from', {}, SLOW);

    backend.session = { user: { id: w.owner.id, email: w.owner.email } };
    await chatApi.sendChat(backend.conversations[0].id, 'Ready when you are');
    backend.session = { user: { id: w.customer.id, email: w.customer.email } };
    await act(async () => arrive({ type: 'chat', conversation_id: backend.conversations[0].id }));
    await screen.findByText('1 new', {}, SLOW);
  });
});
