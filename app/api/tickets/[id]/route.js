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

// Delete an unpaid ticket (wrong car, wrong wash, duplicate)
export async function DELETE(req, { params }) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (!clover.isLive()) return ok({ error: 'Needs live Clover' });
  try { return ok(await clover.deleteTicket(params.id)); } catch (e) { return fail(e); }
}

// Clear Clover's "fired" flag so the ticket can be deleted on the device
export async function PATCH(req, { params }) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try { return ok(await clover.unfire(params.id)); } catch (e) { return fail(e); }
}
