'use client';
import { useEffect } from 'react';
import { onCloverDevice, printSlipWhy } from '../lib/native';
import { slipForDevice } from '../lib/slip';

// On a Clover device: print the slips for tickets started on a phone or
// tablet. App 0.4.7+ prints them in the background (even with WashPass
// closed): this screen just hands it the print key. Older apps print
// here while this screen is open (checks every 3 seconds).
export default function usePrintStation(api, biz) {
  useEffect(() => {
    if (!onCloverDevice()) return undefined;
    const B = window.CloverBridge;
    if (B && typeof B.setPrintKey === 'function') {
      api('/api/printq/key').then((d) => { if (d?.key) B.setPrintKey(d.key, window.location.origin); }).catch(() => {});
    }
    // While this screen is open it prints too (backup for the background printer)
    let stop = false, busy = false;
    const tick = async () => {
      if (stop || busy) return;
      busy = true;
      try {
        const d = await api('/api/printq?name=' + encodeURIComponent('Clover device'));
        for (const j of d?.jobs || []) printSlipWhy(slipForDevice(j.slip, j.biz || biz || 'Car Wash'));
      } catch {} finally { busy = false; }
    };
    tick();
    const t = setInterval(tick, 3000);
    return () => { stop = true; clearInterval(t); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
