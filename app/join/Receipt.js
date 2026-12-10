'use client';
import { useState } from 'react';
import { showPlate } from '../../lib/plates';
import WalletPass from './WalletPass';

const money = (c) => '$' + ((c || 0) / 100).toFixed(2);
const when = (t) => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
const longDate = (iso) => (iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : null);
const ordinal = (n) => { if (!n) return ''; const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

// The member's receipt: on the "You're in" screen and at its own shareable link
export default function Receipt({ r, url, passUrl, footer }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    if (!url) return;
    try {
      if (navigator.share) { await navigator.share({ title: `${r.business} receipt`, text: `${r.plan} for ${showPlate(r.plate)} · ${money(r.amount)}`, url }); return; }
    } catch { return; }
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch {}
  }
  return (
    <div className="card rc">
      <div className="rc-top">
        <img src="/hoboken-logo-dark.jpg" alt={r.business} />
      </div>
      <div className="rc-body">
        <div className="rc-paid"><span className="check" aria-hidden="true">✓</span><div><b className="cond">Paid {money(r.amount)}</b><span>{when(r.time)}</span></div></div>
        <p className="rc-plate cond">{showPlate(r.plate)}</p>
        <div className="rc-rows">
          <div><span>Plan</span><b>{r.plan}</b></div>
          {r.covers && <div><span>Today&apos;s wash</span><b>{r.covers} · covered</b></div>}
          {r.card && <div><span>Card</span><b>{r.card}</b></div>}
          {r.nextCharge && <div><span>Next charge</span><b>{money(r.amount)} on {longDate(r.nextCharge)}</b></div>}
          {r.ref && <div><span>Receipt #</span><b>{String(r.ref).slice(-8).toUpperCase()}</b></div>}
        </div>
        {r.billingDay && <p className="rc-fine">Billed on the {ordinal(r.billingDay)} of every month to this card. To cancel, tell the wash at least 7 days before your next charge.</p>}
        <WalletPass r={r} passUrl={passUrl} />
        <p className="rc-show">Show this at the counter. No paper needed.</p>
        {url && <button className="go" type="button" style={{ width: '100%' }} onClick={share}>{copied ? 'Link copied' : 'Share or save receipt'}</button>}
        {footer}
      </div>
    </div>
  );
}
