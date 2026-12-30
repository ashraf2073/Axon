// The emailed receipt. Plain TypeScript with no imports, so the app's test run can check it.
// Email programs do not show drawings (SVG), so the QR code and barcode are drawn as table cells.

export interface MailReceipt {
  code: string;
  issued_at: string;
  paid_at: string | null;
  store_name: string;
  store_phone: string;
  store_location: string;
  reference: string;
  customer_name: string;
  pay_method: string | null;
  pay_ref?: string;
  pay_name?: string;
  currency: string;
  total: number;
  delivery_fee: number;
  items: { name: string; unit: string; qty: number; price: number }[];
}

const C128 = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 ' +
  '123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 ' +
  '232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 ' +
  '313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 ' +
  '111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 ' +
  '114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'
).split(' ');

const td = (width: number, height: number, black: boolean) =>
  `<td width="${width}" height="${height}" bgcolor="${black ? '#000000' : '#ffffff'}" style="font-size:0;line-height:0">&#8203;</td>`;
const table = (rows: string) => `<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center">${rows}</table>`;

/** Code 128 (set B) as one row of black and white cells. */
export function barcodeTable(text: string, unit = 2, height = 56): string {
  const values = [104];
  for (const ch of text) values.push(Math.min(94, Math.max(0, ch.charCodeAt(0) - 32)));
  values.push(values.reduce((sum, v, i) => sum + v * Math.max(i, 1), 0) % 103, 106);
  const cells = values
    .flatMap((v) => [...C128[v]].map((d, i) => td(Number(d) * unit, height, i % 2 === 0)))
    .join('');
  return table(`<tr>${td(10 * unit, height, false)}${cells}${td(10 * unit, height, false)}</tr>`);
}

/** A QR code from its squares (true is black), each row as runs of equal colour. */
export function qrTable(matrix: boolean[][], unit = 5): string {
  const quiet = new Array<boolean>(matrix.length + 8).fill(false);
  const rows = [quiet, quiet, quiet, quiet, ...matrix.map((r) => [false, false, false, false, ...r, false, false, false, false]), quiet, quiet, quiet, quiet];
  return table(
    rows
      .map((r) => {
        let out = '';
        for (let x = 0; x < r.length; ) {
          let w = 1;
          while (x + w < r.length && r[x + w] === r[x]) w += 1;
          out += `<td colspan="${w}" width="${w * unit}" height="${unit}" bgcolor="${r[x] ? '#000000' : '#ffffff'}"></td>`;
          x += w;
        }
        return `<tr style="font-size:0;line-height:0">${out}</tr>`;
      })
      .join(''),
  );
}

const esc = (s: string) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const amount = (n: number, currency: string) =>
  `${currency} ${Number(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
/** East Africa time, which is where AXON is used. */
const when = (iso: string | null) => {
  const d = new Date(iso ?? '');
  if (Number.isNaN(d.getTime())) return '';
  const t = new Date(d.getTime() + 3 * 3600000).toISOString();
  return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)} ${t.slice(11, 16)}`;
};
const PAY: Record<string, string> = { mpesa: 'M-Pesa', cash: 'Cash', bank: 'Bank', card: 'Card', airtel: 'Airtel Money' };

export const RECEIPT_REMINDER = 'Keep this email. You need the receipt to check out: show the QR code or the ID at the door.';
export const RECEIPT_SPAM = 'If you found this in Spam or Junk, tap Not spam so the next receipt reaches your inbox.';

export function buildReceiptMail(r: MailReceipt, matrix: boolean[][]): { subject: string; html: string; text: string } {
  const id = r.code.replace(/(.{4})(?=.)/g, '$1 ');
  const lines = r.items.slice(0, 50);
  const row = (a: string, b: string, bold = false) =>
    `<tr><td style="padding:2px 0;${bold ? 'font-weight:bold;font-size:17px' : ''}">${a}</td><td align="right" style="padding:2px 0;white-space:nowrap;${bold ? 'font-weight:bold;font-size:17px' : ''}">${b}</td></tr>`;
  const rule = '<div style="border-top:1px dashed #777;margin:10px 0"></div>';
  const html =
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>` +
    `<body style="margin:0;padding:12px;background:#eeeef2;font-family:'Courier New',monospace;color:#14141f">` +
    `<div style="max-width:380px;margin:0 auto;background:#ffffff;padding:18px 16px;font-size:14px;line-height:1.45">` +
    `<div style="text-align:center"><div style="font-size:30px;font-weight:bold;letter-spacing:6px">AXON</div><div style="font-size:13px">edge of operations</div></div>${rule}` +
    `<div style="text-align:center"><div style="font-size:19px;font-weight:bold">${esc(r.store_name)}</div><div>${esc(r.store_location)}</div><div>${esc(r.store_phone)}</div></div>${rule}` +
    `<div>Receipt for ${esc(r.reference)}<br>${when(r.issued_at)}<br>Customer: ${esc(r.customer_name)}<br>` +
    `Payment: ${esc(PAY[r.pay_method ?? ''] ?? 'Paid')}, confirmed ${when(r.paid_at)}` +
    (r.pay_ref ? `<br>Code: ${esc(r.pay_ref)}` : '') +
    (r.pay_name ? `<br>Paid by: ${esc(r.pay_name)}` : '') +
    `</div>${rule}` +
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:14px">` +
    lines.map((i) => row(`${esc(i.name)}<br><span style="color:#555">${Number(i.qty)} ${esc(i.unit)} x ${amount(i.price, r.currency)}</span>`, amount(i.price * i.qty, r.currency))).join('') +
    (r.items.length > lines.length ? row(`and ${r.items.length - lines.length} more items`, '') : '') +
    (Number(r.delivery_fee) > 0 ? row('Delivery', amount(r.delivery_fee, r.currency)) : '') +
    row('TOTAL PAID', amount(r.total, r.currency), true) +
    `</table>${rule}` +
    qrTable(matrix) +
    `<div style="text-align:center;margin:10px 0 2px">Authentication ID</div><div style="text-align:center;font-size:20px;font-weight:bold">${id}</div>` +
    `<div style="margin-top:10px">${barcodeTable(r.code)}</div>${rule}` +
    `<div style="text-align:center"><b>${RECEIPT_REMINDER}</b><br><br>${RECEIPT_SPAM}</div>` +
    `</div></body></html>`;
  const text = [
    'AXON - edge of operations',
    `${r.store_name}\n${r.store_location}\n${r.store_phone}`,
    `Receipt for ${r.reference}, ${when(r.issued_at)}\nCustomer: ${r.customer_name}${r.pay_ref ? `\nCode: ${r.pay_ref}` : ''}${r.pay_name ? `\nPaid by: ${r.pay_name}` : ''}`,
    [...lines.map((i) => `${Number(i.qty)} ${i.unit} ${i.name}: ${amount(i.price * i.qty, r.currency)}`), `TOTAL PAID: ${amount(r.total, r.currency)}`].join('\n'),
    `Authentication ID: ${id}`,
    RECEIPT_REMINDER,
    RECEIPT_SPAM,
  ].join('\n\n');
  return { subject: `Your receipt from ${r.store_name} (${r.reference})`.replace(/[\r\n]+/g, ' '), html, text };
}
