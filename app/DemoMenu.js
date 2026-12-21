'use client';
import { useEffect, useState } from 'react';

// Test account only: one button to create the demo members, at the top of the menu
function pin() { try { return localStorage.getItem('wp_pin') || ''; } catch { return ''; } }

export default function DemoMenu() {
  const [on, setOn] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { fetch('/api/version', { cache: 'no-store' }).then((r) => r.json()).then((d) => setOn(Boolean(d.demo))).catch(() => {}); }, []);
  if (!on) return null;
  const seed = async (e) => {
    e.stopPropagation();
    setMsg('Adding demo members…');
    try {
      const r = await fetch('/api/counter', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin() }, body: JSON.stringify({ action: 'demoSeed' }) }).then((x) => x.json());
      setMsg(r.error || 'Ready. Look up DEMO1 (member), DEMO2 (washed today) or DEMO3 (card declined).');
    } catch (err) { setMsg(err.message); }
  };
  return (
    <div style={{ margin: '4px 8px 8px', padding: '10px 12px', borderRadius: 10, background: '#fff7d6', border: '1px dashed #c9a400', color: '#0c2236', fontSize: 14, lineHeight: 1.4 }}>
      <b>🧪 Demo mode (test account)</b>
      <button type="button" onClick={seed} style={{ display: 'block', width: '100%', marginTop: 8, font: 'inherit', fontWeight: 700, background: '#0c2236', color: '#fff', border: 0, borderRadius: 8, padding: '10px 12px' }}>Add demo members</button>
      <div style={{ marginTop: 6 }}>{msg || 'DEMO1 member · DEMO2 already washed today · DEMO3 card declined. At the counter, "Demo sign-up" approves a membership without a card.'}</div>
    </div>
  );
}
