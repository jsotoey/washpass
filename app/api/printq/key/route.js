import { ok, fail, staffOnly } from '../../../../lib/api';
import { printKey } from '../../../../lib/sign';

export const dynamic = 'force-dynamic';

// A signed-in WashPass screen on a Clover device hands this key to the
// app's background printer
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try { return ok({ key: printKey() }); } catch (e) { return fail(e); }
}
