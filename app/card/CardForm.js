'use client';
import { useEffect, useRef, useState } from 'react';
import '../join/join.css';
import { showPlate } from '../../lib/plates';

const SDK = { production: 'https://checkout.clover.com/sdk.js', sandbox: 'https://checkout.sandbox.dev.clover.com/sdk.js' };
const FIELDS = [['CARD_NUMBER', 'card-number', 'Card number'], ['CARD_DATE', 'card-date', 'Expiry'], ['CARD_CVV', 'card-cvv', 'CVV'], ['CARD_POSTAL_CODE', 'card-zip', 'ZIP']];
function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Could not load the secure card form'));
    document.head.appendChild(s);
  });
}

export default function CardForm({ plate, exp, sig, kiosk }) {
  const [cfg, setCfg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(null);
  const ref = useRef(null);
  const mounted = useRef(false);
  const expired = !exp || Number(exp) < Date.now();

  useEffect(() => { fetch('/api/join').then((r) => r.json()).then(setCfg).catch((e) => setErr(e.message)); }, []);
  useEffect(() => {
    if (!cfg?.live || mounted.current || expired) return;
    mounted.current = true;
    const { env, publicKey, merchantId } = cfg.clover;
    loadScript(SDK[env] || SDK.production).then(() => {
      const clover = new window.Clover(publicKey, { merchantId });
      const el = clover.elements();
      for (const [type, id] of FIELDS) el.create(type, { input: { fontSize: '17px' } }).mount(`#${id}`);
      ref.current = clover;
    }).catch((e) => setErr(e.message));
  }, [cfg, expired]);

  async function submit(e) {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const r = await ref.current.createToken();
      if (r.errors && Object.keys(r.errors).length) throw new Error(Object.values(r.errors).join(' '));
      const res = await fetch('/api/card', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: r.token, plate, exp, sig, email }) });
      const d = await res.json();
      if (d.error) throw new Error(String(d.error).replace(/^[^:]+ failed \(\d+\): /, ''));
      setDone(d);
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  }

  const back = kiosk && <a className="go" href={`/?plate=${encodeURIComponent(plate)}`} style={{ display: 'block', textAlign: 'center', marginTop: 12, textDecoration: 'none' }}>Back to greeter</a>;

  if (done) return (
    <main className="j-wrap"><div className="card j-done">
      <div className="check" aria-hidden="true">✓</div>
      <h1 className="cond">Card updated</h1>
      <p className="j-plate cond">{showPlate(plate)}</p>
      <p>{done.brand || 'New card'}{done.last4 ? ` ending ${done.last4}` : ''} will be charged from your next monthly payment on.{done.restarted ? ' Your membership is active again.' : ''}</p>
      {back}
    </div></main>
  );

  return (
    <main className="j-wrap">
      <div className="j-top cond">{cfg?.business || 'Car Wash'} · Update card</div>
      <form className="card" onSubmit={submit}>
        <p className="lbl">Membership for</p>
        <p className="j-plate cond">{showPlate(plate)}</p>
        {expired ? <p className="err">This link has expired. Ask the greeter for a new one.</p> : (
          <>
            <p className="lbl">New card. It replaces the card on file for your monthly charge.</p>
            <label className="j-f" style={{ display: 'block', marginBottom: 10 }}>
              <span>Email for the receipt</span>
              <input className="field" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@email.com" />
            </label>
            <div className="j-card">
              {FIELDS.map(([, id, label]) => (<div key={id} className={`j-f ${id}`}><span>{label}</span><div id={id} className="j-frame" /></div>))}
            </div>
            {err && <p className="err">{err}</p>}
            <button className="go" type="submit" disabled={busy || !cfg?.live} style={{ width: '100%' }}>{busy ? 'Saving…' : 'Save new card'}</button>
            <p className="lbl" style={{ textAlign: 'center' }}>Card details go straight to Clover. The wash never sees your card number.</p>
          </>
        )}
        {back}
      </form>
    </main>
  );
}
