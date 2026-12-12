import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly, isOwner } from '../../../lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Owner: remove TEST plans and their memberships from Clover
export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (!isOwner(req)) return ok({ error: 'Owner PIN needed.' });
  try {
    const b = await req.json().catch(() => ({}));
    if (b.confirm !== 'REMOVE') return ok({ error: 'Not confirmed.' });
    return ok(await clover.removeTestPlans());
  } catch (e) { return fail(e); }
}
