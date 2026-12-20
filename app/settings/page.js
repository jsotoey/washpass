'use client';
import { useEffect, useState } from 'react';

const pin = () => { try { return localStorage.getItem('wp_pin') || ''; } catch { return ''; } };
const HOURS = Array.from({ length: 12 }, (_, h) => h);
const hourLabel = (h) => (h === 0 ? 'Midnight' : h < 12 ? `${h} AM` : 'Noon');

export default function Settings() {
  const [s, setS] = useState(null);
  const [plans, setPlans] = useState([]);
  const [cfgEnv, setCfgEnv] = useState('');
  const [ownerPinSet, setOwnerPinSet] = useState(false);
  const [permLabels, setPermLabels] = useState({});
  const [me, setMe] = useState(null);
  const [ownerPin, setOwnerPin] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [cleanup, setCleanup] = useState(null); // null | 'ask' | 'running' | result
  const [copy, setCopy] = useState(null); // export/import status
  const [taxPct, setTaxPct] = useState('6.625');
  const [taxMsg, setTaxMsg] = useState('');

  useEffect(() => {
    fetch('/api/settings', { headers: { 'x-staff-pin': pin() } }).then((r) => r.json()).then((d) => {
      if (d.error) { setErr(d.error === 'Wrong or missing staff PIN' ? 'Open the greeter and enter the staff PIN first.' : d.error); return; }
      setS(d.settings); setPlans(d.plans); setCfgEnv(d.env || ''); setOwnerPinSet(d.ownerPinSet && !d.owner); setPermLabels(d.permLabels || {}); setMe(d.me);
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


            <label className="set-row">
              <span><b>Where new members sign up</b><small>At the counter: the greeter prints a slip marked with the plan, the cashier scans it and the customer dips their card. On their phone: the greeter shows a QR code and the customer enters their card themselves (more self-serve).</small></span>
              <select className="field" value={s.joinAt === 'phone' ? 'phone' : 'counter'} onChange={(e) => set('joinAt', e.target.value)}>
                <option value="counter">At the counter (slip + card dip)</option>
                <option value="phone">On their phone (QR code)</option>
              </select>
            </label>

            <label className="set-row">
              <span><b>Suggest memberships on the slip</b><small>Prints &ldquo;Ask about Unlimited&rdquo; for regulars who&apos;d save money with a plan, so the cashier can pitch it.</small></span>
              <select className="field" value={s.upsellOnSlip === false ? '0' : '1'} onChange={(e) => set('upsellOnSlip', e.target.value === '1')}>
                <option value="1">On</option>
                <option value="0">Off</option>
              </select>
            </label>

            <h3 className="cond">Cash monthly pass</h3>
            <label className="set-row">
              <span><b>Offer a cash pass</b><small>For customers without a card on file (cab drivers, prepaid cards). Paid at the counter, no automatic charges.</small></span>
              <select className="field" value={s.cashPassEnabled === false ? '0' : '1'} onChange={(e) => set('cashPassEnabled', e.target.value === '1')}>
                <option value="1">On</option>
                <option value="0">Off</option>
              </select>
            </label>
            <label className="set-row">
              <span><b>Pass lasts</b><small>30 days from the day they pay, or until the end of the calendar month.</small></span>
              <select className="field" value={s.cashPassLength || '30days'} onChange={(e) => set('cashPassLength', e.target.value)}>
                <option value="30days">30 days</option>
                <option value="month">Calendar month</option>
              </select>
            </label>
            <label className="set-row">
              <span><b>Pass price</b><small>Blank = the same price as the monthly plan they pick.</small></span>
              <input className="field" type="number" min="0" step="0.01" placeholder="Same as plan" value={s.cashPassPrice == null ? '' : (s.cashPassPrice / 100).toFixed(2)} onChange={(e) => set('cashPassPrice', e.target.value === '' ? null : Math.round(Number(e.target.value) * 100))} />
            </label>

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
              <span><b>After printing a slip</b><small>How long the greeter shows the slip message before going back to the Scan button.</small></span>
              <select className="field" value={s.autoNext ?? 4} onChange={(e) => set('autoNext', e.target.value)}>
                {[2, 4, 6, 10, 0].map((n) => <option key={n} value={n}>{n ? `${n} seconds` : 'Stay until tapped'}</option>)}
              </select>
            </label>
            <label className="set-row">
              <span><b>Weather</b><small>Rain chance in the top bar. The wash closes in the rain, so owners like it.</small></span>
              <select className="field" value={s.showWeather || 'owner'} onChange={(e) => set('showWeather', e.target.value)}>
                <option value="owner">Owner only</option>
                <option value="all">Everyone</option>
                <option value="off">Off</option>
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
            <h3 className="cond">Who can do what</h3>
            <p className="lbl" style={{ margin: '0 0 6px' }}>Everyone signs in with their own Clover employee PIN. Roles come from Clover: Employee = staff, Manager = manager, Admin = owner.{me ? ` You're signed in as ${me.name} (${me.role}).` : ''}</p>
            {Object.entries(permLabels).map(([k, label]) => (
              <label className="set-row" key={k}>
                <span><b>{label}</b>{k === 'deleteTicket' && <small>Anyone can still delete within the grace time below, to fix a mistake right away.</small>}</span>
                <select className="field" value={s.perms?.[k] || 'manager'} onChange={(e) => set('perms', { ...(s.perms || {}), [k]: e.target.value })}>
                  {k !== 'settings' && <option value="staff">Everyone</option>}
                  <option value="manager">Managers and owner</option>
                  <option value="owner">Owner only</option>
                </select>
              </label>
            ))}
            <label className="set-row">
              <span><b>Grace time to delete a mistake</b><small>Anyone can delete a ticket this soon after starting it. After that, it follows the rule above.</small></span>
              <select className="field" value={s.perms?.deleteGraceMin ?? 10} onChange={(e) => set('perms', { ...(s.perms || {}), deleteGraceMin: Number(e.target.value) })}>
                {[0, 2, 5, 10, 15, 30].map((m) => <option key={m} value={m}>{m ? `${m} minutes` : 'None'}</option>)}
              </select>
            </label>

            <h3 className="cond">Sales tax</h3>
            <div className="set-row" style={{ display: 'block' }}>
              <span><b>Sales tax rate</b><small>Sets the default tax in Clover for every wash and add-on (NJ is 6.625%). Check with the accountant what's taxable.</small></span>
              <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
                <input className="field" style={{ maxWidth: 120 }} inputMode="decimal" value={taxPct} onChange={(e) => setTaxPct(e.target.value)} />
                <span>%</span>
                <button type="button" className="ghost" onClick={async () => {
                  setTaxMsg('Saving…');
                  try {
                    const r = await fetch(`/api/setup?tax=${encodeURIComponent(taxPct)}`, { method: 'PUT', headers: { 'x-staff-pin': pin(), 'x-owner-pin': ownerPin } });
                    const d = await r.json();
                    if (d.error) throw new Error(d.error);
                    setTaxMsg(`Clover default tax set to ${d.percent}%.`);
                  } catch (e2) { setTaxMsg(e2.message); }
                }}>Save tax</button>
              </div>
              {taxMsg && <small>{taxMsg}</small>}
            </div>

            <h3 className="cond">Copy this setup</h3>
            <div className="set-row" style={{ display: 'block' }}>
              <span><b>Export or import the wash setup</b><small>Wash packages and prices, vehicle sizes, floor mats, membership plans and these settings. Use it to move to a new Clover account (test or a new wash). Never copies customers, cards or payments.</small></span>
              <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                <button type="button" className="ghost" onClick={async () => {
                  setCopy({ busy: 'Exporting…' });
                  try {
                    const r = await fetch('/api/setup', { headers: { 'x-staff-pin': pin(), 'x-owner-pin': ownerPin } });
                    const d = await r.json();
                    if (d.error) throw new Error(d.error);
                    const blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' });
                    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `washpass-setup-${d.from?.env || 'export'}.json`; a.click();
                    setCopy({ msg: `Exported ${d.washes.length} washes, ${d.plans.length} plans${d.sizes ? `, ${d.sizes.options.length} sizes` : ''}.` });
                  } catch (e2) { setCopy({ err: e2.message }); }
                }}>Export setup</button>
                {cfgEnv === 'sandbox' && <button type="button" className="ghost" onClick={async () => {
                  setCopy({ busy: 'Copying the live setup into the test account…' });
                  try {
                    const r = await fetch('/api/setup?copy=live', { method: 'POST', headers: { 'x-staff-pin': pin(), 'x-owner-pin': ownerPin } });
                    const d = await r.json();
                    if (d.error) throw new Error(d.error);
                    setCopy({ list: d.report });
                  } catch (e2) { setCopy({ err: e2.message }); }
                }}>Copy from live account</button>}
                <label className="ghost" style={{ display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>
                  Import setup…
                  <input type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={async (e) => {
                    const f = e.target.files?.[0]; e.target.value = '';
                    if (!f) return;
                    setCopy({ busy: 'Importing…' });
                    try {
                      const body = await f.text();
                      const r = await fetch('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin(), 'x-owner-pin': ownerPin }, body });
                      const d = await r.json();
                      if (d.error) throw new Error(d.error);
                      setCopy({ list: d.report });
                    } catch (e2) { setCopy({ err: e2.message }); }
                  }} />
                </label>
              </div>
              {copy?.busy && <p className="lbl">{copy.busy}</p>}
              {copy?.msg && <p className="lbl">{copy.msg}</p>}
              {copy?.err && <p className="err">{copy.err}</p>}
              {copy?.list && <ul className="lbl" style={{ margin: '8px 0 0', paddingLeft: 18 }}>{copy.list.map((x, i) => <li key={i}>{x}</li>)}</ul>}
            </div>

            <h3 className="cond">Test data</h3>
            <div className="set-row" style={{ display: 'block' }}>
              <span><b>Remove test plans</b><small>Cancels every membership on a plan with TEST in its name, then deletes those plans from Clover. Past payments stay in Clover&apos;s records.</small></span>
              {cleanup === null && <button type="button" className="ghost" style={{ marginTop: 8 }} onClick={() => setCleanup('ask')}>Remove test plans…</button>}
              {cleanup === 'ask' && (
                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  <button type="button" className="ghost" onClick={() => setCleanup(null)}>Keep them</button>
                  <button type="button" className="go" style={{ background: '#b42318', color: '#fff' }} onClick={async () => {
                    setCleanup('running');
                    try {
                      const r = await fetch('/api/cleanup', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin(), 'x-owner-pin': ownerPin }, body: JSON.stringify({ confirm: 'REMOVE' }) });
                      const d = await r.json();
                      setCleanup(d.error ? { error: d.error } : d);
                    } catch (e2) { setCleanup({ error: e2.message }); }
                  }}>Yes, remove them</button>
                </div>
              )}
              {cleanup === 'running' && <p className="lbl">Removing…</p>}
              {cleanup && typeof cleanup === 'object' && (
                cleanup.error ? <p className="err">{cleanup.error}</p> : (
                  <div className="lbl" style={{ marginTop: 8 }}>
                    {cleanup.plans.length === 0 && <p>No test plans left.</p>}
                    {cleanup.plans.map((p) => (
                      <p key={p.plan}><b>{p.plan}</b>: {p.cancelled} membership{p.cancelled === 1 ? '' : 's'} cancelled · {p.deleted ? 'plan deleted' : p.deactivated ? 'plan switched off (Clover kept it for its history)' : `plan not removed: ${p.error}`}{p.failed.length ? ` · ${p.failed.length} couldn't be cancelled` : ''}</p>
                    ))}
                  </div>
                )
              )}
            </div>

            {msg && <p className="ok-msg">{msg}</p>}
            <button className="go" type="submit" disabled={busy} style={{ width: '100%', marginTop: 12 }}>{busy ? 'Saving…' : 'Save settings'}</button>
            <p className="lbl" style={{ marginTop: 10 }}>Settings are saved in this wash&apos;s Clover account.</p>
          </form>
        )}
      </main>
    </>
  );
}
