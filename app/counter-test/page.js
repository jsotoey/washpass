'use client';
import { useEffect, useState } from 'react';
import { inCloverApp, saveCardOnDevice } from '../../lib/native';

// Test page: start a membership with one dip/tap on a Clover device.
function getPin() { try { return localStorage.getItem('wp_pin') || ''; } catch { return ''; } }

export default function CounterTest() {
  const [pin, setPin] = useState('');
  const [devices, setDevices] = useState(null);
  const [plans, setPlans] = useState([]);
  const [serial, setSerial] = useState('');
  const [planId, setPlanId] = useState('');
  const [plate, setPlate] = useState('');
  const [busy, setBusy] = useState('');
  const [out, setOut] = useState(null);

  async function load(p = pin) {
    setBusy('Checking devices…'); setOut(null);
    try {
      const r = await fetch('/api/counter', { headers: { 'x-staff-pin': p } });
      const d = await r.json();
      if (d.error) { setOut(d); return; }
      setDevices(d.devices); setPlans(d.plans || []);
      const on = d.devices.find((x) => x.online) || d.devices[0];
      if (on) setSerial(on.serial);
      const test = (d.plans || []).find((x) => /test/i.test(x.name)) || (d.plans || [])[0];
      if (test) setPlanId(test.id);
    } catch (e) { setOut({ error: String(e) }); }
    finally { setBusy(''); }
  }

  useEffect(() => { const p = getPin(); setPin(p); if (p) load(p); }, []);

  // Inside the WashPass app on a Clover device: save the card right here
  async function runOnThisDevice() {
    setBusy('Tap, insert or swipe a card on this device…'); setOut(null);
    try {
      const v = await saveCardOnDevice();
      if (!v.ok || !v.token) { setOut(v); return; }
      setBusy('Card saved. Starting the membership…');
      const r = await fetch('/api/counter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin },
        body: JSON.stringify({ action: 'joinToken', token: v.token, plate, planId }),
      });
      setOut({ ...(await r.json()), card: v.last4 ? `•••• ${v.last4}` : null });
    } catch (e) { setOut({ error: String(e) }); }
    finally { setBusy(''); }
  }

  async function run(action) {
    setBusy(action === 'save' ? 'Waiting for a card on the device…' : 'Waiting for a card on the device… then starting the membership');
    setOut(null);
    try {
      const r = await fetch('/api/counter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin },
        body: JSON.stringify({ action, serial, planId, plate }),
      });
      setOut(await r.json());
    } catch (e) { setOut({ error: String(e) }); }
    finally { setBusy(''); }
  }

  const s = { wrap: { maxWidth: 520, margin: '0 auto', padding: '24px 18px', fontFamily: 'system-ui, sans-serif' },
    btn: { display: 'block', width: '100%', padding: '16px', fontSize: 18, fontWeight: 700, borderRadius: 12, border: 0, background: '#0b5cff', color: '#fff', marginTop: 12 },
    alt: { background: '#eef2f7', color: '#111' }, input: { width: '100%', padding: 12, fontSize: 18, borderRadius: 10, border: '1px solid #ccd', marginTop: 6, boxSizing: 'border-box' },
    label: { display: 'block', marginTop: 16, fontWeight: 600 } };

  return (
    <div style={s.wrap}>
      <h1 style={{ fontSize: 24 }}>Counter sign-up test</h1>
      <p style={{ color: '#555' }}>The customer taps or dips on the Clover device. WashPass only gets a card token back.</p>

      {!devices && (
        <>
          <label style={s.label}>Staff PIN</label>
          <input style={s.input} type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} />
          <button style={s.btn} disabled={!!busy} onClick={() => { try { localStorage.setItem('wp_pin', pin); } catch {} load(); }}>Check devices</button>
        </>
      )}

      {devices && (
        <>
          <label style={s.label}>Device</label>
          <select style={s.input} value={serial} onChange={(e) => setSerial(e.target.value)}>
            {devices.map((d) => <option key={d.serial} value={d.serial}>{d.model} {d.online ? '· ready' : '· not answering'}</option>)}
          </select>
          {devices.filter((d) => !d.online).map((d) => <p key={d.serial} style={{ color: '#a33', fontSize: 13 }}>{d.model}: {d.why}</p>)}

          <button style={{ ...s.btn, ...s.alt }} disabled={!!busy || !serial} onClick={() => run('save')}>1. Save a card only (no charge)</button>

          <label style={s.label}>Plate</label>
          <input style={s.input} value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} placeholder="T05AA" />
          <label style={s.label}>Plan</label>
          <select style={s.input} value={planId} onChange={(e) => setPlanId(e.target.value)}>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name} · ${(p.amount / 100).toFixed(2)}/mo</option>)}
          </select>
          <button style={s.btn} disabled={!!busy || !serial || !plate || !planId} onClick={() => run('join')}>2. Start membership</button>
          {inCloverApp() && <button style={s.btn} disabled={!!busy || !plate || !planId} onClick={runOnThisDevice}>Start membership on THIS device</button>}
          <button style={{ ...s.btn, ...s.alt }} disabled={!!busy} onClick={() => load()}>Recheck devices</button>
        </>
      )}

      {busy && <p style={{ marginTop: 18, fontWeight: 600 }}>{busy}</p>}
      {out && (
        <pre style={{ marginTop: 18, background: out.error ? '#fdecec' : '#ecfdf1', padding: 12, borderRadius: 10, whiteSpace: 'pre-wrap', fontSize: 13 }}>
          {JSON.stringify(out, null, 2)}
        </pre>
      )}
    </div>
  );
}
