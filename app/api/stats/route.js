import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly, isOwner } from '../../../lib/api';

export const dynamic = 'force-dynamic';

// Today so far vs the usual for this weekday
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (!clover.isLive()) return ok({ stats: null });
  try {
    const stats = await clover.weekdayStats(new URL(req.url).searchParams.get('day'));
    // Staff see cars and members, not money
    if (!isOwner(req)) return ok({ stats: stripMoney(stats), owner: false });
    return ok({ stats, owner: true });
  } catch (e) { return fail(e); }
}

function stripMoney(st) {
  if (!st) return st;
  const out = JSON.parse(JSON.stringify(st));
  const walk = (o) => { if (o && typeof o === 'object') for (const k of Object.keys(o)) { if (k === 'paid') delete o[k]; else walk(o[k]); } };
  walk(out);
  return out;
}
