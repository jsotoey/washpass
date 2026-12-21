import { ok, fail, staffOnly } from '../../../../lib/api';
import { stationInfo } from '../../../../lib/printStation';
import { sqpush } from '../../../../lib/store';
import { slipForDevice } from '../../../../lib/slip';

export const dynamic = 'force-dynamic';

// Is the Clover device's printer checking in?
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try { return ok(await stationInfo()); } catch (e) { return fail(e); }
}

// Queue a test slip for the Clover device
export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const slip = { orderId: null, plate: 'TEST', pkg: 'Test slip', due: 0, tag: 'PAIDWASH', time: Date.now(), note: 'Printer test from WashPass' };
    const queued = await sqpush('printq', { slip, biz: 'WashPass', dev: slipForDevice(slip, 'WashPass printer test'), at: Date.now() });
    return ok({ queued, ...(await stationInfo()) });
  } catch (e) { return fail(e); }
}
