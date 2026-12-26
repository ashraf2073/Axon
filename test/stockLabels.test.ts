import { stockInfo } from '../src/ui/Product';

const item = { track_stock: true, stock: 48, low_alert: 5, unit: 'kg' };

test('customers see only Available, Low stock or Out of stock, never a number', () => {
  expect(stockInfo(item).label).toBe('Available');
  expect(stockInfo({ ...item, stock: 5 }).label).toBe('Low stock');
  expect(stockInfo({ ...item, stock: 1 }).label).toBe('Low stock');
  const out = stockInfo({ ...item, stock: 0 });
  expect(out.label).toBe('Out of stock');
  expect(out.out).toBe(true);
  for (const stock of [0, 1, 5, 6, 48, 1000]) {
    expect(stockInfo({ ...item, stock }).label).not.toMatch(/\d/);
  }
  expect(stockInfo({ ...item, track_stock: false }).label).toBe('Available');
});

test('the shop owner keeps the exact amounts', () => {
  expect(stockInfo(item, 'owner').label).toBe('48 kg in stock');
  expect(stockInfo({ ...item, stock: 3 }, 'owner').label).toBe('Low: 3 kg');
  expect(stockInfo({ ...item, stock: 0 }, 'owner').label).toBe('Sold out');
});
