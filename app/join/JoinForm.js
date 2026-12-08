'use client';
import { useEffect, useRef, useState } from 'react';
import './join.css';

const money = (c) => '$' + ((c || 0) / 100).toFixed(2);
const fmt = (p) => (p && p.length > 3 ? p.slice(0, 3) + ' ' + p.slice(3) : p);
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

export default function JoinForm({ plate: rawPlate, planId: startPlan }) {
  const plate = String(rawPlate).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const [cfg, setCfg] = useState(null);
  const [planId, setPlanId] = useState(startPlan);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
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
        body: JSON.stringify({ token, plate, planId, name, email, consent }),
      });
      const d = await res.json();
      if (d.error) throw new Error(d.error);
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
          <p>{done.plan} · {money(done.amount)} charged today, then monthly. Today&apos;s wash is covered.</p>
          {done.subscriptionError && <p className="err">Payment went through, but the monthly plan didn&apos;t start. Staff will fix it: {done.subscriptionError}</p>}
          {done.demo && <p className="lbl">Demo mode: no card was charged.</p>}
          <p className="lbl">Show this screen to the greeter if asked.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="j-wrap">
      <div className="j-top cond">{cfg?.business || 'Car Wash'} · Unlimited Club</div>
      <form className="card" onSubmit={submit}>
        <p className="lbl">Membership for</p>
        <p className="j-plate cond">{fmt(plate)}</p>

        <div className="j-plans">
          {!cfg && !err && <p className="lbl">Loading plans…</p>}
          {cfg?.plans.map((p) => (
            <button key={p.id} type="button" aria-pressed={p.id === planId} onClick={() => setPlanId(p.id)}>
              <span>{p.name}</span><b>{money(p.amount)}/mo</b>
            </button>
          ))}
        </div>

        <label className="lbl" htmlFor="nm">Name</label>
        <input id="nm" className="field" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
        <label className="lbl" htmlFor="em" style={{ marginTop: 10, display: 'block' }}>Email for receipts</label>
        <input id="em" className="field" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />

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
            I authorize {cfg?.business || 'the wash'} to save this card with Clover and charge {plan ? money(plan.amount) : 'the plan price'} today
            and every month until I cancel. Membership covers one car: {fmt(plate)}.
          </span>
        </label>

        {err && <div className="err">{err}</div>}
        <button className="go" type="submit" disabled={busy || !plan} style={{ width: '100%', marginTop: 8 }}>
          {busy ? 'Processing…' : plan ? `Join for ${money(plan.amount)}/mo` : 'Join'}
        </button>
        <p className="lbl" style={{ textAlign: 'center', marginTop: 10 }}>Secure payment by Clover. Cancel anytime at the wash.</p>
      </form>
    </main>
  );
}
