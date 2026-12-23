import { deliveryFee, deliverySummary, deliversAtAll } from '../src/lib/delivery';
import { checkEntry, normalizePhone, walkinEmail } from '../supabase/functions/axon-walkin/walkin';

describe('phone numbers are the identity, so every way of writing one gives the same answer', () => {
  test.each([
    ['0712 345 678', '254712345678'],
    ['0712345678', '254712345678'],
    ['+254 712 345 678', '254712345678'],
    ['254712345678', '254712345678'],
    ['712345678', '254712345678'],
    ['0254712345678'.slice(1), '254712345678'],
    ['00254712345678', '254712345678'],
    ['0112 345 678', '254112345678'],
    ['(0712)-345-678', '254712345678'],
  ])('%s', (raw, want) => {
    expect(normalizePhone(raw)).toBe(want);
  });

  test('things that are not phone numbers are refused', () => {
    for (const bad of ['', '   ', 'abc', '1234', '12345678', '1'.repeat(16), null, undefined, 42]) {
      expect(normalizePhone(bad)).toBeNull();
    }
  });
});

describe('the private sign-in address', () => {
  test('is built from the admin mailbox, once per phone number, and never mixes numbers', () => {
    expect(walkinEmail('Admin@Gmail.com', '254712345678')).toBe('admin+w254712345678@gmail.com');
    expect(walkinEmail('admin+axon@gmail.com', '254700000001')).toBe('admin+w254700000001@gmail.com');
    expect(walkinEmail('a@gmail.com', '254712345678')).not.toBe(walkinEmail('a@gmail.com', '254712345679'));
  });
  test('refuses a sender address that is not an address', () => {
    expect(() => walkinEmail('nope', '254712345678')).toThrow();
  });
});

describe('what a customer typed in the shop', () => {
  const ok = { phone: '0712 345 678', name: '  Peter   Otieno ', password: 'milk-1234' };
  test('is cleaned', () => {
    expect(checkEntry(ok)).toEqual({ ok: true, entry: { phone: '254712345678', name: 'Peter Otieno', password: 'milk-1234' } });
  });
  test('is refused with a sentence the customer can act on', () => {
    expect(checkEntry({ ...ok, phone: 'x' })).toMatchObject({ ok: false, error: expect.stringContaining('phone number') });
    expect(checkEntry({ ...ok, name: 'P' })).toMatchObject({ ok: false, error: 'Enter your name.' });
    expect(checkEntry({ ...ok, name: 'a'.repeat(81) })).toMatchObject({ ok: false });
    expect(checkEntry({ ...ok, password: '12345' })).toMatchObject({ ok: false, error: expect.stringContaining('6 characters') });
    expect(checkEntry({ ...ok, password: 'x'.repeat(65) })).toMatchObject({ ok: false });
    expect(checkEntry({})).toMatchObject({ ok: false });
  });
});

describe('delivery fee shown to the customer', () => {
  const shop = (over = {}) => ({ delivery_mode: 'paid' as const, delivery_fee: 100, delivery_free_over: 0, ...over });
  test('only a paid delivery adds a fee', () => {
    expect(deliveryFee(shop(), 500)).toBe(100);
    expect(deliveryFee(shop({ delivery_mode: 'free' }), 500)).toBe(0);
    expect(deliveryFee(shop({ delivery_mode: 'arrange' }), 500)).toBe(0);
    expect(deliveryFee(shop({ delivery_mode: 'none' }), 500)).toBe(0);
  });
  test('a big enough order is delivered free, and the threshold itself counts', () => {
    const s = shop({ delivery_free_over: 1000 });
    expect(deliveryFee(s, 999.99)).toBe(100);
    expect(deliveryFee(s, 1000)).toBe(0);
    expect(deliveryFee(s, 5000)).toBe(0);
  });
  test('wording', () => {
    expect(deliversAtAll({ delivery_mode: 'none' })).toBe(false);
    expect(deliversAtAll({ delivery_mode: 'arrange' })).toBe(true);
    expect(deliversAtAll(null)).toBe(false);
    expect(deliverySummary(shop({ delivery_free_over: 1000 }), 'KES')).toBe('Delivery costs KSh 100. Free for orders of KSh 1,000 or more.');
    expect(deliverySummary(shop({ delivery_mode: 'free' }), 'KES')).toBe('Free delivery.');
    expect(deliverySummary(shop({ delivery_mode: 'none' }), 'KES')).toBe('No delivery. Collect from the business.');
  });
});
