import * as clover from '../../../../lib/clover';
import { ok, fail, staffOnly, whoIs } from '../../../../lib/api';
import { can } from '../../../../lib/auth';
import { logActivity } from '../../../../lib/activity';

export const dynamic = 'force-dynamic';

// Details of one ticket: items, discounts, payments, and who the customer is
export async function GET(req, { params }) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (!clover.isLive()) return ok({ error: 'Ticket details need live Clover' });
  try { return ok(await clover.ticketDetail(params.id)); } catch (e) { return fail(e); }
}

// Delete an unpaid ticket (wrong car, wrong wash, duplicate).
// ?how=change: the greeter is re-doing it with the right wash/size/mats.
// Who may: Settings > Who can do what (changeTicket / deleteTicket, with a
// grace window after the ticket starts for fixing a mistake).
export async function DELETE(req, { params }) {
  const denied = staffOnly(req);
  if (denied) return denied;
  if (!clover.isLive()) return ok({ error: 'Needs live Clover' });
  try {
    const who = whoIs(req);
    const how = new URL(req.url).searchParams.get('how') === 'change' ? 'change' : 'delete';
    const [settings, before] = await Promise.all([clover.loadSettings(), clover.ticketDetail(params.id).catch(() => null)]);
    const ageMs = before?.created ? Date.now() - Number(before.created) : null;
    const allowed = how === 'change'
      ? can(who, 'changeTicket', settings) || can(who, 'deleteTicket', settings, { ageMs })
      : can(who, 'deleteTicket', settings, { ageMs });
    if (!allowed) {
      return ok({ error: how === 'change' ? 'Changing tickets needs a manager. Ask them to enter their PIN.' : 'Deleting a ticket needs a manager once it\'s been open a while. Ask them to enter their PIN.' });
    }
    const r = await clover.deleteTicket(params.id);
    await logActivity(who, how === 'change' ? 'ticket.change' : 'ticket.delete', {
      plate: before?.plate || r.plate, orderId: params.id,
      before: before ? { items: before.lines.map((l) => `${l.qty > 1 ? `${l.qty}× ` : ''}${l.name}`), due: before.total ?? before.beforeTax, started: before.created, by: before.employee || null } : null,
    });
    return ok(r);
  } catch (e) { return fail(e); }
}

// Clear Clover's "fired" flag so the ticket can be deleted on the device
export async function PATCH(req, { params }) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try { return ok(await clover.unfire(params.id)); } catch (e) { return fail(e); }
}

// Print the ticket through Clover's own print queue (to this account's
// device). Used when the WashPass app can't reach the device printer itself.
export async function PUT(req, { params }) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try { return ok(await clover.printOrderViaClover(params.id)); } catch (e) { return fail(e); }
}

// Counter took cash for this ticket: record it in Clover
export async function POST(req, { params }) {
  const denied = staffOnly(req);
  if (denied) return denied;
  const action = new URL(req.url).searchParams.get('action');
  if (action !== 'cash') return ok({ error: 'Unknown action' });
  try {
    const r = await clover.payCash(params.id);
    await logActivity(whoIs(req), 'ticket.cash', { orderId: params.id, amount: r.amount });
    return ok(r);
  } catch (e) { return fail(e); }
}
