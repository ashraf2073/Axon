import { periodRange } from '../src/lib/format';
import { backend, nextId, seedWorld } from './fakeBackend';
import { ownerApi } from './mockApi';

/**
 * The profit report in the tests must count days the way supabase/schema.sql does (axon_analytics).
 * It once compared a date with a timestamp as plain text, so on the 1st of a month in UTC an expense
 * dated that day was left out and two tests failed that day only. Everything here is written with
 * local-time dates, so these checks hold in every time zone.
 */
function ownerWorld() {
  const w = seedWorld();
  backend.session = { user: { id: w.owner.id, email: w.owner.email } };
  return w;
}

function sale(storeId: string, at: Date, total: number) {
  backend.sales.push({
    id: nextId('sale'),
    store_id: storeId,
    product_id: null,
    order_id: null,
    product_name: 'Fresh milk',
    unit: 'litre',
    txn_id: `TXN-${total}`,
    qty: 1,
    unit_price: total,
    total,
    customer: '',
    note: '',
    sold_at: at.toISOString(),
  });
}

function expense(storeId: string, spentOn: string, amount: number) {
  backend.expenses.push({
    id: nextId('exp'),
    store_id: storeId,
    category: 'Rent',
    description: '',
    payee: '',
    amount,
    spent_on: spentOn,
    created_at: new Date().toISOString(),
  });
}

test('the first and last days of a month are counted, the days next to it are not', async () => {
  const w = ownerWorld();
  // November 2026 as the app asks for it: local midnight written as ISO text. In UTC that is
  // 2026-11-01T00:00:00.000Z, the exact shape that broke the build on the 1st of a month.
  const { from, to } = periodRange('month', new Date(2026, 10, 15));

  sale(w.store.id, new Date(2026, 9, 31, 23, 59, 59), 1); // last second of October: out
  sale(w.store.id, new Date(2026, 10, 1, 0, 0, 0), 10); // first second of November: in
  sale(w.store.id, new Date(2026, 10, 30, 23, 59, 59), 100); // last second of November: in
  sale(w.store.id, new Date(2026, 11, 1, 0, 0, 0), 1000); // first second of December: out

  expense(w.store.id, '2026-10-31', 1);
  expense(w.store.id, '2026-11-01', 10);
  expense(w.store.id, '2026-11-30', 100);
  expense(w.store.id, '2026-12-01', 1000);

  const report = await ownerApi.getAnalytics(w.store.id, from, to);
  expect(report.revenue).toBe(110);
  expect(report.sales_count).toBe(2);
  expect(report.expenses).toBe(110);
  expect(report.expense_breakdown).toEqual([{ category: 'Rent', amount: 110 }]);
});

test('a year and three months are counted the same way at their edges', async () => {
  const w = ownerWorld();
  expense(w.store.id, '2025-12-31', 1);
  expense(w.store.id, '2026-01-01', 10);
  expense(w.store.id, '2026-12-31', 100);
  expense(w.store.id, '2027-01-01', 1000);
  const now = new Date(2026, 5, 15);

  const year = periodRange('year', now);
  expect((await ownerApi.getAnalytics(w.store.id, year.from, year.to)).expenses).toBe(110);

  // the 3 months are April, May and June 2026
  expense(w.store.id, '2026-03-31', 3);
  expense(w.store.id, '2026-04-01', 4);
  expense(w.store.id, '2026-06-30', 5);
  expense(w.store.id, '2026-07-01', 6);
  const three = periodRange('3m', now);
  expect((await ownerApi.getAnalytics(w.store.id, three.from, three.to)).expenses).toBe(9);
});

test('with no period set, everything is counted', async () => {
  const w = ownerWorld();
  sale(w.store.id, new Date(2020, 0, 1), 5);
  expense(w.store.id, '2020-01-01', 7);
  const all = periodRange('all');
  const report = await ownerApi.getAnalytics(w.store.id, all.from, all.to);
  expect(report.revenue).toBe(5);
  expect(report.expenses).toBe(7);
});
