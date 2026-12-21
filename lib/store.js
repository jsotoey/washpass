import { cloverEnv } from './env';
// WashPass data store: a small shared cache (Upstash Redis over REST) so every
// server instance shares what Clover already told us, instead of each one
// asking Clover again. Clover stays the source of truth; this only remembers.
// With no database configured, every call quietly does nothing and WashPass
// works exactly as before.

const url = () => (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
const token = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';

export function storeOn() { return Boolean(url() && token()); }

async function cmd(args, timeoutMs = 800) {
  if (!storeOn()) return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url(), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      cache: 'no-store',
      signal: ctl.signal,
    });
    if (!res.ok) return null;
    const d = await res.json();
    return d?.result ?? null;
  } catch {
    return null; // a slow or missing store never slows WashPass down
  } finally {
    clearTimeout(t);
  }
}

// Live and test accounts never share cached data or logs
const pfx = () => (cloverEnv() === 'sandbox' ? 'wp:sb:' : 'wp:');

// Returns { value, at } or null
export async function sget(key) {
  const raw = await cmd(['GET', pfx() + key]);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

// Keep for up to ttlSec (default a day); callers decide what counts as fresh
export async function sset(key, value, ttlSec = 86400) {
  await cmd(['SET', pfx() + key, JSON.stringify({ value, at: Date.now() }), 'EX', String(ttlSec)]);
}

export async function sdel(...keys) {
  if (!keys.length) return;
  await cmd(['DEL', ...keys.map((k) => pfx() + k)]);
}

export async function sdelPrefix(prefix) {
  const keys = await cmd(['KEYS', `${pfx()}${prefix}*`]);
  if (Array.isArray(keys) && keys.length) await cmd(['DEL', ...keys]);
}

export async function ping() {
  if (!storeOn()) return { on: false };
  const t = Date.now();
  const r = await cmd(['PING'], 2000);
  return { on: true, ok: r === 'PONG', ms: Date.now() - t };
}

// Lists (the activity log): newest first, kept for keepDays
export async function spush(key, value, keepDays = 400) {
  const r = await cmd(['LPUSH', pfx() + key, JSON.stringify(value)], 1500);
  if (r !== null) await cmd(['EXPIRE', pfx() + key, String(keepDays * 86400)]);
  return r !== null;
}
export async function slist(key, max = 500) {
  const raw = await cmd(['LRANGE', pfx() + key, '0', String(max - 1)], 2000);
  if (!Array.isArray(raw)) return null;
  return raw.map((x) => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean);
}

// A small job queue (slips for the Clover device to print): add at the head,
// take from the tail, so the oldest job prints first
export async function sqpush(key, value, ttlSec = 3600) {
  const r = await cmd(['LPUSH', pfx() + key, JSON.stringify(value)], 1500);
  if (r !== null) await cmd(['EXPIRE', pfx() + key, String(ttlSec)]);
  return r !== null;
}
export async function sqtake(key, max = 10) {
  const raw = await cmd(['RPOP', pfx() + key, String(max)], 1500);
  const arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return arr.map((x) => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean);
}
