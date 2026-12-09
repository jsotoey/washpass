import * as clover from '../../../lib/clover';
import { ok, staffOnly } from '../../../lib/api';

export const dynamic = 'force-dynamic';

// Setup check: which keys are set, and whether Clover answers.
// Also lists devices so you can copy the Mini's id into CLOVER_PRINT_DEVICE_ID.
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  const c = clover.cfg();
  const out = {
    mode: clover.isLive() ? 'live' : 'demo',
    env: c.env,
    keys: {
      CLOVER_MERCHANT_ID: Boolean(c.mid),
      CLOVER_API_TOKEN: Boolean(c.token),
      CLOVER_PRIVATE_KEY: Boolean(c.priv),
      CLOVER_PUBLIC_KEY: Boolean((process.env.CLOVER_PUBLIC_KEY || process.env.NEXT_PUBLIC_CLOVER_PUBLIC_KEY)),
      CLOVER_PRINT_DEVICE_ID: Boolean(c.printDevice),
    },
    checks: {},
  };
  if (!clover.isLive()) return ok(out);
  const check = async (name, fn) => {
    try { out.checks[name] = { ok: true, ...(await fn()) }; } catch (e) { out.checks[name] = { ok: false, error: e.message }; }
  };
  await check('merchant', async () => ({ name: (await clover.platform('')).name }));
  await check('devices', async () => {
    const d = await clover.platform('/devices');
    return { devices: (d.elements || []).map((x) => ({ id: x.id, name: x.name || x.model, model: x.model, serial: x.serial })) };
  });
  await check('customers', async () => { await clover.platform('/customers?limit=1'); return {}; });
  await check('orders', async () => { await clover.platform('/orders?limit=1'); return {}; });
  await check('packages', async () => ({ packages: await clover.getPackages() }));
  await check('recurringProbe', async () => {
    const plans = await clover.getPlans().catch(() => []);
    const id = new URL(req.url).searchParams.get('plan') || plans[0]?.id;
    return id ? { plan: id, results: await clover.probeRecurring(id) } : { note: 'no plan id' };
  });
  await check('plans', async () => {
    const plans = await clover.getPlans();
    if (plans.length) return { plans };
    const raw = await clover.recurring('/plans');
    return { plans, note: `Clover returned no active plans. Raw shape: ${JSON.stringify(raw).slice(0, 300)}` };
  });
  return ok(out);
}
