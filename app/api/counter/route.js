import { ok, fail, staffOnly, whoIs } from '../../../lib/api';
import { logActivity } from '../../../lib/activity';
import { getPlans, offered, join, normPlate, updateCard, deleteTicket, joinTicket, ticketExtras, dropSignupOrder, lookup, signupOrder, prepJoinOrder, finishJoinOrder, unjoinTicket } from '../../../lib/clover';
import { devices, ping, vaultCard, showMessage, welcome } from '../../../lib/paydisplay';
import { plateKey } from '../../../lib/plates';
import { sset } from '../../../lib/store';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Devices that can take a card, whether each answers, and the plans
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const [list, plans] = await Promise.all([devices(), getPlans().catch(() => [])]);
    const checked = await Promise.all(list.map(async (d) => {
      try { await ping(d.serial); return { ...d, online: true }; }
      catch (e) { return { ...d, online: false, why: `${e.status || ''} ${String(e.message).slice(0, 160)}` }; }
    }));
    return ok({ devices: checked, plans: offered(plans) });
  } catch (e) { return fail(e); }
}

// action "save": card on the device, saved only (no charge) to prove it works
// action "join": card on the device, then first month + monthly plan
export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  let serial;
  try {
    const b = await req.json();
    // From the WashPass app on a Clover device: the card was already saved on
    // the device itself, so only the token arrives here
    // Sign-up order for an in-store first-month card sale on the device
    // Sign-up didn't go through (nothing charged): remove its empty Clover order
    if (b.action === 'dropOrder') {
      const dropped = b.orderId ? await dropSignupOrder(String(b.orderId)).catch(() => false) : false;
      return ok({ dropped });
    }
    // Joined on their phone while a wash ticket waits: swap it for a $0 member wash
    if (b.action === 'memberSwap') {
      const plate = plateKey(b.plate);
      const info = await lookup(plate);
      if (info.status !== 'member') return ok({ error: 'Not a member yet.' });
      const extras = b.orderId ? await ticketExtras(String(b.orderId)) : {};
      if (b.orderId) await deleteTicket(String(b.orderId)).catch(() => {});
      const tk = await joinTicket(plate, info.membership?.planName, extras);
      return ok({ memberTicket: tk ? { orderId: tk.orderId } : null, warn: tk ? null : 'Member wash ticket wasn\'t created. Start one at the greeter.' });
    }
    // The joining car's own ticket holds the first month: ready it for the card charge
    if (b.action === 'prepJoin') {
      if (!b.orderId) return ok({ error: 'No ticket.' });
      return ok(await prepJoinOrder(String(b.orderId)));
    }
    // "Didn't join": back to a plain wash ticket
    if (b.action === 'unjoin') {
      if (!b.orderId) return ok({ error: 'No ticket.' });
      const tk = await unjoinTicket(String(b.orderId), whoIs(req)?.id || null);
      return ok({ orderId: tk.orderId, due: tk.due });
    }
    if (b.action === 'signupOrder') {
      const plate = plateKey(b.plate);
      if (!plate || !b.planId) return ok({ error: 'Missing plate or plan.' });
      return ok(await signupOrder({ plate, planId: b.planId, employeeId: whoIs(req)?.id || null }));
    }
    if (b.action === 'joinToken') {
      const plate = plateKey(b.plate);
      if (!plate || !b.token || !b.planId) return ok({ error: 'Missing plate, plan or card.' });
      const paidInStore = b.paidInStore?.orderId ? { orderId: String(b.paidInStore.orderId), paymentId: String(b.paidInStore.paymentId || '') } : null;
      const r = await join({ token: b.token, plate, planId: b.planId, name: b.name || 'Member', phone: b.phone || undefined, email: b.email || undefined, counter: true, paidInStore });
      // Keep the customer's signed agreement (terms they agreed to, when, who
      // was at the counter) for chargeback disputes: about 7 years
      if (b.agreement?.signature) {
        await sset(`agree:${plate}:${Date.now()}`, {
          plate, plan: r.plan, amount: r.amount, nextCharge: r.nextCharge || null, terms: String(b.agreement.terms || '').slice(0, 2000),
          signature: String(b.agreement.signature).slice(0, 200000), signedAt: new Date().toISOString(), staff: whoIs(req)?.name || null,
          card: r.receipt?.card || null, firstPayment: paidInStore,
        }, 7 * 366 * 86400).catch((e) => console.error('agreement', e.message));
        r.agreementSaved = true;
      }
      // Joining while paying for today's wash: the first month covers today,
      // so swap the unpaid regular ticket for a member ticket ($0)
      // First month was paid on the joining ticket itself: it's today's member wash now
      if (b.convertOrderId) {
        try { await finishJoinOrder(String(b.convertOrderId), r.plan); r.memberTicket = { orderId: String(b.convertOrderId), due: 0 }; }
        catch (e) { r.replaceError = e.message; }
      }
      if (b.replaceOrderId) {
        try {
          const extras = await ticketExtras(b.replaceOrderId);
          await deleteTicket(b.replaceOrderId);
          const tk = await joinTicket(plate, r.plan, extras);
          r.memberTicket = tk ? { orderId: tk.orderId, due: tk.due } : null;
          if (!tk) r.replaceError = 'Member wash ticket wasn\'t created. Start one at the greeter.';
        } catch (e) { r.replaceError = e.message; }
      }
      await logActivity(whoIs(req), 'membership.join', { plate, plan: r.plan, amount: r.amount });
      return ok(r);
    }
    // Member's card declined or they want a different card: dipped on the device
    if (b.action === 'updateCardToken') {
      const plate = plateKey(b.plate);
      if (!plate || !b.token) return ok({ error: 'Missing plate or card.' });
      const r = await updateCard({ token: b.token, plate, email: b.email });
      await logActivity(whoIs(req), 'card.update', { plate, restarted: Boolean(r.restarted) });
      return ok({ ...r, info: await lookup(plate).catch(() => null) });
    }
    serial = b.serial;
    if (!serial) return ok({ error: 'Pick a device.' });
    if (b.action === 'save') {
      const v = await vaultCard(serial);
      await welcome(serial);
      return ok({ saved: Boolean(v.token), ecommReady: v.token.startsWith('clv_'), brand: v.brand, last4: v.last4, fields: v.fields });
    }
    if (b.action === 'join') {
      const plate = plateKey(b.plate);
      if (!plate) return ok({ error: 'Enter the plate.' });
      const v = await vaultCard(serial);
      if (!v.token) return ok({ error: 'The device did not return a card.', fields: v.fields });
      await showMessage(serial, 'Starting your membership...');
      const r = await join({ token: v.token, plate, planId: b.planId, name: 'Member', counter: true });
      await showMessage(serial, `You're in! ${r.plan}`);
      return ok({ ...r, brand: v.brand, last4: v.last4 });
    }
    return ok({ error: 'Unknown action.' });
  } catch (e) {
    if (serial) await welcome(serial);
    return fail(e);
  }
}
