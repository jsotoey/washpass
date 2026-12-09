import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly } from '../../../lib/api';
import { plateKey } from '../../../lib/plates';

export const dynamic = 'force-dynamic';

// Staff: save how this customer likes their car
export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const b = await req.json();
    if (!clover.isLive()) return ok({ plate: b.plate, careNote: b.note || null });
    return ok(await clover.saveCareNote({ plate: plateKey(b.plate), note: b.note }));
  } catch (e) { return fail(e); }
}
