import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly } from '../../../lib/api';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (!clover.isLive()) return ok({ members: [] });
  try { return ok({ members: await clover.listMembers() }); } catch (e) { return fail(e); }
}
