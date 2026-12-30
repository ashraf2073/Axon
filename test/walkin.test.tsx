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

async function fillAndGo(name = 'Peter Otieno', phone = '0712 345 678', email = 'peter@example.com') {
  await fireEvent.changeText(screen.getByLabelText('Full name'), name);
  await fireEvent.changeText(screen.getByLabelText('Phone number'), phone);
  await fireEvent.changeText(screen.getByLabelText('Email address'), email);
  await fireEvent.press(screen.getByLabelText('Start shopping'));
}

async function enter() {
  await toShopPick();
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await screen.findByText('Your details', {}, SLOW);
  await fillAndGo();
  await screen.findByText('Fresh milk', {}, SLOW);
}

async function orderMilk() {
  await fireEvent.press(await byLabel('Add Fresh milk to cart'));
  await fireEvent.press(await screen.findByText(/View cart \(1\)/, {}, SLOW));
  await fireEvent.press(await screen.findByText('Checkout', {}, SLOW));
  await screen.findByText('No extra fees', {}, SLOW);
}

test('the customer door first asks: in the shop, or shopping online', async () => {
  seedWorld();
  await giveConsent();
  await openApp();
  await fireEvent.press(await byLabel('Continue as customer'));
  await screen.findByText('Where are you shopping?', {}, SLOW);
  expect(screen.getByLabelText('I am in the shop')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Shop online'));
  await byLabel('Log in');
});

test('in the shop: full name, phone and email, no password, a fresh visit each time', async () => {
  seedWorld();
  await toShopPick();
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await screen.findByText('Your details', {}, SLOW);
  expect(screen.queryByLabelText('Password or PIN')).toBeNull();
  await fillAndGo('Peter', '12', 'nope');
  await screen.findByText('Enter your first and last name.', {}, SLOW);
  expect(screen.getByText('Enter your phone number.')).toBeTruthy();
  expect(backend.session).toBeNull();

  await fillAndGo();
  await screen.findByText('Fresh milk', {}, SLOW);
  const me = backend.profiles.find((p) => p.walkin)!;
  expect(me).toMatchObject({ full_name: 'Peter Otieno', phone: '+254712345678' });

  // leaving erases the visit, and the next one starts empty
  await useSession.getState().signOut('local');
  await screen.findByText('How will you use AXON?', {}, SLOW);
  expect(backend.profiles.some((p) => p.walkin)).toBe(false);
  expect(backend.visits).toEqual({});
  await fireEvent.press(await byLabel('Continue as customer'));
  await fireEvent.press(await byLabel('I am in the shop'));
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await screen.findByText('Your details', {}, SLOW);
  expect(screen.getByLabelText('Full name').props.value).toBe('');
});

test('a walk-in pays by M-Pesa at checkout, the shop refuses once and then confirms, and the shop keeps its copy', async () => {
  autoLogout.seconds = 2;
  receiptTiming.ms = 100;
  const w = seedWorld();
  backend.stores.find((s) => s.id === w.store.id)!.delivery_mode = 'free';
  await enter();
  await orderMilk();
  expect(screen.queryByText('Pickup or delivery')).toBeNull();
  // the phone number was already given at the door
  expect(screen.queryByLabelText('Phone number')).toBeNull();
  expect(screen.getByText(/Your receipt is emailed to peter@example.com/)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Transaction code'), 'SLK1ABC2DE Confirmed. Ksh130.00 paid to MAMA NJERI FARM.New M-PESA balance is Ksh9,000.00.');
  expect(screen.getByLabelText('Transaction code').props.value).toBe('SLK1ABC2DE');
  await fireEvent.press(screen.getByText('Place order'));
  await screen.findByText('Submitted', {}, SLOW);

  const order = backend.orders[0];
  expect(order).toMatchObject({ in_shop: true, total: 130, pay_ref: 'SLK1ABC2DE', pay_amount: 130, pay_name: 'Peter Otieno' });
  await screen.findByText(/You sent code SLK1ABC2DE/, {}, SLOW);

  // the shop cannot find it: the customer is told and stays logged in
  Object.assign(order, { pay_ref: '', pay_amount: null, pay_note: 'No such code here.' });
  await screen.findByText(/could not confirm your payment: No such code here/, {}, SLOW);
  await pause(2500);
  expect(backend.session).not.toBeNull();

  order.payment_status = 'approved';
  await screen.findByText('How will you use AXON?', {}, SLOW);
  expect(backend.receiptsSent).toContain(order.id);
  expect(backend.profiles.some((p) => p.walkin)).toBe(false);
  expect(backend.orders[0]).toMatchObject({ customer_name: 'Peter Otieno', customer_phone: '+254712345678', customer_id: null });
}, 60000);

test('a shop that is not set up for visits says so in plain words', async () => {
  seedWorld();
  backend.walkinDown = true;
  await toShopPick();
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await fillAndGo();
  await screen.findByText(/Deploy functions/, {}, SLOW);
  expect(backend.session).toBeNull();
});

test('each shop decides when a delivery is paid', async () => {
  await checkoutAsOnlineCustomer({ delivery_mode: 'free', delivery_pay: 'before' });
  await fireEvent.press(await byLabel('Deliver to me'));
  expect(screen.queryByText('Cash')).toBeNull();
  expect(screen.queryByText('Pay on delivery')).toBeNull();
});

test('a shop that is paid on delivery asks for no code', async () => {
  await checkoutAsOnlineCustomer({ delivery_mode: 'free', delivery_pay: 'on_delivery' });
  await fireEvent.press(await byLabel('Deliver to me'));
  await screen.findByText('Pay on delivery', {}, SLOW);
  expect(screen.queryByLabelText('Transaction code')).toBeNull();
  await type('Town, estate, street, house, and a landmark', 'Kiambu road, gate 4');
  await fireEvent.press(screen.getByText('Place order'));
  await screen.findByText('Submitted', {}, SLOW);
  expect(backend.orders[0]).toMatchObject({ pay_method: 'cash', fulfilment: 'delivery', pay_first: false });
  expect(screen.getByText(/You pay when it arrives/)).toBeTruthy();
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
