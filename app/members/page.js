'use client';
import { useEffect, useState } from 'react';
import { showPlate } from '../../lib/plates';

const money = (c) => '$' + ((c || 0) / 100).toFixed(2);
const fmt = (p) => showPlate(p);
const day = (iso) => (iso ? new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');

export default function Members() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [pin, setPin] = useState('');
  const [q, setQ] = useState('');
  const [owner, setOwner] = useState(false);

  async function load(p) {
    setErr('');
    let res, j;
    try {
      res = await fetch('/api/members', { headers: { 'x-staff-pin': p ?? (localStorage.getItem('wp_pin') || '') } });
      j = await res.json();
    } catch { setErr('Couldn\'t reach Clover. Try again.'); return; }
    if (res.status === 401) { setErr('Enter the staff PIN.'); return; }
    if (j.error) { setErr(j.error); return; }
    setRows(j.members); setOwner(j.owner !== false);
  }
  useEffect(() => { load(); }, []);

  const shown = (rows || []).filter((r) => !q || (r.plate + ' ' + r.name).toUpperCase().includes(q.toUpperCase().replace(/\s/g, '')) || r.name.toUpperCase().includes(q.toUpperCase()));
  const active = (rows || []).filter((r) => r.status === 'ACTIVE');
  const monthly = active.reduce((t, r) => t + (r.amount || 0), 0);

  return (
    <>
      <div className="bar"><div className="brand cond"><i />Members</div><a href="/" style={{ color: '#b9cadb' }}>Back to greeter</a></div>
      <main style={{ maxWidth: 900, margin: '0 auto', padding: 16 }}>
        {err && (
          <form className="card" onSubmit={(e) => { e.preventDefault(); localStorage.setItem('wp_pin', pin); load(pin); }}>
            <p className="err">{err}</p>
            <input className="field" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} aria-label="Staff PIN" />
            <button className="go" type="submit" style={{ marginTop: 10 }}>Open</button>
          </form>
        )}
        {!rows && !err && <div className="card" style={{ color: '#667' }}>Loading members from Clover…</div>}
        {rows && (
          <div className="card">
            <h2 className="cond" style={{ margin: '0 0 4px' }}>{active.length} active{owner ? ` · ${money(monthly)}/month` : ''}</h2>
            <input className="field" placeholder="Search plate or name" value={q} onChange={(e) => setQ(e.target.value)} style={{ margin: '10px 0' }} />
            <table className="mtable" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 15 }}>
              <thead><tr style={{ textAlign: 'left', color: '#667' }}><th>Plate</th><th>Name</th><th>Plan</th><th>Joined</th><th>Next charge</th><th>Status</th></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.subscriptionId} style={{ borderTop: '1px solid #e3e8ef' }}>
                    <td className="cond" style={{ padding: '8px 4px', fontSize: 18 }}>{fmt(r.plate)}</td>
                    <td className="m-name">{r.name}</td>
                    <td className="m-plan">{r.plan}{r.amount != null ? ` · ${money(r.amount)}` : ''}</td>
                    <td className="m-joined">{day(r.joined)}</td>
                    <td className="m-next">{r.status === 'ACTIVE' ? `Next ${day(r.nextCharge)}` : ''}</td>
                    <td style={{ color: r.status === 'ACTIVE' ? 'var(--ok)' : r.status === 'CANCELLED' ? '#667' : 'var(--bad)' }}>{r.status.toLowerCase()}</td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={6} style={{ padding: 12, color: '#667' }}>No members yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </>
  );
}
