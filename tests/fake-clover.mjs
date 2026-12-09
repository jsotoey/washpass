// A small stand-in for the Clover APIs WashPass calls, so the whole app can be
// tested end to end without touching a real merchant. In memory only.
// Run: node tests/fake-clover.mjs   (listens on :4010)
import http from 'node:http';

const MID = 'TESTMID';
let seq = 1000;
const id = (p = '') => `${p}${(seq++).toString(36).toUpperCase().padStart(6, 'X')}`;
const now = () => Date.now();

const db = {
  items: [
    { id: 'I1', name: 'Express Exterior', price: 1302, priceType: 'FIXED', categories: { elements: [{ name: 'Wash Packages' }] } },
    { id: 'I2', name: 'Full Service Wash', price: 2713, priceType: 'FIXED', categories: { elements: [{ name: 'Wash Packages' }] } },
    { id: 'I3', name: 'Ultimate Wash', price: 5425, priceType: 'FIXED', categories: { elements: [{ name: 'Wash Packages' }] } },
    { id: 'I4', name: 'Air Freshener', price: 326, priceType: 'FIXED', categories: { elements: [{ name: 'Add-ons' }] } },
  ],
  customers: [],
  orders: [],
  payments: [],
  devices: [{ id: 'DEV1', serial: 'C035UT54230506', model: 'Mini 3' }],
  plans: [{ id: 'PLAN1', object: 'plan', name: 'Ultimate Unlimited TEST', merchantId: MID, amount: 100, active: true, interval: 'MONTH' }],
  subs: [],
  ecom: {}, // customerId -> { email, card }
  charges: [],
  calls: [],
};

// Seed: a member, a regular with 10 paid washes, a failed-payment member
function seedCustomer(firstName, lastName, email) {
  const c = { id: id('C'), firstName, lastName, emailAddresses: { elements: email ? [{ emailAddress: email }] : [] } };
  db.customers.push(c);
  return c;
}
const m1 = seedCustomer('Dana', 'MEM123', 'dana@example.com');
db.ecom[m1.id] = { email: 'dana@example.com', card: { last4: '4242', brand: 'VISA' } };
db.subs.push({ id: id('S'), planId: 'PLAN1', customerUuid: m1.id, active: true, amount: 100, startDate: '2026-11-15T12:00:00.000+0000', createdTime: Date.parse('2026-10-15'), modifiedTime: Date.parse('2026-10-15') });
const r1 = seedCustomer('Lou', 'REG10', '');
for (let i = 0; i < 10; i++) addOrder({ title: 'REG10', note: `Wash ${i + 1}/10 · WashPass`, customerId: r1.id, total: 1388, paid: true, createdTime: now() - (i + 2) * 86400000 });
const f1 = seedCustomer('Pat', 'FAIL99', 'pat@example.com');
db.subs.push({ id: id('S'), planId: 'PLAN1', customerUuid: f1.id, active: false, note: 'Invoice failed', amount: 100, startDate: '2026-10-01T12:00:00.000+0000', createdTime: Date.parse('2026-09-01'), modifiedTime: Date.parse('2026-12-01') });
seedCustomer('', 'NOMAIL1', ''); // walk-in with no email

function addOrder({ title, note, customerId, total = 0, paid = false, createdTime = now() }) {
  const o = { id: id('O'), title, note, state: paid ? 'locked' : 'open', paymentState: paid ? 'PAID' : 'OPEN', total, createdTime, modifiedTime: createdTime,
    customers: customerId ? { elements: [{ id: customerId }] } : undefined, lineItems: [], discounts: [] };
  db.orders.push(o);
  return o;
}

function parseFilters(url) {
  return url.searchParams.getAll('filter').map((f) => {
    const m = f.match(/^([\w.]+)(>=|<=|=|>|<)(.*)$/);
    return m ? { k: m[1], op: m[2], v: m[3] } : null;
  }).filter(Boolean);
}
function pass(obj, { k, op, v }) {
  const val = k === 'customer.id' ? obj.customers?.elements?.[0]?.id : obj[k];
  const n = Number(v);
  if (op === '=') return String(val) === v;
  if (op === '>=') return Number(val) >= n;
  if (op === '<=') return Number(val) <= n;
  if (op === '>') return Number(val) > n;
  if (op === '<') return Number(val) < n;
  return true;
}
const recompute = (o) => {
  const sub = o.lineItems.reduce((t, li) => t + li.price, 0) + o.discounts.reduce((t, d) => t + (d.amount || 0), 0);
  o.total = Math.max(0, Math.round(sub * 1.06625));
};

function send(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let raw = '';
  for await (const ch of req) raw += ch;
  const body = raw ? JSON.parse(raw) : {};
  const p = url.pathname;
  db.calls.push(`${req.method} ${p}${url.search}`);
  const auth = req.headers.authorization || '';
  if (!p.startsWith('/_test') && !auth.startsWith('Bearer ')) return send(res, 401, { message: 'Unauthorized' });

  // ---- test controls ----
  if (p === '/_test/state') return send(res, 200, { orders: db.orders, subs: db.subs, customers: db.customers, ecom: db.ecom, charges: db.charges });
  if (p.startsWith('/_test/pay/')) {
    const o = db.orders.find((x) => x.id === p.split('/').pop());
    if (!o) return send(res, 404, {});
    o.state = 'locked'; o.paymentState = 'PAID';
    db.payments.push({ id: id('P'), orderId: o.id, amount: o.total, tipAmount: 300, result: 'SUCCESS', createdTime: now(), tender: { label: 'Credit Card' }, cardTransaction: { cardType: 'VISA', last4: '1111', entryType: 'EMV_CONTACTLESS' } });
    return send(res, 200, o);
  }
  if (p === '/_test/calls') return send(res, 200, db.calls);

  // ---- Platform v3 ----
  const base = `/v3/merchants/${MID}`;
  if (p.startsWith(base)) {
    const r = p.slice(base.length);
    if (r === '/items') return send(res, 200, { elements: db.items });
    if (r === '/devices') return send(res, 200, { elements: db.devices });
    if (r === '/customers' && req.method === 'GET') {
      const f = parseFilters(url);
      return send(res, 200, { elements: db.customers.filter((c) => f.every((x) => pass(c, x))) });
    }
    if (r === '/customers' && req.method === 'POST') {
      const c = { id: id('C'), firstName: body.firstName || '', lastName: body.lastName || '', emailAddresses: { elements: [] } };
      db.customers.push(c);
      return send(res, 200, c);
    }
    let m;
    if ((m = r.match(/^\/customers\/(\w+)$/))) {
      const c = db.customers.find((x) => x.id === m[1]);
      if (!c) return send(res, 404, { message: 'Not found' });
      if (req.method === 'POST') Object.assign(c, body);
      return send(res, 200, c);
    }
    if (r === '/orders' && req.method === 'GET') {
      const f = parseFilters(url);
      const list = db.orders.filter((o) => f.every((x) => pass(o, x))).sort((a, b) => b.createdTime - a.createdTime);
      return send(res, 200, { elements: list.map(({ lineItems, discounts, ...o }) => o) });
    }
    if (r === '/orders' && req.method === 'POST') {
      const o = addOrder({ title: body.title, note: body.note, customerId: body.customers?.[0]?.id });
      return send(res, 200, o);
    }
    if ((m = r.match(/^\/orders\/(\w+)$/))) {
      const o = db.orders.find((x) => x.id === m[1]);
      if (!o) return send(res, 404, { message: 'Not found' });
      if (req.method === 'DELETE') { db.orders = db.orders.filter((x) => x !== o); return send(res, 200, {}); }
      const exp = url.searchParams.get('expand') || '';
      const out = { ...o, lineItems: undefined, discounts: undefined };
      if (exp.includes('discounts')) out.discounts = { elements: o.discounts };
      return send(res, 200, out);
    }
    if ((m = r.match(/^\/orders\/(\w+)\/line_items$/))) {
      const o = db.orders.find((x) => x.id === m[1]);
      if (req.method === 'GET') return send(res, 200, { elements: o.lineItems });
      const it = db.items.find((x) => x.id === body.item?.id);
      const li = { id: id('L'), name: it.name, price: it.price };
      o.lineItems.push(li); recompute(o);
      return send(res, 200, li);
    }
    if ((m = r.match(/^\/orders\/(\w+)\/discounts$/))) {
      const o = db.orders.find((x) => x.id === m[1]);
      const d = { id: id('D'), name: body.name, amount: body.amount, percentage: body.percentage };
      o.discounts.push(d); recompute(o);
      return send(res, 200, d);
    }
    if ((m = r.match(/^\/orders\/(\w+)\/payments$/))) {
      // Like a token without Payments read when ?deny=1 is set on the server
      if (process.env.DENY_PAYMENTS) return send(res, 403, { message: 'Forbidden' });
      return send(res, 200, { elements: db.payments.filter((x) => x.orderId === m[1]) });
    }
    if (r === '/print_event') return send(res, 200, { id: id('PE'), state: 'CREATED' });
    if ((m = r.match(/^\/print_event\/(\w+)$/))) return send(res, 200, { id: m[1], state: 'DONE' });
    if ((m = r.match(/^\/employees\/(\w+)$/))) return send(res, 403, { message: 'Forbidden' });
    return send(res, 404, { message: `fake: no route ${req.method} ${r}` });
  }

  // ---- Recurring ----
  if (p.startsWith('/recurring/v1')) {
    const r = p.slice('/recurring/v1'.length);
    let m;
    if (r === '/plans') return send(res, 200, db.plans);
    if ((m = r.match(/^\/plans\/(\w+)\/subscriptions$/))) {
      if (!db.plans.find((x) => x.id === m[1])) return send(res, 404, { message: `Plan : ${m[1]} not found.` });
      if (req.method === 'GET') return send(res, 200, db.subs.filter((s) => s.planId === m[1]));
      if (body.collectionMethod !== 'CHARGE_AUTOMATICALLY') return send(res, 400, { message: 'collectionMethod cannot be null' });
      const s = { id: id('S'), planId: m[1], customerUuid: body.customerId, active: true, amount: body.amount, startDate: body.startDate, createdTime: now(), modifiedTime: now() };
      db.subs.push(s);
      return send(res, 200, s);
    }
    if ((m = r.match(/^\/subscriptions\/(\w+)$/))) {
      const s = db.subs.find((x) => x.id === m[1]);
      if (!s) return send(res, 404, {});
      if (req.method === 'PUT') { Object.assign(s, body, { modifiedTime: now() }); }
      return send(res, 200, s);
    }
    return send(res, 404, { message: `fake: no recurring route ${r}` });
  }

  // ---- Ecommerce ----
  if (p === '/v1/customers' && req.method === 'POST') {
    if (body.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.email)) return send(res, 400, { error: { code: 'email_invalid', message: 'Please provide a valid email.' } });
    const c = { id: id('C'), firstName: body.firstName, lastName: body.lastName, emailAddresses: { elements: body.email ? [{ emailAddress: body.email }] : [] } };
    db.customers.push(c);
    db.ecom[c.id] = { email: body.email || '', card: { last4: '0005', brand: 'AMEX' } };
    return send(res, 200, { id: c.id, email: body.email, sources: { data: [{ last4: '0005', brand: 'AMEX' }] } });
  }
  let em;
  if ((em = p.match(/^\/v1\/customers\/(\w+)$/))) {
    const e = (db.ecom[em[1]] ||= { email: '', card: null });
    if (req.method === 'PUT') {
      // Like the real API: a card change needs a valid email
      const mail = body.email || e.email;
      if (!mail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return send(res, 400, { message: '400 Bad Request', error: { type: 'invalid_request_error', code: 'email_invalid', message: 'Please provide a valid email.' } });
      e.email = mail; e.card = { last4: '9999', brand: 'MC' };
    }
    return send(res, 200, { id: em[1], email: e.email, sources: { data: e.card ? [e.card] : [] } });
  }
  if (p === '/v1/charges') {
    if (!db.ecom[body.source]?.card) return send(res, 402, { error: { message: 'No card on file' } });
    const ch = { id: id('CH'), amount: body.amount, source: body.source, status: 'succeeded' };
    db.charges.push(ch);
    return send(res, 200, ch);
  }
  return send(res, 404, { message: `fake: unknown ${p}` });
});

server.listen(Number(process.env.PORT || 4010), () => console.log('fake clover on', process.env.PORT || 4010));
