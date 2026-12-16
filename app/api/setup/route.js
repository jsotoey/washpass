import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly, isOwner } from '../../../lib/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Owner: GET = export this account's wash setup; POST = import one
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (!isOwner(req)) return ok({ error: 'Owner PIN needed.' });
  try { return ok(await clover.exportSetup()); } catch (e) { return fail(e); }
}

export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (!isOwner(req)) return ok({ error: 'Owner PIN needed.' });
  try { return ok(await clover.importSetup(await req.json())); } catch (e) { return fail(e); }
}
