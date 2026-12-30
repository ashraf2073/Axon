// Plain helpers for the AXON web shop. They say the same things as the app (src/lib), and
// test/webShop.test.ts checks that the two still agree.
(function (root) {
  'use strict';

  var SYMBOLS = { KES: 'KSh', USD: '$', EUR: '€', GBP: '£', TZS: 'TSh', UGX: 'USh', NGN: 'NGN' };

  /** 1234.5 is "1,234.50", whole numbers lose the decimals. Quantities pass 3 and drop trailing zeros. */
  function num(n, maxDecimals) {
    var max = maxDecimals === undefined ? 2 : maxDecimals;
    var factor = Math.pow(10, max);
    var v = Math.round((Number(n) || 0) * factor) / factor;
    var parts = Math.abs(v).toFixed(max).split('.');
    var d = parts[1] && max !== 2 ? parts[1].replace(/0+$/, '') : parts[1];
    var frac = d && Number(d) !== 0 ? '.' + d : '';
    return (v < 0 ? '-' : '') + parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + frac;
  }

  function money(n, cur) {
    var v = Number(n) || 0;
    var sym = SYMBOLS[cur] || String(cur || 'KES');
    var spaced = sym.length > 1 && /^[A-Za-z]+$/.test(sym) ? sym + ' ' : sym;
    return (v < 0 ? '-' : '') + spaced + num(Math.abs(v), 2);
  }

  var PAY = [
    ['mpesa', 'M-Pesa'],
    ['cash', 'Cash'],
    ['bank', 'Bank'],
    ['card', 'Card'],
    ['airtel', 'Airtel Money'],
  ];

  function payLabel(key) {
    for (var i = 0; i < PAY.length; i++) if (PAY[i][0] === key) return PAY[i][1];
    return key;
  }

  /** The code and amount from a pasted payment message. Nothing else from it is kept. */
  function parsePayment(text) {
    var code = String(text).match(/\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{10}\b/);
    var found = String(text).match(/\bKsh\.?\s?([\d,]+(?:\.\d{1,2})?)/i);
    var amount = found ? Number(found[1].replace(/,/g, '')) : 0;
    return { code: code ? code[0] : null, amount: amount > 0 ? amount : null };
  }

  function looksLikeMessage(text) {
    return String(text).trim().length > 30 && /\s/.test(String(text).trim());
  }

  function claimCode(c) {
    return String(c.code).replace(/[^a-z0-9]/gi, '').toUpperCase();
  }
  function claimAmount(c) {
    return Number(String(c.amount).replace(/,/g, '').trim());
  }
  function claimProblem(c) {
    var code = claimCode(c);
    if (code.length < 8 || code.length > 30 || !/\d/.test(code)) return 'Enter the transaction code from your payment message.';
    if (!(claimAmount(c) > 0)) return 'Enter the amount you paid.';
    if (String(c.name).trim().length < 2) return 'Enter the name you paid with.';
    return null;
  }

  /** "0712 345 678" and "712345678" are "+254712345678", as the server writes them. Null if it is not a number. */
  function normalPhone(raw) {
    var text = String(raw).trim();
    var d = text.replace(/[^0-9]/g, '');
    if (!d) return null;
    if (text.indexOf('+') === 0 || text.indexOf('00') === 0) {
      if (text.indexOf('00') === 0) d = d.slice(2);
    } else if (d.charAt(0) === '0' && d.length === 10) d = '254' + d.slice(1);
    else if (d.length === 9 && /^[17]/.test(d)) d = '254' + d;
    return /^[0-9]{9,15}$/.test(d) ? '+' + d : null;
  }

  /** Why the visit cannot start yet, or null. The server checks the same things again. */
  function visitProblem(v) {
    if (String(v.name).trim().split(/\s+/).filter(Boolean).length < 2) return 'Enter your first and last name.';
    if (!normalPhone(v.phone)) return 'Enter your phone number.';
    if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i.test(String(v.email).trim())) return 'Enter your email address. Your receipt is sent there.';
    return null;
  }

  var C128 = (
    '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 ' +
    '123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 ' +
    '232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 ' +
    '313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 ' +
    '111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
    '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 ' +
    '114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'
  ).split(' ');

  /** Code 128 (set B): where each black bar goes, in modules, with quiet zones. */
  function code128(text) {
    var values = [104];
    for (var i = 0; i < text.length; i++) {
      var v = text.charCodeAt(i) - 32;
      if (v < 0 || v > 94) throw new Error('This code cannot be drawn as a barcode.');
      values.push(v);
    }
    var check = 0;
    for (var j = 0; j < values.length; j++) check += values[j] * Math.max(j, 1);
    values.push(check % 103, 106);
    var bars = [];
    var x = 10;
    values.forEach(function (val) {
      C128[val].split('').forEach(function (d, k) {
        if (k % 2 === 0) bars.push({ x: x, w: Number(d) });
        x += Number(d);
      });
    });
    return { bars: bars, width: x + 10 };
  }

  var receiptQr = function (code) {
    return 'AXONR:' + code;
  };
  var spacedCode = function (code) {
    return String(code).replace(/(.{4})(?=.)/g, '$1-');
  };

  function pad(n) {
    return (n < 10 ? '0' : '') + n;
  }

  /** The wording of a receipt, line for line what the app prints. */
  function receiptLines(r) {
    var fee = Number(r.delivery_fee) || 0;
    var d = new Date(r.issued_at);
    var ok = !isNaN(d.getTime());
    var sums = [['SUBTOTAL', money(r.total - fee, r.currency)]];
    if (fee > 0) sums.push(['DELIVERY', money(fee, r.currency)]);
    var pay = [];
    if (r.pay_method) pay.push(['PAYMENT', payLabel(r.pay_method).toUpperCase()]);
    if (r.pay_ref) pay.push(['CODE', r.pay_ref]);
    if (r.pay_name) pay.push(['PAID BY', r.pay_name]);
    pay.push([r.status === 'paid' ? 'AMOUNT PAID' : r.status === 'pending' ? 'AMOUNT DUE' : 'AMOUNT', money(r.total, r.currency)]);
    var doc = [['Receipt No', r.reference]];
    if (r.customer_name) doc.push(['Client', r.customer_name]);
    return {
      head: [r.store_location, r.store_phone].filter(Boolean),
      doc: doc,
      date: ok ? pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear() : '',
      time: ok ? pad(d.getHours()) + ':' + pad(d.getMinutes()) : '',
      items: (r.items || []).map(function (i) {
        return {
          name: Number(i.qty) === 1 ? i.name : i.name + ' (' + num(i.qty, 3) + ' ' + i.unit + ' x ' + money(i.price, r.currency) + ')',
          amount: money(i.qty * i.price, r.currency),
        };
      }),
      sums: sums,
      total: money(r.total, r.currency),
      pay: pay,
    };
  }

  var STATUS_WORDS = { paid: 'PAID', pending: 'PAYMENT PENDING', cancelled: 'CANCELLED' };
  var RECEIPT_NOTE = 'Keep this receipt. Show it at the exit: a scan of the code checks that it is genuine and shows whether it is paid.';
  var SLOGAN = 'edge of operations';

  var lib = {
    num: num,
    money: money,
    PAY: PAY,
    payLabel: payLabel,
    parsePayment: parsePayment,
    looksLikeMessage: looksLikeMessage,
    claimCode: claimCode,
    claimAmount: claimAmount,
    claimProblem: claimProblem,
    visitProblem: visitProblem,
    normalPhone: normalPhone,
    code128: code128,
    receiptQr: receiptQr,
    spacedCode: spacedCode,
    receiptLines: receiptLines,
    STATUS_WORDS: STATUS_WORDS,
    RECEIPT_NOTE: RECEIPT_NOTE,
    SLOGAN: SLOGAN,
  };
  if (typeof module === 'object' && module.exports) module.exports = lib;
  else root.ShopLib = lib;
})(this);
