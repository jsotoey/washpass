'use client';
// Offline mode. Each device keeps a small copy of the member list (plates,
// plan, status) and knows when the internet is down. While offline the
// greeter types plates, looks members up from the copy, prints an OFFLINE
// slip, and the counter rings the wash up in Clover Register (which works
// without internet). Visits made offline are sent to WashPass when the
// connection comes back.
import { useEffect, useState } from 'react';

const PACK = 'wp_offline_pack';
const QUEUE = 'wp_offline_queue';
const subs = new Set();
let state = { offline: false, since: null, packAt: null, queued: 0 };
let started = false;
let failStreak = 0;

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const emit = () => subs.forEach((f) => f(state));
const pin = () => { try { return localStorage.getItem('wp_pin') || ''; } catch { return ''; } };

function setOffline(off) {
  if (off === state.offline) return;
  state = { ...state, offline: off, since: off ? Date.now() : null };
  emit();
  if (!off) { flushQueue(); refreshPack(); }
}

// A fetch that never reached the server (no internet, DNS, timeout)
export const isNetError = (e) => e && (e.name === 'TypeError' || e.name === 'AbortError' || /Failed to fetch|NetworkError|Load failed|network/i.test(String(e.message)));

export function reportNetError() { failStreak += 1; if (failStreak >= 1) setOffline(true); }
export function reportNetOk() { failStreak = 0; setOffline(false); }

async function ping() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { setOffline(true); return; }
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(`/api/version?ping=${Date.now()}`, { cache: 'no-store', signal: ctl.signal });
    if (r.ok) reportNetOk(); else if (r.status >= 500) reportNetError();
  } catch { reportNetError(); } finally { clearTimeout(t); }
}

export async function refreshPack() {
  if (state.offline || !pin()) return;
  try {
    const r = await fetch('/api/offline', { cache: 'no-store', headers: { 'x-staff-pin': pin() } });
    const d = await r.json();
    if (r.ok && !d.error) { write(PACK, d); state = { ...state, packAt: d.at }; emit(); }
  } catch {}
}

export async function flushQueue() {
  const q = read(QUEUE, []);
  if (!q.length || !pin()) return;
  try {
    const r = await fetch('/api/offline', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin() }, body: JSON.stringify({ visits: q }) });
    if (r.ok) {
      const sent = new Set(q.map((v) => v.ref));
      write(QUEUE, read(QUEUE, []).filter((v) => !sent.has(v.ref)));
      state = { ...state, queued: read(QUEUE, []).length }; emit();
    }
  } catch {}
}

function start() {
  if (started || typeof window === 'undefined') return;
  started = true;
  const p = read(PACK, null);
  state = { ...state, packAt: p?.at || null, queued: read(QUEUE, []).length };
  window.addEventListener('offline', () => setOffline(true));
  window.addEventListener('online', () => ping());
  ping();
  refreshPack();
  // Check the connection every 20s (every 8s while offline, to come back fast);
  // refresh the member copy every 5 minutes
  let n = 0;
  setInterval(() => { n += 1; if (state.offline || n % 3 === 0) ping(); }, 8000);
  setInterval(refreshPack, 5 * 60 * 1000);
  // Pages and the plate reader saved for offline use
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}

export function useOffline() {
  const [s, setS] = useState(state);
  useEffect(() => { start(); setS(state); subs.add(setS); return () => subs.delete(setS); }, []);
  return s;
}

// Lookup from the saved member list, in the same shape as /api/lookup
export function localLookup(plate) {
  const p = read(PACK, null);
  if (!p) return null;
  const m = p.members.find((x) => x.plate === plate);
  const status = !m ? 'regular' : m.status === 'ACTIVE' ? 'member' : 'payfail';
  return {
    plate, offline: true, packAt: p.at,
    packages: p.packages, sizes: p.sizes || [], plans: [], matPrice: 0,
    status, punches: 0, pendingPunches: 0, loyaltyWashes: p.loyaltyWashes || 10,
    membership: m ? { planName: m.plan, covers: m.covers, active: m.status === 'ACTIVE' } : null,
    customer: null, history: null, careNote: null, memberWashUsed: false,
  };
}

// A car checked in while offline; ref is printed on the slip
export function queueVisit(v) {
  const ref = `OFF${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const q = read(QUEUE, []);
  q.push({ ...v, ref, time: Date.now() });
  write(QUEUE, q.slice(-500));
  state = { ...state, queued: q.length }; emit();
  return ref;
}

export function OfflineBar({ s }) {
  if (!s.offline) return s.queued ? <div className="offbar sync">Sending {s.queued} offline visit{s.queued > 1 ? 's' : ''}…</div> : null;
  const age = s.packAt ? Math.round((Date.now() - s.packAt) / 60000) : null;
  return (
    <div className="offbar" role="status">
      <b>OFFLINE</b> · Type plates · Ring up in Clover Register
      <span>{age === null ? 'No member list saved on this device' : `Members as of ${age < 1 ? 'just now' : `${age} min ago`}`}</span>
    </div>
  );
}
