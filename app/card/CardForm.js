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
  const [onFile, setOnFile] = useState(null); // email Clover has for them
  const [editEmail, setEditEmail] = useState(false);
  const [done, setDone] = useState(null);
  const ref = useRef(null);
  const mounted = useRef(false);
  const expired = !exp || Number(exp) < Date.now();

  useEffect(() => { fetch('/api/join').then((r) => r.json()).then(setCfg).catch((e) => setErr(e.message)); }, []);
  useEffect(() => {
    if (expired) return;
    fetch('/api/card', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plate, exp, sig }) })
      .then((r) => r.json()).then((d) => { if (d.email) { setOnFile(d.email); setEmail(d.email); } else setEditEmail(true); })
      .catch(() => setEditEmail(true));
  }, [plate, exp, sig, expired]);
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
    } catch (e2) { setErr(String(e2.message || e2).replace(/^[^:]+ failed \(\d+\): /, '')); } finally { setBusy(false); }
  }

  const back = kiosk && <a className="go" href={`/?plate=${encodeURIComponent(plate)}`} onClick={(e) => { const b = greeterBase(); if (b) { e.preventDefault(); location.href = `${b}/?plate=${encodeURIComponent(plate)}`; } }} style={{ display: 'block', textAlign: 'center', marginTop: 12, textDecoration: 'none' }}>Back to greeter</a>;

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
      {kiosk && (
        <a className="kiosk-x" href={`/?plate=${encodeURIComponent(plate)}`} onClick={(e) => { const b = greeterBase(); if (b) { e.preventDefault(); location.href = `${b}/?plate=${encodeURIComponent(plate)}`; } }} aria-label="Cancel, back to the greeter">✕ Cancel</a>
      )}
      <div className="j-top j-brand"><img src="/hoboken-logo-dark.jpg" alt={cfg?.business || 'Car Wash'} /><span className="cond">Update card</span></div>
      <form className="card" onSubmit={submit}>
        <p className="lbl">Membership for</p>
        <p className="j-plate cond">{showPlate(plate)}</p>
        {expired ? <p className="err">This link has expired. Ask the greeter for a new one.</p> : (
          <>
            <p className="lbl">New card. It replaces the card on file for your monthly charge.</p>
            {onFile && !editEmail ? (
              <div className="j-email">
                <span className="lbl" style={{ margin: 0 }}>Receipts go to</span>
                <b>{onFile}</b>
                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  <span className="lbl" style={{ margin: 0, color: '#2f7d4f', fontWeight: 700 }}>✓ That's right</span>
                  <button type="button" className="linkbtn" onClick={() => setEditEmail(true)} style={{ padding: 0 }}>Change email</button>
                </div>
              </div>
            ) : (
              <>
                <label className="lbl" htmlFor="em" style={{ display: 'block' }}>{onFile ? 'New email for receipts' : 'Email for the receipt'}</label>
                <input id="em" className="field" type="email" autoComplete="email" inputMode="email" value={email} autoFocus={Boolean(onFile)}
                  onChange={(e) => setEmail(e.target.value)} placeholder="you@email.com" style={{ marginBottom: 12 }} />
              </>
            )}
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
