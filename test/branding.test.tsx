import { render, screen } from '@testing-library/react-native';
import React from 'react';
import { receiptHtml } from '../src/lib/receipt';
import { setThemeMode } from '../src/theme';
import type { Receipt } from '../src/types';
import { Logo, LOGO_INK } from '../src/ui/Logo';

const receipt: Receipt = {
  code: 'ABCD2345EFGH',
  reference: 'AX-1042',
  status: 'paid',
  issued_at: '2026-12-28T09:30:00Z',
  store_name: 'Mama Njeri Farm',
  store_location: 'Kiambu',
  store_phone: '+254700000000',
  customer_name: 'Brian',
  currency: 'KES',
  total: 130,
  delivery_fee: 0,
  pay_method: 'mpesa',
  items: [{ name: 'Fresh milk', qty: 2, unit: 'litre', price: 65 }],
} as Receipt;

afterEach(() => setThemeMode('dark'));

test('a printed receipt starts with the AXON logo, name and slogan, then the business', () => {
  const html = receiptHtml(receipt);
  const body = html.slice(html.indexOf('<body>'));
  const order = ['<svg class="logo"', '>AXON</div>', 'edge of operations', 'Mama Njeri Farm'].map((s) => body.indexOf(s));
  expect(order.every((at) => at >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  // dark ink, so the mark shows on white paper
  expect(body).toContain(`stroke="${LOGO_INK}"`);
});

// the colour is compared as react-native-svg hands it to the phone: a number for #rrggbb
const paint = (hex: string) => ({ type: 0, payload: (0xff000000 | parseInt(hex.slice(1), 16)) >>> 0 });

test.each([
  ['dark', '#ffffff'],
  ['light', LOGO_INK],
] as const)('in %s mode the logo is drawn so it can be seen', async (mode, ink) => {
  setThemeMode(mode);
  await render(<Logo />);
  expect(screen.getByTestId('logo-leg', { includeHiddenElements: true }).props.stroke).toEqual(paint(ink));
});

test('on a receipt the logo stays dark even in dark mode', async () => {
  setThemeMode('dark');
  await render(<Logo onPaper />);
  expect(screen.getByTestId('logo-leg', { includeHiddenElements: true }).props.stroke).toEqual(paint(LOGO_INK));
});
