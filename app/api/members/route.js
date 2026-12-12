import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly, whoIs } from '../../../lib/api';
import { can } from '../../../lib/auth';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (!clover.isLive()) return ok({ members: [] });
  try {
    const who = whoIs(req);
    const settings = await clover.loadSettings();
    if (!can(who, 'members', settings)) return ok({ error: 'The Members list needs a manager PIN.', members: [] });
    const members = await clover.listMembers();
    if (can(who, 'money', settings)) return ok({ members, owner: true });
    return ok({ members: members.map(({ amount, ...m }) => m), owner: false });
  } catch (e) { return fail(e); }
}
