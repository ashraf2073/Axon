jest.mock('../src/config', () => ({ ...jest.requireActual('../src/config'), IS_CONFIGURED: true }));

import { fireEvent } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { backend, seedWorld } from './fakeBackend';
import { giveConsent, loginAs, openApp, resetAll, screen, SLOW, waitFor } from './harness';
import { accountApi, customerApi, ownerApi } from './mockApi';

beforeEach(resetAll);
afterEach(() => jest.restoreAllMocks());

type World = ReturnType<typeof seedWorld>;
const byLabel = (label: string) => screen.findByLabelText(label, {}, SLOW);
const PHONE = '254712345678';

function answerAlert(label: string) {
  return jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    buttons?.find((b) => b.text === label)?.onPress?.();
  });
}

/** A customer who joined at the counter and bought something, then left. */
async function walkInWhoOrdered(w: World) {
  await accountApi.enterShop({ name: 'Peter Otieno', phone: '0712345678', password: 'milk-1234' });
  await customerApi.placeOrder({
    storeId: w.store.id,
    name: 'Peter Otieno',
    phone: '0712345678',
    payMethod: 'mpesa',
    notes: '',
    items: [{ productId: w.milk.id, qty: 1 }],
  });
  const id = backend.walkins[PHONE].id;
  backend.session = null;
  return id;
}

async function ownerOpensList(w: World) {
  await giveConsent();
  loginAs(w.owner.id);
  await openApp();
  await screen.findByText('Profit, all time', {}, SLOW);
  await fireEvent.press(await screen.findByLabelText(/^Open business menu for /, {}, SLOW));
  await fireEvent.press(await screen.findByText('More', {}, SLOW));
  await fireEvent.press(await screen.findByText('In-shop customers', {}, SLOW));
  await screen.findByText('Peter Otieno', {}, SLOW);
}

async function toWalkInScreen() {
  await giveConsent();
  await openApp();
  await fireEvent.press(await byLabel('Continue as customer'));
  await fireEvent.press(await byLabel('I am in the shop'));
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await screen.findByText(/Welcome back|Your details/, {}, SLOW);
}

test('the shop gives a customer who forgot their password a temporary one, once, and it is logged', async () => {
  const w = seedWorld();
  const id = await walkInWhoOrdered(w);
  await ownerOpensList(w);
  expect(screen.getByText(/Last order/)).toBeTruthy();

  answerAlert('Give temporary password');
  await fireEvent.press(screen.getByText('Forgot their password'));
  await screen.findByText('Temporary password', {}, SLOW);
  const pin = backend.walkins[PHONE].password;
  expect(pin).not.toBe('milk-1234');
  expect(screen.getByLabelText(`Temporary password ${pin}`)).toBeTruthy();
  expect(backend.walkins[PHONE]).toMatchObject({ mustChange: true });
  expect(backend.walkinResets).toHaveLength(1);
  expect(backend.walkinResets[0]).toMatchObject({ user_id: id, store_id: w.store.id, owner_id: w.owner.id });

  await fireEvent.press(screen.getByText('Done'));
  await screen.findByText('A temporary password was given and has not been used yet.', {}, SLOW);
});

test('cancelling the question changes nothing', async () => {
  const w = seedWorld();
  await walkInWhoOrdered(w);
  await ownerOpensList(w);
  answerAlert('Cancel');
  await fireEvent.press(screen.getByText('Forgot their password'));
  expect(backend.walkinResets).toHaveLength(0);
  expect(backend.walkins[PHONE].password).toBe('milk-1234');
});

test('the customer types the temporary password and must choose their own before anything opens', async () => {
  const w = seedWorld();
  await walkInWhoOrdered(w);
  backend.session = { user: { id: w.owner.id, email: 'owner@axon.test' } };
  const given = await ownerApi.resetWalkInPassword(w.store.id, backend.walkins[PHONE].id);
  backend.session = null;

  await toWalkInScreen();
  await fireEvent.changeText(screen.getByLabelText('Your name'), 'Peter Otieno');
  await fireEvent.changeText(screen.getByLabelText('Phone number'), '0712345678');
  await fireEvent.changeText(screen.getByLabelText('Password or PIN'), given.pin);
  await fireEvent.press(screen.getByLabelText('Start shopping'));

  // not in yet: the app asks for a new password
  await screen.findByText(/The shop gave you a temporary password/, {}, SLOW);
  expect(backend.session).toBeNull();
  expect(screen.getByText('Temporary password')).toBeTruthy();

  // the same one again, or a short one, is refused
  await fireEvent.changeText(screen.getByLabelText('New password'), given.pin);
  await fireEvent.press(screen.getByText('Save my password and start'));
  await screen.findByText('Choose a different password than the temporary one.', {}, SLOW);
  await fireEvent.changeText(screen.getByLabelText('New password'), 'abc');
  await fireEvent.press(screen.getByText('Save my password and start'));
  await screen.findByText('Use at least 6 characters.', {}, SLOW);
  expect(backend.session).toBeNull();

  await fireEvent.changeText(screen.getByLabelText('New password'), 'my-own-pass1');
  await fireEvent.press(screen.getByText('Save my password and start'));
  await screen.findByText('Fresh milk', {}, SLOW);
  await waitFor(() => expect(backend.session).not.toBeNull(), SLOW);
  expect(backend.walkins[PHONE]).toMatchObject({ password: 'my-own-pass1', mustChange: false });

  // the temporary one no longer works
  backend.session = null;
  await expect(accountApi.enterShop({ name: 'Peter Otieno', phone: '0712345678', password: given.pin })).rejects.toThrow(/does not match/);
});

test('an old temporary password is refused with a clear message', async () => {
  const w = seedWorld();
  await walkInWhoOrdered(w);
  backend.session = { user: { id: w.owner.id, email: 'owner@axon.test' } };
  const given = await ownerApi.resetWalkInPassword(w.store.id, backend.walkins[PHONE].id);
  backend.session = null;
  backend.walkins[PHONE].resetAt = Date.now() - 25 * 3600000;

  await toWalkInScreen();
  await fireEvent.changeText(screen.getByLabelText('Your name'), 'Peter Otieno');
  await fireEvent.changeText(screen.getByLabelText('Phone number'), '0712345678');
  await fireEvent.changeText(screen.getByLabelText('Password or PIN'), given.pin);
  await fireEvent.press(screen.getByLabelText('Start shopping'));
  await screen.findByText('That temporary password has expired. Ask the shop for a new one.', {}, SLOW);
  expect(backend.session).toBeNull();
});

test('the rules: online customers, strangers to the shop, other shops and a fourth try in a day', async () => {
  const w = seedWorld();
  const id = await walkInWhoOrdered(w);
  const as = (uid: string) => (backend.session = { user: { id: uid, email: backend.accounts.find((a) => a.id === uid)!.email } });

  as(w.owner.id);
  expect((await ownerApi.listWalkInCustomers(w.store.id)).map((c) => c.name)).toEqual(['Peter Otieno']);
  // an online customer is not a walk-in
  await expect(ownerApi.resetWalkInPassword(w.store.id, w.customer.id)).rejects.toThrow(/joined online/);

  // a shop they never ordered from
  const other = require('./fakeBackend').addAccount({ role: 'owner', name: 'Other Owner', email: 'other@axon.test' });
  const otherStore = require('./fakeBackend').addStore(other.id, { name: 'Far Dukas' });
  as(other.id);
  await expect(ownerApi.resetWalkInPassword(otherStore.id, id)).rejects.toThrow(/has not ordered from your business/);
  await expect(ownerApi.listWalkInCustomers(w.store.id)).rejects.toThrow(/not your business/);

  // three a day at most
  as(w.owner.id);
  for (let i = 0; i < 3; i++) await ownerApi.resetWalkInPassword(w.store.id, id);
  await expect(ownerApi.resetWalkInPassword(w.store.id, id)).rejects.toThrow(/already reset 3 times today/);
});
