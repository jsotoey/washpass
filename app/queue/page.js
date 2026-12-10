'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { showPlate } from '../../lib/plates';
import './queue.css';

// Pickup board for the key window: who has paid, whose keys go back.
// Big tiles, refreshes every 5 seconds, chimes when a car gets paid.
const pin = () => { try { return localStorage.getItem('wp_pin') || ''; } catch { return ''; } };
const clock = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });

// One shared AudioContext. Browsers only let audio start after a user tap on
// the page, so when the chime was left on, the first tap anywhere arms it.
let ctx = null;
function audio() {
  if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
function chime() {
  const a = audio();
  if (!a) return;
  try {
    [880, 1320].forEach((f, i) => {
      const o = a.createOscillator(); const g = a.createGain();
      o.frequency.value = f; o.connect(g); g.connect(a.destination);
      const t = a.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.start(t); o.stop(t + 0.4);
    });
  } catch {}
}
const SOUND_KEY = 'wp_chime';
const savedSound = () => { try { return localStorage.getItem(SOUND_KEY) === '1'; } catch { return false; } };

export default function Queue() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [sound, setSound] = useState(false);
  const [armed, setArmed] = useState(true);
  const [busy, setBusy] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const seenPaid = useRef(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/queue', { headers: { 'x-staff-pin': pin() }, cache: 'no-store' });
      const j = await r.json();
      if (r.status === 401) { setErr('Unlock the greeter first (staff PIN), then reopen this page.'); return; }
      if (j.error) { setErr(j.error); return; }
      setErr('');
      const paidNow = new Set(j.tickets.filter((t) => t.paid && !t.keys).map((t) => t.id));
      if (seenPaid.current && sound && [...paidNow].some((id) => !seenPaid.current.has(id))) chime();
      seenPaid.current = paidNow;
      setRows(j.tickets);
    } catch { setErr('Can\'t reach Clover. Retrying…'); }
  }, [sound]);

  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, [load]);

  // Remember the chime across visits. If it was on, audio is blocked until the
  // first tap on this page load, so arm it on that tap.
  useEffect(() => {
    if (!savedSound()) return;
    setSound(true);
    const a = audio();
    if (a && a.state === 'running') return;
    setArmed(false);
    const arm = () => { const c = audio(); if (c) c.resume().then(() => setArmed(true)).catch(() => {}); };
    window.addEventListener('pointerdown', arm, { once: true });
    window.addEventListener('keydown', arm, { once: true });
    return () => { window.removeEventListener('pointerdown', arm); window.removeEventListener('keydown', arm); };
  }, []);

  function toggleSound() {
    const next = !sound;
    setSound(next);
    try { localStorage.setItem(SOUND_KEY, next ? '1' : '0'); } catch {}
    if (next) { setArmed(true); chime(); }
  }

  async function keys(id, on) {
    setBusy(id);
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, keys: on } : r)));
    try {
      await fetch('/api/queue', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin() }, body: JSON.stringify({ id, keys: on }) });
    } catch {}
    setBusy(null);
    load();
  }

  const all = rows || [];
  const unpaid = all.filter((t) => !t.paid && !t.keys);
  const ready = all.filter((t) => t.paid && !t.keys).sort((a, b) => (a.paidTime || 0) - (b.paidTime || 0));
  const done = all.filter((t) => t.keys);

  const Tile = ({ t, kind }) => (
    <div className={`q-tile ${kind}`}>
      <div className="q-plate">{showPlate(t.plate)}</div>
      <div className="q-meta">{t.tag === 'MEMBER' ? 'Member' : t.tag === 'FREEWASH' ? 'Free wash' : t.tag === 'MEMBERPAID' ? 'Member extra wash' : 'Regular wash'}{t.wash ? ` · ${t.wash}` : ''} · {clock(t.time)}</div>
      {t.care && <div className="q-care">🚗 {t.care}</div>}
      {kind === 'ready' && (
        <>
          <span className="q-paid">✓ PAID · ready for pickup</span>
          <button type="button" disabled={busy === t.id} onClick={() => keys(t.id, true)}>🔑 Give keys to owner</button>
        </>
      )}
      {kind === 'done' && (
        <>
        <span className="q-done-tag">Keys returned</span>
        <button type="button" className="undo" disabled={busy === t.id} onClick={() => keys(t.id, false)}>Undo</button>
        </>
      )}
    </div>
  );

  return (
    <div className="q-wrap">
      <header className="q-bar">
        <a href="/" className="q-brand">← WashPass</a>
        <h1>Return keys</h1>
        <button type="button" className={`q-sound ${sound ? 'on' : ''}`} onClick={toggleSound}>
          {sound ? (armed ? '🔔 Chime on' : '🔔 Chime on · tap to arm') : '🔕 Tap for chime'}
        </button>
      </header>
      {err && <div className="q-err">{err}</div>}
      {!rows && !err && <div className="q-empty">Loading today&apos;s tickets from Clover…</div>}
      {rows && (
        <main className="q-cols">
          <section>
            <h2 className="q-h ready">Paid · ready for pickup <b>{ready.length}</b></h2>
            {ready.length === 0 ? <p className="q-empty">No paid cars waiting.</p> : ready.map((t) => <Tile key={t.id} t={t} kind="ready" />)}
          </section>
          <section>
            <h2 className="q-h hold">Waiting to pay · hold keys <b>{unpaid.length}</b></h2>
            {unpaid.length === 0 ? <p className="q-empty">Nobody waiting to pay.</p> : unpaid.map((t) => <Tile key={t.id} t={t} kind="hold" />)}
          </section>
        </main>
      )}
      {done.length > 0 && (
        <details className="q-done" open={showDone} onToggle={(e) => setShowDone(e.target.open)}>
          <summary>Keys returned to owner today ({done.length})</summary>
          <div className="q-done-list">{done.map((t) => <Tile key={t.id} t={t} kind="done" />)}</div>
        </details>
      )}
    </div>
  );
}
