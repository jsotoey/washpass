import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly } from '../../../lib/api';

export const dynamic = 'force-dynamic';

// Today's tickets for the pickup board
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (!clover.isLive()) return ok({ tickets: [] });
  try { return ok({ tickets: await clover.queueTickets(new URL(req.url).searchParams.get('day')) }); } catch (e) { return fail(e); }
}

// Mark keys returned (or undo)
export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const { id, keys } = await req.json();
    if (!id) return ok({ error: 'Missing ticket' });
    return ok(await clover.setKeysOut(id, Boolean(keys)));
  } catch (e) { return fail(e); }
}
