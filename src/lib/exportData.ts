import { myExport } from '../api/receipts';
import type { MyExport } from '../types';
import { htmlToPdf, saveToPhone } from './files';
import { toDateKey } from './format';

export const escapeHtml = (v: unknown): string =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const title = (k: string) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const HIDDEN = /(^|_)id$|_url$|^lat$|^lng$/;

/** Any part of the export as readable HTML: lists become numbered blocks, objects become name and value lines. */
function block(v: unknown, depth: number): string {
  if (Array.isArray(v)) {
    if (!v.length) return '<p class="none">Nothing</p>';
    return v.map((x, i) => `<div class="item"><b>${i + 1}.</b>${block(x, depth + 1)}</div>`).join('');
  }
  if (v && typeof v === 'object') {
    return Object.entries(v)
      .filter(([k]) => !HIDDEN.test(k))
      .map(([k, x]) =>
        x && typeof x === 'object'
          ? `<h${Math.min(depth + 3, 5)}>${title(k)}</h${Math.min(depth + 3, 5)}>${block(x, depth + 1)}`
          : `<div><span class="k">${title(k)}:</span> ${escapeHtml(x)}</div>`,
      )
      .join('');
  }
  return escapeHtml(v);
}

export function exportHtml(data: MyExport): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body { font-family: sans-serif; font-size: 11px; margin: 28px; color: #111; } h1 { font-size: 20px; } h2 { border-bottom: 2px solid #0056b3; }
.item { margin: 6px 0 6px 8px; padding-left: 8px; border-left: 2px solid #ccc; page-break-inside: avoid; } .k { color: #555; } .none { color: #888; }
</style></head><body><h1>Your AXON data</h1><p>Downloaded ${escapeHtml(data.exported_at)}</p>
${Object.entries(data)
    .filter(([k]) => k !== 'exported_at')
    .map(([k, v]) => `<h2>${title(k)}</h2>${v ? block(v, 0) : '<p class="none">Nothing</p>'}`)
    .join('')}
</body></html>`;
}

export async function downloadMyData(format: 'json' | 'pdf'): Promise<'folder' | 'shared'> {
  const data = await myExport();
  const name = `AXON-my-data-${toDateKey(new Date())}.${format}`;
  return saveToPhone(
    format === 'json'
      ? { name, mime: 'application/json', data: JSON.stringify(data, null, 2), encoding: 'utf8' }
      : { name, mime: 'application/pdf', data: await htmlToPdf(exportHtml(data)), encoding: 'base64' },
  );
}
