import * as clover from '../../../lib/clover';
import { sget, sset, spush, slist } from '../../../lib/store';
import { ok, fail, staffOnly, whoIs } from '../../../lib/api';

export const dynamic = 'force-dynamic';

// GET: the offline pack each device keeps, so the greeter can still tell
// members from non-members when the internet is down. Plates, plan and status
// only: no names, phones, cards or amounts.
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    let pack = await sget('offlinePack');
    if (!pack || Date.now() - pack.at > 10 * 60 * 1000) {
      const [members, packages, sizes, plans] = await Promise.all([
        clover.isLive() ? clover.listMembers() : [], clover.getPackages(), clover.getSizes().catch(() => []), clover.getPlans().catch(() => []),
      ]);
      await clover.loadSettings();
      pack = {
        at: Date.now(),
        members: members.filter((m) => m.plate && m.status !== 'CANCELLED').map((m) => ({
          plate: m.plate, plan: m.plan, status: m.status,
          covers: clover.coveredPackage(plans.find((p) => p.name === m.plan) || { name: m.plan }, packages)?.name || null,
        })),
        packages: packages.map((p) => ({ name: p.name, price: p.price })),
        sizes: sizes.map((s) => ({ id: s.id, name: s.name, price: s.price || 0 })),
        loyaltyWashes: clover.settings().loyaltyWashes || 10,
      };
      await sset('offlinePack', pack, 3600);
    }
    return ok(pack);
  } catch (e) { return fail(e); }
}

// POST { visits: [...] }: cars checked in while offline, sent once the
// device is back online. Kept for the daily recon (the money itself was
// rung up in Clover Register while offline).
export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const { visits = [] } = await req.json();
    const who = whoIs(req);
    for (const v of visits.slice(0, 500)) {
      await spush('offlineVisits', { ...v, by: who?.name || null, syncedAt: Date.now() });
    }
    return ok({ saved: visits.length });
  } catch (e) { return fail(e); }
}

export async function PUT(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  return ok({ visits: await slist('offlineVisits', 500) });
}
