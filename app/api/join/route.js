import * as clover from '../../../lib/clover';
import * as demo from '../../../lib/demo';
import { ok, fail } from '../../../lib/api';

export const dynamic = 'force-dynamic';

// Plans shown on the customer's sign-up page
export async function GET() {
  try {
    const plans = clover.isLive() ? await clover.getPlans() : demo.getPlans();
    const c = clover.cfg();
    return ok({
      plans,
      live: clover.isLive(),
      business: (process.env.BUSINESS_NAME || process.env.NEXT_PUBLIC_BUSINESS_NAME) || 'Car Wash',
      // Public values only: the card iframe needs these in the browser
      clover: { env: c.env, merchantId: c.mid, publicKey: (process.env.CLOVER_PUBLIC_KEY || process.env.NEXT_PUBLIC_CLOVER_PUBLIC_KEY) || '' },
    });
  } catch (e) {
    return fail(e);
  }
}

// Customer signs up from their phone. The card arrives as a Clover token.
export async function POST(req) {
  try {
    const b = await req.json();
    const plate = clover.normPlate(b.plate);
    if (plate.length < 2) return ok({ error: 'Missing plate' });
    if (!b.consent) return ok({ error: 'Please agree to the monthly charge' });
    if (!clover.isLive()) return ok(demo.join({ plate, planId: b.planId, name: b.name }));
    if (!b.token) return ok({ error: 'Card was not captured. Try again.' });
    return ok(await clover.join({ token: b.token, plate, planId: b.planId, name: b.name, email: b.email }));
  } catch (e) {
    return fail(e);
  }
}
