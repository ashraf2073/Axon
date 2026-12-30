import AsyncStorage from '@react-native-async-storage/async-storage';
import { getReceipt } from '../api/receipts';
import type { Receipt } from '../types';
import { barcodeSvg, qrSvg, receiptQr, spacedCode } from './codes';
import { payLabel, SLOGAN } from './content';
import { escapeHtml as e } from './exportData';
import { hasFolder, htmlToPdf, keepInApp, writeToFolder, type FileData } from './files';
import { formatDateTime, money, num } from './format';

export const STATUS_WORDS = { paid: 'PAID', pending: 'PAYMENT PENDING', cancelled: 'CANCELLED' } as const;

export const RECEIPT_NOTE = 'Keep this receipt. Show it at the exit: a scan of the code checks that it is genuine and shows whether it is paid.';

/** The AXON mark as drawn at the head of a printed receipt: dark on white paper. */
const RECEIPT_LOGO = `<svg class="logo" width="52" height="52" viewBox="0 0 92 92"><g stroke-linecap="round" fill="none"><path d="M11 84L40 14M81 84L52 14" stroke="#14141f" stroke-width="7.5"/><path d="M26 55H38M54 55H66" stroke="#ff1f6e" stroke-width="7"/></g><circle cx="46" cy="55" r="4" fill="#ff1f6e"/></svg>`;

/** The wording of a receipt, shared by the screen and the printed copy so the two never differ. */
export function receiptLines(r: Receipt) {
  const fee = Number(r.delivery_fee) || 0;
  const [date, time] = formatDateTime(r.issued_at).split(' ');
  return {
    head: [r.store_location, r.store_phone].filter(Boolean),
    doc: [['Receipt No', r.reference], ...(r.customer_name ? [['Client', r.customer_name]] : [])] as [string, string][],
    date: date ?? '',
    time: time ?? '',
    items: r.items.map((i) => ({
      name: Number(i.qty) === 1 ? i.name : `${i.name} (${num(i.qty, 3)} ${i.unit} x ${money(i.price, r.currency)})`,
      amount: money(i.qty * i.price, r.currency),
    })),
    sums: [
      ['SUBTOTAL', money(r.total - fee, r.currency)],
      ...(fee > 0 ? [['DELIVERY', money(fee, r.currency)]] : []),
    ] as [string, string][],
    total: money(r.total, r.currency),
    pay: [
      ...(r.pay_method ? [['PAYMENT', payLabel(r.pay_method).toUpperCase()]] : []),
      ...(r.pay_ref ? [['CODE', r.pay_ref]] : []),
      ...(r.pay_name ? [['PAID BY', r.pay_name]] : []),
      [r.status === 'paid' ? 'AMOUNT PAID' : r.status === 'pending' ? 'AMOUNT DUE' : 'AMOUNT', money(r.total, r.currency)],
    ] as [string, string][],
  };
}

/** A narrow till-roll receipt, the same on screen, on paper and in the saved PDF. */
export function receiptHtml(r: Receipt): string {
  const d = receiptLines(r);
  const line = (a: string, b: string) => `<div class="row"><span>${e(a)}</span><span class="amt">${e(b)}</span></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page { margin: 0; } body { font-family: 'Courier New', Courier, monospace; font-size: 11px; line-height: 1.5; color: #222; background: #fff; margin: 0 auto; max-width: 310px; padding: 16px 14px; }
.c { text-align: center; } .row { display: flex; justify-content: space-between; gap: 10px; } .amt { white-space: nowrap; }
.dash { border-top: 1px dashed #999; margin: 10px 0; } .solid { border-top: 1px solid #999; margin: 8px 0; }
.brand { font-size: 20px; font-weight: bold; letter-spacing: 6px; margin-left: 6px; } .slogan { font-size: 9px; letter-spacing: 2px; text-transform: uppercase; }
h1 { font-size: 17px; margin: 0 0 4px; text-transform: uppercase; letter-spacing: 1px; }
.status { font-size: 12px; font-weight: bold; letter-spacing: 2px; margin-top: 10px; }
.total { font-size: 15px; font-weight: bold; } svg { display: block; margin: 6px auto; max-width: 100%; }
</style></head><body>
<div class="c">${RECEIPT_LOGO}<div class="brand">AXON</div><div class="slogan">${e(SLOGAN)}</div></div>
<div class="dash"></div>
<div class="c"><h1>${e(r.store_name)}</h1>${d.head.map(e).join('<br>')}<div class="status">${STATUS_WORDS[r.status]}</div></div>
<div class="dash"></div>
${d.doc.map(([a, b]) => `<div>${e(a)}: ${e(b)}</div>`).join('')}
<div class="row"><span>DATE: ${e(d.date)}</span><span>TIME: ${e(d.time)}</span></div>
<div class="dash"></div>
${d.items.map((i) => line(i.name, i.amount)).join('')}
<div class="dash"></div>
${d.sums.map(([a, b]) => line(a, b)).join('')}
<div class="solid"></div>
<div class="total">${line('TOTAL', d.total)}</div>
<div class="dash"></div>
${d.pay.map(([a, b]) => line(a, b)).join('')}
<div class="dash"></div>
<div class="c">${e(RECEIPT_NOTE)}</div>
${barcodeSvg(r.code, 220, 55)}
<div class="c">Authentication ID<br><b>${spacedCode(r.code)}</b></div>
${qrSvg(receiptQr(r.code), 110)}
</body></html>`;
}

export const receiptSize = (r: Receipt) => ({ width: 250, height: 700 + r.items.length * 34 });

export async function receiptFile(r: Receipt): Promise<FileData> {
  return {
    name: `AXON-receipt-${r.code}-${r.status.toUpperCase()}.pdf`,
    mime: 'application/pdf',
    data: await htmlToPdf(receiptHtml(r), receiptSize(r)),
    encoding: 'base64',
  };
}

const DONE_KEY = 'axon.receipts.saved.v1';

const saving = new Map<string, Promise<{ app: boolean; folder: boolean }>>();

/**
 * Saves a receipt on the phone by itself: always inside AXON, and into the person's chosen folder
 * when there is one. Each state of a receipt (pending, paid) is saved once.
 */
export function autoSaveReceipt(r: Receipt): Promise<{ app: boolean; folder: boolean }> {
  const key = `${r.code}-${r.status}`;
  // the receipt screen and the background saver may ask at the same moment: one file, not two
  let job = saving.get(key);
  if (!job) {
    job = saveOnce(r, key).finally(() => saving.delete(key));
    saving.set(key, job);
  }
  return job;
}

async function saveOnce(r: Receipt, key: string): Promise<{ app: boolean; folder: boolean }> {
  try {
    const done = await savedList();
    const before = done[key];
    if (before && (before.folder || !(await hasFolder()))) return { app: true, folder: before.folder };
    const file = await receiptFile(r);
    await keepInApp(file);
    const folder = await writeToFolder(file);
    // read again: another receipt may have been saved meanwhile
    await AsyncStorage.setItem(DONE_KEY, JSON.stringify({ ...(await savedList()), [key]: { folder } }));
    return { app: true, folder };
  } catch {
    return { app: false, folder: false };
  }
}

async function savedList(): Promise<Record<string, { folder: boolean }>> {
  return JSON.parse((await AsyncStorage.getItem(DONE_KEY).catch(() => null)) ?? '{}');
}

const cacheKey = (id: string) => `axon.receipt.${id}`;

/** The receipt from the server, or the copy kept on this phone when there is no connection. */
export async function loadReceipt(of: { orderId?: string | null; saleId?: string | null }, keep = true): Promise<Receipt> {
  const key = cacheKey(of.orderId ?? of.saleId ?? '');
  try {
    const r = await getReceipt(of);
    // a visitor's receipt is not left on a shared phone
    if (keep) void AsyncStorage.setItem(key, JSON.stringify(r)).catch(() => undefined);
    return r;
  } catch (err) {
    const raw = await AsyncStorage.getItem(key).catch(() => null);
    if (raw) return JSON.parse(raw) as Receipt;
    throw err;
  }
}
