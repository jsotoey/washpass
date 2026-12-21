import { sget, sset, sdel, sdelPrefix } from './store';
import { cleanPerms } from './perms';
import { ck, cloverEnv, configuredEnv, forceEnv } from './env';
// Clover access for WashPass. Every card stays inside Clover: this app only
// ever sees card tokens and customer ids, never card numbers.

const PROD = {
  api: 'https://api.clover.com',
  ecom: 'https://scl.clover.com',
};
const SANDBOX = {
  api: 'https://apisandbox.dev.clover.com',
  ecom: 'https://scl-sandbox.dev.clover.com',
};

export const TAG = 'WashPass';
// Car care notes ride on the ticket note after this marker, so the crew sees
// them on the station slip; noteTag ignores everything after it.
export const CARE_SEP = ' · Car: ';
const NOTE = {
  MEMBER: 'Member wash',
  MEMBERPAID: 'Member extra wash',
  PAIDWASH: 'Wash',
  FREEWASH: 'FREE loyalty wash',
};
// Short notes so they fit on one receipt line, e.g. "Wash 3/10 · WashPass".
// Also reads the older WASHPASS|TAG|PLATE and "WashPass · ..." notes.
export function noteTag(note) {
  const n = String(note || '').split(CARE_SEP)[0];
  if (/^WASHPASS\|/i.test(n)) return n.split('|')[1];
  if (!n.includes(TAG)) return null;
  if (n.includes('Member extra wash')) return 'MEMBERPAID';
  if (n.includes('Member wash')) return 'MEMBER';
  if (n.includes('FREE 11th') || n.includes('FREE loyalty')) return 'FREEWASH';
  if (/Paid wash|Wash \d+\/\d+/.test(n)) return 'PAIDWASH';
  return null;
}
const DAY = 24 * 60 * 60 * 1000;
const TZ = 'America/New_York';

// ---------- Settings, kept inside Clover ----------
// Stored as JSON in the note of one hidden Clover customer whose last name is
// WASHPASS-SETTINGS (no plate can look like that), so the owner can change
// them from the app without touching Vercel. Env vars are the fallback.
const SETTINGS_KEY = 'WASHPASS-SETTINGS';
export const DEFAULT_SETTINGS = () => ({
  memberWashesPerDay: Number(process.env.MEMBER_WASHES_PER_DAY ?? 1),
  planLimits: (() => { try { return JSON.parse(process.env.PLAN_DAILY_LIMITS || '{}'); } catch { return {}; } })(),
  dayStartHour: Number(process.env.DAY_START_HOUR ?? 4),
  lockMinutes: 5,
  loyaltyWashes: 10,
  autoCloseZero: false, // close $0 member / free-wash tickets at the greeter
  // Screen and counter choices (every wash sets its own)
  showWeather: 'owner',   // 'owner' | 'all' | 'off'
  autoNext: 4,            // seconds after printing before the greeter goes back to Scan (0 = stay)
  upsellOnSlip: true,     // print "Ask about <plan>" on slips for regulars who'd save with a membership
  cancelBy: 'owner',      // who can cancel a membership: 'owner' (owner PIN) | 'staff'
  // Cash monthly pass (cab drivers, prepaid cards): no card on file, paid at the counter
  // Where a new member signs up: 'counter' = the greeter prints a slip marked
  // with the plan and the cashier dips their card; 'phone' = the greeter shows
  // a QR and the customer enters their card on their own phone
  joinAt: 'counter',
  cashPassEnabled: true,
  cashPassLength: '30days', // '30days' from purchase | 'month' (to the end of the calendar month)
  cashPassPrice: null,      // cents; null = same as the plan's monthly price
  // Business hours by weekday (0 = Sunday), 24h "H:MM". Drive the How busy chart.
  hours: { 0: ['8:00', '18:00'], 1: ['9:00', '17:45'], 2: ['9:00', '17:45'], 3: ['9:00', '17:45'], 4: ['9:00', '17:45'], 5: ['8:00', '17:45'], 6: ['8:00', '17:45'] },
});
export function parseHM(v, fallback) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim());
  if (!m) return fallback;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h > 24 || mi > 59) return fallback;
  return h + mi / 60;
}
let settingsNow = null; // { at, value, customerId }
export function settings() { return settingsNow?.value || DEFAULT_SETTINGS(); }
export async function loadSettings(force = false) {
  if (!force && settingsNow && Date.now() - settingsNow.at < 30 * 1000) return settingsNow.value;
  try {
    const d = await platform(`/customers?filter=${encodeURIComponent(`lastName=${SETTINGS_KEY}`)}&expand=metadata&limit=1`);
    const c = list(d)[0];
    let saved = {};
    try { saved = c?.metadata?.note ? JSON.parse(c.metadata.note) : {}; } catch {}
    settingsNow = { at: Date.now(), value: { ...DEFAULT_SETTINGS(), ...saved }, customerId: c?.id || null };
  } catch (e) {
    console.error('settings', e.message);
    if (!settingsNow) settingsNow = { at: Date.now(), value: DEFAULT_SETTINGS(), customerId: null };
  }
  return settingsNow.value;
}
export async function saveSettings(input) {
  await loadSettings(true);
  const clean = {
    memberWashesPerDay: Math.max(0, Math.min(10, parseInt(input.memberWashesPerDay, 10) || 0)),
    planLimits: Object.fromEntries(Object.entries(input.planLimits || {})
      .filter(([, v]) => v !== '' && v !== null && v !== undefined)
      .map(([k, v]) => [k, Math.max(0, Math.min(10, parseInt(v, 10) || 0))])),
    dayStartHour: Math.max(0, Math.min(11, parseInt(input.dayStartHour, 10) || 0)),
    lockMinutes: Math.max(0, Math.min(60, parseInt(input.lockMinutes, 10) || 0)),
    loyaltyWashes: Math.max(2, Math.min(30, parseInt(input.loyaltyWashes, 10) || 10)),
    autoCloseZero: !!input.autoCloseZero,
    showWeather: ['owner', 'all', 'off'].includes(input.showWeather) ? input.showWeather : 'owner',
    autoNext: Math.max(0, Math.min(15, parseInt(input.autoNext, 10) || 0)),
    upsellOnSlip: input.upsellOnSlip !== false && input.upsellOnSlip !== 'false',
    cancelBy: input.cancelBy === 'staff' ? 'staff' : 'owner',
    perms: cleanPerms(input.perms || {}),
    joinAt: input.joinAt === 'phone' ? 'phone' : 'counter',
    cashPassEnabled: input.cashPassEnabled !== false && input.cashPassEnabled !== 'false',
    cashPassLength: input.cashPassLength === 'month' ? 'month' : '30days',
    cashPassPrice: input.cashPassPrice === null || input.cashPassPrice === '' || input.cashPassPrice === undefined ? null : Math.max(0, Math.round(Number(input.cashPassPrice)) || 0), // cents
    hours: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => {
      const def = DEFAULT_SETTINGS().hours[d];
      const [o, c] = Array.isArray(input.hours?.[d]) ? input.hours[d] : def;
      const oh = parseHM(o, null), ch = parseHM(c, null);
      return [d, oh !== null && ch !== null && ch > oh ? [String(o).trim(), String(c).trim()] : def];
    })),
  };
  const note = JSON.stringify(clean);
  let id = settingsNow?.customerId;
  if (!id) id = (await platform('/customers', { method: 'POST', body: { firstName: 'WashPass', lastName: SETTINGS_KEY } })).id;
  await platform(`/customers/${id}`, { method: 'POST', body: { metadata: { note } } });
  // Read it back so we know Clover really kept it
  const back = await loadSettings(true);
  if (JSON.stringify({ ...DEFAULT_SETTINGS(), ...clean }) !== JSON.stringify(back)) {
    throw new CloverError('Save settings', 500, 'Clover did not keep the settings. Tell Claude: customer metadata note was not saved.');
  }
  return back;
}

// An order counts as paid when Clover says so, or once it's locked after payment
export function isPaid(o) {
  const ps = String(o?.paymentState || '').toUpperCase();
  return ps === 'PAID' || ps === 'REFUNDED' || ps === 'PARTIALLY_REFUNDED' || String(o?.state || '').toLowerCase() === 'locked';
}

// Start of today's business day in New York, as a timestamp. The day turns
// over at DAY_START_HOUR (default 4 = 4 AM), so a late-night wash still
// counts for that night, and members get a fresh wash once the new day starts.
export function businessDayStart(now = Date.now()) {
  const hour = Number(settings().dayStartHour ?? 4);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  // NY wall-clock -> offset from UTC right now
  const wall = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  const offset = wall - Math.floor(now / 1000) * 1000;
  let start = Date.UTC(+parts.year, +parts.month - 1, +parts.day, hour) - offset;
  if (start > now) start -= DAY;
  return start;
}
// A past or chosen business day: 'YYYY-MM-DD' (New York) -> [start, end).
// Empty or today -> today so far. Business days start at dayStartHour (4 AM),
// so a 2 AM ticket counts toward the day before.
export function dayRange(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
  if (!m) return { start: businessDayStart(), end: null };
  const start = businessDayStart(Date.UTC(+m[1], +m[2] - 1, +m[3], 17)); // ~noon in NY that day
  return { start, end: start + DAY };
}
function rangeFilter({ start, end }) {
  const f = (q) => `filter=${encodeURIComponent(q)}`;
  return end ? `${f(`createdTime>=${start}`)}&${f(`createdTime<${end}`)}` : f(`createdTime>=${start}`);
}
// Member washes allowed per business day. Default 1 for every plan.
// Per plan: PLAN_DAILY_LIMITS='{"Ultimate Unlimited":1,"Fleet Plan":0}' (0 = no daily limit).
export function dailyLimitFor(planName) {
  const st = settings();
  if (planName && st.planLimits && st.planLimits[planName] !== undefined) return Number(st.planLimits[planName]);
  return Number(st.memberWashesPerDay ?? 1);
}

// Today's WashPass tickets for one plate, found by the ticket title, so a
// ticket counts even before Clover links it to the customer.
async function todaysTicketsFor(plate) {
  const d = await platform(`/orders?filter=${encodeURIComponent(`createdTime>=${businessDayStart()}`)}&orderBy=${encodeURIComponent('createdTime DESC')}&limit=500`);
  return list(d).filter((o) => o.title === plate && noteTag(o.note));
}

export function cfg() {
  const env = cloverEnv();
  return {
    env,
    hosts: {
      ...(env === 'sandbox' ? SANDBOX : PROD),
      // Overrides for local testing only
      ...(process.env.CLOVER_API_HOST ? { api: process.env.CLOVER_API_HOST } : {}),
      ...(process.env.CLOVER_ECOM_HOST ? { ecom: process.env.CLOVER_ECOM_HOST } : {}),
    },
    mid: ck('CLOVER_MERCHANT_ID'),
    token: ck('CLOVER_API_TOKEN'),
    priv: ck('CLOVER_PRIVATE_KEY'),
    printDevice: ck('CLOVER_PRINT_DEVICE_ID'),
    category: process.env.WASH_CATEGORY || 'Wash Packages',
  };
}

export const isLive = () => Boolean(cfg().mid && cfg().token);

export function normPlate(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export class CloverError extends Error {
  constructor(where, status, body) {
    super(`${where} failed (${status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`);
    this.status = status;
    this.body = body;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(url, opts, headers, where, attempt = 0) {
  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), Accept: 'application/json', ...headers },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    cache: 'no-store',
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = text; }
  // Clover allows only a few calls per second per merchant: wait and retry
  if (res.status === 429 && attempt < 4) {
    await sleep(600 * (attempt + 1) + Math.random() * 300);
    return call(url, opts, headers, where, attempt + 1);
  }
  if (!res.ok) throw new CloverError(where, res.status, data);
  return data;
}

// Packages and plans change rarely: keep them for 5 minutes
const cache = new Map();
async function cached(key, ms, fn) {
  let hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value;
  // A fresh copy another server instance saved saves a Clover call
  const shared = await sget(`c:${key}`);
  if (shared && (!hit || shared.at > hit.at)) {
    hit = shared;
    cache.set(key, shared);
    if (Date.now() - shared.at < ms) return shared.value;
  }
  try {
    const value = await fn();
    cache.set(key, { at: Date.now(), value });
    sset(`c:${key}`, value).catch(() => {});
    return value;
  } catch (e) {
    // Plans and packages rarely change: when Clover hiccups, use the last
    // good copy (up to a day old) rather than failing the lookup
    if (hit && Date.now() - hit.at < DAY) return hit.value;
    throw e;
  }
}

// Platform REST API: /v3/merchants/{mId}/...
export function platform(path, opts = {}) {
  const c = cfg();
  return call(`${c.hosts.api}/v3/merchants/${c.mid}${path}`, opts,
    { Authorization: `Bearer ${c.token}` }, `Clover ${opts.method || 'GET'} ${path}`);
}

// Recurring payments API: plans and subscriptions
// Clover's recurring API is part of Ecommerce: it takes the ecommerce
// private key. Fall back to the REST token if the key is refused.
export async function recurring(path, opts = {}) {
  const c = cfg();
  const where = `Recurring ${opts.method || 'GET'} ${path}`;
  const url = `${c.hosts.api}/recurring/v1${path}`;
  // Only the REST token can see this merchant's plans (checked Dec 8: the
  // ecommerce key answers "plan not found"). Clover now and then refuses a
  // good token with 401, so retry a few times before giving up.
  const key = c.token || c.priv;
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      return await call(url, opts, { Authorization: `Bearer ${key}`, 'X-Clover-Merchant-Id': c.mid }, where);
    } catch (e) {
      last = e;
      console.error(`${where} try ${i + 1}: ${e.status}`);
      // Clover sometimes reports its rate limit as a 400 with "Too Many
      // Requests" in the body (seen Dec 9 on T01AA), so treat that as a 429.
      const busy = e.status === 429 || /too many requests/i.test(e.message || '');
      const retry = e.status === 401 || busy || e.status >= 500;
      // Never retry a POST that may have gone through, except a plain refusal
      if (!retry || ((opts.method || 'GET') !== 'GET' && e.status >= 500)) throw e;
      await sleep((busy ? 1000 : 400) * (i + 1));
    }
  }
  throw last;
}

// Ecommerce API: saved cards and charges (private key)
export function ecom(path, opts = {}) {
  const c = cfg();
  return call(`${c.hosts.ecom}${path}`, opts,
    { Authorization: `Bearer ${c.priv}` }, `Ecommerce ${opts.method || 'GET'} ${path}`);
}

const list = (d) => (Array.isArray(d) ? d : d?.elements || d?.data || d?.plans || d?.subscriptions || d?.items || []);

// ---------- Wash packages (Clover inventory) ----------

const DEFAULT_PACKAGES = [
  { id: null, name: 'Basic', price: 1500 },
  { id: null, name: 'Deluxe', price: 2200 },
  { id: null, name: 'Super', price: 3000 },
];

export async function getPackages() {
  const v = await cached('packages', 5 * 60 * 1000, loadPackages);
  // Never keep the built-in sample list: retry Clover on the next call
  if (v === DEFAULT_PACKAGES) { cache.delete('packages'); sdel('c:packages').catch(() => {}); }
  return v;
}

async function loadPackages() {
  const c = cfg();
  try {
    const d = await platform('/items?expand=categories&limit=500');
    const want = c.category.toLowerCase();
    // Skip hidden and variable-price items (like "Custom Car Wash Item")
    const items = list(d).filter((it) =>
      list(it.categories).some((cat) => (cat.name || '').toLowerCase() === want)
      && !it.hidden && it.priceType !== 'VARIABLE' && (it.price || 0) > 0);
    if (items.length) {
      return items.map((it) => ({ id: it.id, name: it.name, price: it.price || 0 }))
        .sort((a, b) => a.price - b.price);
    }
  } catch (e) {
    console.error(e.message);
  }
  return DEFAULT_PACKAGES;
}

// ---------- WashPass tender: closes $0 member / free-wash tickets ----------
// A custom tender named "WashPass" (Clover > Settings > Payments > Tenders).
// $0 tickets are marked paid with it, so the customer skips the counter and
// the cash report stays clean.
// IMPORTANT: a custom tender is "paid some other way", so if it is enabled in
// Clover the cashier can close a ticket with a real balance (the $3 large
// vehicle upcharge) without collecting anything. Keep the WashPass tender
// DISABLED in Clover > Setup > Tenders. For $0 tickets the API falls back to
// a $0 Cash payment, which Clover accepts and which shows up as $0 in reports.
function getWashPassTender() {
  return cached('tender', 10 * 60 * 1000, async () => {
    const d = await platform('/tenders');
    const all = list(d);
    const t = all.find((x) => /washpass/i.test(x.label || '') && x.enabled !== false)
      || all.find((x) => x.labelKey === 'com.clover.tender.cash' || /^cash$/i.test(x.label || ''));
    return t ? { id: t.id, label: t.label } : null;
  });
}
async function closeZeroTicket(orderId) {
  const tender = await getWashPassTender().catch(() => null);
  if (!tender) return { closed: false, why: 'No WashPass or Cash tender in Clover' };
  try {
    await platform(`/orders/${orderId}`, { method: 'POST', body: { total: 0 } }).catch(() => {});
    await platform(`/orders/${orderId}/payments`, {
      method: 'POST', body: { tender: { id: tender.id }, amount: 0, result: 'SUCCESS' },
    });
    return { closed: true };
  } catch (e) {
    console.error('close $0 ticket', e.message);
    return { closed: false, why: e.message };
  }
}

// ---------- Floor mats (a la carte, per mat) ----------
// Uses the price of a Clover item named like "Floor mats" if there is one,
// otherwise $1.00 a mat.
export function getMatItem() {
  return cached('matItem', 5 * 60 * 1000, async () => {
    try {
      const d = await platform('/items?limit=500');
      // Only an item named just "Mat", "Mats" or "Floor mat(s)": not services
      // like a mat shampoo
      const it = list(d).find((x) => /^\s*(floor\s+)?mats?\s*$/i.test(x.name || '') && (x.price || 0) > 0 && x.priceType !== 'VARIABLE');
      return it ? { id: it.id, price: it.price } : { id: null, price: 100 };
    } catch { return { id: null, price: 100 }; }
  });
}
export async function getMatPrice() { return (await getMatItem()).price; }

// ---------- Reporting helpers: $0 wash items, order types, sales tax ----------
// Member and loyalty washes ring up as their own $0 items ("Member Wash",
// "Loyalty Free Wash") with the package in the line note, so Clover's item
// reports count them without inflating sales or discounts.
const WASH_ZERO_ITEMS = { MEMBER: 'Member Wash', FREEWASH: 'Loyalty Free Wash' };
export async function zeroWashItem(tag) {
  const name = WASH_ZERO_ITEMS[tag];
  if (!name) return null;
  return cached(`zeroItem:${tag}`, 60 * 60 * 1000, async () => {
    const items = list(await platform('/items?limit=500'));
    let it = items.find((x) => (x.name || '').trim().toLowerCase() === name.toLowerCase());
    if (!it) it = await platform('/items', { method: 'POST', body: { name, price: 0, priceType: 'FIXED', defaultTaxRates: false } });
    // Same vehicle sizes as the paid washes, so an SUV upcharge still rings up
    const sizeGroup = (await getSizes().catch(() => []))[0]?.groupId;
    if (sizeGroup) await platform('/item_modifier_groups', { method: 'POST', body: { elements: [{ modifierGroup: { id: sizeGroup }, item: { id: it.id } }] } }).catch(() => {});
    const cat = list(await platform('/categories?limit=200').catch(() => ({}))).find((c) => (c.name || '').toLowerCase() === cfg().category.toLowerCase());
    if (cat) await platform('/category_items', { method: 'POST', body: { elements: [{ category: { id: cat.id }, item: { id: it.id } }] } }).catch(() => {});
    return { id: it.id, name };
  });
}

// Order types let the dashboard split reports: walk-in washes, member washes,
// free loyalty washes, membership sign-ups
const ORDER_TYPES = { PAIDWASH: 'Wash', MEMBERPAID: 'Wash', MEMBER: 'Member wash', FREEWASH: 'Loyalty free wash', SIGNUP: 'Membership sign-up' };
export async function orderTypeFor(tag) {
  const label = ORDER_TYPES[tag];
  if (!label) return null;
  return cached(`orderType:${label}`, 60 * 60 * 1000, async () => {
    const all = list(await platform('/order_types?limit=100'));
    let t = all.find((x) => (x.label || '').toLowerCase() === label.toLowerCase());
    if (!t) t = await platform('/order_types', { method: 'POST', body: { label, taxable: true, isDefault: false, filterCategories: false, isHidden: false } });
    return t?.id || null;
  }).catch(() => null);
}

// Sales tax the way Clover rings it: each item's own tax rates, or the
// merchant's default rates when the item uses defaults. Clover stores rates
// with 10,000,000 = 100% (6.625% = 662500).
function taxInfo() {
  return cached('taxInfo', 5 * 60 * 1000, async () => {
    const [rates, items] = await Promise.all([
      platform('/tax_rates?limit=100').then(list).catch(() => []),
      platform('/items?expand=taxRates&limit=500').then(list).catch(() => []),
    ]);
    const def = rates.filter((r) => r.isDefault).reduce((t, r) => t + (r.rate || 0), 0);
    const byItem = {};
    for (const it of items) {
      const own = list(it.taxRates).reduce((t, r) => t + (r.rate || 0), 0);
      byItem[it.id] = it.defaultTaxRates === false ? own : (list(it.taxRates).length ? own : def);
    }
    return { def, byItem, rates: rates.map((r) => ({ name: r.name, rate: r.rate, isDefault: r.isDefault })) };
  });
}
// lines: [{ itemId|null, amount (cents, after its modifiers) }]
export async function taxFor(lines) {
  const t = await taxInfo();
  return Math.round(lines.reduce((sum, l) => sum + (l.amount || 0) * ((l.itemId ? (t.byItem[l.itemId] ?? t.def) : t.def) / 1e7), 0));
}
export async function taxRatesInfo() { return (await taxInfo()).rates; }

// Set the merchant's default sales tax (percent, e.g. 6.625). Creates or
// updates one default rate named "Sales Tax"; other default rates are turned
// off so tax isn't counted twice.
export async function setSalesTax(percent) {
  const rate = Math.round(Number(percent) * 100000);
  if (!(rate >= 0 && rate <= 2500000)) throw new Error('Tax must be between 0% and 25%');
  const rates = await platform('/tax_rates?limit=100').then(list);
  let mine = rates.find((r) => r.name === 'Sales Tax');
  for (const r of rates) if (r.isDefault && r.id !== mine?.id) await platform(`/tax_rates/${r.id}`, { method: 'POST', body: JSON.stringify({ isDefault: false }) }).catch(() => {});
  if (mine) mine = await platform(`/tax_rates/${mine.id}`, { method: 'POST', body: JSON.stringify({ rate, isDefault: true }) });
  else mine = await platform('/tax_rates', { method: 'POST', body: JSON.stringify({ name: 'Sales Tax', rate, isDefault: true }) });
  cache.delete('taxInfo'); await sdel('c:taxInfo').catch(() => {});
  return { id: mine.id, name: mine.name, percent: rate / 100000 };
}

// ---------- Vehicle size (Clover modifier group "Vehicle Type") ----------
// Car $0, SUV +$1.50, Large +$3.00 on the demo account. The greeter picks one
// and it goes on the wash line as a modifier, so the counter sees it.
export function getSizes() {
  return cached('sizes', 5 * 60 * 1000, loadSizes);
}

async function loadSizes() {
  try {
    const d = await platform('/modifier_groups?expand=modifiers&limit=100');
    // "Vehicle Type" (Car/SUV/Large), not "Vehicle Color"
    const gs = list(d);
    // Pick the group by what's in it (an SUV option), not by its name: the
    // demo account also has a bar "Size" group and a "Vehicle Color" group
    const hasSuv = (x) => list(x.modifiers).some((m) => /\bsuv\b/i.test(m.name || ''));
    const g = gs.find((x) => /vehicle\s*type/i.test(x.name || '') && hasSuv(x)) || gs.find(hasSuv);
    if (!g) return [];
    return list(g.modifiers).map((m) => ({ id: m.id, name: m.name, price: m.price || 0, groupId: g.id }))
      .sort((a, b) => a.price - b.price);
  } catch (e) {
    console.error('sizes', e.message);
    return [];
  }
}

// ---------- Membership plans (Clover recurring plans) ----------

// Plan amounts should come back in cents; if one looks like dollars
// (a decimal, or under $1.00 as a whole number), convert it.
function toCents(a) {
  const n = Number(a) || 0;
  return !Number.isInteger(n) || n < 100 ? Math.round(n * 100) : n;
}

export function getPlans() {
  return cached('plans', 5 * 60 * 1000, loadPlans);
}

async function loadPlans() {
  const d = await recurring('/plans');
  return list(d)
    .filter((p) => p.active !== false)
    .map((p) => ({ id: p.id, name: p.name, amount: toCents(p.amount), interval: p.interval || 'MONTH' }));
}

// Plans offered to customers. A plan with TEST in its name stays in Clover
// (existing test members keep working) but is never offered or listed.
export const isTestPlan = (p) => /\btest\b/i.test(p?.name || '');
export const offered = (plans) => (plans || []).filter((p) => !isTestPlan(p));

// A plan covers the package whose key words all appear in the plan name,
// ignoring "wash": "Ultimate Unlimited" covers "Ultimate Wash",
// "Full Service Unlimited" covers "Full Service Wash". Otherwise the package
// with the most matching words; no match at all: the cheapest package.
const words = (s) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && w !== 'wash');
export function coveredPackage(plan, packages) {
  if (!plan || !packages.length) return null;
  const planWords = new Set(words(plan.name));
  let best = null;
  let bestScore = 0;
  for (const p of packages) {
    const w = words(p.name);
    const hit = w.filter((x) => planWords.has(x)).length;
    const score = w.length && hit === w.length ? 100 + w.length : hit;
    if (score > bestScore) { best = p; bestScore = score; }
  }
  return best || packages[0];
}

// ---------- Customers by plate ----------
// The plate lives in the Clover customer's last name, so Sandra sees it on
// every order and receipt (for example "Dana K42LMP").

export async function findCustomerByPlate(plate) {
  const q = `/customers?filter=${encodeURIComponent(`lastName=${plate}`)}&limit=5`;
  // Fall back to fewer details if Clover refuses an expand, so a lookup never
  // fails over the extras (phone, care note)
  const d = await platform(`${q}&expand=emailAddresses,phoneNumbers,metadata`)
    .catch(() => platform(`${q}&expand=emailAddresses`));
  return list(d)[0] || null;
}

export async function ensureCustomer(plate) {
  const found = await findCustomerByPlate(plate);
  if (found) return found;
  return platform('/customers', { method: 'POST', body: { firstName: 'Guest', lastName: plate } });
}

async function customerOrders(customerId) {
  // Recent orders for this customer, newest first
  const q = `/orders?filter=${encodeURIComponent(`customer.id=${customerId}`)}&orderBy=${encodeURIComponent('createdTime DESC')}&limit=100`;
  const d = await platform(`${q}&expand=lineItems`).catch(() => platform(q));
  return list(d);
}

// Subscriptions per plan, kept 30 seconds. If Clover fails to answer, use the
// last good answer (up to a day old) instead of calling a member a non-member.
const subsCache = new Map();
async function planSubs(planId) {
  // Always ask Clover first, so a sign-up shows as a member right away; keep
  // the last good answer only as a backup for when Clover refuses (seen as
  // stray 401s), and only for up to a day.
  let hit = subsCache.get(planId);
  // Reuse an answer from the last 45 seconds: the ticket list and detail
  // sheet can ask several times in a row, which trips Clover's rate limit.
  if (hit && Date.now() - hit.at < 45000) return hit.subs;
  // One request per plan at a time: a second caller waits for the first
  if (subsFlight.has(planId)) return subsFlight.get(planId);
  const p = (async () => {
    // Shared store: another server instance may have just asked Clover
    const shared = await sget(`subs:${planId}`);
    if (shared && (!hit || shared.at > hit.at)) {
      hit = { at: shared.at, subs: shared.value };
      subsCache.set(planId, hit);
      if (Date.now() - shared.at < 45000) return shared.value;
    }
    try {
      const subs = list(await recurring(`/plans/${planId}/subscriptions`));
      subsCache.set(planId, { at: Date.now(), subs });
      sset(`subs:${planId}`, subs).catch(() => {});
      return subs;
    } catch (e) {
      if (hit && Date.now() - hit.at < DAY) return hit.subs;
      throw e;
    } finally { subsFlight.delete(planId); }
  })();
  subsFlight.set(planId, p);
  return p;
}
const subsFlight = new Map();

// Returns { sub, plan } for an active membership, null for none.
// Throws when Clover can't be reached, so the greeter says "couldn't check"
// rather than "not a member".
async function subscriptionFor(customerId, plans) {
  let fallback = null;
  // One plan that can't be read (just deleted, a hiccup) must not hide a
  // member on another plan: read each on its own and only fail if nothing
  // could be checked at all.
  const errs = [];
  const all = await Promise.all(plans.map((pl) => planSubs(pl.id).catch((e) => { errs.push(e); console.error('planSubs', pl.name, e.message); return null; })));
  if (plans.length && errs.length === plans.length) throw errs[0];
  for (const [i, plan] of plans.entries()) {
    const subs = all[i];
    if (!subs) continue;
    const mine = subs.filter((x) => (x.customerUuid || x.customerId || x.customer?.id) === customerId && !x.deletedTime);
    for (const s of mine) {
      if (s.active !== false) return { sub: s, plan, active: true };
      if (!fallback || Number(s.modifiedTime || 0) > Number(fallback.sub.modifiedTime || 0)) fallback = { sub: s, plan, active: false };
    }
  }
  return fallback; // newest inactive one, or null
}

// Next monthly charge: the start date, moved forward a month at a time until
// it's today or later (Clover doesn't send a next-billing date)
function nextChargeFrom(startIso) {
  if (!startIso) return null;
  const [y0, m0, d0] = startIso.split('-').map(Number);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
  for (let i = 0; i < 600; i++) {
    const y = y0 + Math.floor((m0 - 1 + i) / 12), m = ((m0 - 1 + i) % 12) + 1;
    const d = Math.min(d0, new Date(Date.UTC(y, m, 0)).getUTCDate());
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (iso >= today) return iso;
  }
  return null;
}

export const CANCEL_NOTE = 'Cancelled by staff';

// ---------- The lookup the greeter runs ----------

// The greeter looks a plate up right before starting its ticket. Reuse that
// answer for 45 seconds so starting the ticket doesn't redo every Clover call.
const lookupCache = new Map();
export async function lookup(plate) {
  const v = await lookupFresh(plate);
  lookupCache.set(plate, { at: Date.now(), v });
  return v;
}
async function lookupRecent(plate) {
  const hit = lookupCache.get(plate);
  lookupCache.delete(plate); // use once: the next ticket for this plate checks fresh
  if (hit && Date.now() - hit.at < 45000) return hit.v;
  return lookupFresh(plate);
}

async function lookupFresh(plate) {
  // Everything that only needs the plate starts at once (was one after another)
  const todayP = todaysTicketsFor(plate).catch(() => []);
  // If Clover refuses the plans list, say "couldn't check" rather than
  // showing a member as not a member
  let plansError = null;
  const [, customer, plans, packages, sizes, matItem] = await Promise.all([
    loadSettings(), findCustomerByPlate(plate), getPlans().catch((e) => { plansError = e; console.error('plans', e.message); return []; }), getPackages(), getSizes(), getMatItem(),
  ]);
  // Warm the membership lists while the orders load
  plans.forEach((pl) => planSubs(pl.id).catch(() => {}));
  const matPrice = matItem.price;
  const base = { plate, demoMode: demoOn(), packages, sizes, matPrice, matItemId: matItem.id, plans: offered(plans).map((p) => ({ ...p, covers: coveredPackage(p, packages)?.name || null })), customer: null, membership: null, punches: 0 };
  if (!customer) return { ...base, status: 'new', loyaltyWashes: settings().loyaltyWashes || 10 };

  const name = [customer.firstName, customer.lastName === plate ? '' : customer.lastName]
    .filter((x) => x && x !== 'Guest').join(' ');
  // Washes for this plate: orders linked to the customer, plus orders whose
  // ticket title is the plate. The second matters because the counter can
  // attach a different customer at payment (seen Dec 8: TFHD34 paid under
  // another "Jonathan Soto"), which would otherwise lose the punch.
  const [byCustomer, byPlate] = await Promise.all([
    customerOrders(customer.id).catch(() => []),
    platform(`/orders?filter=${encodeURIComponent(`title=${plate}`)}&orderBy=${encodeURIComponent('createdTime DESC')}&limit=100&expand=lineItems`).then(list).catch((e) => { console.error('title filter', e.message); return []; }),
  ]);
  const seenO = new Set();
  const orders = [...byCustomer, ...byPlate.filter((o) => o.title === plate)].filter((o) => (seenO.has(o.id) ? false : seenO.add(o.id)));
  const ours = orders.filter((o) => noteTag(o.note));
  const paid = (o) => String(o.paymentState || o.state || '').toUpperCase().includes('PAID') || o.state === 'locked';
  const paidWashes = ours.filter((o) => paid(o) && noteTag(o.note) === 'PAIDWASH').length;
  const freeWashes = ours.filter((o) => noteTag(o.note) === 'FREEWASH').length;
  const dayStart = businessDayStart();
  const byTitle = await todayP;
  const seen = new Set();
  const today = [...byTitle, ...ours.filter((o) => Number(o.createdTime || 0) >= dayStart)]
    .filter((o) => (seen.has(o.id) ? false : seen.add(o.id)))
    .sort((a, b) => Number(b.createdTime) - Number(a.createdTime));
  const memberToday = today.filter((o) => noteTag(o.note) === 'MEMBER');
  const visitsToday = today.map((o) => ({ time: o.createdTime, tag: noteTag(o.note) }));
  const L = settings().loyaltyWashes || 10;
  const punches = Math.max(0, paidWashes - freeWashes * L);
  // Paid-wash tickets from today not paid yet: shown as "pending" so a car
  // that was just checked in doesn't read 0 of 10. They only count toward the
  // free wash once paid.
  const pendingPunches = today.filter((o) => noteTag(o.note) === 'PAIDWASH' && !paid(o)).length;
  // The free wash covers the cheapest package they paid for on this card, so
  // a regular who always gets Ultimate gets Ultimate free, and someone who
  // mixes gets the lowest one (they can pay the difference to go higher).
  // No package history (older tickets) falls back to the cheapest package.
  const cardWashes = ours
    .filter((o) => paid(o) && noteTag(o.note) === 'PAIDWASH')
    .sort((a, b) => Number(b.createdTime) - Number(a.createdTime))
    .slice(0, Math.min(punches, L));
  const bought = cardWashes
    .map((o) => packages.find((p) => list(o.lineItems).some((li) => li.name === p.name || li.item?.id === p.id)))
    .filter(Boolean);
  const cheapest = [...packages].sort((a, b) => a.price - b.price)[0] || null;
  const freeCovers = bought.length === cardWashes.length && bought.length
    ? bought.reduce((lo, p) => (p.price < lo.price ? p : lo))
    : cheapest;

  // Visit pattern, for a quick, informed chat at the greeter (non-members)
  const careNote = String(customer.metadata?.note || '').trim() || null;
  const since90 = Date.now() - 90 * DAY;
  const past = ours.filter((o) => Number(o.createdTime || 0) < dayStart).sort((a, b) => Number(b.createdTime) - Number(a.createdTime));
  const days = [...new Set(past.map((o) => isoDay(Number(o.createdTime))))];
  const recentDays = days.filter((d) => Date.parse(d) >= since90);
  const gaps = recentDays.slice(0, -1).map((d, i) => (Date.parse(d) - Date.parse(recentDays[i + 1])) / DAY);
  const spent90 = past.filter((o) => Number(o.createdTime) >= since90 && paid(o)).reduce((t, o) => t + Number(o.total || 0), 0);
  const counts = {};
  past.forEach((o) => list(o.lineItems).forEach((li) => { const p = packages.find((x) => x.name === li.name || x.id === li.item?.id); if (p) counts[p.name] = (counts[p.name] || 0) + 1; }));
  const usual = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const history = {
    lastVisit: past[0] ? Number(past[0].createdTime) : null,
    visits90: recentDays.length,
    everyDays: gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null,
    spent90,
    usual,
    pitch: null,
  };
  // Cheapest plan that covers what they usually get; worth saying when their
  // monthly spend is near or above it. TEST plans are left out.
  const usualPkg = packages.find((p) => p.name === usual);
  if (usualPkg && recentDays.length >= 2) {
    const fits = plans.filter((pl) => !/test/i.test(pl.name))
      .map((pl) => ({ pl, cov: coveredPackage(pl, packages) }))
      .filter((x) => x.cov && x.cov.price >= usualPkg.price)
      .sort((a, b) => a.pl.amount - b.pl.amount)[0];
    const monthly = Math.round(spent90 / 3);
    if (fits && monthly >= fits.pl.amount * 0.75) {
      history.pitch = { planName: fits.pl.name, amount: fits.pl.amount, monthlySpend: monthly, saves: Math.max(0, monthly - fits.pl.amount) };
    }
  }

  let m = null;
  let membershipError = null;
  if (plansError) membershipError = plansError.message;
  else try { m = await subscriptionFor(customer.id, plans); } catch (e) { membershipError = e.message; console.error(e.message); }
  let membership = null;
  let status = 'regular';
  if (m) {
    // Clover keeps a subscription active while it retries a failed card, and
    // turns it off after five failed tries. Off without our cancel note =
    // payment failed; off with it = cancelled on purpose.
    const cancelled = !m.active && String(m.sub.note || '').startsWith(CANCEL_NOTE);
    status = m.active ? 'member' : cancelled ? 'regular' : 'payfail';
    const start = isoDay(m.sub.startDate);
    membership = {
      planId: m.plan.id, planName: m.plan.name, amount: m.sub.amount ?? m.plan.amount,
      covers: coveredPackage(m.plan, packages)?.name || null,
      since: isoDay(m.sub.createdTime) || start,
      subscriptionId: m.sub.id,
      active: m.active,
      cancelled,
      billingDay: start ? Number(start.slice(8, 10)) : null,
      nextCharge: m.active ? nextChargeFrom(start) : null,
    };
    if (cancelled) membership = { ...membership, ended: isoDay(m.sub.modifiedTime) };
  }
  // Test account only: demo members (signed up with "Demo sign-up", no card)
  if (!m && !membershipError && demoOn()) {
    const dm = (await demoMembers())[plate];
    if (dm) {
      const pl = plans.find((p) => p.id === dm.planId) || { id: dm.planId, name: dm.planName, amount: dm.amount };
      status = dm.status === 'payfail' ? 'payfail' : dm.status === 'cancelled' ? 'regular' : 'member';
      membership = {
        planId: pl.id, planName: pl.name, amount: pl.amount ?? dm.amount, covers: coveredPackage(pl, packages)?.name || null,
        since: dm.since, subscriptionId: `demo:${plate}`, active: status === 'member', cancelled: dm.status === 'cancelled',
        billingDay: Number(String(dm.since).slice(8, 10)) || null, nextCharge: status === 'member' ? nextChargeFrom(dm.since) : null, demo: true,
        ...(dm.status === 'cancelled' ? { ended: dm.ended || null } : {}),
      };
    }
  }
  const dailyLimit = membership ? dailyLimitFor(membership.planName) : null;
  const memberWashesToday = memberToday.length;
  const memberWashUsed = status === 'member' && dailyLimit > 0 && memberWashesToday >= dailyLimit;
  console.log('LOOKUP', JSON.stringify({ plate, status: membershipError ? 'unknown' : status, punches, pendingPunches, memberWashesToday: memberToday.length, sub: m ? { id: m.sub.id, active: m.active } : null }));
  return { ...base, careNote, history, loyaltyWashes: L, freeCovers: freeCovers ? { name: freeCovers.name, price: freeCovers.price } : null, status: membershipError ? 'unknown' : status, membershipError, punches, pendingPunches, membership, visitsToday, memberWashesToday, dailyLimit, memberWashUsed, customer: { id: customer.id, name, email: list(customer.emailAddresses)[0]?.emailAddress || null, phone: list(customer.phoneNumbers)[0]?.phoneNumber || null } };
}

// CLOVER_PRINT_DEVICE_ID can be the device id or the serial number printed
// on the device (like C035UT54230506); a serial is looked up once.
let deviceCache = null;
async function resolveDevice(value) {
  if (!value) {
    // No printer set: an account with exactly one Clover device prints there
    try { const all = list(await platform('/devices')); return all.length === 1 ? all[0].id : null; } catch { return null; }
  }
  if (deviceCache && deviceCache.key === value) return deviceCache.id;
  let id = value;
  try {
    const d = await platform('/devices');
    const hit = list(d).find((x) => x.id === value || x.serial === value);
    if (hit) id = hit.id;
  } catch (e) {
    console.error(e.message);
  }
  deviceCache = { key: value, id };
  return id;
}

// Where a print job is: CREATED (queued in Clover), PRINTING, DONE, FAILED
export async function printStatus(id) {
  const ev = await platform(`/print_event/${id}`);
  return { id, state: ev?.state || null, created: ev?.createdTime || null, modified: ev?.modifiedTime || null };
}

// Right after a sign-up: open today's member ticket and print the slip from
// the server, without waiting for the greeter iPad to notice the sign-up
// (that wait plus a second lookup added ~5-8s to the slip).
// Size (SUV, large) and floor mats on an unpaid ticket, so a replacement
// member ticket keeps them
export async function ticketExtras(orderId) {
  try {
    const [lis, mat] = await Promise.all([platform(`/orders/${orderId}/line_items?expand=modifications`).then(list), getMatItem().catch(() => null)]);
    const mats = mat?.id ? lis.filter((l) => l.item?.id === mat.id).length : 0;
    const sizeId = lis.flatMap((l) => list(l.modifications)).map((m) => m.modifier?.id).find(Boolean) || null;
    return { mats, sizeId };
  } catch { return { mats: 0, sizeId: null }; }
}

export async function joinTicket(plate, planName, extras = {}) {
  try {
    const [plans, packages] = await Promise.all([getPlans(), getPackages()]);
    const plan = plans.find((p) => p.name === planName);
    const covers = coveredPackage(plan, packages)?.name || packages[0]?.name;
    const tk = await createTicket({ plate, packageName: covers, payFull: false, member: { planName, covers }, sizeId: extras.sizeId || null, mats: extras.mats || 0 });
    console.log('JOIN TICKET', JSON.stringify({ plate, printed: tk.printed, timing: tk.timing }));
    if (tk.printEventId) await unfireAfterPrint(tk.orderId, tk.printEventId);
    return tk;
  } catch (e) {
    console.error('join ticket', plate, e.message);
    return null;
  }
}

// What the greeter watches after showing the QR: one cheap Clover call
// (today's orders) instead of re-checking every membership list every 3s,
// which tripped Clover's rate limit and delayed the sign-up by ~15s.
export async function joinWatch(plate) {
  const d = await platform(`/orders?filter=${encodeURIComponent(`createdTime>=${businessDayStart()}`)}&orderBy=${encodeURIComponent('createdTime DESC')}&limit=200`);
  const mine = list(d).filter((o) => o.title === plate);
  const signedUp = mine.some((o) => String(o.note || '').startsWith('Membership sign-up') && isPaid(o));
  const ticket = mine.find((o) => noteTag(o.note) === 'MEMBER');
  return { signedUp, memberTicket: Boolean(ticket), ticketId: ticket?.id || null };
}

// ---------- Open a ticket in Clover and print the slip ----------

export async function createTicket({ plate, packageName, payFull, sizeId, mats = 0, anyDevice = false, member = null, localPrint = false, joinPlan = null, employeeId = null }) {
  const t0 = Date.now(); const timing = {};
  let info = await lookupRecent(plate);
  // Called from a sign-up that just went through: we already know they're a
  // member, so don't depend on Clover's subscriptions list (it lags and
  // rate-limits right after a sign-up)
  if (member && info.status !== 'member') {
    const lim = info.dailyLimit || 1;
    info = { ...info, status: 'member', membership: { ...(info.membership || {}), planName: member.planName, covers: member.covers }, dailyLimit: lim, memberWashUsed: (info.memberWashesToday || 0) >= lim };
  }
  timing.lookup = Date.now() - t0;
  if (info.status === 'unknown' && !payFull) {
    throw new CloverError('Membership check', 503, `Couldn't check ${plate}'s membership with Clover. Look it up again, or charge regular price.`);
  }
  // Member already used today's wash: refuse unless the greeter chose to charge full price
  if (info.memberWashUsed && !payFull) {
    throw new CloverError('Daily limit', 409, `Not allowed: ${plate} already used ${info.memberWashesToday} of ${info.dailyLimit} member wash${info.dailyLimit > 1 ? 'es' : ''} today. Charge regular price instead.`);
  }
  const pkg = info.packages.find((p) => p.name === packageName) || info.packages[0];
  const covPkg = info.status === 'member' && info.membership ? info.packages.find((p) => p.name === info.membership.covers) : null;
  if (covPkg && !info.memberWashUsed && !payFull && pkg.price > covPkg.price) {
    throw new CloverError('Not in plan', 409, `${pkg.name} isn't included in ${plate}'s ${info.membership.planName}. Pick ${covPkg.name} or a lower package.`);
  }
  const customer = info.customer ? { id: info.customer.id } : await ensureCustomer(plate);

  let tag = 'PAIDWASH';
  let discount = null;
  // Sent to the counter to join: the ticket is the first month, today's wash included
  const joinWith = joinPlan && !payFull && (info.status === 'new' || info.status === 'regular')
    ? (await getPlans().catch(() => [])).find((p) => p.name === joinPlan) || null : null;
  if (joinWith) {
    discount = { name: `Included with ${joinWith.name}`, amount: pkg.price };
  } else if (info.status === 'member' && !info.memberWashUsed) {
    const cov = info.packages.find((p) => p.name === info.membership.covers);
    const credit = Math.min(pkg.price, cov ? cov.price : pkg.price);
    discount = { name: `Member: ${info.membership.planName}`, amount: credit };
    tag = 'MEMBER';
  } else if (info.status === 'member') {
    // Member's extra wash today at regular price: no loyalty punch, no
    // free wash (members are unlimited, loyalty is for non-members)
    tag = 'MEMBERPAID';
  } else if (info.punches >= (info.loyaltyWashes || 10)) {
    const cov = info.freeCovers || pkg;
    discount = { name: `Loyalty: free ${cov.name}`, amount: Math.min(pkg.price, cov.price) };
    tag = 'FREEWASH';
  }

  // What the cashier needs to know, in the order note (it's the only text
  // we control on Clover's printed slip): what kind of wash, then what to
  // collect. "Wash 3/10" is the loyalty punch for non-members.
  const sizeEarly = (info.sizes || []).find((z) => z.id === sizeId) || null;
  const matsEarly = Math.max(0, Math.min(8, Math.floor(Number(mats) || 0)));
  const dueEarly = Math.max(0, pkg.price - (discount?.amount || 0)) + (sizeEarly?.price || 0) + matsEarly * (info.matPrice || 100) + (joinWith ? joinWith.amount : 0);
  const dollars = (c) => `$${(c / 100).toFixed(2)}`;
  const L = info.loyaltyWashes || 10;
  const kind = tag === 'PAIDWASH' ? `Wash ${Math.min(L, info.punches + (info.pendingPunches || 0) + 1)}/${L} (11th free)` : NOTE[tag];
  const collect = joinWith ? 'SIGN UP AT COUNTER' : tag === 'PAIDWASH' || tag === 'MEMBERPAID' ? 'PAY AT COUNTER'
    : dueEarly > 0 ? `PAY ${dollars(dueEarly)} + tax at counter` : 'NO CHARGE';
  const orderType = await orderTypeFor(joinWith ? 'SIGNUP' : tag);
  const order = await platform('/orders', {
    method: 'POST',
    body: {
      title: plate,
      note: `${kind} · ${collect}${joinPlan ? ` · JOIN:${String(joinPlan).replace(/[·|]/g, ' ').slice(0, 40)}` : ''} · ${TAG}${info.careNote ? `${CARE_SEP}${info.careNote}` : ''}`,
      state: 'open',
      customers: [{ id: customer.id }],
      ...(orderType ? { orderType: { id: orderType } } : {}),
      ...(employeeId ? { employee: { id: employeeId } } : {}),
    },
  });
  timing.order = Date.now() - t0;
  // Member and loyalty washes ring up as $0 "Member Wash" / "Loyalty Free
  // Wash" items (package in the note) instead of a package with a 100% discount
  const zeroItem = discount && discount.amount >= pkg.price ? await zeroWashItem(joinWith ? 'MEMBER' : tag).catch(() => null) : null;
  if (zeroItem) discount = null;
  const planItem = joinWith ? await planFirstMonthItem(joinWith) : null;
  const line = zeroItem ? { item: { id: zeroItem.id }, note: joinWith ? `${pkg.name} (included with ${joinWith.name})` : `${pkg.name} (${tag === 'MEMBER' ? info.membership?.planName || 'member' : 'loyalty reward'})` }
    : pkg.id ? { item: { id: pkg.id } } : { name: `${pkg.name} wash`, price: pkg.price };
  // Vehicle size: the membership or free wash covers the package; the size
  // upcharge (SUV, large) is still due
  const size = (info.sizes || []).find((z) => z.id === sizeId) || null;
  try {
    const li = await platform(`/orders/${order.id}/line_items`, { method: 'POST', body: line });
    const nMats = Math.max(0, Math.min(8, Math.floor(Number(mats) || 0)));
    const matPrice = info.matPrice || 100;
    await Promise.all([
      // Floor mats ring up as the real "Floor mats" item, one line each, so
      // item reports count them
      nMats > 0 ? (info.matItemId
        ? platform(`/orders/${order.id}/bulk_line_items`, { method: 'POST', body: { items: Array.from({ length: nMats }, () => ({ item: { id: info.matItemId } })) } })
          .catch(() => Promise.all(Array.from({ length: nMats }, () => platform(`/orders/${order.id}/line_items`, { method: 'POST', body: { item: { id: info.matItemId } } }))))
        : platform(`/orders/${order.id}/line_items`, { method: 'POST', body: { name: `Floor mats x${nMats}`, price: nMats * matPrice } })) : null,
      size && li?.id ? platform(`/orders/${order.id}/line_items/${li.id}/modifications`, {
        method: 'POST', body: { modifier: { id: size.id } },
      }) : null,
      planItem ? platform(`/orders/${order.id}/line_items`, { method: 'POST', body: { item: { id: planItem.id } } }) : null,
      discount && discount.amount > 0 ? platform(`/orders/${order.id}/discounts`, {
        method: 'POST', body: { name: discount.name, amount: -Math.round(discount.amount) },
      }) : null,
    ]);
  } catch (e) {
    // Don't leave an empty ticket in Clover
    await platform(`/orders/${order.id}`, { method: 'DELETE' }).catch(() => {});
    throw e;
  }

  timing.lines = Date.now() - t0;
  let printed = false;
  let printError = null;
  let printState = null;
  let printEventId = null;
  // The WashPass app on a Clover device prints its own slip (with the ticket
  // barcode), so Clover's plain order print is skipped
  if (localPrint) { printed = true; printState = 'LOCAL'; }
  else try {
    const c = cfg();
    const body = { orderRef: { id: order.id } };
    const deviceId = await resolveDevice(c.printDevice);
    // Measured Dec 10: naming a device made Clover hold the job ~6s longer
    // than letting it go to the default order printer (14.5s vs 8.8s queue)
    if (deviceId && !anyDevice) body.deviceRef = { id: deviceId };
    // Don't wait on the printer's status: it only ever said CREATED by then,
    // and the wait added 3+ seconds to every ticket
    const ev = await platform('/print_event', { method: 'POST', body });
    printEventId = ev?.id || null;
    timing.printSent = Date.now() - t0;
    printed = true;
    printState = ev?.state && /FAIL/i.test(ev.state) ? ev.state : null;
    if (printState) { printed = false; printError = `Printer reported ${printState}`; }
  } catch (e) {
    printError = e.message;
  }

  const matsN = Math.max(0, Math.min(8, Math.floor(Number(mats) || 0)));
  const washAmount = zeroItem ? 0 : Math.max(0, pkg.price - (discount?.amount || 0));
  const subtotal = washAmount + (size?.price || 0) + matsN * (info.matPrice || 100) + (joinWith ? joinWith.amount : 0);
  // Sales tax the way Clover rings it (item rates or the default rate)
  const tax = await taxFor([
    { itemId: zeroItem ? zeroItem.id : pkg.id || null, amount: washAmount + (size?.price || 0) },
    { itemId: info.matItemId || null, amount: matsN * (info.matPrice || 100) },
    ...(joinWith ? [{ itemId: planItem?.id || null, amount: joinWith.amount }] : []),
  ]).catch(() => 0);
  const due = subtotal + tax;
  // Orders made through the API start with a $0 total; set it so Clover's
  // Orders list, Register and reports show what's owed (tax included)
  await platform(`/orders/${order.id}`, { method: 'POST', body: { total: due } }).catch((e) => console.error('order total', e.message));
  // By default $0 tickets stay open: the customer stops at the counter (a
  // chance to sell an air freshener) and the cashier taps Pay on a $0 order.
  // With the "auto-close $0 tickets" setting on, the greeter closes them here
  // so the cashier only ever sees tickets with a real balance.
  const autoPaid = (due === 0 && settings().autoCloseZero) ? await closeZeroTicket(order.id) : { closed: false };
  return { orderId: order.id, plate, joinPlan: joinPlan || null, subtotal, tax, package: pkg.name, size: size?.name || null, mats: matsN, due, autoPaid: autoPaid.closed, autoPaidWhy: autoPaid.why || null, tag, printed, printError, printState, printEventId, timing };
}

export async function recentTickets(day) {
  await loadSettings();
  const d = await platform(`/orders?${rangeFilter(dayRange(day))}&orderBy=${encodeURIComponent('createdTime DESC')}&limit=500`);
  return list(d)
    .filter((o) => noteTag(o.note))
    .map((o) => ({
      id: o.id, plate: o.title, total: o.total ?? null,
      tag: noteTag(o.note), paid: isPaid(o), keys: String(o.note || '').split(CARE_SEP)[0].includes('Keys out'),
      time: o.createdTime,
    }));
}

// ---------- Member sign-up from the customer's phone ----------

// Billing day = today's date in New York. Next charge = same day next month,
// moved to the month's last day when it's short (Jan 31 -> Feb 28).
export function billingDates(from = new Date()) {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(from).split('-').map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const nd = Math.min(d, last);
  const pad = (n) => String(n).padStart(2, '0');
  return {
    billingDay: d,
    nextCharge: `${ny}-${pad(nm)}-${pad(nd)}`,
    startDate: `${ny}-${pad(nm)}-${pad(nd)}T12:00:00.000+0000`,
  };
}
// Any Clover date (ms number or ISO text) -> "YYYY-MM-DD", or null
function isoDay(v) {
  if (v === undefined || v === null || v === '') return null;
  const t = typeof v === 'number' || /^\d+$/.test(String(v)) ? Number(v) : Date.parse(String(v).replace(/\+0000$/, 'Z'));
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
}
function nextMonthDate() {
  return billingDates().startDate;
}

export async function join({ token, plate, planId, name, email, phone, counter = false, paidInStore = null }) {
  const plans = await getPlans();
  const plan = plans.find((p) => p.id === planId);
  if (!plan) throw new Error('That plan is no longer available.');
  const [first, ...rest] = String(name || '').trim().split(/\s+/);
  const firstName = [first, ...rest].join(' ') || 'Member';

  // 1. Save the card on a Clover customer whose last name is the plate
  const existing = await findCustomerByPlate(plate);
  const mail = String(email || existing?.emailAddresses?.elements?.[0]?.emailAddress || '').trim();
  // At the counter the receipt is printed, so email is optional there
  if (!counter && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) throw new CloverError('Join', 400, 'Please enter your email for receipts.');
  email = mail || undefined;
  let customerId;
  if (existing) {
    try {
      // Keep the walk-in's history (loyalty, visits): add the card to the same customer
      await ecomCard(`/v1/customers/${existing.id}`, {
        method: 'PUT', body: { ecomind: 'ecom', source: token, email },
      });
      await platform(`/customers/${existing.id}`, { method: 'POST', body: { firstName } }).catch(() => {});
      customerId = existing.id;
    } catch (e) {
      // Could not add the card to the walk-in customer: retire that record's
      // plate and make a fresh member customer instead.
      console.error(e.message);
      await platform(`/customers/${existing.id}`, { method: 'POST', body: { lastName: `${plate}-old` } }).catch(() => {});
    }
  }
  if (!customerId) {
    const c = await ecomCard('/v1/customers', {
      method: 'POST',
      body: { ecomind: 'ecom', source: token, email: email || undefined, firstName, lastName: plate },
    });
    customerId = c.id;
  }

  // Optional phone, so staff can find them later without the plate
  if (phone) await addPhone(customerId, phone).catch((e) => console.error('phone', e.message));

  // 2. Charge the first month now, so today's wash is covered and we know the
  // card works. At the counter it was already rung up as an in-store card sale
  // on the sign-up order (paidInStore), so nothing more is charged here.
  const charge = paidInStore ? { order: paidInStore.orderId, id: paidInStore.paymentId, inStore: true } : await ecomCard('/v1/charges', {
    method: 'POST',
    body: {
      amount: plan.amount,
      currency: 'usd',
      source: customerId,
      ecomind: 'ecom',
      description: `${plan.name} first month (${plate})`,
      stored_credentials: { sequence: 'FIRST', is_scheduled: false, initiator: 'CARDHOLDER' },
    },
  });

  // Label the sign-up in Clover's Orders with the plate, so the counter sees
  // whose it is (it otherwise shows as a bare "ECOMM ORDER")
  try {
    let orderId = charge.order || charge.order_id || null;
    if (!orderId && charge.id) {
      const pay = await platform(`/payments/${charge.id}?expand=order`).catch(() => null);
      orderId = pay?.order?.id || null;
    }
    if (orderId) {
      await platform(`/orders/${orderId}`, { method: 'POST', body: { title: plate, note: `Membership sign-up: ${plan.name} · ${TAG}` } });
    }
  } catch (e) { console.error('label join order', e.message); }

  // 3. Start the monthly subscription from next month
  let subscription = null;
  let subscriptionError = null;
  try {
    subscription = await recurring(`/plans/${plan.id}/subscriptions`, {
      method: 'POST', body: { collectionMethod: 'CHARGE_AUTOMATICALLY', customerId, amount: plan.amount, startDate: nextMonthDate() },
    });
  } catch (e) {
    subscriptionError = e.message;
  }

  subsCache.clear(); sdelPrefix('subs:').catch(() => {});
  const card = charge?.source || charge?.payment_method_details?.card || {};
  const packages = await getPackages().catch(() => []);
  const receipt = {
    plate, plan: plan.name, amount: plan.amount, time: Date.now(),
    covers: coveredPackage(plan, packages)?.name || null,
    card: [card.brand, card.last4 ? `•••• ${card.last4}` : null].filter(Boolean).join(' ') || null,
    ref: charge?.id || null,
  };
  return {
    ok: true, plate, plan: plan.name, amount: plan.amount, customerId, receipt,
    chargeId: charge.id, subscriptionId: subscription?.id || null, subscriptionError,
    ...(({ billingDay, nextCharge }) => ({ billingDay, nextCharge }))(billingDates()),
  };
}




// ---------- Everyone with a membership, for the Members page ----------

export async function listMembers() {
  const plans = await getPlans();
  // All plans at once, then the customers four at a time (Clover's rate limit)
  const perPlan = await Promise.all(plans.map((plan) => planSubs(plan.id)
    .then((subs) => subs.map((s) => ({ plan, s })))
    .catch((e) => { console.error(e.message); return []; })));
  const rows = perPlan.flat();
  const out = new Array(rows.length);
  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const i = next++;
      const { plan, s } = rows[i];
      const cid = s.customerUuid || s.customerId || s.customer?.id;
      let c = null;
      try { c = cid ? await platform(`/customers/${cid}`) : null; } catch {}
      const status = s.active !== false ? 'ACTIVE' : String(s.note || '').startsWith(CANCEL_NOTE) ? 'CANCELLED' : 'PAYMENT FAILED';
      out[i] = {
        subscriptionId: s.id,
        plate: c?.lastName || '',
        name: c?.firstName && c.firstName !== 'Guest' ? c.firstName : '',
        plan: plan.name,
        amount: s.amount ?? plan.amount,
        status,
        joined: isoDay(s.createdTime),
        nextCharge: s.active !== false ? nextChargeFrom(isoDay(s.startDate)) : null,
      };
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return out.sort((a, b) => String(b.joined).localeCompare(String(a.joined)));
}


// ---------- Pickup board: paid cars whose keys go back ----------
// "Keys out" is written into the ticket's note, so every screen sees it.
const KEYS = ' · Keys out';
const keysOut = (note) => String(note || '').split(CARE_SEP)[0].includes(KEYS.trim());
export async function queueTickets(day) {
  await loadSettings();
  const d = await platform(`/orders?${rangeFilter(dayRange(day))}&orderBy=${encodeURIComponent('createdTime DESC')}&limit=500&expand=lineItems`);
  return list(d).filter((o) => noteTag(o.note)).map((o) => ({
    id: o.id,
    plate: o.title,
    tag: noteTag(o.note),
    paid: isPaid(o),
    keys: keysOut(o.note),
    time: o.createdTime,
    paidTime: isPaid(o) ? (o.modifiedTime || o.createdTime) : null,
    wash: list(o.lineItems).map((l) => l.name).filter((n) => !/^floor mats/i.test(n || '')).join(', '),
    care: String(o.note || '').split(CARE_SEP)[1] || null,
    joinPlan: (/JOIN:([^·]+)/.exec(String(o.note || '').split(CARE_SEP)[0]) || [])[1]?.trim() || null,
    total: o.total ?? null,
  }));
}
export async function setKeysOut(orderId, on) {
  const o = await platform(`/orders/${orderId}`);
  const [head, ...rest] = String(o.note || '').split(CARE_SEP);
  const clean = head.replace(KEYS, '');
  const note = [on ? clean + KEYS : clean, ...rest].join(CARE_SEP);
  await platform(`/orders/${orderId}`, { method: 'POST', body: { note } });
  return { id: orderId, keys: on };
}

// ---------- Today vs the same weekday (idle greeter screen) ----------
// Cars, members and money today so far, next to the average of the last four
// same weekdays: at this hour and for the whole day.
async function dayOrders(start, end) {
  const f = (q) => `filter=${encodeURIComponent(q)}`;
  const d = await platform(`/orders?${f(`createdTime>=${start}`)}&${f(`createdTime<${end}`)}&limit=1000`);
  return list(d).filter((o) => noteTag(o.note));
}
function sumUp(orders, cutoff) {
  const os = cutoff ? orders.filter((o) => o.createdTime < cutoff) : orders;
  return {
    cars: os.length,
    members: os.filter((o) => noteTag(o.note) === 'MEMBER').length,
    paid: os.filter(isPaid).reduce((t, o) => t + (o.total || 0), 0),
  };
}
export async function weekdayStats(day) {
  await loadSettings();
  // A past day: the whole day is done, compared with the 4 same weekdays before it
  const picked = dayRange(day);
  const past0 = Boolean(picked.end && picked.end <= Date.now());
  const today = picked.start;
  const now = past0 ? picked.end - 1 : Date.now();
  const into = now - today;
  const todayOrders = await dayOrders(today, past0 ? picked.end : now + 60000);
  const past = await cached(`wk-${today}`, 30 * 60 * 1000, async () => {
    const out = [];
    for (let k = 1; k <= 4; k++) {
      const s0 = today - k * 7 * DAY;
      try { out.push({ start: s0, orders: await dayOrders(s0, s0 + DAY) }); } catch (e) { console.error('weekday', e.message); }
    }
    return out;
  });
  // No same-weekday history yet (a new account): compare with the last 7 days
  let basis = 'weekday';
  let pastUse = past.filter((d) => d.orders.length > 0);
  if (!pastUse.length) {
    const recent = await cached(`wk7-${today}`, 30 * 60 * 1000, async () => {
      const out = [];
      for (let k = 1; k <= 7; k++) {
        const s0 = today - k * DAY;
        try { out.push({ start: s0, orders: await dayOrders(s0, s0 + DAY) }); } catch (e) { console.error('recent', e.message); }
      }
      return out;
    });
    pastUse = recent.filter((d) => d.orders.length > 0);
    if (pastUse.length) basis = 'recent';
  }
  past.length = 0; past.push(...pastUse);
  const avg = (pick) => {
    const vals = past.map(pick);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  };
  const byNow = past.map((d) => sumUp(d.orders, d.start + into));
  const allDay = past.map((d) => sumUp(d.orders));
  // Cars per hour of the business day (hour 0 = when the day starts)
  const hourly = (orders, s0) => {
    const h = new Array(24).fill(0);
    for (const o of orders) { const i = Math.floor((o.createdTime - s0) / 3600000); if (i >= 0 && i < 24) h[i] += 1; }
    return h;
  };
  const todayHours = hourly(todayOrders, today);
  const pastHours = past.map((d) => hourly(d.orders, d.start));
  const usualHours = new Array(24).fill(0).map((_, i) => (pastHours.length ? pastHours.reduce((t, h) => t + h[i], 0) / pastHours.length : 0));
  const mid = today + 12 * 3600000; // midday of the business day being shown
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' }).format(mid));
  const hrs = (settings().hours || DEFAULT_SETTINGS().hours)[wd] || DEFAULT_SETTINGS().hours[wd];
  const openHour = parseHM(hrs[0], 9), closeHour = parseHM(hrs[1], 18);
  return {
    date: new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(today + 12 * 3600000)),
    isToday: !past0,
    dayStartHour: Number(settings().dayStartHour ?? 4),
    openHour, closeHour,
    nowHour: past0 ? 99 : Math.floor(into / 3600000),
    todayHours, usualHours,
    weekday: new Date(mid).toLocaleDateString('en-US', { weekday: 'long', timeZone: TZ }),
    today: { ...sumUp(todayOrders), open: todayOrders.filter((o) => !isPaid(o)).length },
    usualByNow: { cars: avg((_, i) => byNow[i].cars) },
    usualDay: { cars: avg((_, i) => allDay[i].cars), paid: avg((_, i) => allDay[i].paid) },
    weeks: past.length,
    basis,
  };
}

// ---------- One ticket, for the detail sheet on the greeter ----------

// Delete a WashPass ticket the greeter made by mistake. Only open, unpaid
// tickets with no payments on them: a paid ticket is a refund at the Mini.
// Printing a slip marks the order's items "fired" (kitchen language), and the
// Clover device then refuses to delete the order. Clear that flag so staff can
// delete or edit the ticket on the Mini/Flex as usual.
export async function unfire(orderId) {
  const lis = list(await platform(`/orders/${orderId}/line_items`));
  const fired = lis.filter((li) => li.printed);
  await Promise.all(fired.map((li) => platform(`/orders/${orderId}/line_items/${li.id}`, { method: 'POST', body: { printed: false } }).catch((e) => { console.error('unfire', e.message); })));
  const after = list(await platform(`/orders/${orderId}/line_items`));
  return { items: lis.length, wasFired: fired.length, stillFired: after.filter((li) => li.printed).length };
}

// After a slip prints: wait for the device to finish, then clear "fired"
export async function unfireAfterPrint(orderId, printEventId) {
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const ev = await platform(`/print_event/${printEventId}`);
      if (!ev?.state || /DONE|FAIL/i.test(ev.state)) break;
    } catch { break; }
  }
  await new Promise((r) => setTimeout(r, 1500));
  return unfire(orderId).catch((e) => console.error('unfire after print', e.message));
}

// A membership sign-up order that was never paid (card not read): remove it
export async function dropSignupOrder(orderId) {
  const o = await platform(`/orders/${orderId}`);
  if (!/^Membership sign-up/i.test(String(o.note || ''))) return false;
  const pays = await platform(`/orders/${orderId}/payments`).then(list).catch(() => []);
  if (isPaid(o) || pays.length) return false;
  await platform(`/orders/${orderId}`, { method: 'DELETE' });
  return true;
}

export async function deleteTicket(orderId) {
  const o = await platform(`/orders/${orderId}`);
  if (!noteTag(o.note)) throw new CloverError('Delete ticket', 409, 'Only tickets started in WashPass can be deleted here.');
  const pays = await platform(`/orders/${orderId}/payments`).then(list).catch(() => []);
  if (isPaid(o) || o.state === 'locked' || pays.length) {
    throw new CloverError('Delete ticket', 409, 'This ticket has a payment on it. Refund it at the Mini instead.');
  }
  await platform(`/orders/${orderId}`, { method: 'DELETE' });
  return { deleted: true, plate: o.title };
}

export async function ticketDetail(orderId) {
  // Ask for each part on its own: the token may lack permission for some
  // (employees, card details), and one refusal shouldn't hide the rest.
  const denied = [];
  const tryGet = async (paths, what) => {
    for (const path of paths) {
      try { return await platform(path); } catch (e) { if (e.status !== 403 && e.status !== 401 && e.status !== 400) throw e; }
    }
    if (what) denied.push(what);
    return null;
  };
  const o = await platform(`/orders/${orderId}`);
  const [li, disc, pays, emp] = await Promise.all([
    tryGet([`/orders/${orderId}/line_items?expand=modifications`, `/orders/${orderId}/line_items`]),
    tryGet([`/orders/${orderId}?expand=discounts`]),
    tryGet([`/orders/${orderId}/payments?expand=${encodeURIComponent('tender,cardTransaction')}`, `/orders/${orderId}/payments?expand=tender`, `/orders/${orderId}/payments`], 'payments'),
    o.employee?.id ? tryGet([`/employees/${o.employee.id}`], 'employee') : null,
  ]);
  o.lineItems = li || { elements: [] };
  o.discounts = disc?.discounts || { elements: [] };
  o.payments = pays || { elements: [] };
  o.employee = emp || null;
  // Show the vehicle size with the wash: "Regular Wash · SUV", price included
  const lines = list(o.lineItems).map((li) => {
    const mods = list(li.modifications);
    return {
      name: [li.name, ...mods.map((m) => m.name)].filter(Boolean).join(' · '),
      price: (li.price ?? 0) + mods.reduce((t, m) => t + (m.amount ?? 0), 0),
      qty: li.unitQty ? li.unitQty / 1000 : 1, refunded: Boolean(li.refunded),
    };
  });
  const discounts = list(o.discounts).map((d) => ({ name: d.name, amount: d.amount ?? null, percentage: d.percentage ?? null }));
  const payments = list(o.payments).map((p) => ({
    amount: p.amount ?? 0, tip: p.tipAmount ?? 0, tax: p.taxAmount ?? 0,
    tender: p.tender?.label || 'Card',
    card: p.cardTransaction ? [p.cardTransaction.cardType, p.cardTransaction.last4 ? `•••• ${p.cardTransaction.last4}` : ''].filter(Boolean).join(' ') : null,
    entry: p.cardTransaction?.entryType || null,
    result: p.result || null,
    time: p.createdTime || null,
  }));
  const paidTotal = payments.reduce((t, p) => t + p.amount, 0);
  console.log('TICKET', JSON.stringify({ id: o.id, title: o.title, state: o.state, paymentState: o.paymentState, total: o.total, payments: payments.length, denied }));
  const tips = payments.reduce((t, p) => t + p.tip, 0);
  const customer = await lookup(o.title).catch(() => null);
  return {
    id: o.id,
    plate: o.title,
    tag: noteTag(o.note),
    note: o.note || '',
    joinPlan: (/JOIN:([^·]+)/.exec(String(o.note || '').split(CARE_SEP)[0]) || [])[1]?.trim() || null,
    state: o.state || null,
    paymentState: o.paymentState || null,
    paid: isPaid(o) || (o.total > 0 && paidTotal >= o.total),
    paymentsHidden: denied.includes('payments'),
    created: o.createdTime || null,
    modified: o.modifiedTime || null,
    total: o.total ?? null,
    // Clover fills in the total (with tax) once the register opens the
    // ticket; until then show what's due before tax
    beforeTax: Math.max(0, lines.reduce((t, l) => t + l.price * l.qty, 0) - discounts.reduce((t, d) => t + Math.abs(d.amount || 0), 0)),
    lines, discounts, payments, paidTotal, tips,
    employee: o.employee?.name || null,
    customer: customer && {
      status: customer.status,
      name: customer.customer?.name || '',
      membership: customer.membership,
      punches: customer.punches,
      pendingPunches: customer.pendingPunches || 0,
      loyaltyWashes: customer.loyaltyWashes || 10,
      memberWashesToday: customer.memberWashesToday,
      dailyLimit: customer.dailyLimit,
      visitsToday: customer.visitsToday?.length || 0,
      careNote: customer.careNote || null,
    },
  };
}


// ---------- Swap the card a member pays with ----------
// Clover keeps one card on the customer; saving a new one replaces it, and the
// monthly plan charges whatever card is on file.
// Card calls at sign-up: same as ecom(), with card errors in plain words
const ecomCard = (path, opts) => ecom(path, opts).catch((e) => { throw cardError(e, 'Sign-up'); });

// Turn Clover's card errors into plain words for the customer
export function cardError(e, what = 'Card') {
  const raw = `${e?.message || ''} ${JSON.stringify(e?.body || '')}`;
  const code = (raw.match(/"code":"([a-z_]+)"/) || [])[1] || '';
  const msg = /verification failed/i.test(raw) || code === 'card_declined'
    ? "The card's bank said no to the card check. Make sure the ZIP code is the card's billing ZIP and the CVV is right, then try again. If it still fails, try a different card or call the bank."
    : code === 'incorrect_cvc' || code === 'invalid_cvc' ? 'The CVV (3 or 4 digits on the card) is not right.'
    : code === 'expired_card' ? 'This card has expired. Try a different card.'
    : code === 'incorrect_zip' ? "The ZIP code doesn't match the card's billing ZIP."
    : code === 'insufficient_funds' ? 'The bank declined it for insufficient funds. Try a different card.'
    : code === 'processing_error' ? 'Clover had a problem processing the card. Wait a moment and try again.'
    : null;
  if (!msg) return e;
  console.error(`${what} declined: ${code || 'verification'} ·`, raw.slice(0, 300));
  return new CloverError(what, 402, msg);
}

export async function updateCard({ token, plate, email }) {
  const customer = await findCustomerByPlate(plate);
  if (!customer) throw new CloverError('Update card', 404, `No customer found for ${plate}.`);
  // Clover asks for an email when the card changes: use the one on file, or the one typed in
  const current = await ecom(`/v1/customers/${customer.id}`).catch(() => null);
  const onFile = current?.email || customer.emailAddresses?.elements?.[0]?.emailAddress || '';
  const mail = String(email || onFile || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) throw new CloverError('Update card', 400, 'Please enter your email so we can send the card change receipt.');
  let c;
  try {
    c = await ecom(`/v1/customers/${customer.id}`, { method: 'PUT', body: { ecomind: 'ecom', source: token, email: mail } });
  } catch (e) { throw cardError(e, 'Update card'); }
  const card = list(c?.sources).find(Boolean) || c?.card || null;
  // If Clover paused the membership after failed payments, turn it back on
  let restarted = false;
  try {
    const info = await lookup(plate);
    if (info.status === 'payfail') { await setMembership({ plate, action: 'restart' }); restarted = true; }
  } catch (e) { console.error(e.message); }
  subsCache.clear(); sdelPrefix('subs:').catch(() => {});
  return { plate, updated: true, restarted, last4: card?.last4 || null, brand: card?.brand || null };
}


// ---------- Cancel or restart a membership (staff) ----------
export async function setMembership({ plate, action }) {
  const info = await lookup(plate);
  const id = info.membership?.subscriptionId;
  if (!id) throw new CloverError('Membership', 404, `${plate} has no membership.`);
  if (String(id).startsWith('demo:')) {
    const all = await demoMembers();
    if (!all[plate]) throw new CloverError('Membership', 404, `${plate} has no membership.`);
    all[plate] = { ...all[plate], status: action === 'cancel' ? 'cancelled' : 'member', ended: action === 'cancel' ? new Date().toISOString().slice(0, 10) : null };
    await saveDemo(all);
    return lookup(plate);
  }
  if (action === 'cancel') {
    await recurring(`/subscriptions/${id}`, { method: 'PUT', body: { active: false, note: `${CANCEL_NOTE} ${new Date().toISOString().slice(0, 10)}` } });
  } else if (action === 'restart') {
    await recurring(`/subscriptions/${id}`, { method: 'PUT', body: { active: true, note: `Restarted ${new Date().toISOString().slice(0, 10)}` } });
  } else throw new CloverError('Membership', 400, 'Unknown action');
  subsCache.clear(); sdelPrefix('subs:').catch(() => {});
  return lookup(plate);
}

// ---------- Move a membership/customer to a new plate (new car, typo) ----------
export async function changePlate({ from, to }) {
  if (!to || to === from) throw new CloverError('Change plate', 400, 'Enter the new plate.');
  const c = await findCustomerByPlate(from);
  if (!c) throw new CloverError('Change plate', 404, `No customer found for ${from}.`);
  const taken = await findCustomerByPlate(to);
  if (taken) {
    // Common case: the new car was already checked in today as a walk-in.
    // A bare walk-in (no name, email or membership) is retired so the plate
    // can move; its tickets still count, since visits are also matched by
    // the ticket title (the plate). Anyone with more on file needs the owner.
    const plans = await getPlans().catch(() => []);
    const sub = await subscriptionFor(taken.id, plans).catch(() => 'unknown');
    const bare = sub === null && (!taken.firstName || taken.firstName === 'Guest') && !list(taken.emailAddresses).length;
    if (!bare) throw new CloverError('Change plate', 409, `${to} is already a customer with their own details. Ask the owner to merge them.`);
    await platform(`/customers/${taken.id}`, { method: 'POST', body: { lastName: `${to}-old` } });
  }
  await platform(`/customers/${c.id}`, { method: 'POST', body: { lastName: to } });
  return lookup(to);
}

// ---------- Find a customer without the plate (new car, forgot the old plate) ----------
// Searches WashPass customers (last name = plate) by email, phone digits or
// name. Clover's filters are exact-match only, so we read the customer list
// (up to 2,000) and match here. Staff only.
const PLATE_KEY = /^[A-Z0-9]{1,8}(-[A-Z]{2})?$/;
export async function searchCustomers(query) {
  const q = String(query || '').trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  const isPhone = digits.length >= 4 && /^[\d\s()+.-]+$/.test(q);
  if (q.length < 3) throw new CloverError('Search', 400, 'Type at least 3 letters of the email, phone or name.');
  const all = [];
  for (let offset = 0; offset < 2000; offset += 1000) {
    const d = await platform(`/customers?expand=emailAddresses,phoneNumbers&limit=1000&offset=${offset}`);
    const page = list(d);
    all.push(...page);
    if (page.length < 1000) break;
  }
  const hits = all.filter((c) => PLATE_KEY.test(c.lastName || '') && c.lastName !== SETTINGS_KEY).filter((c) => {
    const emails = list(c.emailAddresses).map((e) => String(e.emailAddress || '').toLowerCase());
    const phones = list(c.phoneNumbers).map((p) => String(p.phoneNumber || '').replace(/\D/g, ''));
    const name = String(c.firstName || '').toLowerCase();
    if (isPhone) return phones.some((p) => p.endsWith(digits) || p.includes(digits));
    if (q.includes('@')) return emails.some((e) => e === q || e.startsWith(q));
    return name.includes(q) || emails.some((e) => e.split('@')[0].includes(q));
  }).slice(0, 8);
  if (!hits.length) return [];
  const plans = await getPlans().catch(() => []);
  const out = [];
  for (const c of hits) {
    let membership = null;
    try {
      const m = await subscriptionFor(c.id, plans);
      if (m) membership = { planName: m.plan.name, active: m.active };
    } catch (e) { console.error(e.message); }
    const email = list(c.emailAddresses)[0]?.emailAddress || null;
    const phone = list(c.phoneNumbers)[0]?.phoneNumber || null;
    out.push({
      plate: c.lastName,
      name: c.firstName && c.firstName !== 'Guest' ? c.firstName : null,
      email, phone,
      membership,
      since: isoDay(c.customerSince || c.createdTime),
    });
  }
  console.log('SEARCH', JSON.stringify({ kind: isPhone ? 'phone' : q.includes('@') ? 'email' : 'name', found: out.length }));
  return out;
}

// Add a phone number to a customer (sign-up, or the greeter saving one)
export async function addPhone(customerId, phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 10) return false;
  await platform(`/customers/${customerId}/phone_numbers`, { method: 'POST', body: { phoneNumber: digits.slice(-10) } });
  return true;
}

// ---------- Car care notes (how they like their car) ----------
// Kept in the Clover customer's note, so the owner can also see and edit it
// in the Clover dashboard. Printed on the station slip with each ticket.
export async function saveCareNote({ plate, note }) {
  const clean = String(note || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  const c = await ensureCustomer(plate);
  await platform(`/customers/${c.id}`, { method: 'POST', body: { metadata: { note: clean } } });
  return { plate, careNote: clean || null };
}

// Email on file, to pre-fill the card update page (signed link only)
export async function emailOnFile(plate) {
  const customer = await findCustomerByPlate(plate);
  if (!customer) return null;
  const current = await ecom(`/v1/customers/${customer.id}`).catch(() => null);
  return current?.email || list(customer.emailAddresses)[0]?.emailAddress || null;
}


// ---------- Remove test data (Settings, owner only) ----------
// Every plan with TEST in its name: cancel its memberships (no more charges),
// then delete the plan. Clover keeps past payments either way.
export async function removeTestPlans() {
  const all = list(await recurring('/plans')).filter((p) => isTestPlan(p));
  const report = [];
  for (const plan of all) {
    const row = { plan: plan.name, cancelled: 0, failed: [], deleted: false };
    const subs = list(await recurring(`/plans/${plan.id}/subscriptions`).catch(() => ({ elements: [] })));
    for (const sub of subs) {
      try {
        await recurring(`/subscriptions/${sub.id}`, { method: 'DELETE' });
        row.cancelled += 1;
      } catch {
        try {
          if (sub.active !== false) await recurring(`/subscriptions/${sub.id}`, { method: 'PUT', body: { active: false, note: `${CANCEL_NOTE} test cleanup` } });
          row.cancelled += 1;
        } catch (e2) { row.failed.push(`${sub.id}: ${String(e2.message).slice(0, 120)}`); }
      }
    }
    try {
      await recurring(`/plans/${plan.id}`, { method: 'DELETE' });
      row.deleted = true;
    } catch (e) {
      // Clover may refuse to delete a plan with history: switch it off instead
      try { await recurring(`/plans/${plan.id}`, { method: 'PUT', body: { active: false } }); row.deactivated = true; } catch {}
      row.error = String(e.message).slice(0, 160);
    }
    report.push(row);
  }
  cache.delete('plans'); sdel('c:plans').catch(() => {});
  subsCache.clear(); sdelPrefix('subs:').catch(() => {});
  return { plans: report };
}

// ---------- Staff sign-in with their Clover employee PIN ----------
// Clover returns each employee's PIN to the merchant's own API token (as
// unhashedPin, or pin on some accounts). Only compared here, never sent on.
function employeeRole(e) {
  const r = String(e.role || '').toUpperCase();
  if (e.isOwner || r === 'OWNER' || r === 'ADMIN') return 'owner';
  if (r === 'MANAGER') return 'manager';
  return 'staff';
}
async function employees() {
  return cached('employees', 5 * 60 * 1000, async () => list(await platform('/employees?limit=500')).filter((e) => !e.deletedTime));
}
export async function employeeByPin(pin) {
  const want = String(pin || '').trim();
  if (!/^\d{3,8}$/.test(want) || !isLive()) return null;
  const match = (list0) => list0.find((e) => String(e.unhashedPin || '') === want || String(e.pin || '') === want);
  let e = match(await employees());
  if (!e) { cache.delete('employees'); sdel('c:employees').catch(() => {}); e = match(await employees()); } // someone just added
  return e ? { id: e.id, name: e.nickname || e.name || 'Staff', role: employeeRole(e) } : null;
}
// For the status check: can WashPass read employee PINs at all? (counts only)
export async function employeePinCheck() {
  const all = await employees();
  return { employees: all.length, withPin: all.filter((e) => e.unhashedPin || (e.pin && /^\d+$/.test(String(e.pin)))).length, roles: all.reduce((m, e) => { const r = employeeRole(e); m[r] = (m[r] || 0) + 1; return m; }, {}) };
}

// ---------- Copy a wash's setup between Clover accounts (Settings, owner) ----------
// Export from one account (live demo, or a wash moving off another system),
// import into another (sandbox test merchant, a new wash). Copies the wash
// packages and prices, the Vehicle Type sizes, the floor mats item, the
// membership plans and WashPass's own settings. Nothing about customers,
// cards or payments is ever copied.
export async function exportSetup() {
  const c = cfg();
  const [items, groups, plans, st] = await Promise.all([
    platform('/items?expand=categories,modifierGroups&limit=500').then(list),
    platform('/modifier_groups?expand=modifiers&limit=100').then(list),
    recurring('/plans').then(list),
    platform(`/customers?filter=${encodeURIComponent(`lastName=${SETTINGS_KEY}`)}&expand=metadata&limit=1`)
      .then((d) => { try { return { ...DEFAULT_SETTINGS(), ...JSON.parse(list(d)[0]?.metadata?.note || '{}') }; } catch { return DEFAULT_SETTINGS(); } }),
  ]);
  const want = c.category.toLowerCase();
  const washes = items.filter((it) => list(it.categories).some((cat) => (cat.name || '').toLowerCase() === want) && !it.hidden && it.priceType !== 'VARIABLE' && (it.price || 0) > 0);
  const mat = items.find((x) => /^\s*(floor\s+)?mats?\s*$/i.test(x.name || '') && (x.price || 0) > 0);
  const hasSuv = (x) => list(x.modifiers).some((m) => /\bsuv\b/i.test(m.name || ''));
  const size = groups.find((x) => /vehicle\s*type/i.test(x.name || '') && hasSuv(x)) || groups.find(hasSuv);
  const { perms: _p, ...rest } = st;
  return {
    washpassSetup: 1,
    from: { env: c.env, merchantId: c.mid, at: new Date().toISOString() },
    category: c.category,
    washes: washes.map((w) => ({ name: w.name, price: w.price, sizes: list(w.modifierGroups).some((g) => size && g.id === size.id) })),
    mat: mat ? { name: mat.name, price: mat.price } : null,
    sizes: size ? { name: size.name, options: list(size.modifiers).map((m) => ({ name: m.name, price: m.price || 0 })) } : null,
    plans: offered(plans).map((p) => ({ name: p.name, amount: p.amount, interval: p.interval || 'MONTH' })),
    settings: { ...rest, perms: st.perms || null },
  };
}

export async function importSetup(s) {
  if (!s || s.washpassSetup !== 1) throw Object.assign(new Error('That file isn\'t a WashPass setup export.'), { status: 400 });
  const c = cfg();
  const report = [];
  const note = (msg) => report.push(msg);
  const byName = (arr, n) => arr.find((x) => (x.name || '').trim().toLowerCase() === String(n).trim().toLowerCase());

  // Category
  const cats = list(await platform('/categories?limit=200'));
  let cat = byName(cats, s.category || c.category);
  if (!cat) { cat = await platform('/categories', { method: 'POST', body: { name: s.category || c.category } }); note(`Category "${cat.name}" created`); }

  // Wash items
  const items = list(await platform('/items?expand=categories&limit=500'));
  const washIds = [];
  for (const w of s.washes || []) {
    let it = byName(items, w.name);
    if (!it) { it = await platform('/items', { method: 'POST', body: { name: w.name, price: w.price, priceType: 'FIXED' } }); note(`Wash "${w.name}" ${money0(w.price)} created`); }
    else if (it.price !== w.price) { await platform(`/items/${it.id}`, { method: 'POST', body: { price: w.price } }); note(`Wash "${w.name}" price set to ${money0(w.price)}`); }
    if (!list(it.categories).some((x) => x.id === cat.id)) {
      await platform('/category_items', { method: 'POST', body: { elements: [{ category: { id: cat.id }, item: { id: it.id } }] } });
    }
    washIds.push({ id: it.id, sizes: w.sizes !== false });
  }

  // Floor mats
  if (s.mat && !byName(items, s.mat.name)) {
    await platform('/items', { method: 'POST', body: { name: s.mat.name, price: s.mat.price, priceType: 'FIXED' } });
    note(`"${s.mat.name}" ${money0(s.mat.price)} created`);
  }

  // Vehicle sizes (modifier group on every wash)
  if (s.sizes) {
    const groups = list(await platform('/modifier_groups?expand=modifiers&limit=100'));
    let g = byName(groups, s.sizes.name);
    if (!g) { g = await platform('/modifier_groups', { method: 'POST', body: { name: s.sizes.name } }); g.modifiers = []; note(`Sizes "${g.name}" created`); }
    for (const o of s.sizes.options || []) {
      if (!byName(list(g.modifiers), o.name)) await platform(`/modifier_groups/${g.id}/modifiers`, { method: 'POST', body: { name: o.name, price: o.price } });
    }
    const link = washIds.filter((w) => w.sizes).map((w) => ({ modifierGroup: { id: g.id }, item: { id: w.id } }));
    if (link.length) await platform('/item_modifier_groups', { method: 'POST', body: { elements: link } }).catch((e) => note(`Couldn't attach sizes to every wash: ${e.message}`));
  }

  // Membership plans
  const have = list(await recurring('/plans'));
  for (const p of s.plans || []) {
    if (byName(have, p.name)) continue;
    await recurring('/plans', { method: 'POST', body: { name: p.name, amount: p.amount, interval: p.interval || 'MONTH', intervalCount: 1, active: true } });
    note(`Plan "${p.name}" ${money0(p.amount)}/mo created`);
  }

  // WashPass settings
  if (s.settings) { await saveSettings(s.settings); note('WashPass settings copied'); }

  // Fresh reads everywhere
  ['packages', 'sizes', 'plans', 'matPrice'].forEach((k) => { cache.delete(k); sdel(`c:${k}`).catch(() => {}); });
  return { report: report.length ? report : ['Everything was already there. Nothing to change.'] };
}
const money0 = (c) => `$${((c || 0) / 100).toFixed(2)}`;

// Test account only: copy the live account's setup straight into the sandbox
// test merchant (server holds both key sets), no export file needed.
let copying = false;
export async function copySetupFromLive() {
  if (configuredEnv() !== 'sandbox') throw Object.assign(new Error('Only works while WashPass is on the test account.'), { status: 400 });
  if (!process.env.CLOVER_API_TOKEN || !process.env.CLOVER_MERCHANT_ID) throw Object.assign(new Error('The live account keys are missing.'), { status: 400 });
  if (copying) throw Object.assign(new Error('A copy is already running.'), { status: 409 });
  copying = true;
  let snap;
  try {
    forceEnv('production');
    try { snap = await exportSetup(); } finally { forceEnv(null); }
    const r = await importSetup(snap);
    return { ...r, copied: { washes: snap.washes.length, plans: snap.plans.length, sizes: snap.sizes?.options.length || 0, mats: Boolean(snap.mat) } };
  } finally { copying = false; forceEnv(null); }
}

// Clover prints its own order slip on the device (no WashPass barcode, but the
// plate is the title and the note says what to collect)
export async function printOrderViaClover(orderId) {
  const deviceId = await resolveDevice(cfg().printDevice);
  const body = { orderRef: { id: orderId } };
  if (deviceId) body.deviceRef = { id: deviceId };
  const ev = await platform('/print_event', { method: 'POST', body });
  return { ok: true, printEventId: ev?.id || null, state: ev?.state || null };
}

// Cash at the counter: record a cash payment on the ticket in Clover
let cashTender = null;
export async function payCash(orderId) {
  if (!cashTender) {
    const t = list(await platform('/tenders'));
    cashTender = t.find((x) => x.labelKey === 'com.clover.tender.cash') || t.find((x) => /cash/i.test(x.label || ''));
    if (!cashTender) throw new CloverError('Cash', 400, 'No Cash tender in Clover (Setup > Tenders).');
  }
  const o = await platform(`/orders/${orderId}`);
  let amount = o.total ?? 0;
  if (!(amount > 0)) {
    // Older tickets made before totals were set: add up the lines
    const t = await ticketDetail(orderId);
    amount = t.total || t.beforeTax || 0;
    if (amount > 0) await platform(`/orders/${orderId}`, { method: 'POST', body: { total: amount } }).catch(() => {});
  }
  if (!(amount > 0)) throw new CloverError('Cash', 400, 'Nothing to collect on this ticket.');
  const pay = await platform(`/orders/${orderId}/payments`, { method: 'POST', body: { order: { id: orderId }, tender: { id: cashTender.id }, amount, result: 'SUCCESS' } });
  return { ok: true, paymentId: pay?.id || null, amount };
}

// ---------- Membership sign-up at the counter, rung as an in-store sale ----------
// One Clover order per sign-up: the plan as a $X item ("Deluxe Unlimited -
// first month"), order type "Membership sign-up", so the dashboard reports it
// with in-store card sales. The device then takes the card on this order.
// The "<plan> - first month" item a sign-up rings up as
async function planFirstMonthItem(plan) {
  const itemName = `${plan.name} - first month`;
  return cached(`planItem:${plan.id}:${plan.amount}`, 60 * 60 * 1000, async () => {
    const items = list(await platform('/items?limit=500'));
    let it = items.find((x) => (x.name || '').trim().toLowerCase() === itemName.toLowerCase());
    if (!it) it = await platform('/items', { method: 'POST', body: { name: itemName, price: plan.amount, priceType: 'FIXED', defaultTaxRates: false } });
    else if (it.price !== plan.amount) await platform(`/items/${it.id}`, { method: 'POST', body: { price: plan.amount } });
    return { id: it.id };
  });
}

// A joining car's ticket: the order already holds the first month and the
// included wash. Set its total (with tax) for the card charge.
export async function prepJoinOrder(orderId) {
  const o = await platform(`/orders/${orderId}`);
  if (isPaid(o)) throw new CloverError('Sign-up', 409, 'This ticket is already paid.');
  const lis = list(await platform(`/orders/${orderId}/line_items?expand=modifications`));
  const rows = lis.map((l) => ({ itemId: l.item?.id || null, amount: (l.price ?? 0) + list(l.modifications).reduce((t, m) => t + (m.amount ?? 0), 0) }));
  const sub = rows.reduce((t, r) => t + r.amount, 0);
  const tax = await taxFor(rows).catch(() => 0);
  const total = sub + tax;
  await platform(`/orders/${orderId}`, { method: 'POST', body: { total } }).catch(() => {});
  return { orderId, amount: total };
}

// After the first month is paid on the joining ticket: it's now today's member wash
export async function finishJoinOrder(orderId, planName) {
  const o = await platform(`/orders/${orderId}`);
  const care = String(o.note || '').split(CARE_SEP)[1];
  await platform(`/orders/${orderId}`, { method: 'POST', body: { note: `${NOTE.MEMBER} · NO CHARGE · joined ${String(planName || '').replace(/[·|]/g, ' ').slice(0, 40)} · ${TAG}${care ? `${CARE_SEP}${care}` : ''}` } });
}

// "Didn't join": the joining ticket becomes a plain wash ticket again
export async function unjoinTicket(orderId, employeeId = null) {
  const o = await platform(`/orders/${orderId}`);
  const lis = list(await platform(`/orders/${orderId}/line_items`));
  const noteLine = lis.map((l) => String(l.note || '')).find((n) => / \(included with /.test(n));
  const packageName = noteLine ? noteLine.split(' (included with ')[0] : null;
  const extras = await ticketExtras(orderId);
  await deleteTicket(orderId);
  return createTicket({ plate: o.title, packageName, payFull: false, sizeId: extras.sizeId, mats: extras.mats, localPrint: true, employeeId });
}

export async function signupOrder({ plate, planId, employeeId = null }) {
  const plans = await getPlans();
  const plan = plans.find((p) => p.id === planId);
  if (!plan) throw new CloverError('Sign-up', 400, 'That plan is no longer available.');
  const item = await planFirstMonthItem(plan);
  const customer = (await findCustomerByPlate(plate)) || await ensureCustomer(plate);
  const orderType = await orderTypeFor('SIGNUP');
  const order = await platform('/orders', {
    method: 'POST',
    body: {
      title: plate, state: 'open', note: `Membership sign-up: ${plan.name} · ${TAG}`,
      customers: [{ id: customer.id }],
      ...(orderType ? { orderType: { id: orderType } } : {}),
      ...(employeeId ? { employee: { id: employeeId } } : {}),
    },
  });
  await platform(`/orders/${order.id}/line_items`, { method: 'POST', body: { item: { id: item.id } } });
  const tax = await taxFor([{ itemId: item.id, amount: plan.amount }]).catch(() => 0);
  const total = plan.amount + tax;
  await platform(`/orders/${order.id}`, { method: 'POST', body: { total } }).catch(() => {});
  return { orderId: order.id, amount: total, plan: plan.name };
}


// ---------- Demo memberships (test account only) ----------
// Show the whole membership workflow before Clover turns on card saving: a
// "Demo sign-up" makes the plate a member with no card and no charge. Never
// active on a live account.
export const demoOn = () => cloverEnv() === 'sandbox';
async function demoMembers() { return (await sget('demoMembers').catch(() => null))?.value || {}; }
async function saveDemo(all) { await sset('demoMembers', all, 365 * 86400); }

export async function demoJoin({ plate, planId, name, email, phone, status = 'member' }) {
  if (!demoOn()) throw new CloverError('Demo', 403, 'Demo sign-ups only work on the test account.');
  const plans = await getPlans();
  const plan = plans.find((p) => p.id === planId);
  if (!plan) throw new CloverError('Demo', 400, 'That plan is no longer available.');
  const customer = (await findCustomerByPlate(plate)) || await ensureCustomer(plate);
  const since = new Date().toISOString().slice(0, 10);
  const all = await demoMembers();
  all[plate] = { planId: plan.id, planName: plan.name, amount: plan.amount, since, status, name: name || null, email: email || null, phone: phone || null, customerId: customer.id };
  await saveDemo(all);
  lookupCache.delete(plate);
  return { plan: plan.name, amount: plan.amount, nextCharge: nextChargeFrom(since), email: email || null, phone: phone || null };
}

export async function demoRemove(plate) {
  const all = await demoMembers();
  delete all[plate];
  await saveDemo(all);
}

// The welcome message a member gets (shown as a preview in demo mode)
export function welcomeMessage({ plate, plan, amount, nextCharge, email, business }) {
  const $ = (c) => `$${(Number(c || 0) / 100).toFixed(2)}`;
  return {
    to: email || '(no email given)',
    subject: `Welcome to ${plan} at ${business || 'the car wash'}`,
    body: `You're in! ${plate} is now on ${plan}: unlimited washes for ${$(amount)} a month.\n\nToday's charge: ${$(amount)}. Next charge: ${nextCharge || 'in one month'}, then every month on the same day until you cancel.\n\nJust drive up: we recognize your plate. One member wash a day.\n\nCancel anytime at the counter. Cancelling stops future charges; paid time isn't refunded.`,
  };
}
