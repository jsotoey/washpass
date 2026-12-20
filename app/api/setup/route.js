import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly, isOwner } from '../../../lib/api';
import { configuredEnv } from '../../../lib/env';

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
  // On the test account, any signed-in staff can copy the live setup in
  // (test data only; the live account is only read).
  if (new URL(req.url).searchParams.get('copy') === 'live') {
    if (configuredEnv() !== 'sandbox' && !isOwner(req)) return ok({ error: 'Owner PIN needed.' });
    try { return ok(await clover.copySetupFromLive()); } catch (e) { return fail(e); }
  }
  if (!isOwner(req)) return ok({ error: 'Owner PIN needed.' });
  try { return ok(await clover.importSetup(await req.json())); } catch (e) { return fail(e); }
}

// PUT ?tax=6.625 : set the default sales tax (owner; any staff on the test account)
export async function PUT(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (configuredEnv() !== 'sandbox' && !isOwner(req)) return ok({ error: 'Owner PIN needed.' });
  const tax = new URL(req.url).searchParams.get('tax');
  try { return ok(await clover.setSalesTax(tax)); } catch (e) { return fail(e); }
}
