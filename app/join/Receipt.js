'use client';
import { useEffect, useState } from 'react';
import { showPlate } from '../../lib/plates';

const money = (c) => '$' + ((c || 0) / 100).toFixed(2);
const when = (t) => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
const longDate = (iso) => (iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : null);
const ordinal = (n) => { if (!n) return ''; const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

// After sign-up: the member's confirmation, their Wallet pass button up top,
// and the full receipt underneath
export default function Receipt({ r, url, passUrl, footer }) {
  const [copied, setCopied] = useState(false);
  const [apple, setApple] = useState(true);
  // Safari adds the pass quietly and returns here, so say what happened and
  // offer a way into the Wallet app
  const [added, setAdded] = useState(false);
  useEffect(() => {
    if (!added) return;
    const back = () => { if (document.visibilityState === 'visible') setAdded('back'); };
    const t = setTimeout(() => setAdded((a) => (a === true ? 'back' : a)), 2500);
    document.addEventListener('visibilitychange', back);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', back); };
  }, [added]);
  useEffect(() => { setApple(/iPhone|iPad|Macintosh/.test(navigator.userAgent)); }, []);
  async function share() {
    if (!url) return;
    try {
      if (navigator.share) { await navigator.share({ title: `${r.business} receipt`, text: `${r.plan} for ${showPlate(r.plate)} · ${money(r.amount)}`, url }); return; }
    } catch { return; }
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch {}
  }
  return (
    <div className="card rc">
      <div className="rc-top"><img src="/hoboken-logo-dark.jpg" alt={r.business} /></div>

      <section className="rc-hero">
        <span className="check" aria-hidden="true">✓</span>
        <h1 className="cond">You&apos;re in</h1>
        <p className="rc-plate cond">{showPlate(r.plate)}</p>
        <p className="rc-sub">{r.plan}{r.covers ? ` · today's ${r.covers} is covered` : ''}</p>

        {passUrl && apple && !added && (
          <a className="rc-wallet" href={passUrl} onClick={() => setAdded(true)}>
            <span className="rc-wallet-ico" aria-hidden="true" />
            Add to Apple Wallet
          </a>
        )}
        {passUrl && apple && added === true && (
          <p className="rc-tip">Tap <b>Add</b> on the next screen. Your pass saves to the Wallet app.</p>
        )}
        {passUrl && apple && added === 'back' && (
          <div className="rc-added">
            <b>✓ Your pass is in Apple Wallet</b>
            <span>Double-click the side button to pull it up at the counter.</span>
            <div className="rc-added-row">
              <a className="rc-wallet rc-open" href="shoebox://">Open Wallet</a>
              <a className="ghost rc-again" href={passUrl}>Add again</a>
            </div>
          </div>
        )}
        <p className="rc-show">Show your phone at the counter. No paper needed.</p>
        {url && <button className="ghost rc-share" type="button" onClick={share}>{copied ? 'Link copied' : 'Share or save receipt'}</button>}
      </section>

      <section className="rc-body">
        <h2 className="rc-h cond">Receipt</h2>
        <div className="rc-rows">
          <div><span>Paid</span><b>{money(r.amount)}</b></div>
          <div><span>Date</span><b>{when(r.time)}</b></div>
          <div><span>Plan</span><b>{r.plan}</b></div>
          {r.covers && <div><span>Today&apos;s wash</span><b>{r.covers} · covered</b></div>}
          {r.card && <div><span>Card</span><b>{r.card}</b></div>}
          {r.nextCharge && <div><span>Next charge</span><b>{money(r.amount)} on {longDate(r.nextCharge)}</b></div>}
          {r.ref && <div><span>Receipt #</span><b>{String(r.ref).slice(-8).toUpperCase()}</b></div>}
        </div>
        {r.billingDay && <p className="rc-fine">Billed on the {ordinal(r.billingDay)} of every month to this card. To cancel, tell the wash at least 7 days before your next charge.</p>}
        {footer}
      </section>
    </div>
  );
}
