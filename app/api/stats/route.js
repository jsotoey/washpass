import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly } from '../../../lib/api';

export const dynamic = 'force-dynamic';

// Today so far vs the usual for this weekday
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (!clover.isLive()) return ok({ stats: null });
  try { return ok({ stats: await clover.weekdayStats() }); } catch (e) { return fail(e); }
}
