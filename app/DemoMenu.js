'use client';
import { useEffect, useState } from 'react';
import { demoOnHere, setDemoHere } from '../lib/demoMode';

// Test account only: the Demo mode switch, at the top of the menu
function pin() { try { return localStorage.getItem('wp_pin') || ''; } catch { return ''; } }
export function useDemoAllowed() {
  const [ok, setOk] = useState(false);
  useEffect(() => { fetch('/api/version', { cache: 'no-store' }).then((r) => r.json()).then((d) => setOk(Boolean(d.demo))).catch(() => {}); }, []);
  return ok;
}

export default function DemoMenu() {
  const allowed = useDemoAllowed();
  const [on, setOn] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { setOn(demoOnHere()); }, []);
  if (!allowed) return null;
  const toggle = async (e) => {
    e.stopPropagation();
    const next = !on;
    setDemoHere(next); setOn(next);
    if (next) {
      setMsg('Demo on. Setting up the sample members…');
      try {
        await fetch('/api/counter', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin() }, body: JSON.stringify({ action: 'demoSeed' }) });
        setMsg('');
      } catch { setMsg(''); }
    } else setMsg('');
    setTimeout(() => window.location.reload(), 300);
  };
  return (
    <div style={{ margin: '4px 8px 8px', padding: '10px 12px', borderRadius: 10, background: on ? '#fff7d6' : '#eef2f6', border: `1px ${on ? 'dashed #c9a400' : 'solid #d6dde5'}`, color: '#0c2236', fontSize: 14, lineHeight: 1.4 }}>
      <button type="button" onClick={toggle} style={{ display: 'flex', width: '100%', alignItems: 'center', justifyContent: 'space-between', font: 'inherit', fontWeight: 700, background: 'none', border: 0, padding: 0, color: 'inherit' }}>
        <span>🧪 Demo mode</span>
        <span style={{ background: on ? '#15803d' : '#94a3b8', color: '#fff', borderRadius: 999, padding: '2px 12px' }}>{on ? 'ON' : 'OFF'}</span>
      </button>
      <div style={{ marginTop: 6 }}>{msg || (on
        ? 'Sign-ups fill in a sample customer and approve without a card. Try plates DEMO1 (member), DEMO2 (washed today), DEMO3 (card declined).'
        : 'Turn on to show the full membership flow without a real card (test account only).')}</div>
    </div>
  );
}
