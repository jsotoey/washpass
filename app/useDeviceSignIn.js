'use client';
import { useEffect, useRef, useState } from 'react';
import { inCloverApp, onCloverDevice, whoOnDevice, onWhoChange } from '../lib/native';

// On a Clover device, sign in as whoever is signed in on the device (no
// WashPass PIN). Re-signs when someone else signs in on the device.
// onSigned({ token, name, role }) stores the pass. Returns
// { device: true|false|null (null = still checking), error }.
export default function useDeviceSignIn(onSigned) {
  const [state, setState] = useState({ device: null, error: '' });
  const last = useRef('');
  const cb = useRef(onSigned);
  cb.current = onSigned;

  useEffect(() => {
    if (!inCloverApp() || !onCloverDevice()) { setState({ device: false, error: '' }); return undefined; }
    let alive = true;
    const handle = async (w) => {
      if (!alive) return;
      if (!w?.ok) { setState({ device: false, error: w?.error || 'Couldn\'t read who is signed in on this device.' }); return; }
      if (w.id === last.current) return; // same person, already signed in
      try {
        const r = await fetch('/api/device-signin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: w.id, token: w.token, baseUrl: w.baseUrl, merchantId: w.merchantId }) });
        const d = await r.json();
        if (!alive) return;
        if (!d.ok) { setState({ device: false, error: d.error || 'Device sign-in failed.' }); return; }
        last.current = w.id;
        cb.current({ token: d.token, name: d.name, role: d.role });
        setState({ device: true, error: '' });
      } catch { if (alive) setState({ device: false, error: 'No connection. Sign in with your PIN.' }); }
    };
    const off = onWhoChange(handle);
    whoOnDevice().then((w) => { if (!w?.ok) handle(w); }); // ok answers arrive through onWhoChange too
    return () => { alive = false; off(); };
  }, []);

  // A shift pass ran out: ask the device again instead of showing the PIN screen
  const refresh = () => { last.current = ''; whoOnDevice(); };
  return { ...state, refresh };
}
