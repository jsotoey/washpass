import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly, whoIs } from '../../../lib/api';
import { can } from '../../../lib/auth';
import { readActivity } from '../../../lib/activity';

export const dynamic = 'force-dynamic';

// Who changed, deleted or cancelled what on a day (Settings > Who can do what: activity)
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    if (!can(whoIs(req), 'activity', await clover.loadSettings())) return ok({ allowed: false, entries: [] });
    const r = await readActivity(new URL(req.url).searchParams.get('day'));
    return ok({ allowed: true, ...r });
  } catch (e) { return fail(e); }
}
