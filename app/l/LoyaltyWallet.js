'use client';
import { useEffect, useState } from 'react';

// Add to Apple Wallet for the loyalty card, with a note once it's saved
export default function LoyaltyWallet({ passUrl }) {
  const [apple, setApple] = useState(false);
  const [added, setAdded] = useState(false);
  useEffect(() => { setApple(/iPhone|iPad|Macintosh/.test(navigator.userAgent)); }, []);
  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => setAdded('back'), 2500);
    const back = () => { if (document.visibilityState === 'visible') setAdded('back'); };
    document.addEventListener('visibilitychange', back);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', back); };
  }, [added]);
  if (!apple) return null;
  if (added === 'back') return (
    <div className="rc-added" style={{ marginTop: 14 }}>
      <b>✓ Your card is in Apple Wallet</b>
      <span>Scan the greeter&apos;s code again anytime to refresh your count.</span>
      <div className="rc-added-row"><a className="rc-wallet rc-open" href="shoebox://">Open Wallet</a><a className="ghost rc-again" href={passUrl}>Add again</a></div>
    </div>
  );
  return (
    <>
      <a className="rc-wallet" style={{ marginTop: 14 }} href={passUrl} onClick={() => setAdded(true)}><span className="rc-wallet-ico" aria-hidden="true" />Add to Apple Wallet</a>
      {added === true && <p className="rc-tip" style={{ marginTop: 8 }}>Tap <b>Add</b> on the next screen.</p>}
    </>
  );
}
