import * as clover from '../../../lib/clover';
import * as demo from '../../../lib/demo';
import { ok, fail, staffOnly } from '../../../lib/api';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  const plate = clover.normPlate(new URL(req.url).searchParams.get('plate'));
  if (plate.length < 2) return ok({ error: 'Enter a plate' });
  try {
    return ok(clover.isLive() ? await clover.lookup(plate) : demo.lookup(plate));
  } catch (e) {
    return fail(e);
  }
}
