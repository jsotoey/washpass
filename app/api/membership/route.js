import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly, isOwner } from '../../../lib/api';
import { plateKey } from '../../../lib/plates';

export const dynamic = 'force-dynamic';

// Staff: cancel or restart a member's monthly plan
export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const b = await req.json();
    if (b.action === 'cancel') {
      const st = await clover.loadSettings();
      if (st.cancelBy !== 'staff' && !isOwner(req)) return ok({ error: 'Only the owner can cancel a membership. Enter the owner PIN.' });
    }
    return ok(await clover.setMembership({ plate: plateKey(b.plate), action: b.action }));
  } catch (e) { return fail(e); }
}
