import { ok, fail, staffOnly } from '../../../lib/api';
import { sset, sqpush, sqtake, storeOn } from '../../../lib/store';
import { slipForDevice } from '../../../lib/slip';

export const dynamic = 'force-dynamic';

// Slips started on a phone or tablet print on the Clover device that has
// WashPass open (the "print station"): it checks in here every few seconds.

// GET (the Clover device): check in, and take any slips waiting to print
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    if (!storeOn()) return ok({ jobs: [], station: false });
    const name = new URL(req.url).searchParams.get('name') || 'Clover device';
    await sset('printStation', { name }, 60);
    await sset('printStationSeen', { name }, 86400);
    const jobs = await sqtake('printq', 10);
    return ok({ jobs: jobs.filter((j) => Date.now() - (j.at || 0) < 15 * 60000) });
  } catch (e) { return fail(e); }
}

// POST (a phone or tablet): queue a slip for the print station
export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const { slip, biz } = await req.json();
    if (!slip?.orderId) return ok({ error: 'No slip' });
    const queued = await sqpush('printq', { slip, biz: biz || null, dev: slipForDevice(slip, biz || 'Car Wash'), at: Date.now() });
    return ok({ queued });
  } catch (e) { return fail(e); }
}

