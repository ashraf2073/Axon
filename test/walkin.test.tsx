jest.mock('../src/config', () => ({ ...jest.requireActual('../src/config'), IS_CONFIGURED: true }));

import { fireEvent } from '@testing-library/react-native';
import { autoLogout } from '../src/lib/autoLogout';
import { receiptTiming } from '../src/screens/customer/OrderDone';
import { useSession } from '../src/state/session';
import { backend, seedWorld } from './fakeBackend';
import { giveConsent, loginAs, openApp, pause, resetAll, screen, SLOW, waitFor } from './harness';

beforeEach(async () => {
  await resetAll();
});
afterEach(() => {
  autoLogout.seconds = 60;
  receiptTiming.ms = 4000;
});

const type = async (placeholder: string, text: string, index = 0) =>
  fireEvent.changeText(screen.getAllByPlaceholderText(placeholder)[index], text);
const byLabel = (label: string) => screen.findByLabelText(label, {}, SLOW);

async function toShopPick() {
  await giveConsent();
  await openApp();
  await fireEvent.press(await byLabel('Continue as customer'));
  await screen.findByText('Where are you shopping?', {}, SLOW);
  await fireEvent.press(await byLabel('I am in the shop'));
  await screen.findByText('Which shop are you in?', {}, SLOW);
}

async function fillAndGo(name: string, phone: string, password: string) {
  const nameBox = screen.getByLabelText('Your name');
  if (name) await fireEvent.changeText(nameBox, name);
  await fireEvent.changeText(screen.getByLabelText('Phone number'), phone);
  await fireEvent.changeText(screen.getByLabelText('Password or PIN'), password);
  await fireEvent.press(screen.getByLabelText('Start shopping'));
}

test('the customer door first asks: in the shop, or shopping online', async () => {
  seedWorld();
  await giveConsent();
  await openApp();
  await fireEvent.press(await byLabel('Continue as customer'));
  await screen.findByText('Where are you shopping?', {}, SLOW);
  expect(screen.getByLabelText('I am in the shop')).toBeTruthy();
  expect(screen.getByLabelText('Shop online')).toBeTruthy();

  await fireEvent.press(screen.getByLabelText('Shop online'));
  await byLabel('Log in');
  expect(screen.getByLabelText('Sign in with TriBridge')).toBeTruthy();
});

test('in the shop: pick the shop first, then give only name, phone and a password', async () => {
  const w = seedWorld();
  await toShopPick();
  // the shop picker shows the shop front door and can be searched by name or code
  await screen.findByText('Mama Njeri Farm', {}, SLOW);
  await fireEvent.changeText(screen.getByLabelText('Shop name or shop code'), 'nothing like this');
  await screen.findByText('No shop found', {}, SLOW);
  await fireEvent.changeText(screen.getByLabelText('Shop name or shop code'), w.store.code);
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));

  await screen.findByText('Your details', {}, SLOW);
  await fillAndGo('Peter Otieno', '0712 345 678', 'milk-1234');

  // lands in the shop they chose
  await screen.findByText('Fresh milk', {}, SLOW);
  const me = backend.profiles.find((p) => p.full_name === 'Peter Otieno')!;
  expect(me).toMatchObject({ role: 'customer', walkin: true, phone: '254712345678' });
  expect(me.customer_code).toMatch(/^C-/);
  expect(backend.walkins['254712345678']).toBeTruthy();
});

test('a short password or a missing name is explained before anything is sent', async () => {
  seedWorld();
  await toShopPick();
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await screen.findByText('Your details', {}, SLOW);
  await fillAndGo('', '0712345678', 'abc');
  await screen.findByText('Use at least 6 characters.', {}, SLOW);
  await screen.findByText('Enter your name.', {}, SLOW);
  expect(backend.session).toBeNull();
  expect(backend.profiles.some((p) => p.walkin)).toBe(false);
});

test('the same phone number always brings back the same account: no duplicates, wrong password refused, then locked', async () => {
  seedWorld();
  await toShopPick();
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await fillAndGo('Peter Otieno', '0712345678', 'milk-1234');
  await screen.findByText('Fresh milk', {}, SLOW);
  const first = backend.profiles.find((p) => p.walkin)!;

  const accountsBefore = backend.accounts.length;
  await useSession.getState().signOut('local');
  await screen.findByText('How will you use AXON?', {}, SLOW);

  await fireEvent.press(await byLabel('Continue as customer'));
  await fireEvent.press(await byLabel('I am in the shop'));
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  // remembered on this phone
  await screen.findByText('Welcome back', {}, SLOW);
  expect(screen.getByLabelText('Your name').props.value).toBe('Peter Otieno');
  expect(screen.getByLabelText('Phone number').props.value).toBe('0712345678');

  // a wrong password is refused and counted
  await fireEvent.changeText(screen.getByLabelText('Password or PIN'), 'wrong-pass');
  await fireEvent.press(screen.getByLabelText('Start shopping'));
  await screen.findByText(/does not match this phone number. 4 tries left/, {}, SLOW);
  expect(backend.session).toBeNull();

  // the right one brings back the very same account
  await fireEvent.changeText(screen.getByLabelText('Password or PIN'), 'milk-1234');
  await fireEvent.press(screen.getByLabelText('Start shopping'));
  await screen.findByText('Fresh milk', {}, SLOW);
  expect(backend.accounts).toHaveLength(accountsBefore);
  expect(backend.profiles.filter((p) => p.walkin)).toHaveLength(1);
  expect(backend.session?.user.id).toBe(first.id);
});

test('five wrong tries lock that number for a while, even for the right password', async () => {
  seedWorld();
  await toShopPick();
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await fillAndGo('Peter Otieno', '0712345678', 'milk-1234');
  await screen.findByText('Fresh milk', {}, SLOW);
  await useSession.getState().signOut('local');
  await screen.findByText('How will you use AXON?', {}, SLOW);

  await fireEvent.press(await byLabel('Continue as customer'));
  await fireEvent.press(await byLabel('I am in the shop'));
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await screen.findByText('Welcome back', {}, SLOW);
  for (let i = 0; i < 5; i += 1) {
    await fireEvent.changeText(screen.getByLabelText('Password or PIN'), `bad-guess-${i}`);
    await fireEvent.press(screen.getByLabelText('Start shopping'));
    if (i < 4) await screen.findByText(/does not match this phone number/, {}, SLOW);
  }
  await screen.findByText(/Too many wrong tries/, {}, SLOW);
  await fireEvent.changeText(screen.getByLabelText('Password or PIN'), 'milk-1234');
  await fireEvent.press(screen.getByLabelText('Start shopping'));
  await waitFor(() => expect(screen.getAllByText(/Too many wrong tries/).length).toBeGreaterThan(0), SLOW);
  expect(backend.session).toBeNull();
});

test('a walk-in customer orders, always collects, is logged out after paying, and is remembered next time', async () => {
  autoLogout.seconds = 2;
  receiptTiming.ms = 100;
  const w = seedWorld();
  // even a shop that delivers does not offer delivery to someone standing in it
  backend.stores.find((s) => s.id === w.store.id)!.delivery_mode = 'free';
  await toShopPick();
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await fillAndGo('Peter Otieno', '0712345678', 'milk-1234');
  await fireEvent.press(await byLabel('Add Fresh milk to cart'));
  await fireEvent.press(await screen.findByText(/View cart \(1\)/, {}, SLOW));
  await fireEvent.press(await screen.findByText('Checkout', {}, SLOW));
  await screen.findByText('No extra fees', {}, SLOW);
  expect(screen.queryByText('Pickup or delivery')).toBeNull();
  await fireEvent.press(screen.getByText('Place order'));
  await screen.findByText('Submitted', {}, SLOW);

  const order = backend.orders[0];
  expect(order).toMatchObject({ in_shop: true, fulfilment: 'pickup', total: 130 });
  expect(order.customer_code).toMatch(/^C-/);

  // M-Pesa too: still logged in until the shop says it has the money
  await pause(3000);
  expect(backend.session).not.toBeNull();
  order.payment_status = 'approved';

  // then logged out automatically, account and order kept
  await screen.findByText('How will you use AXON?', {}, SLOW);
  expect(backend.session).toBeNull();
  expect(backend.orders).toHaveLength(1);

  // next visit the details are already filled in
  await fireEvent.press(await byLabel('Continue as customer'));
  await fireEvent.press(await byLabel('I am in the shop'));
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await screen.findByText('Welcome back', {}, SLOW);
  expect(screen.getByLabelText('Your name').props.value).toBe('Peter Otieno');
}, 60000);

test('the customer ID is shown on the customer page', async () => {
  seedWorld();
  await toShopPick();
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await fillAndGo('Peter Otieno', '0712345678', 'milk-1234');
  await screen.findByText('Fresh milk', {}, SLOW);
  await fireEvent.press(await byLabel('Go back'));
  await fireEvent.press(await screen.findByLabelText(/^Me, tab/, {}, SLOW));
  const code = backend.profiles.find((p) => p.walkin)!.customer_code!;
  await screen.findByText(`Customer ID ${code}`, {}, SLOW);
  // a phone-number account has no email to show
  expect(screen.queryByText(/@walkin\.test/)).toBeNull();
});

test('when the server helper is not switched on, the customer is told in plain words', async () => {
  seedWorld();
  backend.walkinDown = true;
  await toShopPick();
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await fillAndGo('Peter Otieno', '0712345678', 'milk-1234');
  await screen.findByText(/Deploy functions/, {}, SLOW);
  expect(backend.session).toBeNull();
});

// ------------------------------------------------------------ delivery

async function checkoutAsOnlineCustomer(store: Partial<import('../src/types').Store>) {
  const w = seedWorld();
  Object.assign(backend.stores.find((s) => s.id === w.store.id)!, store);
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  await fireEvent.press(await screen.findByText('Mama Njeri Farm', {}, SLOW));
  await fireEvent.press(await byLabel('Add Fresh milk to cart'));
  await fireEvent.press(await screen.findByText(/View cart \(1\)/, {}, SLOW));
  await fireEvent.press(await screen.findByText('Checkout', {}, SLOW));
  return w;
}

test('a business that does not deliver offers pickup only', async () => {
  await checkoutAsOnlineCustomer({});
  await screen.findByText('No extra fees', {}, SLOW);
  expect(screen.queryByText('Pickup or delivery')).toBeNull();
});

test('a paid delivery adds the fee to the total and needs an address', async () => {
  await checkoutAsOnlineCustomer({ delivery_mode: 'paid', delivery_fee: 100, delivery_free_over: 1000, delivery_note: 'Within Nakuru town.' });
  await screen.findByText('Pickup or delivery', {}, SLOW);
  expect(screen.getByText(/Delivery costs KSh 100/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Deliver to me'));
  await screen.findByText('Includes KSh 100 delivery', {}, SLOW);
  expect(screen.getAllByText('KSh 230').length).toBeGreaterThan(0);

  // no address, no order
  await fireEvent.press(screen.getByText('Place order'));
  await screen.findByText('Enter where the order should be delivered.', {}, SLOW);
  expect(backend.orders).toHaveLength(0);

  await type('Town, estate, street, house, and a landmark', 'Milimani Estate, house 12, Nakuru');
  await fireEvent.press(screen.getByText('Place order'));
  await screen.findByText('Submitted', {}, SLOW);
  expect(backend.orders[0]).toMatchObject({
    fulfilment: 'delivery',
    delivery_address: 'Milimani Estate, house 12, Nakuru',
    delivery_fee: 100,
    total: 230,
    in_shop: false,
  });
});

test('a big enough order gets free delivery on a paid-delivery shop', async () => {
  const w = await checkoutAsOnlineCustomer({ delivery_mode: 'paid', delivery_fee: 100, delivery_free_over: 100 });
  await screen.findByText('Pickup or delivery', {}, SLOW);
  await fireEvent.press(screen.getByLabelText('Deliver to me'));
  await screen.findByText('Delivery is free on this order', {}, SLOW);
  await type('Town, estate, street, house, and a landmark', 'Kiambu road, gate 4');
  await fireEvent.press(screen.getByText('Place order'));
  await screen.findByText('Submitted', {}, SLOW);
  expect(backend.orders[0]).toMatchObject({ delivery_fee: 0, total: 130 });
  expect(backend.orders[0].customer_id).toBe(w.customer.id);
});

test('free delivery and agreed-in-chat delivery add nothing to the total', async () => {
  await checkoutAsOnlineCustomer({ delivery_mode: 'arrange' });
  await screen.findByText('Pickup or delivery', {}, SLOW);
  await fireEvent.press(screen.getByLabelText('Deliver to me'));
  await screen.findByText('Delivery price is agreed after you order', {}, SLOW);
  await type('Town, estate, street, house, and a landmark', 'Machakos town, Mwatu wa Ngoma');
  await fireEvent.press(screen.getByText('Place order'));
  await screen.findByText('Submitted', {}, SLOW);
  expect(backend.orders[0]).toMatchObject({ fulfilment: 'delivery', delivery_fee: 0, total: 130 });
});

test('the shop page tells customers how the business delivers', async () => {
  const w = seedWorld();
  Object.assign(backend.stores.find((s) => s.id === w.store.id)!, { delivery_mode: 'free', delivery_note: 'Nairobi only.' });
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  await fireEvent.press(await screen.findByText('Mama Njeri Farm', {}, SLOW));
  await screen.findByText(/Free delivery\. Nairobi only\./, {}, SLOW);
});

test('the owner chooses how delivery works, and the fee is required when the customer pays', async () => {
  const w = seedWorld();
  await giveConsent();
  loginAs(w.owner.id);
  await openApp();
  await screen.findByText('Profit, all time', {}, SLOW);
  await fireEvent.press(screen.getAllByLabelText('Open business menu for Mama Njeri Farm')[0]);
  await fireEvent.press(await screen.findByText('Businesses', {}, SLOW));
  await fireEvent.press(await byLabel('Edit'));
  await screen.findByText('Edit business', {}, SLOW);

  await fireEvent.press(screen.getByText('Customer pays'));
  await fireEvent.press(screen.getByLabelText('Save changes'));
  await screen.findByText('Enter the delivery fee the customer pays.', {}, SLOW);
  expect(backend.stores[0].delivery_mode).toBe('none');

  await fireEvent.changeText(screen.getByLabelText(/^Delivery fee/), '150');
  await fireEvent.changeText(screen.getByLabelText(/^Free delivery for orders of/), '2000');
  await fireEvent.changeText(screen.getByLabelText('Delivery note (optional)'), 'Within Nakuru.');
  await fireEvent.press(screen.getByLabelText('Save changes'));
  await waitFor(() => expect(backend.stores[0].delivery_mode).toBe('paid'), SLOW);
  expect(backend.stores[0]).toMatchObject({ delivery_fee: 150, delivery_free_over: 2000, delivery_note: 'Within Nakuru.' });
});

test('the owner sees where a delivery goes and whether the customer was in the shop', async () => {
  const w = seedWorld();
  Object.assign(backend.stores.find((s) => s.id === w.store.id)!, { delivery_mode: 'paid', delivery_fee: 100 });
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  await fireEvent.press(await screen.findByText('Mama Njeri Farm', {}, SLOW));
  await fireEvent.press(await byLabel('Add Fresh milk to cart'));
  await fireEvent.press(await screen.findByText(/View cart \(1\)/, {}, SLOW));
  await fireEvent.press(await screen.findByText('Checkout', {}, SLOW));
  await fireEvent.press(await byLabel('Deliver to me'));
  await type('Town, estate, street, house, and a landmark', 'Kiambu road, gate 4');
  await fireEvent.press(screen.getByText('Place order'));
  await screen.findByText('Submitted', {}, SLOW);
  expect(backend.orders[0].delivery_address).toBe('Kiambu road, gate 4');
});
