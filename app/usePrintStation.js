'use client';
import { useEffect } from 'react';
import { onCloverDevice, printSlipWhy } from '../lib/native';
import { slipForDevice } from '../lib/slip';

// On a Clover device with WashPass open: print the slips for tickets that
// were started on a phone or tablet (checks every 3 seconds)
export default function usePrintStation(api, biz) {
  useEffect(() => {
    if (!onCloverDevice()) return undefined;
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
