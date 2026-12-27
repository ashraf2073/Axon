import qrcode from 'qrcode-generator';

/** The bar and space widths of Code 128, by symbol value (the last one is the stop pattern). */
const C128 = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 ' +
  '123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 ' +
  '232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 ' +
  '313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 ' +
  '111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 ' +
  '114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'
).split(' ');

export interface Bar {
  x: number;
  w: number;
}

/** Code 128 (set B) for plain letters and digits: where each black bar goes, in modules, with quiet zones. */
export function code128(text: string): { bars: Bar[]; width: number } {
  const values = [104];
  for (const ch of text) {
    const v = ch.charCodeAt(0) - 32;
    if (v < 0 || v > 94) throw new Error('This code cannot be drawn as a barcode.');
    values.push(v);
  }
  const check = values.reduce((sum, v, i) => sum + v * Math.max(i, 1), 0) % 103;
  values.push(check, 106);
  const bars: Bar[] = [];
  let x = 10;
  for (const v of values) {
    [...C128[v]].forEach((d, i) => {
      if (i % 2 === 0) bars.push({ x, w: Number(d) });
      x += Number(d);
    });
  }
  return { bars, width: x + 10 };
}

/** The black squares of a QR code, as runs along each row, with the 4-module quiet zone. */
export function qrRuns(text: string): { runs: { x: number; y: number; w: number }[]; size: number } {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const runs: { x: number; y: number; w: number }[] = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!qr.isDark(y, x)) continue;
      let w = 1;
      while (x + w < n && qr.isDark(y, x + w)) w++;
      runs.push({ x: x + 4, y: y + 4, w });
      x += w - 1;
    }
  }
  return { runs, size: n + 8 };
}

export function barcodeSvg(text: string, width: number, height: number): string {
  const b = code128(text);
  const rects = b.bars.map((r) => `<rect x="${r.x}" y="0" width="${r.w}" height="1"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${b.width} 1" preserveAspectRatio="none" shape-rendering="crispEdges">${rects}</svg>`;
}

export function qrSvg(text: string, size: number): string {
  const q = qrRuns(text);
  const rects = q.runs.map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="1"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${q.size} ${q.size}" shape-rendering="crispEdges">${rects}</svg>`;
}

const PREFIX = 'AXONR:';

/** What a receipt's QR code holds. */
export const receiptQr = (code: string): string => PREFIX + code;

/** The receipt code from a QR scan, a barcode scan or typing (spaces and dashes are fine). */
export function receiptCodeFrom(raw: string): string | null {
  const c = raw.trim().toUpperCase().replace(PREFIX, '').replace(/[\s-]/g, '');
  return /^[A-Z0-9]{12}$/.test(c) ? c : null;
}

export const spacedCode = (code: string): string => code.replace(/(.{4})(?=.)/g, '$1-');

/** A new barcode for an item that has none: a 13-digit number from the range kept for use inside shops. */
export function newBarcode(random: () => number = Math.random): string {
  let body = '2';
  while (body.length < 12) body += Math.floor(random() * 10);
  const sum = [...body].reduce((t, d, i) => t + Number(d) * (i % 2 ? 3 : 1), 0);
  return body + ((10 - (sum % 10)) % 10);
}

export const isBarcode = (s: string): boolean => /^[A-Za-z0-9._-]{3,64}$/.test(s);
