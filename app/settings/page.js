'use client';
import { useEffect, useState } from 'react';

const pin = () => { try { return localStorage.getItem('wp_pin') || ''; } catch { return ''; } };
const HOURS = Array.from({ length: 12 }, (_, h) => h);
const hourLabel = (h) => (h === 0 ? 'Midnight' : h < 12 ? `${h} AM` : 'Noon');

export default function Settings() {
  const [s, setS] = useState(null);
  const [plans, setPlans] = useState([]);
  const [ownerPinSet, setOwnerPinSet] = useState(false);
  const [ownerPin, setOwnerPin] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/settings', { headers: { 'x-staff-pin': pin() } }).then((r) => r.json()).then((d) => {
      if (d.error) { setErr(d.error === 'Wrong or missing staff PIN' ? 'Open the greeter and enter the staff PIN first.' : d.error); return; }
      setS(d.settings); setPlans(d.plans); setOwnerPinSet(d.ownerPinSet && !d.owner);
    }).catch((e) => setErr(e.message));
  }, []);

  const set = (k, v) => setS((x) => ({ ...x, [k]: v }));
  const setPlan = (name, v) => setS((x) => ({ ...x, planLimits: { ...(x.planLimits || {}), [name]: v } }));

  async function save(e) {
    e.preventDefault(); setBusy(true); setErr(''); setMsg('');
    try {
      const r = await fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin(), 'x-owner-pin': ownerPin }, body: JSON.stringify(s) });
      const d = await r.json();
      if (d.error) throw new Error(String(d.error).replace(/^[^:]+ failed \(\d+\): /, ''));
      setS(d.settings); setMsg('Saved. The greeter picks it up within 30 seconds.');
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  }

  return (
    <>
      <div className="bar"><div className="brand cond"><i />Settings</div><div style={{ display: 'flex', gap: 16 }}><a href={process.env.NEXT_PUBLIC_SITE_URL || 'https://hoboken-site.vercel.app'} target="_blank" rel="noopener" style={{ color: '#c6ef6a' }}>Our website ↗</a><a href="/" style={{ color: '#b9cadb' }}>Back to greeter</a></div></div>
      <main style={{ maxWidth: 640, margin: '0 auto', padding: 16 }}>
        {err && <p className="err">{err}</p>}
        {s && (
          <form className="card set" onSubmit={save}>
            <h3 className="cond">Memberships</h3>
            <label className="set-row">
              <span><b>Member washes per day</b><small>Applies to every plan unless set below. 0 = no daily limit.</small></span>
              <input className="field" type="number" min="0" max="10" value={s.memberWashesPerDay} onChange={(e) => set('memberWashesPerDay', e.target.value)} />
            </label>
            {plans.map((name) => (
              <label className="set-row" key={name}>
                <span><b>{name}</b><small>Washes per day for this plan. Blank = use the number above.</small></span>
                <input className="field" type="number" min="0" max="10" placeholder="—" value={s.planLimits?.[name] ?? ''} onChange={(e) => setPlan(name, e.target.value)} />
              </label>
            ))}

            <h3 className="cond">Loyalty</h3>
            <label className="set-row">
              <span><b>Paid washes for a free one</b><small>10 means the 11th wash is free.</small></span>
              <input className="field" type="number" min="2" max="30" value={s.loyaltyWashes} onChange={(e) => set('loyaltyWashes', e.target.value)} />
            </label>

            <h3 className="cond">Day and screen</h3>
            <label className="set-row">
              <span><b>New day starts at</b><small>Daily limits and Today&apos;s tickets reset at this time.</small></span>
              <select className="field" value={s.dayStartHour} onChange={(e) => set('dayStartHour', e.target.value)}>
                {HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
              </select>
            </label>
            <div className="set-row" style={{ display: 'block' }}>
              <span><b>Business hours</b><small>Drives the How busy chart. 24-hour time, like 9:00 and 17:45.</small></span>
              <div className="hours-grid">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => {
                  const v = (s.hours && s.hours[i]) || ['', ''];
                  const setH = (k, val) => set('hours', { ...(s.hours || {}), [i]: k === 0 ? [val, v[1]] : [v[0], val] });
                  return (
                    <div key={d} className="hours-row">
                      <span>{d}</span>
                      <input className="field" value={v[0]} placeholder="9:00" onChange={(e) => setH(0, e.target.value)} />
                      <span className="hours-to">to</span>
                      <input className="field" value={v[1]} placeholder="17:45" onChange={(e) => setH(1, e.target.value)} />
                    </div>
                  );
                })}
              </div>
            </div>
            <label className="set-row">
              <span><b>Close $0 tickets at the greeter</b><small>Member and free-loyalty washes with nothing to pay are marked paid when the slip prints. Off: the customer stops at the counter and the cashier taps Pay on the $0 order. Tickets with an upcharge (large vehicle, mats) always go to the cashier.</small></span>
              <select className="field" value={s.autoCloseZero ? '1' : '0'} onChange={(e) => set('autoCloseZero', e.target.value === '1')}>
                <option value="0">Off, cashier closes them</option>
                <option value="1">On, closed automatically</option>
              </select>
            </label>
            <label className="set-row">
              <span><b>Lock the greeter after</b><small>Asks for the staff PIN again after this much time with no taps.</small></span>
              <select className="field" value={s.lockMinutes} onChange={(e) => set('lockMinutes', e.target.value)}>
                {[2, 5, 10, 15, 30, 60, 0].map((m) => <option key={m} value={m}>{m ? `${m} minutes` : 'Never'}</option>)}
              </select>
            </label>

            {ownerPinSet && (
              <label className="set-row">
                <span><b>Owner PIN</b><small>Needed to save changes.</small></span>
                <input className="field" type="password" inputMode="numeric" value={ownerPin} onChange={(e) => setOwnerPin(e.target.value)} />
              </label>
            )}
            {msg && <p className="ok-msg">{msg}</p>}
            <button className="go" type="submit" disabled={busy} style={{ width: '100%', marginTop: 12 }}>{busy ? 'Saving…' : 'Save settings'}</button>
            <p className="lbl" style={{ marginTop: 10 }}>Settings are saved in this wash&apos;s Clover account.</p>
          </form>
        )}
      </main>
    </>
  );
}
