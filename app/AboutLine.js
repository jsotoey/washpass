'use client';
import { useEffect, useState } from 'react';

// Which versions are running: the Clover app (from its user agent) and the
// WashPass web build. Shown at the bottom of the menus.
function pin() { try { return localStorage.getItem('wp_pin') || ''; } catch { return ''; } }
const call = (method) => fetch('/api/printq/status', { method, cache: 'no-store', headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin() } }).then((r) => r.json());
const ago = (t) => { if (!t) return 'never'; const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };

export default function AboutLine() {
  const [pr, setPr] = useState(null);
  const [svc, setSvc] = useState('');
  useEffect(() => {
    call('GET').then(setPr).catch(() => {});
    try { const B = window.CloverBridge; if (B?.printServiceStatus) setSvc(B.printServiceStatus()); else if (B) setSvc(B.printServiceOn ? (B.printServiceOn() ? 'on' : 'off (open WashPass signed in)') : 'needs app 0.4.7'); } catch {}
  }, []);
  const test = () => { setPr((x) => ({ ...(x || {}), msg: 'Sending a test slip…' })); call('POST').then((d) => setPr({ ...d, msg: d.error || (d.online ? 'Test slip sent: it should print in a few seconds' : 'Test slip queued, but no Clover device is checking in right now') })).catch((e) => setPr({ msg: e.message })); };
  const [app, setApp] = useState(null);
  const [lp, setLp] = useState('');
  const [sl, setSl] = useState('');
  useEffect(() => { const m = navigator.userAgent.match(/WashPassClover\/([\w.]+)/); setApp(m ? m[1] : null); try { setLp(localStorage.getItem('wp_lastprint') || ''); } catch {} try { setSl(window.CloverBridge?.sideLog?.() || ''); } catch {} }, []);
  return (
    <div className="about-line" style={{ fontSize: 12, opacity: 0.7, padding: '8px 12px 4px', lineHeight: 1.4, borderTop: '1px solid rgba(127,127,127,.25)', marginTop: 4 }}>
      {app ? <>Clover app <b>{app}</b><br /></> : null}
      Web build {process.env.NEXT_PUBLIC_BUILD} · {process.env.NEXT_PUBLIC_BUILT}
      {lp ? <><br />Last slip: {lp}</> : null}
      <br />Slip printer: {pr ? (pr.online ? <b>online</b> : `offline (last check-in ${ago(pr.lastSeen)})`) : '…'}{svc ? ` · background: ${svc}` : ''}
      {' '}<button type="button" onClick={test} style={{ font: 'inherit', textDecoration: 'underline', background: 'none', border: 0, padding: 0, color: 'inherit', cursor: 'pointer' }}>Test print</button>
      {pr?.msg ? <><br />{pr.msg}</> : null}
      {sl ? <><br />Side button:<pre style={{ whiteSpace: 'pre-wrap', margin: '2px 0 0', font: 'inherit' }}>{sl}</pre></> : null}
    </div>
  );
}
