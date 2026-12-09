import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly } from '../../../lib/api';
import { plateKey } from '../../../lib/plates';

export const dynamic = 'force-dynamic';

// Staff: move a customer to a new plate
export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const b = await req.json();
    return ok(await clover.changePlate({ from: plateKey(b.from), to: plateKey(b.to) }));
  } catch (e) { return fail(e); }
}
