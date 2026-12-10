'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { showPlate } from '../../lib/plates';
import './queue.css';

// Pickup board for the key window: who has paid, whose keys go back.
// Big tiles, refreshes every 5 seconds, chimes when a car gets paid.
const pin = () => { try { return localStorage.getItem('wp_pin') || ''; } catch { return ''; } };
const clock = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });

function chime() {
  try {
    const a = new (window.AudioContext || window.webkitAudioContext)();
    [880, 1320].forEach((f, i) => {
      const o = a.createOscillator(); const g = a.createGain();
      o.frequency.value = f; o.connect(g); g.connect(a.destination);
      const t = a.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.start(t); o.stop(t + 0.4);
    });
  } catch {}
}

export default function Queue() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [sound, setSound] = useState(false);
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
      <div className="q-meta">{t.tag === 'MEMBER' ? 'Member' : t.tag === 'FREEWASH' ? 'Free wash' : t.tag === 'MEMBERPAID' ? 'Member extra wash' : 'Paid wash'}{t.wash ? ` · ${t.wash}` : ''} · {clock(t.time)}</div>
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
        <button type="button" className={`q-sound ${sound ? 'on' : ''}`} onClick={() => { setSound((s) => !s); if (!sound) chime(); }}>
          {sound ? '🔔 Chime on' : '🔕 Tap for chime'}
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
