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
    <div className="about-line" style={{ fontSize: 13.5, color: '#0c2236', background: '#eef2f6', borderRadius: 10, padding: '10px 12px', lineHeight: 1.5, margin: '8px 8px 4px', opacity: 1 }}>
      {app ? <>Clover app <b>{app}</b><br /></> : <>Clover app: <b>not on a Clover device</b><br /></>}
      Web build {process.env.NEXT_PUBLIC_BUILD} · {process.env.NEXT_PUBLIC_BUILT}
      {lp ? <><br />Last slip: {lp}</> : null}
      <div style={{ marginTop: 6 }}>Slip printer: {pr ? (pr.online
        ? <b style={{ color: '#fff', background: '#15803d', borderRadius: 6, padding: '1px 8px' }}>ONLINE</b>
        : <b style={{ color: '#fff', background: '#b91c1c', borderRadius: 6, padding: '1px 8px' }}>OFFLINE</b>) : '…'}
        {pr && !pr.online ? <span> · last check-in {ago(pr.lastSeen)}</span> : null}</div>
      {svc ? <div>Background printing: <b style={{ color: /^on/.test(svc) ? '#15803d' : '#b91c1c' }}>{svc}</b></div> : null}
      <button type="button" onClick={test} style={{ marginTop: 8, width: '100%', font: 'inherit', fontWeight: 700, background: '#0c2236', color: '#fff', border: 0, borderRadius: 8, padding: '10px 12px', cursor: 'pointer' }}>🖨 Test print</button>
      {pr?.msg ? <div style={{ marginTop: 6, fontWeight: 600 }}>{pr.msg}</div> : null}
      {sl ? <><br />Side button:<pre style={{ whiteSpace: 'pre-wrap', margin: '2px 0 0', font: 'inherit' }}>{sl}</pre></> : null}
    </div>
  );
}
