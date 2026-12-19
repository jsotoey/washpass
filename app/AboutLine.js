'use client';
import { useEffect, useState } from 'react';

// Which versions are running: the Clover app (from its user agent) and the
// WashPass web build. Shown at the bottom of the menus.
export default function AboutLine() {
  const [app, setApp] = useState(null);
  const [lp, setLp] = useState('');
  useEffect(() => { const m = navigator.userAgent.match(/WashPassClover\/([\w.]+)/); setApp(m ? m[1] : null); try { setLp(localStorage.getItem('wp_lastprint') || ''); } catch {} }, []);
  return (
    <div className="about-line" style={{ fontSize: 12, opacity: 0.7, padding: '8px 12px 4px', lineHeight: 1.4, borderTop: '1px solid rgba(127,127,127,.25)', marginTop: 4 }}>
      {app ? <>Clover app <b>{app}</b><br /></> : null}
      Web build {process.env.NEXT_PUBLIC_BUILD} · {process.env.NEXT_PUBLIC_BUILT}
      {lp ? <><br />Last slip: {lp}</> : null}
    </div>
  );
}
