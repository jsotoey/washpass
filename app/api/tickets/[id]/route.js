import * as clover from '../../../../lib/clover';
import { ok, fail, staffOnly } from '../../../../lib/api';

export const dynamic = 'force-dynamic';

// Details of one ticket: items, discounts, payments, and who the customer is
export async function GET(req, { params }) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (!clover.isLive()) return ok({ error: 'Ticket details need live Clover' });
  try { return ok(await clover.ticketDetail(params.id)); } catch (e) { return fail(e); }
}
