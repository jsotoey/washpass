import { readData } from '../../lib/sign';
import * as clover from '../../lib/clover';
import { walletReady } from '../../lib/wallet';
import { showPlate } from '../../lib/plates';
import LoyaltyWallet from './LoyaltyWallet';
import '../join/join.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your loyalty card' };

// The customer's loyalty card: washes so far, how many to a free one, and a
// button to keep it in Apple Wallet. Always shows the live count from Clover.
export default async function LoyaltyPage({ searchParams }) {
  const d = readData(searchParams?.d);
  if (!d || d.k !== 'loyalty') return <main className="j-wrap"><div className="card"><h1 className="cond">Card not found</h1><p>Ask the greeter for a new code.</p></div></main>;
  let info = null;
  try { info = await clover.lookup(d.plate); } catch {}
  const L = info?.loyaltyWashes || 10;
  const done = Math.min(L, (info?.punches || 0) + (info?.pendingPunches || 0));
  const left = Math.max(0, L - done);
  const member = info?.status === 'member';
  const business = process.env.BUSINESS_NAME || 'Hoboken Car Wash';
  return (
    <main className="j-wrap">
      <div className="card rc">
        <div className="rc-top"><img src="/hoboken-logo-dark.jpg" alt={business} /></div>
        <section className="rc-hero">
          <h1 className="cond">{member ? 'You’re a member' : 'Your loyalty card'}</h1>
          <p className="rc-plate cond">{showPlate(d.plate)}</p>
          {member ? (
            <p className="rc-sub">{info.membership?.planName}: unlimited washes, no punches needed.</p>
          ) : (
            <>
              <div className="lc-punch" aria-label={`${done} of ${L} washes`}>
                {Array.from({ length: L }, (_, i) => <span key={i} className={i < done ? 'on' : ''} />)}
                <span className="lc-free">FREE</span>
              </div>
              <p className="lc-count cond">{done} of {L} washes</p>
              <p className="rc-sub">{left === 0 ? 'Your next wash is free. Tell the greeter!' : `${left} more ${left === 1 ? 'wash' : 'washes'} and the next one is free.`}</p>
              {walletReady() && <LoyaltyWallet passUrl={`/api/pass?d=${encodeURIComponent(searchParams.d)}`} />}
              <p className="rc-show">Every {L} washes, the {L + 1}th is free. Your plate is your card, nothing to carry.</p>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
