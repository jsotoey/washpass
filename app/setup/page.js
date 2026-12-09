'use client';
import { useEffect, useState } from 'react';

const money = (c) => '$' + ((c || 0) / 100).toFixed(2);

export default function Setup() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [pin, setPin] = useState('');

  async function load(p) {
    setErr('');
    const res = await fetch('/api/status', { headers: { 'x-staff-pin': p ?? (localStorage.getItem('wp_pin') || '') } });
    const j = await res.json();
    if (res.status === 401) { setErr('Enter the staff PIN.'); return; }
    setD(j);
  }
  useEffect(() => { load(); }, []);

  const Row = ({ ok, children }) => (
    <li style={{ margin: '6px 0' }}><b style={{ color: ok ? 'var(--ok)' : 'var(--bad)' }}>{ok ? 'OK' : 'Missing'}</b> {children}</li>
  );

  return (
    <>
      <div className="bar"><div className="brand cond"><i />WashPass setup</div><a href="/" style={{ color: '#b9cadb' }}>Back to greeter</a></div>
      <main style={{ maxWidth: 760, margin: '0 auto', padding: 16 }}>
        {err && (
          <form className="card" onSubmit={(e) => { e.preventDefault(); localStorage.setItem('wp_pin', pin); load(pin); }}>
            <p className="err">{err}</p>
            <input className="field" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} aria-label="Staff PIN" />
            <button className="go" type="submit" style={{ marginTop: 10 }}>Check</button>
          </form>
        )}
        {d && (
          <div className="card">
            <h2 className="cond" style={{ marginTop: 0 }}>Mode: {d.mode === 'live' ? `Live (${d.env})` : 'Demo (sample data)'}</h2>
            <ul style={{ paddingLeft: 18 }}>
              {Object.entries(d.keys).map(([k, v]) => <Row key={k} ok={v}>{k}{k === 'CLOVER_PRINT_DEVICE_ID' ? ' (optional)' : ''}</Row>)}
            </ul>
            {Object.entries(d.checks).map(([k, v]) => (
              <div key={k} style={{ borderTop: '1px solid var(--line)', paddingTop: 10, marginTop: 10 }}>
                <b>{k}</b>: {v.ok ? 'working' : <span style={{ color: 'var(--bad)' }}>{v.error}</span>}
                {k === 'merchant' && v.ok && <span> · {v.name}</span>}
                {k === 'devices' && v.ok && (
                  <ul>{v.devices.map((x) => <li key={x.id}><code>{x.id}</code> · {x.name} {x.serial ? `(${x.serial})` : ''}</li>)}</ul>
                )}
                {k === 'packages' && v.ok && <ul>{v.packages.map((p) => <li key={p.name}>{p.name} · {money(p.price)} {p.id ? '' : '(default, not from Clover)'}</li>)}</ul>}
                {k === 'plans' && v.ok && v.note && <p className="err">{v.note}</p>}
                {k === 'plans' && v.ok && <ul>{v.plans.map((p) => <li key={p.id}>{p.name} · {money(p.amount)}/mo</li>)}</ul>}
              </div>
            ))}
            <p className="lbl" style={{ marginTop: 14 }}>To print slips on the Mini, put its id or serial number into CLOVER_PRINT_DEVICE_ID in Vercel, then redeploy.</p>
          </div>
        )}
      </main>
    </>
  );
}
