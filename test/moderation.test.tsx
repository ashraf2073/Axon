jest.mock('../src/config', () => ({ ...jest.requireActual('../src/config'), IS_CONFIGURED: true }));

import { fireEvent } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { standingTiming } from '../src/nav/RootNavigator';
import { backend, nextId, seedWorld, type FakeSanction } from './fakeBackend';
import { giveConsent, loginAs, openApp, resetAll, screen, SLOW, waitFor } from './harness';
import { chatApi, customerApi, moderationApi, reviewsApi } from './mockApi';

beforeEach(resetAll);
afterEach(() => jest.restoreAllMocks());

type World = ReturnType<typeof seedWorld>;
const DAY = 86400000;
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

function answerAlert(label: string) {
  return jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    buttons?.find((b) => b.text === label)?.onPress?.();
  });
}

/** An action against an account, written the way the admin panel would write it. */
function sanction(userId: string, kind: FakeSanction['kind'], over: Partial<FakeSanction> = {}): FakeSanction {
  const p = backend.profiles.find((x) => x.id === userId)!;
  const row: FakeSanction = {
    id: nextId('sanc'),
    user_id: userId,
    kind,
    reason: 'Selling things that are not allowed',
    email_key: p.email,
    phone_key: '254712345678',
    created_at: new Date().toISOString(),
    ends_at: kind === 'suspend' ? new Date(Date.now() + 3 * DAY).toISOString() : null,
    evade_until: kind === 'restrict' ? null : new Date(Date.now() + 30 * DAY).toISOString(),
    lifted_at: null,
    lifted_note: '',
    evasion_of: null,
    ...over,
  };
  backend.sanctions.push(row);
  return row;
}

function appeal(sanctionId: string, userId: string, over: Partial<(typeof backend.appeals)[number]> = {}) {
  const a = {
    id: nextId('appeal'),
    sanction_id: sanctionId,
    user_id: userId,
    message: 'I did not sell anything bad, please look again',
    status: 'open' as const,
    created_at: new Date().toISOString(),
    decided_at: null,
    decision_note: '',
    ...over,
  };
  backend.appeals.push(a);
  return a;
}

const as = (id: string) => {
  const acc = backend.accounts.find((a) => a.id === id)!;
  backend.session = { user: { id: acc.id, email: acc.email } };
};

async function openAs(id: string) {
  await giveConsent();
  loginAs(id);
  await openApp();
}

async function unlockAdmin() {
  await giveConsent();
  await openApp();
  await fireEvent.press(await screen.findByText('Admin', {}, SLOW));
  await type('Admin passcode', 'test-passcode-1234');
  await fireEvent.press(screen.getByLabelText('Unlock'));
  await screen.findByText(/Review requests \(\d+\)/, {}, SLOW);
}

// ------------------------------------------------------------------ restricted

test('a restricted customer is locked out: only the reason, their data and the request for a review', async () => {
  const w = seedWorld();
  sanction(w.customer.id, 'restrict', { reason: 'Rude messages to a shop' });
  await openAs(w.customer.id);

  await screen.findByText('Account restricted', {}, SLOW);
  expect(screen.getByLabelText('Reason for this action')).toHaveTextContent('Rude messages to a shop');
  expect(screen.getByText('Download as PDF')).toBeTruthy();
  expect(screen.getByText('Log out')).toBeTruthy();
  // nothing of the app is there to look around in
  expect(screen.queryByText('Mama Njeri Farm')).toBeNull();
  for (const tab of ['Shop', 'Cart', 'Orders', 'Me']) expect(screen.queryByText(tab)).toBeNull();

  // the button waits for a few real words
  await type('Ask for a review', 'Sorry');
  expect(screen.getByText('Request a review')).toBeDisabled();
  await type('Ask for a review', 'I was upset about a late order and I am sorry');
  await fireEvent.press(screen.getByText('Request a review'));
  await waitFor(() => expect(backend.appeals).toHaveLength(1), SLOW);
  expect(backend.appeals[0]).toMatchObject({ user_id: w.customer.id, status: 'open', sanction_id: backend.sanctions[0].id });
  await screen.findByText(/Your request for a review was sent/, {}, SLOW);
  // one open request per action: the form is gone
  expect(screen.queryByLabelText('Ask for a review')).toBeNull();
});

test('a restriction applied while the app is open locks it, and lifting it opens it again', async () => {
  standingTiming.ms = 100;
  const w = seedWorld();
  await openAs(w.customer.id);
  await screen.findByText('Mama Njeri Farm', {}, SLOW);

  const s = sanction(w.customer.id, 'restrict');
  await screen.findByText('Account restricted', {}, SLOW);
  expect(screen.queryByText('Mama Njeri Farm')).toBeNull();

  s.lifted_at = new Date().toISOString();
  await screen.findByText('Mama Njeri Farm', {}, SLOW);
  standingTiming.ms = 30000;
});

test('the server refuses every change from a restricted account, with the reason', async () => {
  const w = seedWorld();
  as(w.customer.id);
  sanction(w.customer.id, 'restrict');

  const order = {
    storeId: w.store.id,
    name: 'Brian Buyer',
    phone: '0712345678',
    payMethod: 'mpesa' as const,
    notes: '',
    items: [{ productId: w.milk.id, qty: 1 }],
  };
  await expect(customerApi.placeOrder(order)).rejects.toThrow(/Your account is restricted/);
  expect(backend.orders).toHaveLength(0);
  // reading still works
  expect((await customerApi.searchStores('')).map((s) => s.name)).toContain('Mama Njeri Farm');

  // the review request is the one thing they can still do
  const [s] = (await moderationApi.myStanding()).sanctions;
  expect(s.can_appeal).toBe(true);
  await moderationApi.requestReview(s.id, 'Please look at this again, it was a mistake');
  await expect(moderationApi.requestReview(s.id, 'Asking a second time right away')).rejects.toThrow(/already asked/);
});

test('a business that is restricted stays listed but takes no new orders', async () => {
  const w = seedWorld();
  sanction(w.owner.id, 'restrict');
  as(w.customer.id);
  expect((await customerApi.searchStores('')).map((s) => s.name)).toContain('Mama Njeri Farm');
  await expect(
    customerApi.placeOrder({ storeId: w.store.id, name: 'Brian Buyer', phone: '0712345678', payMethod: 'mpesa', notes: '', items: [{ productId: w.milk.id, qty: 1 }] }),
  ).rejects.toThrow('This business cannot take orders right now.');
});

// ------------------------------------------------------------ suspended, banned

test('a suspended customer sees only the notice, and gets in again when the action is lifted', async () => {
  const w = seedWorld();
  const s = sanction(w.customer.id, 'suspend', { reason: 'Fake orders' });
  await openAs(w.customer.id);

  await screen.findByText('Account suspended', {}, SLOW);
  expect(screen.getByLabelText('Reason for this action')).toHaveTextContent('Fake orders');
  expect(screen.getByText(/opens again by itself on the date below/)).toBeTruthy();
  expect(screen.getByText(/Ends /)).toBeTruthy();
  expect(screen.queryByText('Mama Njeri Farm')).toBeNull();

  // still suspended: nothing changes
  await fireEvent.press(screen.getByText('Check again'));
  await screen.findByText('Account suspended', {}, SLOW);

  s.lifted_at = new Date().toISOString();
  await fireEvent.press(screen.getByText('Check again'));
  await screen.findByText('Mama Njeri Farm', {}, SLOW);
  expect(screen.queryByText('Account suspended')).toBeNull();
});

test('a suspension that has run out no longer closes the account', async () => {
  const w = seedWorld();
  sanction(w.customer.id, 'suspend', { ends_at: new Date(Date.now() - 1000).toISOString() });
  await openAs(w.customer.id);
  await screen.findByText('Mama Njeri Farm', {}, SLOW);
  expect(screen.queryByText('Account suspended')).toBeNull();
});

test('a banned business owner sees the ban with no end date, and can log out', async () => {
  const w = seedWorld();
  sanction(w.owner.id, 'ban', { reason: 'Took payment and sent nothing' });
  await openAs(w.owner.id);

  await screen.findByText('Account banned', {}, SLOW);
  expect(screen.getByLabelText('Reason for this action')).toHaveTextContent('Took payment and sent nothing');
  expect(screen.getByText(/No end date/)).toBeTruthy();
  expect(screen.getByText(/^Questions:/)).toBeTruthy();

  await fireEvent.press(screen.getByText('Log out'));
  await screen.findByText('How will you use AXON?', {}, SLOW);
  expect(backend.session).toBeNull();
});

test('a suspended or banned business is hidden from customers and takes no orders', async () => {
  const w = seedWorld();
  as(w.customer.id);
  expect((await customerApi.searchStores('')).map((s) => s.name)).toContain('Mama Njeri Farm');

  const s = sanction(w.owner.id, 'suspend');
  expect(await customerApi.searchStores('')).toHaveLength(0);
  expect(await customerApi.pickShops('')).toHaveLength(0);
  await expect(reviewsApi.storeReviews(w.store.id)).rejects.toThrow('Store not found');
  await expect(
    customerApi.placeOrder({ storeId: w.store.id, name: 'Brian Buyer', phone: '0712345678', payMethod: 'mpesa', notes: '', items: [{ productId: w.milk.id, qty: 1 }] }),
  ).rejects.toThrow('This business cannot take orders right now.');

  // lifted: it comes back
  s.lifted_at = new Date().toISOString();
  expect((await customerApi.searchStores('')).map((x) => x.name)).toContain('Mama Njeri Farm');
});

test('a person under a ban cannot write in a chat either', async () => {
  const w = seedWorld();
  as(w.customer.id);
  const order = await customerApi.placeOrder({ storeId: w.store.id, name: 'Brian Buyer', phone: '0712345678', payMethod: 'mpesa', notes: '', items: [{ productId: w.milk.id, qty: 1 }] });
  expect(order.id).toBeTruthy();
  sanction(w.customer.id, 'ban');
  await expect(chatApi.sendChat(backend.conversations[0].id, 'Hello?')).rejects.toThrow(/Your account is banned/);
});

// ------------------------------------------------------------ review requests

test('a pending review request shows that it was sent, with no form to send another', async () => {
  const w = seedWorld();
  const s = sanction(w.customer.id, 'ban');
  appeal(s.id, w.customer.id);
  await openAs(w.customer.id);
  await screen.findByText(/Your request for a review was sent/, {}, SLOW);
  expect(screen.queryByLabelText('Ask for a review')).toBeNull();
  expect(screen.queryByText('Request a review')).toBeNull();
});

test('a denied review request shows the answer and when the person can ask again', async () => {
  const w = seedWorld();
  const s = sanction(w.customer.id, 'ban');
  appeal(s.id, w.customer.id, { status: 'denied', decided_at: new Date().toISOString(), decision_note: 'The orders were checked and they were fake' });
  await openAs(w.customer.id);
  await screen.findByText(/Your last request was not accepted: The orders were checked and they were fake/, {}, SLOW);
  expect(screen.getByText(/You can ask again after/)).toBeTruthy();
  expect(screen.queryByLabelText('Ask for a review')).toBeNull();

  // seven days later the form is back
  backend.appeals[0].decided_at = new Date(Date.now() - 8 * DAY).toISOString();
  await fireEvent.press(screen.getByText('Check again'));
  await screen.findByLabelText('Ask for a review', {}, SLOW);
});

test('an account banned automatically for reusing an email or phone says so and can ask for a review', async () => {
  const w = seedWorld();
  sanction(w.customer.id, 'ban', { evasion_of: 'sanc-old', reason: 'This account uses an email address or phone number from an account that was banned or suspended in the last 30 days.' });
  await openAs(w.customer.id);
  await screen.findByText('Account banned', {}, SLOW);
  expect(screen.getByText(/This was set automatically/)).toBeTruthy();
  await type('Ask for a review', 'This is my sister phone, we share it at home');
  await fireEvent.press(screen.getByText('Request a review'));
  await waitFor(() => expect(backend.appeals).toHaveLength(1), SLOW);
});

// --------------------------------------------------------------------- admin

test('the admin finds an account and restricts it, and can lift it', async () => {
  const w = seedWorld();
  await unlockAdmin();

  // too short a search
  await type('Find an account', 'Br');
  await fireEvent.press(screen.getByText('Search'));
  await waitFor(() => expect(screen.queryByText('Brian Buyer')).toBeNull());

  await type('Find an account', 'Brian');
  await fireEvent.press(screen.getByText('Search'));
  await screen.findByText('Brian Buyer', {}, SLOW);
  expect(screen.getByText('In good standing')).toBeTruthy();

  await fireEvent.press(screen.getByText('Restrict'));
  await screen.findByText('Restricted: Brian Buyer', {}, SLOW);
  await type('Reason (the person reads this)', 'Spam');
  expect(screen.getByText('Restrict this account')).toBeDisabled();
  await type('Reason (the person reads this)', 'Rude to the shop staff');
  await fireEvent.press(screen.getByText('Restrict this account'));

  await waitFor(() => expect(backend.sanctions).toHaveLength(1), SLOW);
  expect(backend.sanctions[0]).toMatchObject({ user_id: w.customer.id, kind: 'restrict', reason: 'Rude to the shop staff', ends_at: null });
  await screen.findByText(/Actions in force \(1\)/, {}, SLOW);
  expect(screen.getAllByText('Restricted').length).toBeGreaterThan(0);
  // the person is emailed about it
  await waitFor(() => expect(backend.emails).toEqual([{ kind: 'imposed', to: 'cust@axon.test', id: backend.sanctions[0].id }]), SLOW);

  answerAlert('Lift');
  await fireEvent.press(screen.getAllByText('Lift the action')[0]);
  await waitFor(() => expect(backend.sanctions[0].lifted_at).not.toBeNull(), SLOW);
  await screen.findByText(/Actions in force \(0\)/, {}, SLOW);
  await waitFor(() => expect(backend.emails.map((m) => m.kind)).toEqual(['imposed', 'lifted']), SLOW);
});

test('a suspension needs a number of days, and a ban needs none', async () => {
  const w = seedWorld();
  await unlockAdmin();
  await type('Find an account', 'Brian');
  await fireEvent.press(screen.getByText('Search'));
  await screen.findByText('Brian Buyer', {}, SLOW);

  await fireEvent.press(screen.getByText('Suspend'));
  await screen.findByText('Suspended: Brian Buyer', {}, SLOW);
  expect(screen.getByText(/same email or phone number in the next 30 days is banned too/)).toBeTruthy();
  await type('Reason (the person reads this)', 'Fake orders from several shops');
  // no days chosen yet
  expect(screen.getByText('Suspend this account')).toBeDisabled();
  await fireEvent.press(screen.getByText('7 days'));
  await fireEvent.press(screen.getByText('Suspend this account'));
  await waitFor(() => expect(backend.sanctions).toHaveLength(1), SLOW);
  const s = backend.sanctions[0];
  expect(s.kind).toBe('suspend');
  expect(Date.parse(s.ends_at!) - Date.now()).toBeGreaterThan(6.9 * DAY);
  expect(Date.parse(s.ends_at!) - Date.now()).toBeLessThan(7.1 * DAY);
  expect(s.user_id).toBe(w.customer.id);
  // the same email or phone is held for 30 days
  expect(Date.parse(s.evade_until!) - Date.now()).toBeGreaterThan(29.9 * DAY);

  // a ban on top of it replaces the suspension
  await screen.findByText(/Actions in force \(1\)/, {}, SLOW);
  await fireEvent.press(screen.getByText('Ban'));
  await screen.findByText('Banned: Brian Buyer', {}, SLOW);
  expect(screen.queryByText('How many days')).toBeNull();
  await type('Reason (the person reads this)', 'Took money for orders that never came');
  await fireEvent.press(screen.getByText('Ban this account'));
  await waitFor(() => expect(backend.sanctions).toHaveLength(2), SLOW);
  expect(backend.sanctions[0].lifted_at).not.toBeNull();
  expect(backend.sanctions[1]).toMatchObject({ kind: 'ban', ends_at: null });
});

test('the admin can grant a review request, which lifts the action', async () => {
  const w = seedWorld();
  const s = sanction(w.customer.id, 'suspend');
  const a = appeal(s.id, w.customer.id, { message: 'The orders were from my brother, I have sorted it out' });
  await unlockAdmin();
  await screen.findByText(/Review requests \(1\)/, {}, SLOW);
  expect(screen.getByText('The orders were from my brother, I have sorted it out')).toBeTruthy();

  answerAlert('Grant');
  await type('Note to the person (optional)', 'Welcome back');
  await fireEvent.press(screen.getByText('Grant the review'));
  await waitFor(() => expect(backend.appeals[0].status).toBe('granted'), SLOW);
  expect(backend.appeals[0].decision_note).toBe('Welcome back');
  expect(s.lifted_at).not.toBeNull();
  expect(a.status).toBe('granted');
  await screen.findByText(/Review requests \(0\)/, {}, SLOW);
  await waitFor(() => expect(backend.emails).toEqual([{ kind: 'lifted', to: 'cust@axon.test', id: s.id }]), SLOW);

  // the person is back in
  backend.session = null;
  as(w.customer.id);
  expect((await moderationApi.myStanding()).standing).toBe('good');
});

test('the admin can deny a review request, and the action stays', async () => {
  const w = seedWorld();
  const s = sanction(w.customer.id, 'ban');
  appeal(s.id, w.customer.id);
  await unlockAdmin();
  await screen.findByText(/Review requests \(1\)/, {}, SLOW);
  answerAlert('Deny');
  await type('Note to the person (optional)', 'We checked the orders');
  await fireEvent.press(screen.getByText('Deny'));
  await waitFor(() => expect(backend.appeals[0].status).toBe('denied'), SLOW);
  expect(s.lifted_at).toBeNull();
  await waitFor(() => expect(backend.emails).toEqual([{ kind: 'denied', to: 'cust@axon.test', id: backend.appeals[0].id }]), SLOW);
  as(w.customer.id);
  const [mine] = (await moderationApi.myStanding()).sanctions;
  expect(mine.appeal).toMatchObject({ status: 'denied', decision_note: 'We checked the orders' });
  expect(mine.can_appeal).toBe(false);
  expect(mine.next_appeal_at).toBeTruthy();
});

test('the admin cannot stack a weaker action on a stronger one', async () => {
  const w = seedWorld();
  sanction(w.customer.id, 'ban');
  const { accountApi } = require('./mockApi');
  await expect(
    accountApi.adminCall(backend.adminCode, 'sanction', { user_id: w.customer.id, kind: 'restrict', days: null, reason: 'Second action' }),
  ).rejects.toThrow(/already has an equal or stronger action/);
  await expect(
    accountApi.adminCall(backend.adminCode, 'sanction', { user_id: w.owner.id, kind: 'suspend', days: null, reason: 'No days given' }),
  ).rejects.toThrow(/how many days/);
});

test('an email that cannot be sent never undoes what the admin did', async () => {
  const w = seedWorld();
  backend.emailsBroken = true;
  await unlockAdmin();
  await type('Find an account', 'Brian');
  await fireEvent.press(screen.getByText('Search'));
  await screen.findByText('Brian Buyer', {}, SLOW);
  await fireEvent.press(screen.getByText('Ban'));
  await type('Reason (the person reads this)', 'Took money for orders that never came');
  await fireEvent.press(screen.getByText('Ban this account'));
  await waitFor(() => expect(backend.sanctions).toHaveLength(1), SLOW);
  await screen.findByText(/Actions in force \(1\)/, {}, SLOW);
  expect(backend.sanctions[0]).toMatchObject({ user_id: w.customer.id, kind: 'ban' });
  expect(backend.emails).toHaveLength(0);
  // the person still sees it in the app
  as(w.customer.id);
  expect((await moderationApi.myStanding()).standing).toBe('banned');
});

test('an account made at a shop counter, and an automatic ban, are never emailed', async () => {
  const w = seedWorld();
  const walkin = backend.profiles.find((p) => p.id === w.customer.id)!;
  walkin.walkin = true;
  const manual = sanction(w.customer.id, 'ban');
  const { moderationApi: api } = require('./mockApi');
  expect(await api.emailAboutAction('x', { event: 'imposed', id: manual.id })).toEqual({ sent: false, problem: null });
  walkin.walkin = false;
  const auto = sanction(w.owner.id, 'ban', { evasion_of: 'old' });
  expect(await api.emailAboutAction('x', { event: 'imposed', id: auto.id })).toEqual({ sent: false, problem: null });
  // a normal one goes once and only once
  const normal = sanction(w.customer.id, 'suspend');
  expect((await api.emailAboutAction('x', { event: 'imposed', id: normal.id })).sent).toBe(true);
  expect((await api.emailAboutAction('x', { event: 'imposed', id: normal.id })).sent).toBe(false);
  expect(backend.emails).toHaveLength(1);
});
