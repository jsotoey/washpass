import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly, whoIs } from '../../../lib/api';
import { can } from '../../../lib/auth';
import { logActivity } from '../../../lib/activity';
import { plateKey } from '../../../lib/plates';

export const dynamic = 'force-dynamic';

// Cancel or restart a member's monthly plan (cancel: Settings > Who can do what)
export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const who = whoIs(req);
    const b = await req.json();
    const plate = plateKey(b.plate);
    if (b.action === 'cancel' && !can(who, 'cancelMembership', await clover.loadSettings())) {
      return ok({ error: 'Cancelling a membership needs a manager. Ask them to enter their PIN.' });
    }
    const r = await clover.setMembership({ plate, action: b.action });
    await logActivity(who, b.action === 'cancel' ? 'membership.cancel' : 'membership.restart', { plate, plan: r?.membership?.planName || null });
    return ok(r);
  } catch (e) { return fail(e); }
}
