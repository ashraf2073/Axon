import { deliveryFee, deliverySummary, deliversAtAll } from '../src/lib/delivery';
import { claimProblem, looksLikeMessage, parsePayment } from '../src/lib/mpesa';
import { checkVisit, normalizePhone, visitAddress } from '../supabase/functions/axon-walkin/walkin';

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
  test('is built from the admin mailbox, a new one for every visit', () => {
    expect(visitAddress('Admin@Gmail.com', 'ab-12-cd')).toBe('admin+vab12cd@gmail.com');
    expect(visitAddress('admin+axon@gmail.com', 'xyz')).toBe('admin+vxyz@gmail.com');
  });
  test('refuses a sender address that is not an address', () => {
    expect(() => visitAddress('nope', 'x')).toThrow();
  });
});

describe('what a customer typed in the shop', () => {
  const ok = { name: '  Peter   Otieno ', phone: '0712 345 678', email: ' Peter@Example.com ' };
  test('is cleaned', () => {
    expect(checkVisit(ok)).toEqual({ ok: true, visit: { name: 'Peter Otieno', phone: '+254712345678', email: 'peter@example.com' } });
  });
  test('is refused with a sentence the customer can act on', () => {
    expect(checkVisit({ ...ok, name: 'Peter' })).toMatchObject({ ok: false, error: 'Enter your first and last name.' });
    expect(checkVisit({ ...ok, name: 'a '.repeat(50) })).toMatchObject({ ok: false });
    expect(checkVisit({ ...ok, phone: 'x' })).toMatchObject({ ok: false, error: expect.stringContaining('phone number') });
    expect(checkVisit({ ...ok, email: 'peter@nowhere' })).toMatchObject({ ok: false, error: expect.stringContaining('email') });
    expect(checkVisit({})).toMatchObject({ ok: false });
  });
});

describe('a pasted payment message', () => {
  const sms = 'SLK1ABC2DE Confirmed. Ksh1,500.00 paid to MAMA NJERI FARM. on 29/12/26 at 9:43 AM.New M-PESA balance is Ksh23,410.55.';
  test('gives up its code and the amount paid, never the balance', () => {
    expect(parsePayment(sms)).toEqual({ code: 'SLK1ABC2DE', amount: 1500 });
    expect(looksLikeMessage(sms)).toBe(true);
    expect(looksLikeMessage('SLK1ABC2DE')).toBe(false);
    expect(parsePayment('CONFIRMATION pending, call us')).toEqual({ code: null, amount: null });
  });
  test('a claim needs a code, an amount and a name', () => {
    const claim = { code: 'slk1 abc2de', amount: '1,500', name: 'Jane Wanjiru' };
    expect(claimProblem(claim)).toBeNull();
    expect(claimProblem({ ...claim, code: 'ABCDEFGHIJ' })).toContain('transaction code');
    expect(claimProblem({ ...claim, amount: '0' })).toContain('amount');
    expect(claimProblem({ ...claim, name: '' })).toContain('name');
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
