import { ok, fail, staffOnly } from '../../../lib/api';
import { getPlans, join, normPlate } from '../../../lib/clover';
import { devices, ping, vaultCard, showMessage, welcome } from '../../../lib/paydisplay';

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
    return ok({ devices: checked, plans });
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
    if (b.action === 'joinToken') {
      const plate = normPlate(b.plate);
      if (!plate || !b.token || !b.planId) return ok({ error: 'Missing plate, plan or card.' });
      const r = await join({ token: b.token, plate, planId: b.planId, name: 'Member', counter: true });
      return ok(r);
    }
    serial = b.serial;
    if (!serial) return ok({ error: 'Pick a device.' });
    if (b.action === 'save') {
      const v = await vaultCard(serial);
      await welcome(serial);
      return ok({ saved: Boolean(v.token), ecommReady: v.token.startsWith('clv_'), brand: v.brand, last4: v.last4, fields: v.fields });
    }
    if (b.action === 'join') {
      const plate = normPlate(b.plate);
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
