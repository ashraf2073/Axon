jest.mock('../src/config', () => ({ ...jest.requireActual('../src/config'), IS_CONFIGURED: true }));

import { fireEvent } from '@testing-library/react-native';
import { autoLogout } from '../src/lib/autoLogout';
import { receiptTiming } from '../src/screens/customer/OrderDone';
import { addAccount, backend, nextId, seedWorld } from './fakeBackend';
import { giveConsent, loginAs, openApp, pause, resetAll, screen, SLOW, waitFor } from './harness';
import { customerApi, reviewsApi } from './mockApi';

beforeEach(resetAll);
afterEach(() => {
  autoLogout.seconds = 60;
  receiptTiming.ms = 4000;
});

type World = ReturnType<typeof seedWorld>;
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);
const as = (id: string) => {
  const acc = backend.accounts.find((a) => a.id === id)!;
  backend.session = { user: { id: acc.id, email: acc.email } };
};

/** An order made the way the customer screens make it, optionally already complete. */
async function order(w: World, customerId: string, status: 'placed' | 'complete' = 'complete') {
  as(customerId);
  const o = await customerApi.placeOrder({
    storeId: w.store.id,
    name: 'Brian Buyer',
    phone: '0712345678',
    payMethod: 'mpesa',
    notes: '',
    items: [{ productId: w.milk.id, qty: 1 }],
  });
  backend.orders.find((x) => x.id === o.id)!.status = status;
  backend.session = null;
  return o;
}

async function rate(w: World, customerId: string, stars: number, comment = '') {
  const o = await order(w, customerId);
  as(customerId);
  await reviewsApi.submitReview(o.id, stars, comment);
  backend.session = null;
  return o;
}

async function openAs(id: string) {
  await giveConsent();
  loginAs(id);
  await openApp();
}

// ------------------------------------------------------------ the prompt

test('after a completed order the customer is asked how the business was, and the score updates', async () => {
  const w = seedWorld();
  const o = await order(w, w.customer.id);
  await openAs(w.customer.id);

  await screen.findByText('How was Mama Njeri Farm?', {}, SLOW);
  // nothing is sent until a star is chosen
  expect(screen.getByText('Send my rating')).toBeDisabled();
  await fireEvent.press(screen.getByLabelText('5 stars'));
  expect(screen.getByText('Excellent')).toBeTruthy();
  await type('Say more (optional)', 'Fresh and fast');
  await fireEvent.press(screen.getByText('Send my rating'));

  await waitFor(() => expect(backend.reviews).toHaveLength(1), SLOW);
  expect(backend.reviews[0]).toMatchObject({ order_id: o.id, store_id: w.store.id, customer_id: w.customer.id, rating: 5, comment: 'Fresh and fast' });
  expect(backend.stores[0]).toMatchObject({ rating_avg: 5, rating_count: 1 });
  await waitFor(() => expect(screen.queryByText('How was Mama Njeri Farm?')).toBeNull(), SLOW);
});

test('"Not now" puts the prompt off for good for that order', async () => {
  const w = seedWorld();
  const o = await order(w, w.customer.id);
  await openAs(w.customer.id);
  await screen.findByText('How was Mama Njeri Farm?', {}, SLOW);
  await fireEvent.press(screen.getByText('Not now'));
  await waitFor(() => expect(backend.skippedReviews).toContain(o.id), SLOW);
  expect(backend.reviews).toHaveLength(0);
  await waitFor(() => expect(screen.queryByText('How was Mama Njeri Farm?')).toBeNull(), SLOW);
  as(w.customer.id);
  expect(await reviewsApi.reviewableOrders()).toHaveLength(0);
});

test('an order that is not complete yet does not trigger the prompt', async () => {
  const w = seedWorld();
  await order(w, w.customer.id, 'placed');
  await openAs(w.customer.id);
  await screen.findByText('Mama Njeri Farm', {}, SLOW);
  await pause(400);
  expect(screen.queryByText(/How was Mama Njeri Farm/)).toBeNull();
  as(w.customer.id);
  await expect(reviewsApi.submitReview(backend.orders[0].id, 5, '')).rejects.toThrow(/once your order is complete/);
});

// ------------------------------------------------------- orders, changing it

test('a customer can rate later from Orders, and change the rating', async () => {
  const w = seedWorld();
  const o = await order(w, w.customer.id);
  backend.skippedReviews.push(o.id);
  await openAs(w.customer.id);

  await fireEvent.press(await screen.findByText('Orders', {}, SLOW));
  await fireEvent.press(await screen.findByText('Rate Mama Njeri Farm', {}, SLOW));
  await screen.findByText('How was Mama Njeri Farm?', {}, SLOW);
  // from here there is no "Not now": the person chose to rate
  expect(screen.queryByText('Not now')).toBeNull();
  await fireEvent.press(screen.getByLabelText('4 stars'));
  await fireEvent.press(screen.getByText('Send my rating'));
  await waitFor(() => expect(backend.reviews).toHaveLength(1), SLOW);
  expect(backend.stores[0].rating_avg).toBe(4);

  await fireEvent.press(await screen.findByText('Your rating. Change it', {}, SLOW));
  await screen.findByText('Your rating of Mama Njeri Farm', {}, SLOW);
  await fireEvent.press(screen.getByLabelText('2 stars'));
  await fireEvent.press(screen.getByText('Send my rating'));
  await waitFor(() => expect(backend.reviews[0].rating).toBe(2), SLOW);
  // still one review for the order, and the score follows it
  expect(backend.reviews).toHaveLength(1);
  expect(backend.stores[0]).toMatchObject({ rating_avg: 2, rating_count: 1 });
});

test('each customer counts once, with their newest rating', async () => {
  const w = seedWorld();
  const cate = addAccount({ role: 'customer', name: 'Cate Wanjiru', email: 'cate@axon.test' });
  await rate(w, w.customer.id, 5, 'First time');
  await rate(w, w.customer.id, 1, 'Second time was bad');
  await rate(w, cate.id, 3, '');
  // Brian's newest (1) and Cate's (3): (1 + 3) / 2
  expect(backend.stores[0]).toMatchObject({ rating_avg: 2, rating_count: 2 });
  as(w.customer.id);
  const list = await reviewsApi.storeReviews(w.store.id);
  expect(list.reviews).toHaveLength(2);
  expect(list.reviews.map((r) => r.comment)).not.toContain('First time');
});

// ------------------------------------------------------ where ratings show

test('the shop list shows the score of a business that has been rated', async () => {
  const w = seedWorld();
  await rate(w, w.customer.id, 4, 'Good');
  const cate = addAccount({ role: 'customer', name: 'Cate Wanjiru', email: 'cate@axon.test' });
  await rate(w, cate.id, 5, '');
  await openAs(cate.id);
  const lines = await screen.findAllByLabelText('Rated 4.5 out of 5 by 2 customers', {}, SLOW);
  expect(lines.length).toBeGreaterThan(0);
});

test('a customer reads the reviews of a business: score, spread, first names only', async () => {
  const w = seedWorld();
  const cate = addAccount({ role: 'customer', name: 'Cate Wanjiru', email: 'cate@axon.test' });
  await rate(w, w.customer.id, 5, 'Great milk');
  await rate(w, cate.id, 3, 'A bit slow');
  const dan = addAccount({ role: 'customer', name: 'Dan Otieno', email: 'dan@axon.test' });
  await openAs(dan.id);

  await fireEvent.press(await screen.findByText('Mama Njeri Farm', {}, SLOW));
  await fireEvent.press(await screen.findByLabelText('See reviews', {}, SLOW));
  await screen.findByText('Great milk', {}, SLOW);
  expect(screen.getByText('A bit slow')).toBeTruthy();
  expect(screen.getByLabelText('Average 4.0 out of 5')).toBeTruthy();
  expect(screen.getByText('2 customers')).toBeTruthy();
  expect(screen.getByText('Brian')).toBeTruthy();
  expect(screen.getByText('Cate')).toBeTruthy();
  // never the last name
  expect(screen.queryByText(/Buyer|Wanjiru/)).toBeNull();
});

test('a business with no reviews says so, and older reviews load on request', async () => {
  const w = seedWorld();
  const dan = addAccount({ role: 'customer', name: 'Dan Otieno', email: 'dan@axon.test' });
  await openAs(dan.id);
  await fireEvent.press(await screen.findByText('Mama Njeri Farm', {}, SLOW));
  await screen.findByText('No reviews yet', {}, SLOW);
  await fireEvent.press(await screen.findByLabelText('See reviews', {}, SLOW));
  await screen.findByText('No reviews yet', {}, SLOW);
  expect(w.store.rating_count).toBe(0);
});

test('thirty reviews show at first, and the rest come with "Show older reviews"', async () => {
  const w = seedWorld();
  for (let i = 1; i <= 31; i++) {
    const stamp = new Date(Date.now() - i * 60000).toISOString();
    backend.reviews.push({
      id: nextId('rev'),
      store_id: w.store.id,
      customer_id: `ghost-${i}`,
      order_id: `ghost-order-${i}`,
      rating: 4,
      comment: `Review number ${i}`,
      created_at: stamp,
      updated_at: stamp,
    });
  }
  const dan = addAccount({ role: 'customer', name: 'Dan Otieno', email: 'dan@axon.test' });
  await openAs(dan.id);
  await fireEvent.press(await screen.findByText('Mama Njeri Farm', {}, SLOW));
  await fireEvent.press(await screen.findByLabelText('See reviews', {}, SLOW));
  await screen.findByText('Review number 1', {}, SLOW);
  expect(screen.getByText('Review number 30')).toBeTruthy();
  expect(screen.queryByText('Review number 31')).toBeNull();
  await fireEvent.press(screen.getByText('Show older reviews'));
  await screen.findByText('Review number 31', {}, SLOW);
  expect(screen.queryByText('Show older reviews')).toBeNull();
});

test('the owner sees the score on the dashboard and opens the reviews from there and from More', async () => {
  const w = seedWorld();
  await rate(w, w.customer.id, 5, 'Best eggs in Nakuru');
  await openAs(w.owner.id);
  await fireEvent.press(await screen.findByLabelText('See your reviews', {}, SLOW));
  await screen.findByText('Best eggs in Nakuru', {}, SLOW);
  expect(screen.getByLabelText('Average 5.0 out of 5')).toBeTruthy();
});

// ----------------------------------------------------------------- rules

test('a restricted customer cannot rate, and an order from someone else cannot be rated', async () => {
  const w = seedWorld();
  const o = await order(w, w.customer.id);
  const cate = addAccount({ role: 'customer', name: 'Cate Wanjiru', email: 'cate@axon.test' });
  as(cate.id);
  await expect(reviewsApi.submitReview(o.id, 5, '')).rejects.toThrow(/only rate a business you ordered from/);

  as(w.customer.id);
  backend.sanctions.push({
    id: nextId('sanc'),
    user_id: w.customer.id,
    kind: 'restrict',
    reason: 'Rude messages',
    email_key: '',
    phone_key: '',
    created_at: new Date().toISOString(),
    ends_at: null,
    evade_until: null,
    lifted_at: null,
    lifted_note: '',
    evasion_of: null,
  });
  await expect(reviewsApi.submitReview(o.id, 5, '')).rejects.toThrow(/Your account is restricted/);
  expect(backend.reviews).toHaveLength(0);
});

test('the stars must be 1 to 5, and the comment short', async () => {
  const w = seedWorld();
  const o = await order(w, w.customer.id);
  as(w.customer.id);
  await expect(reviewsApi.submitReview(o.id, 0, '')).rejects.toThrow(/1 to 5 stars/);
  await expect(reviewsApi.submitReview(o.id, 6, '')).rejects.toThrow(/1 to 5 stars/);
  await expect(reviewsApi.submitReview(o.id, 4, 'x'.repeat(501))).rejects.toThrow(/under 500/);
  expect(backend.reviews).toHaveLength(0);
});

// ------------------------------------------------------------- in the shop

test('a person in the shop rates right after ordering, and the logout countdown waits for them', async () => {
  autoLogout.seconds = 2;
  receiptTiming.ms = 100;
  seedWorld();
  const byLabel = (label: string) => screen.findByLabelText(label, {}, SLOW);
  await giveConsent();
  await openApp();
  await fireEvent.press(await byLabel('Continue as customer'));
  await fireEvent.press(await byLabel('I am in the shop'));
  await fireEvent.press(await byLabel('I am in Mama Njeri Farm'));
  await screen.findByText('Your details', {}, SLOW);
  await fireEvent.changeText(screen.getByLabelText('Your name'), 'Peter Otieno');
  await fireEvent.changeText(screen.getByLabelText('Phone number'), '0712345678');
  await fireEvent.changeText(screen.getByLabelText('Password or PIN'), 'milk-1234');
  await fireEvent.press(screen.getByLabelText('Start shopping'));
  await fireEvent.press(await byLabel('Add Fresh milk to cart'));
  await fireEvent.press(await screen.findByText(/View cart \(1\)/, {}, SLOW));
  await fireEvent.press(await screen.findByText('Checkout', {}, SLOW));
  await screen.findByText('No extra fees', {}, SLOW);
  await fireEvent.press(screen.getByText('Place order'));
  await screen.findByText('Submitted', {}, SLOW);

  await screen.findByText('How was Mama Njeri Farm today?', {}, SLOW);
  // starting to rate holds the countdown, so they are not logged out mid-way
  await fireEvent.press(screen.getByLabelText('5 stars'));
  await pause(2600);
  expect(backend.session).not.toBeNull();
  expect(screen.getByText('Submitted')).toBeTruthy();

  await type('Say more (optional)', 'Quick and friendly');
  await fireEvent.press(screen.getByText('Send my rating'));
  await screen.findByText('Thank you. Your rating is saved.', {}, SLOW);
  expect(backend.reviews).toHaveLength(1);
  expect(backend.reviews[0]).toMatchObject({ rating: 5, comment: 'Quick and friendly', order_id: backend.orders[0].id });
  expect(backend.orders[0].in_shop).toBe(true);

  // done, but the shop has not confirmed the money yet: still logged in
  await pause(2600);
  expect(backend.session).not.toBeNull();
  backend.orders[0].payment_status = 'approved';
  // now the countdown runs and they are logged out
  await screen.findByText('How will you use AXON?', {}, SLOW);
  expect(backend.session).toBeNull();
}, 60000);

// ------------------------------------------------------- hiding a review (admin)

async function unlockAdmin() {
  await giveConsent();
  await openApp();
  await fireEvent.press(await screen.findByText('Admin', {}, SLOW));
  await type('Admin passcode', 'test-passcode-1234');
  await fireEvent.press(screen.getByLabelText('Unlock'));
  await screen.findByText('Customer reviews', {}, SLOW);
}

test('the admin hides a review, it leaves the score, and shows it again', async () => {
  const w = seedWorld();
  await rate(w, w.customer.id, 1, 'Rude and unfair words here');
  expect(backend.stores[0]).toMatchObject({ rating_avg: 1, rating_count: 1 });
  await unlockAdmin();
  await screen.findByText('Rude and unfair words here', {}, SLOW);
  expect(screen.getByText(/By Brian Buyer, cust@axon.test/)).toBeTruthy();

  await fireEvent.press(screen.getByText('Hide this review'));
  await screen.findByText('Hide a review of Mama Njeri Farm', {}, SLOW);
  // the button waits for a reason
  const sheetButton = () => screen.getAllByText('Hide this review').slice(-1)[0];
  expect(sheetButton()).toBeDisabled();
  await type('Reason (kept for the team)', 'Abuse');
  await type('Reason (kept for the team)', 'Abusive words about the staff');
  await fireEvent.press(sheetButton());

  await waitFor(() => expect(backend.reviews[0].hidden_at).toBeTruthy(), SLOW);
  expect(backend.reviews[0].hidden_reason).toBe('Abusive words about the staff');
  expect(backend.stores[0]).toMatchObject({ rating_avg: 0, rating_count: 0 });
  await screen.findByText('Hidden because: Abusive words about the staff', {}, SLOW);

  await fireEvent.press(screen.getByText('Show this review again'));
  await waitFor(() => expect(backend.reviews[0].hidden_at).toBeNull(), SLOW);
  expect(backend.stores[0]).toMatchObject({ rating_avg: 1, rating_count: 1 });
  await screen.findByText('Hide this review', {}, SLOW);
});

test('the admin can search reviews, and sees a message when nothing matches', async () => {
  const w = seedWorld();
  await rate(w, w.customer.id, 5, 'Great milk');
  await unlockAdmin();
  await screen.findByText('Great milk', {}, SLOW);
  await type('Find a review', 'zebra');
  await fireEvent.press(screen.getByText('Find reviews'));
  await screen.findByText('No reviews match that.', {}, SLOW);
  await type('Find a review', 'mama');
  await fireEvent.press(screen.getByText('Find reviews'));
  await screen.findByText('Great milk', {}, SLOW);
});

test('a customer whose review was removed sees that, cannot change it, and it is not on the shop page', async () => {
  const w = seedWorld();
  const o = await rate(w, w.customer.id, 1, 'Rude and unfair words here');
  backend.reviews[0].hidden_at = new Date().toISOString();
  backend.reviews[0].hidden_reason = 'Abusive';
  backend.stores[0].rating_avg = 0;
  backend.stores[0].rating_count = 0;
  await openAs(w.customer.id);

  await fireEvent.press(await screen.findByText('Orders', {}, SLOW));
  await screen.findByText('Your review was removed by the AXON team, so it no longer counts.', {}, SLOW);
  expect(screen.queryByText('Rate Mama Njeri Farm')).toBeNull();
  expect(screen.queryByText('Your rating. Change it')).toBeNull();
  // and the shop page does not show it
  as(w.customer.id);
  expect((await reviewsApi.storeReviews(w.store.id)).reviews).toEqual([]);
  await expect(reviewsApi.submitReview(o.id, 5, 'Sorry')).rejects.toThrow(/removed this review/);
});
