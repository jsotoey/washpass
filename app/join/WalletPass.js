'use client';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { showPlate } from '../../lib/plates';

const longDate = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });

// What the member's Apple Wallet / Google Wallet pass would look like.
// A mock-up: a real installable pass needs the business's Apple Developer
// pass certificate (and a Google Wallet issuer account), signed on our server.
export default function WalletPass({ r }) {
  const [qr, setQr] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    QRCode.toDataURL(`WASHPASS:${r.plate}`, { margin: 1, width: 320, color: { dark: '#010e1e', light: '#ffffff' } }).then(setQr).catch(() => {});
  }, [r.plate]);
  return (
    <div className="wp-wrap">
      <div className="wp-pass" aria-label="Wallet pass preview">
        <div className="wp-head">
          <img src="/hoboken-logo-dark.jpg" alt="" />
          <div className="wp-head-r"><span>PLAN</span><b>{(r.plan || '').replace(/ Unlimited$/i, '')}</b></div>
        </div>
        <div className="wp-strip">
          <span>UNLIMITED CLUB</span>
          <b className="cond">{showPlate(r.plate)}</b>
        </div>
        <div className="wp-fields">
          <div><span>MEMBER</span><b>{r.name || 'Member'}</b></div>
          <div><span>STATUS</span><b className="wp-ok">Active</b></div>
          <div><span>SINCE</span><b>{longDate(r.time || Date.now())}</b></div>
        </div>
        <div className="wp-code">
          {qr ? <img src={qr} alt="Member code" /> : <div className="wp-qr-ph" />}
          <small>Show at the counter · {showPlate(r.plate)}</small>
        </div>
      </div>
      <div className="wp-btns">
        <button type="button" className="wp-add" onClick={() => setNote('Apple Wallet')}><span aria-hidden="true">▤</span> Add to Apple Wallet</button>
        <button type="button" className="wp-add wp-g" onClick={() => setNote('Google Wallet')}><span aria-hidden="true">▤</span> Add to Google Wallet</button>
      </div>
      {note && <p className="j-apay-note">{note} passes are a preview on this demo. On your own account, members tap once and the pass lives on their phone: no paper slip needed.</p>}
    </div>
  );
}
