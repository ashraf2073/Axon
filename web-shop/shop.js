// The AXON web shop: shop inside a shop from the phone's browser, with nothing to install.
// It uses the same server rules as the app, so it can do nothing the app's walk-in customer cannot.
// Text from the database is only ever set as text, never as HTML.
(function () {
  'use strict';

  var L = window.ShopLib;
  var cfg = window.AXON_SHOP || {};
  var timing = Object.assign({ poll: 4000, mailRetry: 30000, idleForm: 300000, idleShop: 600000, idleWarn: 60000, afterPaid: 120 }, cfg.timing);
  var view = document.getElementById('view');
  var bar = document.getElementById('bar');
  var toastBox = document.getElementById('toast');
  var root = document.documentElement;

  // ---- theme -------------------------------------------------------------

  var themeButton = document.getElementById('theme');
  function readPref() {
    try { return window.localStorage.getItem('axon.web.theme'); } catch (e) { return null; }
  }
  function setTheme(mode, keep) {
    root.setAttribute('data-theme', mode);
    themeButton.textContent = mode === 'dark' ? 'Light mode' : 'Dark mode';
    themeButton.setAttribute('aria-label', 'Switch to ' + (mode === 'dark' ? 'light' : 'dark') + ' colours');
    if (keep) { try { window.localStorage.setItem('axon.web.theme', mode); } catch (e) { /* private mode */ } }
  }
  setTheme(readPref() || (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'), false);
  themeButton.addEventListener('click', function () {
    setTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true);
  });

  // ---- small helpers -----------------------------------------------------

  function append(el, child) {
    if (Array.isArray(child)) child.forEach(function (c) { append(el, c); });
    else if (child !== null && child !== undefined && child !== false) {
      el.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)));
    }
  }
  function h(tag, attrs) {
    var el = document.createElement(tag);
    var wanted = attrs || {};
    Object.keys(wanted).forEach(function (k) {
      var v = wanted[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k.indexOf('on') === 0) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function svg(tag, attrs) {
    var el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function button(label, onclick, cls, extra) {
    return h('button', Object.assign({ type: 'button', class: 'btn ' + (cls || ''), onclick: onclick }, extra), label);
  }
  function field(label, attrs, onchange) {
    var input = h('input', Object.assign({ oninput: function (e) { onchange(e.target.value); } }, attrs));
    return h('label', { class: 'field' }, h('span', null, label), input);
  }
  var toastTimer = null;
  function toast(text) {
    toastBox.textContent = text;
    toastBox.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastBox.hidden = true; }, 4500);
  }
  function friendly(e) {
    var m = (e && e.message) || String(e || '');
    if (/failed to fetch|networkerror|load failed|failed to send a request/i.test(m)) return 'No internet connection. Please try again.';
    return m || 'Something went wrong. Please try again.';
  }

  /** A yes/no box on the page. Resolves true, false, or null when nobody answered in time. */
  var closeDialog = null;
  function ask(title, text, yes, no, waitFor) {
    if (closeDialog) closeDialog(false);
    return new Promise(function (resolve) {
      var timer = null;
      var box = h('div', { class: 'shade no-print' },
        h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
          h('h2', null, title),
          h('p', null, text),
          button(yes, function () { done(true); }, 'primary'),
          no ? button(no, function () { done(false); }, 'ghost') : null));
      function done(answer) {
        clearTimeout(timer);
        box.remove();
        closeDialog = null;
        resolve(answer);
      }
      closeDialog = done;
      if (waitFor) timer = setTimeout(function () { done(null); }, waitFor);
      document.body.appendChild(box);
    });
  }

  // ---- set up ------------------------------------------------------------

  if (!cfg.url || !cfg.key) {
    view.textContent = 'This web shop is not set up yet.';
    return;
  }
  if (window.top !== window.self) {
    view.textContent = 'Open this shop in its own tab.';
    return;
  }

  // everything about a visit lives in this tab only, and is gone when the tab closes
  var memory = {};
  var tabStore = {
    getItem: function (k) { try { return window.sessionStorage.getItem(k); } catch (e) { return memory[k] || null; } },
    setItem: function (k, v) { try { window.sessionStorage.setItem(k, v); } catch (e) { memory[k] = v; } },
    removeItem: function (k) { try { window.sessionStorage.removeItem(k); } catch (e) { delete memory[k]; } },
  };
  var SAVE = 'axon.web.visit';
  var sb = window.supabase.createClient(cfg.url, cfg.key, {
    auth: { storage: tabStore, storageKey: 'axon.web.auth', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });

  function fresh() {
    return {
      shop: null, store: null, visit: null, items: [], basket: {}, filter: '', method: 'mpesa', notes: '',
      claim: { code: '', amount: '', name: '' }, form: { name: '', phone: '', email: '' },
      order: null, state: null, receipt: null, mail: 'no', mailAt: 0, countdown: null, rating: 0, comment: '', rated: null,
    };
  }
  var S = fresh();
  S.view = 'pick';

  function save() {
    tabStore.setItem(SAVE, JSON.stringify({ shop: S.shop, visit: S.visit, basket: S.basket, order: S.order, rated: S.rated }));
  }

  async function call(request) {
    var out = await request;
    if (out.error) throw out.error;
    return out.data;
  }
  async function callFunction(name, body) {
    var out = await sb.functions.invoke(name, { body: body });
    if (!out.error) return out.data;
    var message = '';
    try { message = (await out.error.context.json()).error; } catch (e) { /* no reply to read */ }
    if (!message) message = out.error.name === 'FunctionsFetchError' ? 'No internet connection. Please try again.' : 'The shop could not be reached. Please try again.';
    throw new Error(message);
  }
  /** Phone alert to the shop. The order is already saved, so a failure here changes nothing. */
  function nudge(orderId) {
    sb.functions.invoke('axon-push', { body: { action: 'order', order_id: orderId } }).catch(function () {});
  }

  /** A visit the server has already erased (after 12 hours) cannot do anything any more. */
  function visitEnded(e) {
    var m = (e && e.message) || '';
    return /JWT|Sign in|Only customer accounts|refresh token|session/i.test(m);
  }
  async function problem(e, box) {
    if (S.visit && visitEnded(e)) {
      await leave('ended');
      return;
    }
    if (box) { box.textContent = friendly(e); box.hidden = false; }
    else toast(friendly(e));
  }

  function go(name) {
    stopScan();
    S.view = name;
    render();
    window.scrollTo(0, 0);
  }

  // ---- shared pieces -----------------------------------------------------

  function ratingText(s) {
    var n = Number(s.rating_count) || 0;
    if (!n) return 'No ratings yet';
    return 'Rated ' + L.num(s.rating_avg, 1) + ' out of 5 (' + n + (n === 1 ? ' rating)' : ' ratings)');
  }
  function picture(url, cls) {
    return /^https:\/\//.test(url || '') ? h('img', { class: cls, src: url, alt: '', loading: 'lazy' }) : null;
  }
  function shopHead() {
    var s = S.shop;
    return h('div', { class: 'shop-head' },
      picture(s.logo_url, 'shop-pic'),
      h('div', null,
        h('h1', null, s.name),
        h('div', { class: 'rating' }, ratingText(s)),
        h('div', { class: 'muted' }, [s.location, s.verified ? 'Verified business' : ''].filter(Boolean).join(' · '))));
  }
  function errorBox() {
    return h('p', { class: 'error', role: 'alert', hidden: true });
  }
  function busyWhile(el, work) {
    el.disabled = true;
    return work().finally(function () { el.disabled = false; });
  }

  // ---- choose a shop -----------------------------------------------------

  async function findShops(q) {
    return (await call(sb.rpc('axon_shop_picker', { p_query: q.trim().slice(0, 80), p_lat: null, p_lng: null, p_limit: 30 }))) || [];
  }
  async function shopByCode(code) {
    var wanted = code.trim().toLowerCase();
    var list = await findShops(wanted);
    return list.find(function (s) { return String(s.code).toLowerCase() === wanted; }) || null;
  }

  function pickView() {
    var q = '';
    var results = h('div', { class: 'list' });
    var err = errorBox();
    var go1 = button('Search', function () { search(); }, 'primary', { id: 'search' });
    function search() {
      err.hidden = true;
      busyWhile(go1, async function () {
        try {
          var list = await findShops(q);
          results.textContent = '';
          if (!list.length) append(results, h('p', { class: 'muted' }, 'No shop matches that. Try the shop code on the poster.'));
          list.forEach(function (s) {
            append(results, h('button', { type: 'button', class: 'card choice', onclick: function () { chooseShop(s); } },
              h('strong', null, s.name), h('span', { class: 'rating' }, ratingText(s)),
              h('span', { class: 'muted' }, [s.location, 'Code ' + s.code].filter(Boolean).join(' · '))));
          });
        } catch (e) { problem(e, err); }
      });
    }
    var input = field('Shop name or shop code', { type: 'search', enterkeyhint: 'search', autocomplete: 'off', maxlength: 80 }, function (v) { q = v; });
    input.querySelector('input').addEventListener('keydown', function (e) { if (e.key === 'Enter') search(); });
    return [
      h('h1', null, 'Find your shop'),
      h('p', { class: 'muted' }, 'Scan the QR code in the shop, or search here.'),
      input, go1, err, results,
      button('Shop owner: print your QR poster', function () { go('posterAsk'); }, 'link'),
    ];
  }

  function chooseShop(s) {
    if (S.shop && S.shop.id !== s.id) { S.basket = {}; S.items = []; S.store = null; S.filter = ''; }
    S.shop = s;
    history.replaceState(history.state, '', '?shop=' + encodeURIComponent(s.code));
    if (S.visit) openShop();
    else go('enter');
  }

  // ---- start a visit -----------------------------------------------------

  function enterView() {
    var f = S.form;
    var err = errorBox();
    var start = h('button', { type: 'submit', class: 'btn primary' }, 'Start shopping');
    var form = h('form', { novalidate: true, oninput: function () { err.hidden = true; }, onsubmit: function (e) {
      e.preventDefault();
      err.hidden = true;
      var wrong = L.visitProblem(f);
      if (wrong) { err.textContent = wrong; err.hidden = false; return; }
      busyWhile(start, async function () {
        try {
          var out = await callFunction('axon-walkin', { action: 'visit', name: f.name.trim(), phone: f.phone.trim(), email: f.email.trim() });
          if (!out || !out.token_hash) throw new Error('The shop could not be opened. Please try again.');
          await call(sb.auth.verifyOtp({ token_hash: out.token_hash, type: 'magiclink' }));
          S.visit = { name: out.name || f.name.trim(), phone: L.normalPhone(f.phone), email: f.email.trim().toLowerCase() };
          S.claim.name = S.visit.name;
          S.form = { name: '', phone: '', email: '' };
          save();
          await openShop();
        } catch (e2) { err.textContent = friendly(e2); err.hidden = false; }
      });
    } },
      field('Full name', { type: 'text', autocomplete: 'name', maxlength: 80, value: f.name }, function (v) { f.name = v; }),
      field('Phone number', { type: 'tel', autocomplete: 'tel', maxlength: 20, value: f.phone }, function (v) { f.phone = v; }),
      field('Email address', { type: 'email', autocomplete: 'email', maxlength: 200, value: f.email }, function (v) { f.email = v; }),
      h('p', { class: 'muted small' }, 'Your receipt is emailed to you. When you finish, your details are erased from this phone and from AXON. The shop keeps its copy of a paid receipt, with your name and phone number.'),
      err, start);
    return [shopHead(), form, button('Not this shop?', function () { S.shop = null; history.replaceState(history.state, '', location.pathname); go('pick'); }, 'link')];
  }

  // ---- the shop's items --------------------------------------------------

  async function loadShop() {
    var store = await call(sb.from('axon_stores').select('id, name, code, currency, phone, payment_info, logo_url, verified, location, rating_avg, rating_count').eq('id', S.shop.id).single());
    var items = (await call(sb.rpc('axon_shop_products', { p_store: S.shop.id }))) || [];
    S.store = store;
    S.shop = Object.assign({}, S.shop, store);
    S.items = items;
    Object.keys(S.basket).forEach(function (id) {
      var item = items.find(function (i) { return i.id === id; });
      if (!item || item.stock_state === 'out') delete S.basket[id];
    });
    save();
  }
  async function openShop() {
    history.pushState({ axon: true }, '');
    S.view = 'loading';
    render();
    try {
      await loadShop();
      go('shop');
    } catch (e) {
      if (visitEnded(e)) { await leave('ended'); return; }
      view.textContent = '';
      append(view, [h('p', { class: 'error' }, friendly(e)), button('Try again', function () { openShop(); }, 'primary')]);
    }
  }

  function lines() {
    return S.items.filter(function (i) { return S.basket[i.id] > 0; }).map(function (i) {
      var qty = S.basket[i.id];
      return { item: i, qty: qty, amount: Math.round(Number(i.price) * qty * 100) / 100 };
    });
  }
  function basketTotal() {
    return Math.round(lines().reduce(function (t, l) { return t + l.amount; }, 0) * 100) / 100;
  }
  function setQty(id, qty) {
    if (qty > 0) S.basket[id] = Math.round(qty * 1000) / 1000;
    else delete S.basket[id];
    save();
  }

  function drawBar() {
    var l = S.view === 'shop' ? lines() : [];
    bar.hidden = !l.length;
    bar.textContent = '';
    if (!l.length) return;
    append(bar, [
      h('div', null, h('strong', null, L.money(basketTotal(), S.store.currency)), h('div', { class: 'muted small' }, l.length + (l.length === 1 ? ' item' : ' items'))),
      button('Checkout', function () { go('checkout'); }, 'primary', { id: 'checkout' }),
    ]);
  }

  function itemRow(item, redraw) {
    var qty = S.basket[item.id] || 0;
    var out = item.stock_state === 'out';
    var controls;
    if (out) controls = h('span', { class: 'tag' }, 'Out of stock');
    else if (!qty) controls = button('Add', function () { setQty(item.id, 1); redraw(); }, 'small primary', { 'aria-label': 'Add ' + item.name });
    else {
      controls = h('div', { class: 'stepper' },
        button('-', function () { setQty(item.id, qty - 1); redraw(); }, 'small', { 'aria-label': 'One less ' + item.name }),
        h('input', { class: 'qty', type: 'number', inputmode: 'decimal', min: '0', step: 'any', value: qty, 'aria-label': 'How much ' + item.name,
          onchange: function (e) { setQty(item.id, Number(e.target.value) || 0); redraw(); } }),
        button('+', function () { setQty(item.id, qty + 1); redraw(); }, 'small', { 'aria-label': 'One more ' + item.name }));
    }
    return h('div', { class: 'card item' },
      picture(item.image_url, 'item-pic'),
      h('div', { class: 'item-text' },
        h('strong', null, item.name),
        item.description ? h('span', { class: 'muted small clamp' }, item.description) : null,
        h('span', null, L.money(item.price, S.store.currency), h('span', { class: 'muted' }, item.unit ? ' / ' + item.unit : '')),
        item.stock_state === 'low' ? h('span', { class: 'warn small' }, 'Only a few left') : null),
      controls);
  }

  var redrawItems = function () {};
  function shopView() {
    var list = h('div', { class: 'list' });
    redrawItems = function () {
      var q = S.filter.trim().toLowerCase();
      var found = S.items.filter(function (i) {
        return !q || (i.name + ' ' + i.category + ' ' + (i.description || '')).toLowerCase().indexOf(q) >= 0;
      });
      list.textContent = '';
      if (!found.length) append(list, h('p', { class: 'muted' }, S.items.length ? 'Nothing here matches that.' : 'This shop has not added any items yet.'));
      found.forEach(function (i) { append(list, itemRow(i, redrawItems)); });
      drawBar();
    };
    var out = [
      shopHead(),
      field('Search this shop', { type: 'search', autocomplete: 'off', value: S.filter }, function (v) { S.filter = v; redrawItems(); }),
      'BarcodeDetector' in window && navigator.mediaDevices ? button('Scan a barcode', function () { startScan(); }, 'ghost', { id: 'scan' }) : null,
      list,
      button('Leave the shop', async function () {
        if (await ask('Leave the shop?', 'Your basket and your details are erased from this phone.', 'Leave', 'Keep shopping')) await leave('left');
      }, 'link'),
    ];
    setTimeout(redrawItems, 0);
    return out;
  }

  // ---- barcode scanning --------------------------------------------------

  var stopScan = function () {};
  async function startScan() {
    var stream;
    var detector;
    try {
      detector = new window.BarcodeDetector();
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    } catch (e) {
      toast('The camera could not be opened. Allow camera access and try again.');
      return;
    }
    var video = h('video', { autoplay: true, playsinline: true, muted: true });
    video.srcObject = stream;
    var said = h('p', { class: 'scan-msg', role: 'status' }, 'Point the camera at the barcode on the item.');
    var running = true;
    var last = '';
    var lastAt = 0;
    var box = h('div', { class: 'scan no-print' }, video, said, button('Done', function () { stopScan(); redrawItems(); }, 'primary'));
    stopScan = function () {
      if (!running) return;
      running = false;
      stream.getTracks().forEach(function (t) { t.stop(); });
      box.remove();
    };
    document.body.appendChild(box);
    try { await video.play(); } catch (e) { /* plays by itself on most phones */ }
    while (running) {
      try {
        var found = await detector.detect(video);
        var code = found[0] && found[0].rawValue;
        if (running && code && (code !== last || Date.now() - lastAt > 3000)) {
          last = code;
          lastAt = Date.now();
          touched = Date.now();
          await scanned(code, said);
        }
      } catch (e) { said.textContent = friendly(e); }
      await new Promise(function (r) { setTimeout(r, 350); });
    }
  }
  async function scanned(code, said) {
    var item = await call(sb.rpc('axon_shop_barcode', { p_store: S.shop.id, p_code: code }));
    if (!item) { said.textContent = 'No item in this shop has that barcode.'; return; }
    if (item.stock_state === 'out') { said.textContent = item.name + ' is out of stock.'; return; }
    if (!S.items.some(function (i) { return i.id === item.id; })) S.items.push(item);
    setQty(item.id, (S.basket[item.id] || 0) + 1);
    said.textContent = 'Added ' + item.name + '. You now have ' + L.num(S.basket[item.id], 3) + '.';
    if (navigator.vibrate) navigator.vibrate(60);
    redrawItems();
  }

  // ---- paying ------------------------------------------------------------

  /** The three boxes a payment is described with. A pasted message fills in the first two. */
  function payFields() {
    var code = field('Transaction code', { type: 'text', autocomplete: 'off', autocapitalize: 'characters', maxlength: 200, value: S.claim.code }, function (v) {
      if (L.looksLikeMessage(v)) {
        var found = L.parsePayment(v);
        if (found.code) {
          S.claim.code = found.code;
          codeInput.value = found.code;
          if (found.amount) { S.claim.amount = String(found.amount); amountInput.value = S.claim.amount; }
          return;
        }
      }
      S.claim.code = v;
    });
    var amount = field('Amount you paid', { type: 'text', inputmode: 'decimal', autocomplete: 'off', maxlength: 15, value: S.claim.amount }, function (v) { S.claim.amount = v; });
    var name = field('Name you paid with', { type: 'text', autocomplete: 'off', maxlength: 80, value: S.claim.name }, function (v) { S.claim.name = v; });
    var codeInput = code.querySelector('input');
    var amountInput = amount.querySelector('input');
    return [h('p', { class: 'muted small' }, 'Type the code, or paste your whole payment message into the first box. Only the code and amount are kept.'), code, amount, name];
  }

  function howToPay() {
    return h('div', { class: 'card' },
      h('strong', null, 'How to pay'),
      h('p', { class: 'pre' }, S.store.payment_info || 'Ask at the counter how to pay.'));
  }

  function checkoutView() {
    var l = lines();
    if (!l.length) { setTimeout(function () { go('shop'); }, 0); return []; }
    var total = basketTotal();
    var cur = S.store.currency;
    var err = errorBox();
    var chips = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'How will you pay?' }, L.PAY.map(function (m) {
      var on = S.method === m[0];
      return h('button', { type: 'button', role: 'radio', 'aria-checked': on ? 'true' : 'false', class: 'chip' + (on ? ' on' : ''),
        onclick: function () { S.method = m[0]; render(); } }, m[1]);
    }));
    var place = button('Place order', function () {
      err.hidden = true;
      var sending = S.method !== 'cash' && S.claim.code.trim() !== '';
      var claim = { code: S.claim.code, amount: S.claim.amount || String(total), name: S.claim.name };
      var wrong = sending ? L.claimProblem(claim) : null;
      if (wrong) { err.textContent = wrong; err.hidden = false; return; }
      busyWhile(place, async function () {
        var order;
        try {
          order = await call(sb.rpc('axon_place_order', {
            p_store: S.shop.id,
            p_items: lines().map(function (x) { return { product_id: x.item.id, qty: x.qty }; }),
            p_pay_method: S.method, p_name: S.visit.name, p_phone: S.visit.phone, p_notes: S.notes, p_fulfilment: 'pickup', p_address: '',
          }));
        } catch (e) { await problem(e, err); return; }
        S.order = { id: order.id, code: order.code, total: Number(order.total), currency: order.currency, method: S.method };
        S.state = { status: 'placed', payment_status: 'awaiting', pay_ref: '', pay_note: '' };
        S.receipt = null;
        S.mail = 'no';
        S.countdown = null;
        S.rating = 0;
        S.comment = '';
        S.basket = {};
        S.notes = '';
        save();
        if (sending) await sendClaim(claim);
        nudge(order.id);
        go('order');
        poll();
      });
    }, 'primary', { id: 'place' });
    return [
      button('Back to the shop', function () { go('shop'); }, 'link'),
      h('h1', null, 'Checkout'),
      h('div', { class: 'card' },
        l.map(function (x) {
          return h('div', { class: 'row' }, h('span', null, x.item.name + ' x ' + L.num(x.qty, 3)), h('span', null, L.money(x.amount, cur)));
        }),
        h('div', { class: 'row total' }, h('span', null, 'Total'), h('span', null, L.money(total, cur)))),
      h('h2', null, 'How will you pay?'),
      chips,
      S.method === 'cash'
        ? h('p', { class: 'muted' }, 'Pay at the counter. Your receipt appears here once the shop confirms the money.')
        : [howToPay(), h('h2', null, 'Already paid?'), payFields()],
      field('Note to the shop (optional)', { type: 'text', maxlength: 500, value: S.notes }, function (v) { S.notes = v; }),
      err, place,
    ];
  }

  async function sendClaim(claim) {
    try {
      var out = await call(sb.rpc('axon_order_payment_ref', { p_order: S.order.id, p_ref: L.claimCode(claim), p_amount: L.claimAmount(claim), p_name: claim.name.trim() }));
      if (out.status !== 'ok') { toast('That transaction code was already used on another order. Check it and enter it again.'); return false; }
      S.state = Object.assign({}, S.state, { pay_ref: L.claimCode(claim), pay_note: '' });
      S.claim.code = '';
      S.claim.amount = '';
      return true;
    } catch (e) {
      toast('Your order is placed, but the payment details were not sent: ' + friendly(e));
      return false;
    }
  }

  // ---- waiting, then the receipt -----------------------------------------

  var polling = false;
  async function poll() {
    if (!S.order || !S.visit || polling) return;
    var id = S.order.id;
    var finished = S.state && S.receipt && ((S.state.status === 'cancelled' && S.receipt.status === 'cancelled') || (S.receipt.status === 'paid' && S.mail === 'sent'));
    if (finished) return;
    polling = true;
    try {
      var before = JSON.stringify([S.state, S.receipt && S.receipt.status, S.mail]);
      var state = await call(sb.from('axon_orders').select('status, payment_status, pay_ref, pay_note').eq('id', id).single());
      if (!S.order || S.order.id !== id) return;
      S.state = state;
      var wanted = state.status === 'cancelled' ? 'cancelled' : state.payment_status === 'approved' ? 'paid' : 'pending';
      if (!S.receipt || S.receipt.status !== wanted) S.receipt = await call(sb.rpc('axon_receipt_get', { p_order: id }));
      if (state.payment_status === 'approved' && S.mail !== 'sent' && Date.now() - S.mailAt >= timing.mailRetry) {
        S.mailAt = Date.now();
        try {
          var out = await callFunction('axon-verify', { action: 'receipt', order_id: id });
          S.mail = out && out.sent ? 'sent' : 'later';
        } catch (e) { S.mail = 'later'; }
      }
      if (wanted === 'paid' && S.countdown === null) S.countdown = timing.afterPaid;
      if (S.view === 'order' && before !== JSON.stringify([S.state, S.receipt && S.receipt.status, S.mail])) render();
    } catch (e) {
      if (visitEnded(e)) await leave('ended');
    } finally {
      polling = false;
    }
  }
  setInterval(function () { if (!document.hidden) poll(); }, timing.poll);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) poll(); });

  function barcodeEl(code) {
    var b = L.code128(code);
    return svg('svg', { class: 'r-bars', viewBox: '0 0 ' + b.width + ' 1', preserveAspectRatio: 'none', 'shape-rendering': 'crispEdges' },
      b.bars.map(function (r) { return svg('rect', { x: r.x, y: 0, width: r.w, height: 1, fill: '#111' }); }));
  }
  function qrEl(text, cls) {
    var qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    var n = qr.getModuleCount();
    var rects = [];
    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) if (qr.isDark(y, x)) rects.push(svg('rect', { x: x + 4, y: y + 4, width: 1.02, height: 1.02, fill: '#000' }));
    }
    return svg('svg', { class: cls, viewBox: '0 0 ' + (n + 8) + ' ' + (n + 8), role: 'img', 'aria-label': 'QR code' },
      svg('rect', { x: 0, y: 0, width: n + 8, height: n + 8, fill: '#fff' }), rects);
  }
  function logoOnPaper() {
    return svg('svg', { class: 'r-logo', viewBox: '0 0 92 92', 'aria-hidden': 'true' },
      svg('g', { 'stroke-linecap': 'round', fill: 'none' },
        svg('path', { d: 'M11 84L40 14M81 84L52 14', stroke: '#14141f', 'stroke-width': '7.5' }),
        svg('path', { d: 'M26 55H38M54 55H66', stroke: '#ff1f6e', 'stroke-width': '7' })),
      svg('circle', { cx: '46', cy: '55', r: '4', fill: '#ff1f6e' }));
  }
  function receiptCard(r) {
    var d = L.receiptLines(r);
    function row(a, b, cls) { return h('div', { class: 'row ' + (cls || '') }, h('span', null, a), h('span', { class: 'amt' }, b)); }
    function dash() { return h('div', { class: 'dash' }); }
    return h('section', { class: 'receipt', id: 'receipt', 'aria-label': 'Your receipt' },
      h('div', { class: 'c' }, logoOnPaper(), h('div', { class: 'r-brand' }, 'AXON'), h('div', { class: 'r-slogan' }, L.SLOGAN)),
      dash(),
      h('div', { class: 'c' }, h('h2', null, r.store_name), d.head.map(function (x) { return h('div', null, x); }), h('div', { class: 'r-status' }, L.STATUS_WORDS[r.status])),
      dash(),
      d.doc.map(function (p) { return h('div', null, p[0] + ': ' + p[1]); }),
      row('DATE: ' + d.date, 'TIME: ' + d.time),
      dash(),
      d.items.map(function (i) { return row(i.name, i.amount); }),
      dash(),
      d.sums.map(function (p) { return row(p[0], p[1]); }),
      h('div', { class: 'solid' }),
      row('TOTAL', d.total, 'total'),
      dash(),
      d.pay.map(function (p) { return row(p[0], p[1]); }),
      dash(),
      h('div', { class: 'c' }, L.RECEIPT_NOTE),
      barcodeEl(r.code),
      h('div', { class: 'c' }, 'Authentication ID', h('br'), h('b', null, L.spacedCode(r.code))),
      qrEl(L.receiptQr(r.code), 'r-qr'));
  }

  function mailLine() {
    var to = S.visit.email;
    return S.mail === 'sent'
      ? 'Your receipt has been emailed to ' + to + '. Check your spam folder too.'
      : 'Your receipt will be emailed to ' + to + ' shortly. Check your spam folder too.';
  }

  function clock(seconds) {
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }

  function rateCard() {
    if (S.rated === S.order.id) return h('p', { class: 'muted c' }, 'Thank you for your rating.');
    var send = button('Send rating', function () {
      if (!S.rating) { toast('Choose from 1 to 5 stars.'); return; }
      busyWhile(send, async function () {
        try {
          await call(sb.rpc('axon_review_submit', { p_order: S.order.id, p_rating: S.rating, p_comment: S.comment }));
          S.rated = S.order.id;
          save();
          render();
        } catch (e) { await problem(e); }
      });
    }, 'ghost');
    var stars = h('div', { class: 'stars', role: 'radiogroup', 'aria-label': 'Your rating' }, [1, 2, 3, 4, 5].map(function (n) {
      return h('button', { type: 'button', role: 'radio', 'aria-label': n + (n === 1 ? ' star' : ' stars'), 'aria-checked': S.rating === n ? 'true' : 'false',
        class: 'star' + (n <= S.rating ? ' on' : ''), onclick: function () { S.rating = n; render(); } },
        svg('svg', { viewBox: '0 0 24 24' }, svg('path', { d: 'M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6L2.5 9.4l6.6-.8z' })));
    }));
    return h('div', { class: 'card' }, h('strong', null, 'Rate ' + S.shop.name), stars,
      field('Say a few words (optional)', { type: 'text', maxlength: 500, value: S.comment }, function (v) { S.comment = v; }), send);
  }

  function orderView() {
    if (!S.order || !S.visit) { setTimeout(function () { go('shop'); }, 0); return []; }
    var o = S.order;
    var st = S.state || { status: 'placed', payment_status: 'awaiting', pay_ref: '', pay_note: '' };
    var paid = st.payment_status === 'approved';
    var cancelled = st.status === 'cancelled';
    var cash = o.method === 'cash';
    var err = errorBox();

    var title = cancelled ? 'Order cancelled' : paid ? 'Payment confirmed' : cash ? 'Pay at the counter' : st.pay_ref ? 'The shop is checking your payment' : 'Pay for your order';
    var about = cancelled ? 'Nothing is owed for this order.'
      : paid ? S.shop.name + ' has confirmed your payment.'
      : cash ? 'Give the order number at the counter. Keep this page open: your receipt appears when the shop confirms the money.'
      : st.pay_ref ? 'You sent code ' + st.pay_ref + '. Keep this page open: your receipt appears when the shop confirms it.'
      : 'Pay, then send the transaction code so the shop can check it.';

    var claim = null;
    if (!paid && !cancelled && !cash && !st.pay_ref) {
      var send = button('Send payment details', function () {
        err.hidden = true;
        var c = { code: S.claim.code, amount: S.claim.amount || String(o.total), name: S.claim.name };
        var wrong = L.claimProblem(c);
        if (wrong) { err.textContent = wrong; err.hidden = false; return; }
        busyWhile(send, async function () {
          if (await sendClaim(c)) { nudge(o.id); render(); }
        });
      }, 'primary', { id: 'send-pay' });
      claim = [howToPay(), payFields(), err, send];
    }

    var after = [];
    if (paid) {
      after = [
        h('div', { class: 'card notice' },
          h('p', { id: 'mail-line' }, mailLine()),
          h('p', null, 'You need this receipt at the exit.')),
      ];
    }
    var actions = [];
    if (paid || cancelled) {
      actions = [
        paid ? button('Save or print receipt', function () { window.print(); }, 'ghost') : null,
        button('Shop again', async function () {
          S.order = null; S.state = null; S.receipt = null; S.mail = 'no'; S.mailAt = 0; S.countdown = null;
          save();
          await openShop();
        }, 'ghost'),
        button('Finish and clear my details', async function () {
          var text = paid
            ? mailLine() + ' You need it at the exit. Clearing removes your details from this phone.'
            : 'Your details are erased from this phone.';
          if (await ask('Before you go', text, 'Clear my details', 'Go back')) await leave(paid ? 'paid' : 'left');
        }, 'primary', { id: 'finish' }),
        paid ? h('p', { class: 'muted small c' },
          h('span', { id: 'countdown' }, 'This visit clears itself in ' + clock(S.countdown === null ? timing.afterPaid : S.countdown)),
          ' ', button('Stay longer', function () { S.countdown = timing.afterPaid; touched = Date.now(); tick(); }, 'link inline')) : null,
      ];
    } else {
      actions = [
        button('Cancel order', async function () {
          if (!(await ask('Cancel this order?', st.pay_ref ? 'You already sent a payment code. If money left your account, ask the shop before cancelling.' : 'The items go back on the shelf.', 'Cancel order', 'Keep it'))) return;
          try {
            await call(sb.rpc('axon_set_order_status', { p_order: o.id, p_status: 'cancelled' }));
            S.state = Object.assign({}, st, { status: 'cancelled' });
            S.receipt = null;
            nudge(o.id);
            render();
            poll();
          } catch (e) { await problem(e); }
        }, 'link'),
      ];
    }

    return [
      h('div', { class: 'no-print' },
        h('h1', { id: 'status' }, title),
        h('p', { class: 'muted' }, about),
        h('div', { class: 'card' },
          h('div', { class: 'row' }, h('span', null, 'Order number'), h('strong', { id: 'order-code' }, o.code)),
          h('div', { class: 'row' }, h('span', null, 'Total'), h('strong', null, L.money(o.total, o.currency))),
          h('div', { class: 'row' }, h('span', null, 'Paying by'), h('span', null, L.payLabel(o.method)))),
        st.pay_note && !paid && !cancelled ? h('p', { class: 'error', role: 'alert' }, 'The shop could not confirm your payment: ' + st.pay_note) : null,
        claim, after),
      S.receipt ? receiptCard(S.receipt) : null,
      h('div', { class: 'no-print' }, actions, paid ? rateCard() : null),
    ];
  }

  // ---- leaving -----------------------------------------------------------

  var leaving = false;
  async function leave(why) {
    if (leaving) return;
    leaving = true;
    stopScan();
    if (closeDialog) closeDialog(false);
    // an unpaid order with no code sent is given up, so its items go back on the shelf
    var unpaid = S.order && S.state && S.state.status === 'placed' && S.state.payment_status !== 'approved' && !S.state.pay_ref;
    if (unpaid) { try { await call(sb.rpc('axon_set_order_status', { p_order: S.order.id, p_status: 'cancelled' })); } catch (e) { /* the server tidies it up */ } }
    var erased = true;
    try {
      var out = await sb.rpc('axon_visit_leave');
      if (out.error) erased = false;
    } catch (e) { erased = false; }
    try { await sb.auth.signOut({ scope: 'local' }); } catch (e) { /* cleared below */ }
    tabStore.removeItem('axon.web.auth');
    tabStore.removeItem(SAVE);
    var shop = S.shop;
    S = fresh();
    S.shop = shop;
    S.view = 'bye';
    S.bye = { why: why, erased: erased };
    leaving = false;
    render();
    window.scrollTo(0, 0);
  }

  function byeView() {
    var b = S.bye;
    return [
      h('h1', { id: 'bye' }, b.why === 'ended' ? 'Your visit ended' : 'All done'),
      h('p', null, b.erased
        ? 'Your details have been erased from this phone and from AXON.'
        : 'Your details have been erased from this phone. AXON erases its copy within 12 hours.'),
      b.why === 'paid' || b.why === 'done' ? h('p', null, 'Your receipt is in your email. Check the spam folder too. You need it at the exit.') : null,
      S.shop ? button('Shop again', function () { go('enter'); }, 'primary') : button('Find a shop', function () { go('pick'); }, 'primary'),
    ];
  }

  // ---- the poster a shop owner prints ------------------------------------

  function posterAskView() {
    var code = '';
    var err = errorBox();
    var make = button('Make my poster', function () {
      err.hidden = true;
      busyWhile(make, async function () {
        try {
          var shop = await shopByCode(code);
          if (!shop) { err.textContent = 'No shop has that code.'; err.hidden = false; return; }
          S.shop = shop;
          history.replaceState(history.state, '', '?shop=' + encodeURIComponent(shop.code) + '&poster=1');
          go('poster');
        } catch (e) { problem(e, err); }
      });
    }, 'primary');
    return [
      button('Back', function () { go('pick'); }, 'link'),
      h('h1', null, 'Your shop poster'),
      field('Your shop code', { type: 'text', autocomplete: 'off', maxlength: 40 }, function (v) { code = v; }),
      err, make,
    ];
  }
  function posterView() {
    var link = location.origin + location.pathname + '?shop=' + encodeURIComponent(S.shop.code);
    return [
      h('div', { class: 'poster' },
        h('h1', null, S.shop.name),
        h('p', { class: 'big' }, 'Scan to shop. Nothing to install.'),
        qrEl(link, 'poster-qr'),
        h('p', null, 'Open your camera, scan, choose, pay, and get your receipt by email.'),
        h('p', { class: 'small break' }, link),
        h('p', { class: 'small' }, 'AXON · edge of operations')),
      h('div', { class: 'no-print' }, button('Print or save the poster', function () { window.print(); }, 'primary')),
    ];
  }

  // ---- drawing, idle time, back button -----------------------------------

  var VIEWS = { pick: pickView, enter: enterView, shop: shopView, checkout: checkoutView, order: orderView, bye: byeView, posterAsk: posterAskView, poster: posterView };
  function render() {
    var make = VIEWS[S.view];
    redrawItems = function () {};
    view.textContent = '';
    append(view, make ? make() : h('p', { class: 'muted' }, 'Opening the shop…'));
    drawBar();
  }

  var touched = Date.now();
  ['pointerdown', 'keydown', 'input', 'scroll'].forEach(function (type) {
    window.addEventListener(type, function () { touched = Date.now(); }, { passive: true, capture: true });
  });
  var asking = false;
  function tick() {
    var idle = Date.now() - touched;
    if (S.view === 'order' && S.countdown !== null) {
      if (document.hidden) return;
      var label = document.getElementById('countdown');
      if (label) label.textContent = 'This visit clears itself in ' + clock(Math.max(0, S.countdown));
      if (S.countdown <= 0) leave('done');
      else S.countdown -= 1;
      return;
    }
    if (S.view === 'enter' && idle > timing.idleForm && (S.form.name || S.form.phone || S.form.email)) {
      S.form = { name: '', phone: '', email: '' };
      render();
    }
    if (S.visit && (S.view === 'shop' || S.view === 'checkout') && idle > timing.idleShop && !asking) {
      // on a shared phone nobody else should find these details
      asking = true;
      ask('Still shopping?', 'For your privacy this visit ends soon.', 'Keep shopping', null, timing.idleWarn).then(function (answer) {
        asking = false;
        if (answer === null) leave('idle');
        else touched = Date.now();
      });
    }
  }
  setInterval(tick, 1000);

  window.addEventListener('popstate', function () {
    if (!S.visit) return;
    if (S.view === 'checkout') go('shop');
    else toast(S.view === 'order' ? 'Stay here until you have your receipt.' : 'Use "Leave the shop" to leave.');
    history.pushState({ axon: true }, '');
  });
  window.addEventListener('beforeunload', function (e) {
    if (S.view === 'order' && S.state && S.state.status !== 'cancelled' && S.state.payment_status !== 'approved') {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // ---- start -------------------------------------------------------------

  async function boot() {
    var params = new URLSearchParams(location.search);
    var code = (params.get('shop') || '').slice(0, 40);
    var saved = null;
    try { saved = JSON.parse(tabStore.getItem(SAVE) || 'null'); } catch (e) { saved = null; }

    if (params.get('poster') && code) {
      try { S.shop = await shopByCode(code); } catch (e) { toast(friendly(e)); }
      go(S.shop ? 'poster' : 'pick');
      return;
    }

    var session = null;
    try { session = (await sb.auth.getSession()).data.session; } catch (e) { session = null; }
    if (session && saved && saved.visit && saved.shop) {
      // the page was reloaded in the middle of a visit
      S.visit = saved.visit;
      S.shop = saved.shop;
      S.basket = saved.basket || {};
      S.rated = saved.rated || null;
      S.claim.name = S.visit.name;
      if (saved.order) {
        S.order = saved.order;
        S.store = saved.shop;
        history.pushState({ axon: true }, '');
        go('order');
        try { S.store = await call(sb.from('axon_stores').select('id, name, code, currency, phone, payment_info, logo_url, verified, location, rating_avg, rating_count').eq('id', S.shop.id).single()); } catch (e) { /* the order still shows */ }
        await poll();
        render();
        return;
      }
      if (!code || code.toLowerCase() === String(S.shop.code).toLowerCase()) { await openShop(); return; }
      S.basket = {};
    } else {
      tabStore.removeItem('axon.web.auth');
      tabStore.removeItem(SAVE);
    }

    if (!code) { go('pick'); return; }
    try {
      var shop = await shopByCode(code);
      if (!shop) { go('pick'); toast('No shop has the code ' + code + '.'); return; }
      S.shop = shop;
      if (S.visit) await openShop();
      else go('enter');
    } catch (e) {
      view.textContent = '';
      append(view, [h('p', { class: 'error' }, friendly(e)), button('Try again', function () { location.reload(); }, 'primary')]);
    }
  }
  boot();
})();
