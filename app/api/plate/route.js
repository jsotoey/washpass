import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly, whoIs } from '../../../lib/api';
import { can } from '../../../lib/auth';
import { logActivity } from '../../../lib/activity';
import { plateKey } from '../../../lib/plates';

export const dynamic = 'force-dynamic';

// Move a customer (membership, loyalty, history) to a new plate
export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const who = whoIs(req);
    if (!can(who, 'changePlate', await clover.loadSettings())) return ok({ error: 'Changing a plate needs a manager. Ask them to enter their PIN.' });
    const b = await req.json();
    const from = plateKey(b.from), to = plateKey(b.to);
    const r = await clover.changePlate({ from, to });
    await logActivity(who, 'plate.change', { plate: to, from, to });
    return ok(r);
  } catch (e) { return fail(e); }
}
