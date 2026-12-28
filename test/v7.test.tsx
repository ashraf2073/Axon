jest.mock('../src/config', () => ({ ...jest.requireActual('../src/config'), IS_CONFIGURED: true }));

import { fireEvent } from '@testing-library/react-native';
import { BackHandler, Platform } from 'react-native';
import { receiptTiming } from '../src/screens/customer/OrderDone';
import { autoLogout } from '../src/lib/autoLogout';
import { code128, newBarcode, receiptCodeFrom } from '../src/lib/codes';
import { saverTiming } from '../src/state/receiptSaver';
import { useSession } from '../src/state/session';
import { useVisit } from '../src/state/visit';
import { backend, seedWorld } from './fakeBackend';
import { act, giveConsent, loginAs, openApp, pause, resetAll, screen, SLOW, waitFor } from './harness';
import { phone } from './mockPhone';
import { codeFor, receipts } from './mockReceipts';

beforeEach(async () => {
  await resetAll();
  // files go to a chosen folder on Android, which is what AXON ships for
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
});
afterEach(() => {
  autoLogout.seconds = 60;
  receiptTiming.ms = 4000;
  saverTiming.ms = 30000;
});

const byLabel = (label: string) => screen.findByLabelText(label, {}, SLOW);
const scan = async (data: string) => {
  await waitFor(() => expect(phone.scan).toBeTruthy(), SLOW);
  await act(async () => phone.scan!({ data }));
};
const pdfs = () => [...phone.files.keys()].filter((k) => k.includes('AXON-receipt-'));

test('a cash customer in the shop stays logged in until the shop confirms, then the receipt is saved', async () => {
  autoLogout.seconds = 2;
  receiptTiming.ms = 100;
  const listen = jest.spyOn(BackHandler, 'addEventListener');
  const w = seedWorld();
  await giveConsent();
  await openApp();
  await fireEvent.press(await byLabel('Continue as customer'));
  await fireEvent.press(await byLabel('I am in the shop'));
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await fireEvent.changeText(await byLabel('Your name'), 'Peter Otieno');
  await fireEvent.changeText(screen.getByLabelText('Phone number'), '0712345678');
  await fireEvent.changeText(screen.getByLabelText('Password or PIN'), 'milk-1234');
  await fireEvent.press(screen.getByLabelText('Start shopping'));
  await fireEvent.press(await byLabel('Add Fresh milk to cart'));
  await fireEvent.press(await screen.findByText(/View cart \(1\)/, {}, SLOW));
  await fireEvent.press(await screen.findByText('Checkout', {}, SLOW));
  await fireEvent.press(await screen.findByText('Cash', {}, SLOW));
  await fireEvent.press(screen.getByText('Place order'));

  await screen.findByText('PAYMENT PENDING', {}, SLOW);
  // the back button is held on this screen
  const held = listen.mock.calls.filter(([name]) => name === 'hardwareBackPress').map(([, fn]) => fn);
  expect((held[held.length - 1] as () => boolean)()).toBe(true);
  listen.mockRestore();
  await pause(3000); // longer than the countdown
  expect(backend.session).not.toBeNull();
  expect(screen.getByText(/in cash at the counter/)).toBeTruthy();
  expect(pdfs().some((k) => k.endsWith('PENDING.pdf'))).toBe(true);

  backend.orders[0].payment_status = 'approved';
  await screen.findByText('PAID', {}, SLOW);
  await waitFor(() => expect(pdfs().some((k) => k.endsWith('PAID.pdf'))).toBe(true), SLOW);
  await screen.findByText('How will you use AXON?', {}, SLOW);
  expect(backend.session).toBeNull();
}, 60000);

/** Joins a shop as a person standing in it, and orders one milk with M-Pesa. */
async function orderInTheShop() {
  autoLogout.seconds = 2;
  receiptTiming.ms = 100;
  const w = seedWorld();
  await giveConsent();
  await openApp();
  await fireEvent.press(await byLabel('Continue as customer'));
  await fireEvent.press(await byLabel('I am in the shop'));
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await fireEvent.changeText(await byLabel('Your name'), 'Peter Otieno');
  await fireEvent.changeText(screen.getByLabelText('Phone number'), '0712345678');
  await fireEvent.changeText(screen.getByLabelText('Password or PIN'), 'milk-1234');
  await fireEvent.press(screen.getByLabelText('Start shopping'));
  await fireEvent.press(await byLabel('Add Fresh milk to cart'));
  await fireEvent.press(await screen.findByText(/View cart \(1\)/, {}, SLOW));
  await fireEvent.press(await screen.findByText('Checkout', {}, SLOW));
  await screen.findByText('No extra fees', {}, SLOW);
  await fireEvent.press(screen.getByText('Place order'));
  await screen.findByText('Submitted', {}, SLOW);
  return w;
}

test('closing the app while the payment is waiting brings the shopper back to the waiting screen', async () => {
  await orderInTheShop();
  await screen.findByText('PAYMENT PENDING', {}, SLOW);

  // the phone closed AXON (to open M-Pesa, say): everything in memory is gone
  await screen.unmount();
  useSession.setState(useSession.getInitialState(), true);
  useVisit.setState(useVisit.getInitialState(), true);
  await openApp();

  await screen.findByText(/You stay logged in until Mama Njeri Farm confirms it/, {}, SLOW);
  await pause(2600);
  expect(backend.session).not.toBeNull();
  backend.orders[0].payment_status = 'approved';
  await screen.findByText('How will you use AXON?', {}, SLOW);
  expect(backend.session).toBeNull();
  expect(pdfs().some((k) => k.endsWith('PAID.pdf'))).toBe(true);
}, 60000);

test('if the receipt cannot be made the shopper is told why and stays logged in until it is saved', async () => {
  receipts.down = true;
  await orderInTheShop();
  await screen.findByText(/The receipt could not be made yet/, {}, SLOW);
  backend.orders[0].payment_status = 'approved';
  await pause(2800);
  expect(backend.session).not.toBeNull();

  receipts.down = false;
  await screen.findByText('How will you use AXON?', {}, SLOW);
  expect(pdfs().some((k) => k.endsWith('PAID.pdf'))).toBe(true);
}, 60000);

test('a cancelled order owes nothing, so the shopper is logged out', async () => {
  await orderInTheShop();
  backend.orders[0].status = 'cancelled';
  await screen.findByText('How will you use AXON?', {}, SLOW);
  expect(backend.session).toBeNull();
}, 60000);

test('an online customer is never logged out, and the paid receipt saves itself when the shop confirms', async () => {
  autoLogout.seconds = 1;
  saverTiming.ms = 100;
  const w = seedWorld();
  backend.orders.push({
    id: 'order-88', code: 'ORD-88', store_id: w.store.id, customer_id: w.customer.id, customer_name: 'Brian Buyer', total: 130,
    currency: 'KES', pay_method: 'mpesa', status: 'placed', payment_status: 'awaiting', created_at: new Date().toISOString(), payment_approved_at: null,
  } as never);
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  await waitFor(() => expect(pdfs().some((k) => k.endsWith('PENDING.pdf'))).toBe(true), SLOW);
  backend.orders[0].payment_status = 'approved';
  await waitFor(() => expect(pdfs().some((k) => k.endsWith('PAID.pdf'))).toBe(true), SLOW);
  await pause(1500);
  expect(backend.session).not.toBeNull();
}, 60000);

test('recording a counter sale opens its receipt and saves it', async () => {
  const w = seedWorld();
  await giveConsent();
  loginAs(w.owner.id);
  await openApp();
  await fireEvent.press(await screen.findByText('Stock', {}, SLOW));
  await fireEvent.press(await byLabel('Sell Fresh milk'));
  await fireEvent.press(await screen.findByText('Save sale', {}, SLOW));
  await screen.findByText('PAID', {}, SLOW);
  await waitFor(() => expect(pdfs().some((k) => k.endsWith('PAID.pdf'))).toBe(true), SLOW);
}, 60000);

test('security with no login checks a receipt, needs the gate PIN, and it cannot be used twice', async () => {
  const w = seedWorld();
  backend.orders.push({
    id: 'order-77', code: 'ORD-77', store_id: w.store.id, customer_id: w.customer.id, customer_name: 'Brian Buyer', total: 130,
    currency: 'KES', pay_method: 'cash', status: 'processing', payment_status: 'approved', created_at: new Date().toISOString(), payment_approved_at: null,
  } as never);
  receipts.pins.set(w.store.id, '4455');
  await giveConsent();
  await openApp();
  await fireEvent.press(await screen.findByText('Security check', {}, SLOW));

  await scan('AXONR:AAAAAAAAAAAA');
  await screen.findByText('NOT A REAL AXON RECEIPT', {}, SLOW);
  await fireEvent.press(screen.getByText('Check another'));

  await scan(`AXONR:${codeFor('order-77')}`);
  await screen.findByText('GENUINE AND PAID', {}, SLOW);
  await fireEvent.changeText(screen.getByLabelText('Gate PIN'), '4455');
  await fireEvent.press(screen.getByText('Let them pass'));
  await screen.findByText('Passed. This receipt is now marked as used.', {}, SLOW);

  await fireEvent.press(screen.getByText('Check another'));
  await scan(codeFor('order-77'));
  await screen.findByText('ALREADY USED', {}, SLOW);
}, 60000);

test('scanning in the shop fills the basket and counts each item', async () => {
  const w = seedWorld();
  backend.products.find((p) => p.id === w.milk.id)!.barcode = '6161100000017';
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  await fireEvent.press(await screen.findByText('Mama Njeri Farm', {}, SLOW));
  await fireEvent.press(await screen.findByText('Scan items in the shop', {}, SLOW));
  await scan('6161100000017');
  await screen.findByText('Your basket: 1 items', {}, SLOW);
  await pause(1700); // the item was taken away and shown again
  await scan('6161100000017');
  await screen.findByText('Your basket: 2 items', {}, SLOW);
  await scan('999999');
  await screen.findByText('No item here has the barcode 999999.', {}, SLOW);
}, 60000);

test('an owner scans a delivery, removes a wrong scan, and the camera is off behind another screen', async () => {
  const w = seedWorld();
  backend.products.find((p) => p.id === w.milk.id)!.barcode = '6161100000017';
  backend.products.find((p) => p.id === w.eggs.id)!.barcode = '6161100000024';
  await giveConsent();
  loginAs(w.owner.id);
  await openApp();
  await fireEvent.press(await screen.findByText('Stock', {}, SLOW));
  await fireEvent.press(await screen.findByText('Scan', {}, SLOW));
  await scan('6161100000017');
  await pause(1700);
  await scan('6161100000024');
  await waitFor(() => expect(screen.getAllByText('Remove')).toHaveLength(2), SLOW);
  await fireEvent.press(screen.getAllByText('Remove')[1]);
  await waitFor(() => expect(screen.getAllByText('Remove')).toHaveLength(1), SLOW);

  await scan('2000000000001');
  await fireEvent.press(await screen.findByText('Add it as a new item', {}, SLOW));
  await screen.findByText('Scan barcode', {}, SLOW);
  await waitFor(() => expect(phone.cameras).toBe(0), SLOW); // the camera underneath is let go

  expect(receipts.stockAdded).toHaveLength(0);
}, 60000);

test('a banned person can download their data as PDF and JSON', async () => {
  const w = seedWorld();
  backend.sanctions.push({
    id: 'san-1', user_id: w.customer.id, kind: 'ban', reason: 'Testing', created_at: new Date().toISOString(), ends_at: null, lifted_at: null, lifted_note: '',
  } as never);
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  await fireEvent.press(await screen.findByText('Download as PDF', {}, SLOW));
  await waitFor(() => expect([...phone.files.keys()].some((k) => k.startsWith('content://folder/AXON-my-data-'))).toBe(true), SLOW);
  await fireEvent.press(await screen.findByText('Download as JSON', {}, SLOW));
  await waitFor(() => expect([...phone.files.values()].some((v) => v.includes('"exported_at"'))).toBe(true), SLOW);
}, 60000);

test('receipt codes, barcodes and new in-store numbers', () => {
  expect(receiptCodeFrom('AXONR:abcd-efgh-2345')).toBe('ABCDEFGH2345');
  expect(receiptCodeFrom('https://example.com')).toBeNull();
  expect(code128('ABC').bars.length).toBeGreaterThan(10);
  expect(newBarcode()).toMatch(/^2\d{12}$/);
});
