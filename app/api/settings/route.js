import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly, isOwner } from '../../../lib/api';

export const dynamic = 'force-dynamic';

// Staff: read settings (the greeter uses lockMinutes)
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const [s, plans] = await Promise.all([clover.loadSettings(true), clover.getPlans().catch(() => [])]);
    return ok({ settings: s, plans: clover.offered(plans).map((p) => p.name), ownerPinSet: Boolean(process.env.OWNER_PIN), owner: isOwner(req) });
  } catch (e) { return fail(e); }
}

// Owner: save settings. Needs OWNER_PIN when it's set, otherwise the staff PIN.
export async function PUT(req) {
  const owner = process.env.OWNER_PIN;
  if (owner) {
    if (!isOwner(req)) return ok({ error: 'Owner PIN needed to change settings.' });
  } else {
    const denied = staffOnly(req);
    if (denied) return denied;
  }
  try { return ok({ settings: await clover.saveSettings(await req.json()) }); } catch (e) { return fail(e); }
}
