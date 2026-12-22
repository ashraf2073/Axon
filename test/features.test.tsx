jest.mock('../src/config', () => ({ ...jest.requireActual('../src/config'), IS_CONFIGURED: true }));
// The camera and the file upload need the phone; the screens are tested with simple stand-ins.
let mockShot = 0;
jest.mock('../src/lib/images', () => ({
  ...jest.requireActual('../src/lib/images'),
  pickPhoto: async () => `file:///shot-${++mockShot}.jpg`,
  uploadVerificationPhoto: async (ownerId: string, storeId: string, uri: string) =>
    `${ownerId}/${storeId}/${uri.split('/').pop()}`,
  removeVerificationFiles: async () => undefined,
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { addStore, backend, seedWorld } from './fakeBackend';
import { giveConsent, loginAs, openApp, resetAll, screen, SLOW, waitFor } from './harness';

beforeEach(async () => {
  jest.restoreAllMocks();
  mockShot = 0;
  await resetAll();
});

const type = async (placeholder: string, text: string, index = 0) =>
  fireEvent.changeText(screen.getAllByPlaceholderText(placeholder)[index], text);

function answerAlert(label: string) {
  return jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    buttons?.find((b) => b.text === label)?.onPress?.();
  });
}

const CBD = { lat: -1.2864, lng: 36.8172, accuracy: 20, label: 'Nairobi CBD' };

function worldWithShops() {
  const w = seedWorld();
  Object.assign(w.store, { name: 'Far Farm', lat: -1.4, lng: 36.8 });
  addStore(w.owner.id, { name: 'Close Water Shop', code: 'CLOSE222', lat: -1.29, lng: 36.82, kind: 'shop' });
  addStore(w.owner.id, { name: 'Mid Supermarket', code: 'MID33333', lat: -1.3, lng: 36.78, kind: 'shop' });
  addStore(w.owner.id, { name: 'Unpinned Shop', code: 'NOPIN222', kind: 'shop' });
  return w;
}

async function openAsCustomer(location?: Partial<typeof backend.location>) {
  const w = worldWithShops();
  // the world is built first because building it resets the pretend phone
  if (location) Object.assign(backend.location, location);
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  return w;
}

// ---------------------------------------------------------------- near me

test('a customer who taps "Use my location" sees the closest shops first, and can search inside them', async () => {
  await openAsCustomer({ fix: CBD });
  await fireEvent.press(await screen.findByText('Near me', {}, SLOW));
  await fireEvent.press(await screen.findByText('Use my location', {}, SLOW));

  await screen.findByText('Close Water Shop', {}, SLOW);
  const order = screen.getAllByText(/^(Close Water Shop|Mid Supermarket|Far Farm|Unpinned Shop)$/).map((n) => String(n.props.children));
  expect(order).toEqual(['Close Water Shop', 'Mid Supermarket', 'Far Farm']);
  expect(screen.getByText(/Shops near Nairobi CBD/)).toBeTruthy();

  await fireEvent.changeText(screen.getByPlaceholderText('Search near you, like water or supermarket'), 'water');
  await waitFor(() => expect(screen.queryByText('Mid Supermarket')).toBeNull(), SLOW);
  expect(screen.getByText('Close Water Shop')).toBeTruthy();
});

test('a customer who already allowed location lands on the nearby list without tapping anything', async () => {
  await openAsCustomer({ access: 'granted', fix: CBD });
  await screen.findByText('Close Water Shop', {}, SLOW);
  expect(screen.queryByText('Use my location')).toBeNull();
});

test('blocked location is explained and leads to the phone settings, and browsing stays possible', async () => {
  await openAsCustomer({ access: 'blocked', fix: null });
  await fireEvent.press(await screen.findByText('Near me', {}, SLOW));
  await fireEvent.press(await screen.findByText('Use my location', {}, SLOW));
  await screen.findByText(/Location is blocked for AXON/, {}, SLOW);
  await fireEvent.press(screen.getByText('Open phone settings'));
  expect(backend.location.settingsOpened).toBe(1);

  await fireEvent.press(screen.getByText('Browse all stores instead'));
  await screen.findByText('Mid Supermarket', {}, SLOW);
  expect(screen.getByText('Unpinned Shop')).toBeTruthy();
});

test('the verified tick shows on a shop in the list', async () => {
  const w = worldWithShops();
  Object.assign(backend.location, { access: 'granted', fix: CBD });
  w.store.verified = true;
  await giveConsent();
  loginAs(w.customer.id);
  await openApp();
  await screen.findByText('Close Water Shop', {}, SLOW);
  expect(screen.getAllByLabelText('Verified business')).toHaveLength(1);
});

// ------------------------------------------------- a business finds its own place

test('a new business finds its own location and saves it, with no typing of coordinates', async () => {
  backend.location.fix = CBD;
  await giveConsent();
  await openApp();
  await fireEvent.press(await screen.findByLabelText('Create a business account', {}, SLOW));
  await type('Your name', 'Wanjiru Maina');
  await type('you@example.com', 'wanjiru@axon.test');
  await type('07XX XXX XXX', '0700111222');
  await type('At least 8 characters', 'hunter2hunter2');
  await type('Type it again', 'hunter2hunter2');
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(screen.getByLabelText('Create account'));

  await screen.findByText('Last step before you start', {}, SLOW);
  await screen.findByText('Business pinned on the map', {}, SLOW);
  // the place name is filled in for them
  expect(screen.getByDisplayValue('Nairobi CBD')).toBeTruthy();
  await type('e.g. Mama Njeri Farm', 'Wanjiru General Store');
  await fireEvent.press(screen.getByLabelText('Create business'));

  await screen.findByText('Profit, all time', {}, SLOW);
  expect(backend.stores[0]).toMatchObject({ name: 'Wanjiru General Store', lat: CBD.lat, lng: CBD.lng });
  expect(backend.stores[0].located_at).toBeTruthy();
});

test('the shop profile picture is optional: a business is created without one and shows its initials', async () => {
  backend.location.fix = CBD;
  const w = seedWorld();
  await giveConsent();
  loginAs(w.owner.id);
  await openApp();
  await screen.findByText('Profit, all time', {}, SLOW);
  // no picture was ever set, so the dashboard shows the shop's initials
  expect(w.store.logo_url).toBeNull();
  expect(screen.getByText('MN')).toBeTruthy();
});

// ------------------------------------------------------- the verified tick

async function openVerification() {
  const w = seedWorld();
  await giveConsent();
  loginAs(w.owner.id);
  await openApp();
  await screen.findByText('Profit, all time', {}, SLOW);
  return w;
}

async function openMore() {
  await fireEvent.press(await screen.findByLabelText(/^Open business menu for /, {}, SLOW));
  await fireEvent.press(await screen.findByText('More', {}, SLOW));
}

test('the dashboard nudges an unverified business with a friendly note that can be put off', async () => {
  await openVerification();
  await screen.findByText(/A tick looks good on you/, {}, SLOW);
  await fireEvent.press(screen.getByLabelText('Maybe later'));
  await waitFor(() => expect(screen.queryByText(/A tick looks good on you/)).toBeNull(), SLOW);
  expect(await AsyncStorage.getAllKeys()).toEqual(expect.arrayContaining([expect.stringContaining('axon.verifyPrompt.')]));
});

test('an owner needs two photos, a document and a OK before the request goes to the Axon group', async () => {
  const w = await openVerification();
  await fireEvent.press(await screen.findByText('Get verified, free', {}, SLOW));
  await screen.findByText('1. Show us the place', {}, SLOW);

  await fireEvent.press(screen.getByLabelText('Send to the Axon group'));
  await screen.findByText(/Still needed: 2 more photos of your business/, {}, SLOW);
  expect(backend.verifications).toHaveLength(0);

  // two photos of the shop
  for (let i = 0; i < 2; i++) {
    await fireEvent.press(screen.getByLabelText('Add a photo of your business'));
    await fireEvent.press(await screen.findByText('Choose from gallery'));
  }
  // the proof
  await fireEvent.press(screen.getByText('National ID'));
  await fireEvent.press(screen.getByLabelText('Add a photo of your document'));
  await fireEvent.press(await screen.findByText('Choose from gallery'));
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(screen.getByLabelText('Send to the Axon group'));

  await screen.findByText('Submitted to the Axon group', {}, SLOW);
  expect(backend.verifications).toHaveLength(1);
  expect(backend.verifications[0]).toMatchObject({ store_id: w.store.id, status: 'pending', doc_type: 'national_id' });
  expect(backend.verifications[0].photo_paths).toHaveLength(2);
  // the "submitted successfully" email went out
  expect(backend.emails).toEqual([{ kind: 'submitted', to: 'owner@axon.test', id: backend.verifications[0].id }]);
  expect(screen.getAllByText(/within 30 days/i).length).toBeGreaterThan(0);
});

test('if the email service is down the request is still saved and the owner can send the email again', async () => {
  await openVerification();
  backend.emailsBroken = true;
  await fireEvent.press(await screen.findByText('Get verified, free', {}, SLOW));
  for (let i = 0; i < 2; i++) {
    await fireEvent.press(await screen.findByLabelText('Add a photo of your business', {}, SLOW));
    await fireEvent.press(await screen.findByText('Choose from gallery'));
  }
  await fireEvent.press(screen.getByText('Passport'));
  await fireEvent.press(screen.getByLabelText('Add a photo of your document'));
  await fireEvent.press(await screen.findByText('Choose from gallery'));
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(screen.getByLabelText('Send to the Axon group'));

  await screen.findByText('Submitted to the Axon group', {}, SLOW);
  expect(backend.verifications).toHaveLength(1);
  expect(backend.emails).toHaveLength(0);

  backend.emailsBroken = false;
  await fireEvent.press(await screen.findByText('Send the email again', {}, SLOW));
  await waitFor(() => expect(backend.emails).toHaveLength(1), SLOW);
});

test('a declined business sees when it may try again, and cannot apply before then', async () => {
  const w = await openVerification();
  const sent = new Date(Date.now() - 5 * 86400000).toISOString();
  backend.verifications.push({
    id: 'ver-old', store_id: w.store.id, owner_id: w.owner.id, status: 'rejected', doc_type: 'passport', note: '',
    photo_paths: ['a', 'b'], doc_paths: ['c'], submitted_at: sent, decided_at: new Date().toISOString(),
    decision_note: 'Photos too dark', emailed_submitted_at: sent, emailed_decided_at: sent,
  });
  await openMore();
  await fireEvent.press(await screen.findByText('Verified tick', {}, SLOW));
  await screen.findByText('Not this time', {}, SLOW);
  expect(screen.getByText(/Photos too dark/)).toBeTruthy();
  expect(screen.queryByLabelText('Send to the Axon group')).toBeNull();
});

test('a request nobody answered in 30 days counts as declined and the owner may apply again', async () => {
  const w = await openVerification();
  const sent = new Date(Date.now() - 31 * 86400000).toISOString();
  backend.verifications.push({
    id: 'ver-stale', store_id: w.store.id, owner_id: w.owner.id, status: 'pending', doc_type: 'passport', note: '',
    photo_paths: ['a', 'b'], doc_paths: ['c'], submitted_at: sent, decided_at: null,
    decision_note: '', emailed_submitted_at: sent, emailed_decided_at: null,
  });
  await openMore();
  await fireEvent.press(await screen.findByText('Verified tick', {}, SLOW));
  await screen.findByText(/no answer in 30 days/i, {}, SLOW);
  expect(screen.getByLabelText('Send to the Axon group')).toBeTruthy();
});

test('the admin approves a request, the tick appears on the business, and the owner is emailed', async () => {
  const w = seedWorld();
  const sent = new Date().toISOString();
  backend.verifications.push({
    id: 'ver-1', store_id: w.store.id, owner_id: w.owner.id, status: 'pending', doc_type: 'business_certificate', note: 'Second floor',
    photo_paths: [`${w.owner.id}/${w.store.id}/p1.jpg`, `${w.owner.id}/${w.store.id}/p2.jpg`],
    doc_paths: [`${w.owner.id}/${w.store.id}/d1.jpg`], submitted_at: sent, decided_at: null,
    decision_note: '', emailed_submitted_at: sent, emailed_decided_at: null,
  });
  answerAlert('Approve');
  await giveConsent();
  await openApp();
  await fireEvent.press(await screen.findByText('Admin', {}, SLOW));
  await type('Passcode', 'test-passcode-1234');
  await fireEvent.press(screen.getByLabelText('Unlock'));

  await screen.findByText(/Verification requests \(1 waiting\)/, {}, SLOW);
  expect(screen.getByText(/Owner note: Second floor/)).toBeTruthy();
  await fireEvent.press(screen.getByText('Show photos and document'));
  await screen.findByText('Business photos', {}, SLOW);
  await fireEvent.press(screen.getByText('Approve'));

  await waitFor(() => expect(w.store.verified).toBe(true), SLOW);
  expect(backend.verifications[0].status).toBe('approved');
  await waitFor(() => expect(backend.emails).toEqual([{ kind: 'decided', to: 'owner@axon.test', id: 'ver-1' }]), SLOW);
  await screen.findByText(/Verification requests \(0 waiting\)/, {}, SLOW);
});

// ------------------------------------------- sign in with TriBridge and Google

async function toLogin(side: 'Log in as business' | 'Log in as customer') {
  await giveConsent();
  await openApp();
  await fireEvent.press(await screen.findByLabelText(side, {}, SLOW));
}

test('the login screen offers "Sign in with TriBridge" with its logo first, and Google only when it is switched on', async () => {
  seedWorld();
  await toLogin('Log in as customer');
  await screen.findByLabelText('Sign in with TriBridge', {}, SLOW);
  expect(screen.getByLabelText('TriBridge logo')).toBeTruthy();
  await screen.findByLabelText('Continue with Google', {}, SLOW);
});

test('Google stays hidden until it is enabled in Supabase', async () => {
  seedWorld();
  backend.social.google = false;
  await toLogin('Log in as customer');
  await screen.findByLabelText('Sign in with TriBridge', {}, SLOW);
  expect(screen.queryByLabelText('Continue with Google')).toBeNull();
});

test('a new person signing in with TriBridge on the customer side lands in the shop', async () => {
  seedWorld();
  backend.social.people.tribridge = { email: 'new@tribridge.test', name: 'Tri Bridge' };
  await toLogin('Log in as customer');
  await fireEvent.press(await screen.findByLabelText('Sign in with TriBridge', {}, SLOW));
  await screen.findByText('What are you looking for?', {}, SLOW);
  expect(backend.profiles.find((p) => p.email === 'new@tribridge.test')?.role).toBe('customer');
});

test('a new person signing in with Google on the business side becomes an owner and sets up a business', async () => {
  seedWorld();
  backend.social.people.google = { email: 'shop@gmail.test', name: 'Shop Person' };
  await toLogin('Log in as business');
  await fireEvent.press(await screen.findByLabelText('Continue with Google', {}, SLOW));
  await screen.findByText('Last step before you start', {}, SLOW);
  expect(backend.profiles.find((p) => p.email === 'shop@gmail.test')?.role).toBe('owner');
});

test('closing the sign-in page changes nothing, and an error is shown in plain words', async () => {
  seedWorld();
  await toLogin('Log in as customer');
  await fireEvent.press(await screen.findByLabelText('Sign in with TriBridge', {}, SLOW));
  await waitFor(() => expect(backend.session).toBeNull(), SLOW);
  expect(screen.getByLabelText('Log in')).toBeTruthy();
  expect(screen.queryByText(/not switched on/)).toBeNull();

  backend.social.error = 'TriBridge sign-in is not switched on yet.';
  await fireEvent.press(screen.getByLabelText('Sign in with TriBridge'));
  await screen.findByText('TriBridge sign-in is not switched on yet.', {}, SLOW);
});

test('an existing customer cannot use the business door through a social login', async () => {
  const w = seedWorld();
  backend.social.people.google = { email: w.customer.email, name: w.customer.full_name };
  await toLogin('Log in as business');
  await fireEvent.press(await screen.findByLabelText('Continue with Google', {}, SLOW));
  await screen.findByText(/belongs to a customer account/, {}, SLOW);
  expect(backend.session).toBeNull();
});
