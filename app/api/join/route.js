import * as clover from '../../../lib/clover';
import { plateKey, splitKey } from '../../../lib/plates';
import * as demo from '../../../lib/demo';
import { ok, fail, staffOnly } from '../../../lib/api';
import { signLink, checkLink, signData } from '../../../lib/sign';
import { waitUntil } from '@vercel/functions';
import { walletReady } from '../../../lib/wallet';
import { ck } from '../../../lib/env';

// Fraud guard. The sign-up page charges a card, which makes it a target for
// people testing stolen cards. So: only links made by staff at the greeter
// work (signed, 30 minutes), and each phone/network gets a few tries per hour.
const tries = new Map();
function tooMany(ip) {
  const now = Date.now();
  const list = (tries.get(ip) || []).filter((t) => now - t < 60 * 60 * 1000);
  list.push(now);
  tries.set(ip, list);
  return list.length > 5;
}

export const dynamic = 'force-dynamic';

// Plans shown on the customer's sign-up page
export async function GET(req) {
  // Greeter: has this plate's sign-up landed, and is its member ticket open?
  const watch = new URL(req.url).searchParams.get('watch');
  if (watch) {
    const denied = staffOnly(req);
    if (denied) return denied;
    try { return ok(await clover.joinWatch(plateKey(watch))); } catch (e) { return fail(e); }
  }
  try {
    const plans = clover.offered(clover.isLive() ? await clover.getPlans() : demo.getPlans());
    const c = clover.cfg();
    return ok({
      plans,
      live: clover.isLive(),
      business: (process.env.BUSINESS_NAME || process.env.NEXT_PUBLIC_BUSINESS_NAME) || 'Hoboken Car Wash',
      // Public values only: the card iframe needs these in the browser
      // Real wallet buttons only once Clover has them turned on for this
      // merchant (Apple Pay also needs the domain verified); until then the
      // page shows look-alike buttons that explain they're coming
      wallets: { apple: process.env.APPLE_PAY_LIVE === '1', google: process.env.GOOGLE_PAY_LIVE === '1' },
      clover: { env: c.env, merchantId: c.mid, publicKey: (ck('CLOVER_PUBLIC_KEY') || process.env.NEXT_PUBLIC_CLOVER_PUBLIC_KEY) || '' },
    });
  } catch (e) {
    return fail(e);
  }
}

// Customer signs up from their phone. The card arrives as a Clover token.
export async function POST(req) {
  try {
    const b = await req.json();
    const plate = plateKey(b.plate, b.state);
    if (splitKey(plate).plate.length < 2) return ok({ error: 'Missing plate' });
    if (!b.consent) return ok({ error: 'Please agree to the monthly charge' });
    if (!clover.isLive()) return ok(demo.join({ plate, planId: b.planId, name: b.name }));
    if (!checkLink(plate, b.exp, b.sig)) return ok({ error: 'This sign-up link has expired. Ask the greeter for a new QR code.' });
    const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
    if (tooMany(ip)) return ok({ error: 'Too many tries. Please see the greeter.' });
    if (!b.token) return ok({ error: 'Card was not captured. Try again.' });
    const res = await clover.join({ token: b.token, plate, planId: b.planId, name: b.name, email: b.email, phone: b.phone });
    // Print today's member slip now, after answering the phone
    if (res?.ok && !res.subscriptionError) waitUntil(clover.joinTicket(plate, res.plan));
    if (res?.ok && res.receipt) {
      const business = (process.env.BUSINESS_NAME || process.env.NEXT_PUBLIC_BUSINESS_NAME) || 'Hoboken Car Wash';
      const origin = process.env.PUBLIC_BASE_URL || new URL(req.url).origin;
      res.receipt = { ...res.receipt, business, nextCharge: res.nextCharge, billingDay: res.billingDay };
      const tok = signData(res.receipt);
      res.receiptUrl = `${origin}/r?d=${tok}`;
      res.passUrl = walletReady() ? `${origin}/api/pass?d=${tok}` : null;
    }
    return ok(res);
  } catch (e) {
    return fail(e);
  }
}

// Staff: make a signed sign-up link for one plate (the QR on the greeter)
export async function PUT(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  const b = await req.json();
  const plate = plateKey(b.plate);
  const { exp, sig } = signLink(plate);
  // Join pages run on the domain registered for Apple Pay
  const origin = process.env.PUBLIC_BASE_URL || (/vercel\.app$/.test(new URL(req.url).hostname) ? 'https://washpass.getfixro.com' : new URL(req.url).origin);
  return ok({ url: `${origin}/join?plate=${encodeURIComponent(plate)}&plan=${encodeURIComponent(b.planId || '')}&exp=${exp}&sig=${sig}` });
}
