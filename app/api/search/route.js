import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly } from '../../../lib/api';

export const dynamic = 'force-dynamic';

// Staff: find a customer by email, phone or name when the plate is unknown
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    if (!clover.isLive()) return ok({ results: [] });
    return ok({ results: await clover.searchCustomers(new URL(req.url).searchParams.get('q')) });
  } catch (e) { return fail(e); }
}
