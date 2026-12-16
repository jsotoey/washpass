import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly, whoIs } from '../../../lib/api';
import { can, perms, PERM_LABELS } from '../../../lib/auth';

export const dynamic = 'force-dynamic';

// Staff: read settings (the greeter uses lockMinutes)
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const [s, plans] = await Promise.all([clover.loadSettings(true), clover.getPlans().catch(() => [])]);
    const who = whoIs(req);
    return ok({ settings: { ...s, perms: perms(s) }, permLabels: PERM_LABELS, plans: clover.offered(plans).map((p) => p.name), ownerPinSet: Boolean(process.env.OWNER_PIN), env: clover.cfg().env, owner: can(who, 'settings', s), me: who ? { name: who.name, role: who.role } : null });
  } catch (e) { return fail(e); }
}

// Owner: save settings. Needs OWNER_PIN when it's set, otherwise the staff PIN.
export async function PUT(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    if (!can(whoIs(req), 'settings', await clover.loadSettings())) return ok({ error: 'Changing settings needs the owner PIN (or a Clover admin).' });
    return ok({ settings: await clover.saveSettings(await req.json()) });
  } catch (e) { return fail(e); }
}
