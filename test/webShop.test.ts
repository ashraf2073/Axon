/**
 * The web shop (web-shop/) has its own copy of a few rules, because a plain web page cannot load the
 * app's files. These tests keep the two saying the same thing, and check what gets published.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { normalizePhone } from '../supabase/functions/axon-walkin/walkin';
import { code128 } from '../src/lib/codes';
import { PAY_METHODS, SLOGAN } from '../src/lib/content';
import { money, num } from '../src/lib/format';
import { claimProblem, parsePayment } from '../src/lib/mpesa';
import { RECEIPT_NOTE, receiptLines, STATUS_WORDS } from '../src/lib/receipt';
import type { Receipt } from '../src/types';

jest.mock('../src/api/receipts', () => ({ getReceipt: jest.fn() }));

const web = require('../web-shop/lib.js');
const shopDir = path.join(__dirname, '..', 'web-shop');

describe('the web shop says what the app says', () => {
  test('money and quantities', () => {
    for (const n of [0, 5, 65.5, 1234.567, -20, 1000000, 2.5]) {
      for (const cur of ['KES', 'USD', 'NGN', 'UGX'] as const) expect(web.money(n, cur)).toBe(money(n, cur));
      expect(web.num(n)).toBe(num(n));
      expect(web.num(n, 3)).toBe(num(n, 3));
    }
  });

  test('reading a payment message and checking what was typed', () => {
    for (const text of [
      'SGH7X2K9QP Confirmed. Ksh1,200.00 sent to GREEN SHOP on 30/12/26. New M-PESA balance is Ksh532.00.',
      'no code here, only Ksh 50',
      'TJK4M8N2WE',
      '',
    ]) {
      expect(web.parsePayment(text)).toEqual(parsePayment(text));
    }
    for (const c of [
      { code: 'sgh7-x2k9qp', amount: '1,200', name: 'Ann' },
      { code: 'short', amount: '10', name: 'Ann' },
      { code: 'TJK4M8N2WE', amount: '0', name: 'Ann' },
      { code: 'TJK4M8N2WE', amount: '10', name: ' ' },
    ]) {
      expect(web.claimProblem(c)).toBe(claimProblem(c));
    }
  });

  test('phone numbers are written the way the server writes them', () => {
    for (const raw of ['0712 345 678', '+254 712 345 678', '712345678', '00254712345678', '123', 'abc']) {
      const digits = normalizePhone(raw);
      expect(web.normalPhone(raw)).toBe(digits ? `+${digits}` : null);
    }
  });

  test('ways of paying, the slogan and the barcode', () => {
    expect(web.PAY).toEqual(PAY_METHODS.map((m) => [m.key, m.label]));
    expect(web.SLOGAN).toBe(SLOGAN);
    expect(web.code128('MYMDRQY7VK7E')).toEqual(code128('MYMDRQY7VK7E'));
  });

  test('a receipt has the same lines on both', () => {
    const r: Receipt = {
      code: 'MYMDRQY7VK7E', issued_at: '2026-12-30T06:15:00Z', passed_at: null, store_id: 's', store_name: 'Green Shop',
      store_phone: '0722000111', store_location: 'Nakuru', order_id: 'o', reference: 'ORD-1', customer_name: 'Wanjiru Kamau',
      customer_code: '', pay_method: 'mpesa', pay_ref: 'TJK4M8N2WE', pay_name: 'W Kamau', currency: 'KES', total: 265,
      delivery_fee: 0, status: 'paid', paid_at: '2026-12-30T06:20:00Z',
      items: [
        { name: 'Milk', unit: 'litre', qty: 2, price: 100 },
        { name: 'Bread', unit: 'loaf', qty: 1, price: 65 },
      ],
    };
    for (const receipt of [r, { ...r, status: 'pending' as const, pay_ref: '', pay_name: '', delivery_fee: 50 }]) {
      expect(web.receiptLines(receipt)).toEqual(receiptLines(receipt));
    }
    expect(web.STATUS_WORDS).toEqual(STATUS_WORDS);
    expect(web.RECEIPT_NOTE).toBe(RECEIPT_NOTE);
  });
});

describe('publishing the web shop', () => {
  const key = (role: string) => `x.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.y`;
  const build = (env: Record<string, string>) => {
    const out = mkdtempSync(path.join(tmpdir(), 'axon-web-'));
    try {
      execFileSync(process.execPath, [path.join(shopDir, 'build.mjs')], {
        env: { PATH: process.env.PATH ?? '', WEB_SHOP_OUT: out, ...env } as unknown as NodeJS.ProcessEnv,
        stdio: 'pipe',
      });
    } catch (e) {
      rmSync(out, { recursive: true, force: true });
      throw new Error(String((e as { stderr: Buffer }).stderr));
    }
    return out;
  };

  test('builds with the public key and locks the page to your own server', () => {
    const out = build({ SUPABASE_URL: 'https://abc.supabase.co/rest/v1/', SUPABASE_ANON_KEY: key('anon') });
    const html = readFileSync(path.join(out, 'index.html'), 'utf8');
    expect(html).toContain("connect-src 'self' https://abc.supabase.co;");
    for (const [, file] of html.matchAll(/(?:src|href)="([^"]+)"/g)) expect(existsSync(path.join(out, file))).toBe(true);
    expect(readFileSync(path.join(out, 'config.js'), 'utf8')).toBe(
      `window.AXON_SHOP={"url":"https://abc.supabase.co","key":"${key('anon')}"};\n`,
    );
    rmSync(out, { recursive: true, force: true });
  });

  test('refuses a secret key, which would give everyone the whole database', () => {
    for (const secret of [key('service_role'), 'sb_secret_abc123']) {
      expect(() => build({ SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_ANON_KEY: secret })).toThrow(/secret/);
    }
    expect(() => build({})).toThrow(/SUPABASE_URL/);
  });

  test('never turns text from the database into HTML', () => {
    expect(readFileSync(path.join(shopDir, 'shop.js'), 'utf8')).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  });
});
