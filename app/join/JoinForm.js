'use client';
import { useEffect, useRef, useState } from 'react';
import './join.css';
import { plateKey, showPlate } from '../../lib/plates';

const money = (c) => '$' + ((c || 0) / 100).toFixed(2);
const ordinal = (n) => { if (!n) return 'same day'; const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const longDate = (iso) => (iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : 'next month');
// Same rule as the server: today's New York date, same day next month (clamped to month end)
function billing() {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()).split('-').map(Number);
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  const nd = Math.min(d, new Date(Date.UTC(ny, nm, 0)).getUTCDate());
  return { billingDay: d, nextCharge: `${ny}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}` };
}
const fmt = (p) => showPlate(p);
const SDK = {
  production: 'https://checkout.clover.com/sdk.js',
  sandbox: 'https://checkout.sandbox.dev.clover.com/sdk.js',
};
const FIELDS = [
  ['CARD_NUMBER', 'card-number', 'Card number'],
  ['CARD_DATE', 'card-date', 'Expiry'],
  ['CARD_CVV', 'card-cvv', 'CVV'],
  ['CARD_POSTAL_CODE', 'card-zip', 'ZIP'],
];

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Could not load the secure card form'));
    document.head.appendChild(s);
  });
}

export default function JoinForm({ plate: rawPlate, planId: startPlan, kiosk, exp, sig }) {
  const plate = rawPlate ? plateKey(rawPlate) : '';
  const [cfg, setCfg] = useState(null);
  const [planId, setPlanId] = useState(startPlan);
  const [changing, setChanging] = useState(!startPlan);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const bill = billing();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);
  const cloverRef = useRef(null);
  const mounted = useRef(false);

  useEffect(() => {
    fetch('/api/join').then((r) => r.json()).then((d) => {
      if (d.error) throw new Error(d.error);
      setCfg(d);
      if (!d.plans.find((p) => p.id === startPlan) && d.plans[0]) setPlanId(d.plans[0].id);
    }).catch((e) => setErr(e.message));
  }, [startPlan]);

  // Mount Clover's secure card fields. Card data is typed into Clover's
  // iframes and never reaches this page or our server.
  useEffect(() => {
    if (!cfg?.live || mounted.current) return;
    mounted.current = true;
    const { env, publicKey, merchantId } = cfg.clover;
    if (!publicKey) { setErr('Card form not set up yet (missing public key).'); return; }
    loadScript(SDK[env] || SDK.production).then(() => {
      const clover = new window.Clover(publicKey, { merchantId });
      const elements = clover.elements();
      const style = {
        body: { fontFamily: 'Barlow, system-ui, sans-serif' },
        input: { fontSize: '17px', padding: '0' },
      };
      for (const [type, id] of FIELDS) elements.create(type, style).mount(`#${id}`);
      cloverRef.current = clover;
    }).catch((e) => setErr(e.message));
  }, [cfg]);

  const plan = cfg?.plans.find((p) => p.id === planId);

  async function submit(e) {
    e.preventDefault();
    setErr('');
    if (!consent) { setErr('Please agree to the monthly charge.'); return; }
    setBusy(true);
    try {
      let token = null;
      if (cfg.live) {
        if (!cloverRef.current) throw new Error('Card form is still loading.');
        const r = await cloverRef.current.createToken();
        if (r.errors && Object.keys(r.errors).length) throw new Error(Object.values(r.errors).join(' '));
        token = r.token;
      }
      const res = await fetch('/api/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, plate, planId, name, email, phone, consent, exp, sig }),
      });
      const d = await res.json();
      if (d.error) throw new Error(String(d.error).replace(/^[^:]+ failed \(\d+\): /, ''));
      setDone(d);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  }

  if (!plate) return <main className="j-wrap"><div className="card"><h1 className="cond">Missing plate</h1><p>Ask the greeter to show the QR code again.</p></div></main>;

  if (done) {
    return (
      <main className="j-wrap">
        <div className="card j-done">
          <div className="check" aria-hidden="true">✓</div>
          <h1 className="cond">You&apos;re in</h1>
          <p className="j-plate cond">{fmt(plate)}</p>
          <p>{done.plan} · {money(done.amount)} charged today. Today&apos;s wash is covered.</p>
          {!done.subscriptionError && done.nextCharge && (
            <div className="j-renew">
              <b>Next charge: {money(done.amount)} on {longDate(done.nextCharge)}</b>
              <span>Then on the {ordinal(done.billingDay)} of every month, to the card you just used. To cancel, tell the wash at least 7 days before your next charge.</span>
            </div>
          )}
          {done.subscriptionError && <p className="err">Payment went through, but the monthly plan didn&apos;t start. Staff will fix it: {done.subscriptionError}</p>}
          {done.demo && <p className="lbl">Demo mode: no card was charged.</p>}
          {kiosk
            ? <a className="go" href={`/?plate=${encodeURIComponent(plate)}`} style={{ display: 'block', textAlign: 'center', marginTop: 12, textDecoration: 'none' }}>Back to greeter</a>
            : <p className="lbl">Show this screen to the greeter if asked.</p>}
        </div>
      </main>
    );
  }

  return (
    <main className="j-wrap">
      {kiosk && (
        <a className="kiosk-x" href={`/?plate=${encodeURIComponent(plate)}`} aria-label="Cancel, back to the greeter">✕ Cancel</a>
      )}
      <div className="j-top j-brand"><img src="/hoboken-logo-dark.jpg" alt={cfg?.business || 'Car Wash'} /><span className="cond">Unlimited Club</span></div>
      <form className="card" onSubmit={submit}>
        <p className="lbl">Membership for</p>
        <p className="j-plate cond">{fmt(plate)}</p>

        <div className="j-plans">
          {!cfg && !err && <p className="lbl">Loading plans…</p>}
          {/* The plan picked at the greeter comes in selected; the list only
              opens if they ask to change it. Test plans stay hidden. */}
          {cfg && (changing ? cfg.plans.filter((p) => !/test/i.test(p.name) || p.id === startPlan) : cfg.plans.filter((p) => p.id === planId)).map((p) => (
            <button key={p.id} type="button" aria-pressed={p.id === planId} onClick={() => { setPlanId(p.id); setChanging(false); }}>
              <span>{p.name}</span><b>{money(p.amount)}/mo</b>
            </button>
          ))}
          {cfg && !changing && (
            <button type="button" className="linkbtn j-change" onClick={() => setChanging(true)}>Change plan</button>
          )}
        </div>

        <label className="lbl" htmlFor="nm">Name</label>
        <input id="nm" name="name" className="field" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
        <label className="lbl" htmlFor="em" style={{ marginTop: 10, display: 'block' }}>Email for receipts</label>
        <input id="em" name="email" className="field" type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <label className="lbl" htmlFor="ph" style={{ marginTop: 10, display: 'block' }}>Mobile (optional, helps us find you if you change cars)</label>
        <input id="ph" name="tel" className="field" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />

        <p className="lbl" style={{ marginTop: 14 }}>Card</p>
        {cfg?.live ? (
          <div className="j-card">
            {FIELDS.map(([, id, label]) => (
              <div key={id} className={`j-f ${id}`}><span>{label}</span><div id={id} className="j-frame" /></div>
            ))}
          </div>
        ) : (
          <div className="j-demo">Demo mode: no card needed. Tap the button to see the flow.</div>
        )}

        <label className="j-consent">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>
            I authorize {cfg?.business || 'the wash'} to save this card with Clover and charge {plan ? money(plan.amount) : 'the plan price'} today,
            then on the {ordinal(bill.billingDay)} of every month (next charge {longDate(bill.nextCharge)}) until I cancel.
            Membership covers one car: {fmt(plate)}.
          </span>
        </label>

        <details className="j-terms">
          <summary>Membership terms</summary>
          <ul>
            <li>Covers one car, the plate above, for the wash package your plan includes. {cfg?.dailyLimit === 0 ? '' : 'One member wash per day.'}</li>
            <li>Billed monthly on the same day you join, to this card, until you cancel.</li>
            <li>To cancel, tell the greeter or the cashier at least 7 days before your next charge. The current month isn&apos;t prorated.</li>
            <li>If a monthly payment fails, the membership pauses until the card is updated.</li>
            <li>Change cars? The staff can move your membership to a new plate.</li>
          </ul>
        </details>

        {err && <div className="err">{err}</div>}
        <button className="go" type="submit" disabled={busy || !plan} style={{ width: '100%', marginTop: 8 }}>
          {busy ? 'Processing…' : plan ? `Join for ${money(plan.amount)}/mo` : 'Join'}
        </button>
        <p className="lbl" style={{ textAlign: 'center', marginTop: 10 }}>Secure payment by Clover.</p>
      </form>
    </main>
  );
}
