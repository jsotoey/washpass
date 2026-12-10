import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly, isOwner } from '../../../lib/api';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (!clover.isLive()) return ok({ members: [] });
  try {
    const members = await clover.listMembers();
    if (isOwner(req)) return ok({ members, owner: true });
    return ok({ members: members.map(({ amount, ...m }) => m), owner: false });
  } catch (e) { return fail(e); }
}
