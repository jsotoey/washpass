'use client';
// The iPad's greeter lives on its own address (its PIN is saved there); go
// back to that one, not to this page's domain
const greeterBase = () => {
  try {
    const b = new URLSearchParams(location.search).get('back') || '';
    return /^https:\/\/(washpass-two\.vercel\.app|washpass\.getfixro\.com)$/.test(b) ? b : '';
  } catch { return ''; }
};
import { useEffect, useRef, useState } from 'react';
import './join.css';
import Receipt from './Receipt';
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

// Wallet events come back in a few shapes; find the Clover token (clv_...)
function findToken(o, depth = 0) {
  if (!o || depth > 5) return null;
  if (typeof o === 'string') return /^clv_/.test(o) ? o : null;
  if (typeof o !== 'object') return null;
  for (const k of ['token', 'id', 'tokenRecieved', 'tokenReceived', 'tokenData', 'detail']) {
    const t = findToken(o[k], depth + 1);
    if (t) return t;
  }
  for (const k of Object.keys(o)) {
    const t = findToken(o[k], depth + 1);
    if (t) return t;
  }
  return null;
}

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
  const [wallets, setWallets] = useState({ apple: false, google: false });
  const [apNote, setApNote] = useState('');
  const [isApple, setIsApple] = useState(false);
  useEffect(() => { setIsApple(/iPhone|iPad|Macintosh/.test(navigator.userAgent)); }, []);
  // Latest form values for the wallet callbacks (they fire outside React)
  const live = useRef({});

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
      cloverRef.elements = elements;
      // Apple Pay sends its token to the window, once for the page
      window.addEventListener('paymentMethod', (ev) => {
        const t = findToken(ev?.detail) || findToken(ev);
        if (t) walletPay(t, 'apple');
      });
      setWalletsReady((n) => n + 1);
    }).catch((e) => setErr(e.message));
  }, [cfg]);

  const [walletsReady, setWalletsReady] = useState(0);
  // Wallet buttons. Re-made when the plan (and so the amount) changes.
  useEffect(() => {
    const clover = cloverRef.current, elements = cloverRef.elements;
    const p = cfg?.plans.find((x) => x.id === planId);
    if (!walletsReady || !clover || !elements || !p) return;
    const got = { apple: false, google: false };
    const gp = document.getElementById('gpay-btn');
    if (gp && cfg.wallets?.google) {
      gp.innerHTML = '';
      try {
        const btn = elements.create('PAYMENT_REQUEST_BUTTON', {
          paymentReqData: { total: { label: `${p.name} (first month)`, amount: p.amount }, options: { button: { buttonType: 'short' } } },
        });
        btn.mount('#gpay-btn');
        btn.addEventListener('paymentMethod', (ev) => {
          const t = findToken(ev);
          if (t) walletPay(t, 'google'); else setErr('Google Pay did not return a card. Use the card form below.');
        });
        got.google = true;
      } catch (e) { console.warn('Google Pay unavailable', e); }
    }
    const ap = document.getElementById('apay-btn');
    if (ap && cfg.wallets?.apple && window.ApplePaySession && window.ApplePaySession.canMakePayments?.()) {
      ap.innerHTML = '';
      try {
        const req = clover.createApplePaymentRequest({ amount: p.amount, countryCode: 'US', currencyCode: 'USD' });
        const btn = elements.create('PAYMENT_REQUEST_BUTTON_APPLE_PAY', {
          applePaymentRequest: req,
          sessionIdentifier: cfg.clover.merchantId,
        });
        btn.mount('#apay-btn');
        got.apple = true;
      } catch (e) { console.warn('Apple Pay unavailable', e); }
    }
    setWallets(got);
  }, [walletsReady, planId, cfg]);

  // Same path as a card: Clover saves it on file first, then charges month one,
  // then starts the plan. If Clover won't keep a wallet card on file, nothing
  // is charged and we ask for the card instead.
  async function walletPay(token, kind) {
    const v = live.current;
    const status = (ok) => { if (kind === 'apple') try { cloverRef.current?.updateApplePaymentStatus(ok ? 'success' : 'failed'); } catch {} };
    if (!v.consent || !v.name || !v.email) {
      status(false);
      setErr('Fill in your name and email and check the box first, then tap the button again.');
      return;
    }
    setErr(''); setBusy(true);
    try {
      const res = await fetch('/api/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, wallet: kind, plate: v.plate, planId: v.planId, name: v.name, email: v.email, phone: v.phone, consent: true, exp: v.exp, sig: v.sig }),
      });
      const d = await res.json();
      if (d.error) throw new Error(String(d.error).replace(/^[^:]+ failed \(\d+\): /, ''));
      status(true);
      setDone(d);
    } catch (e2) {
      status(false);
      setErr(`${kind === 'apple' ? 'Apple Pay' : 'Google Pay'} didn't go through: ${e2.message} Nothing was charged. Please use the card form below.`);
    } finally {
      setBusy(false);
    }
  }

  const plan = cfg?.plans.find((p) => p.id === planId);
  live.current = { plate, planId, name, email, phone, consent, exp, sig };
  const walletReady = consent && name.trim() && /@/.test(email);

  async function submit(e) {
    e.preventDefault();
    setErr('');
    if (!name.trim() || !/@/.test(email)) { setErr('Please add your name and email.'); return; }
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
    const r = done.receipt ? { ...done.receipt } : { business: cfg?.business || 'Hoboken Car Wash', plate, plan: done.plan, amount: done.amount, time: Date.now(), nextCharge: done.nextCharge, billingDay: done.billingDay };
    return (
      <main className="j-wrap">
        <Receipt r={r} url={done.receiptUrl || null} passUrl={done.passUrl || null} footer={(
          <>
            {done.subscriptionError && <p className="err">Payment went through, but the monthly plan didn&apos;t start. Staff will fix it: {done.subscriptionError}</p>}
            {done.demo && <p className="lbl">Demo mode: no card was charged.</p>}
            {kiosk && <a className="go" href={`/?plate=${encodeURIComponent(plate)}`} onClick={(e) => { const b = greeterBase(); if (b) { e.preventDefault(); location.href = `${b}/?plate=${encodeURIComponent(plate)}`; } }} style={{ display: 'block', textAlign: 'center', marginTop: 10, textDecoration: 'none' }}>Back to greeter</a>}
          </>
        )} />
      </main>
    );
  }

  return (
    <main className="j-wrap">
      {kiosk && (
        <a className="kiosk-x" href={`/?plate=${encodeURIComponent(plate)}`} onClick={(e) => { const b = greeterBase(); if (b) { e.preventDefault(); location.href = `${b}/?plate=${encodeURIComponent(plate)}`; } }} aria-label="Cancel, back to the greeter">✕ Cancel</a>
      )}
      <div className="j-top j-brand"><img src="/hoboken-logo-dark.jpg" alt={cfg?.business || 'Car Wash'} /><span className="cond">Unlimited Club</span></div>
      {/* Contact fields belong to their own form so iPhone autofill offers
          name, email and phone together instead of treating Name as the card name */}
      <form id="wp-contact" onSubmit={(e) => e.preventDefault()} style={{ display: 'none' }} />
      <form className="card" onSubmit={submit}>
        <div className="j-head">
          <div><p className="lbl">Membership for</p><p className="j-plate cond">{fmt(plate)}</p></div>
          {cfg && !changing && <button type="button" className="linkbtn j-change2" onClick={() => setChanging(true)}>Change plan</button>}
        </div>

        <div className="j-plans">
          {!cfg && !err && <p className="lbl">Loading plans…</p>}
          {/* The plan picked at the greeter comes in selected; the list only
              opens if they ask to change it. Test plans stay hidden. */}
          {cfg && (changing ? cfg.plans.filter((p) => !/test/i.test(p.name) || p.id === startPlan) : cfg.plans.filter((p) => p.id === planId)).map((p) => (
            <button key={p.id} type="button" aria-pressed={p.id === planId} onClick={() => { setPlanId(p.id); setChanging(false); }}>
              <span>{p.name}</span><b>{money(p.amount)}/mo</b>
            </button>
          ))}
        </div>

        <label className="sr" htmlFor="nm">Name</label>
        <input id="nm" form="wp-contact" name="name" className="field j-in" placeholder="Name" autoComplete="section-contact name" value={name} onChange={(e) => setName(e.target.value)} required />
        <label className="sr" htmlFor="em">Email for receipts</label>
        <input id="em" form="wp-contact" name="email" className="field j-in" placeholder="Email for receipts" type="email" inputMode="email" autoComplete="section-contact email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <label className="sr" htmlFor="ph">Mobile, optional</label>
        <input id="ph" form="wp-contact" name="tel" className="field j-in" placeholder="Mobile (optional)" type="tel" inputMode="tel" autoComplete="section-contact tel" value={phone} onChange={(e) => setPhone(e.target.value)} />

        {cfg?.live && (
          <div className="j-wallets">
            <div className="j-wallet-row">
              {!wallets.apple && (
                <button type="button" className="j-apay-demo" onClick={() => setApNote('Apple Pay')} aria-label="Apple Pay">
                  {isApple ? <><span aria-hidden="true">{'\uF8FF'}</span> Pay</> : 'Apple Pay'}
                </button>
              )}
              <div id="apay-btn" className="j-wallet" style={{ display: wallets.apple ? 'block' : 'none' }} />
              <div id="gpay-btn" className="j-wallet" style={{ display: wallets.google ? 'block' : 'none' }} />
              {!wallets.google && (
                <button type="button" className="j-apay-demo j-gpay-demo" onClick={() => setApNote('Google Pay')} aria-label="Google Pay">
                  <b className="g-g">G</b> Pay
                </button>
              )}
              {!walletReady && (
                <button type="button" className="j-wallet-cover" onClick={() => setErr('Fill in your name and email and check the box below first.')} aria-label="Fill in name, email and the agreement first" />
              )}
            </div>
            {apNote && (
              <p className="j-apay-note">{apNote} is turned off on this demo account. On your own Clover account, customers can join with {apNote} in one tap.</p>
            )}
            <p className="lbl j-or">or card</p>
          </div>
        )}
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
            Charge {plan ? money(plan.amount) : 'the plan price'} today, then on the {ordinal(bill.billingDay)} of each month
            (next {longDate(bill.nextCharge)}) until I cancel. Card saved with Clover. Covers {fmt(plate)} only.
          </span>
        </label>

        <details className="j-terms">
          <summary>Terms</summary>
          <ul>
            <li>Covers one car, the plate above, for the wash package your plan includes. {cfg?.dailyLimit === 0 ? '' : 'One member wash per day.'}</li>
            <li>Billed monthly on the same day you join, to this card, until you cancel.</li>
            <li>To cancel, tell the greeter or the cashier at least 7 days before your next charge. The current month isn&apos;t prorated.</li>
            <li>If a monthly payment fails, the membership pauses until the card is updated.</li>
            <li>Change cars? The staff can move your membership to a new plate.</li>
          </ul>
        </details>

        {err && <div className="err">{err}</div>}
        <button className="go" type="submit" disabled={busy || !plan} style={{ width: '100%', marginTop: 4 }}>
          {busy ? 'Processing…' : plan ? `Join for ${money(plan.amount)}/mo` : 'Join'}
        </button>
      </form>
    </main>
  );
}
