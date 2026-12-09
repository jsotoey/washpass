import * as clover from '../../../lib/clover';
import { plateKey, splitKey } from '../../../lib/plates';
import * as demo from '../../../lib/demo';
import { ok, fail, staffOnly } from '../../../lib/api';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  const plate = plateKey(new URL(req.url).searchParams.get('plate'), new URL(req.url).searchParams.get('state'));
  if (splitKey(plate).plate.length < 2) return ok({ error: 'Enter a plate' });
  try {
    return ok(clover.isLive() ? await clover.lookup(plate) : demo.lookup(plate));
  } catch (e) {
    return fail(e);
  }
}
