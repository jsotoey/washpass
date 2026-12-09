import * as clover from '../../../lib/clover';
import { ok, fail, staffOnly } from '../../../lib/api';
import { plateKey } from '../../../lib/plates';
import { signLink, checkLink } from '../../../lib/sign';

export const dynamic = 'force-dynamic';

// Staff: make a 30-minute link for one plate
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  const plate = plateKey(new URL(req.url).searchParams.get('plate'));
  const { exp, sig } = signLink(plate);
  const origin = new URL(req.url).origin;
  return ok({ url: `${origin}/card?plate=${encodeURIComponent(plate)}&exp=${exp}&sig=${sig}`, exp });
}

// Customer: save the new card (card typed into Clover's fields; we only get a token)
export async function POST(req) {
  try {
    const b = await req.json();
    const plate = plateKey(b.plate);
    if (!checkLink(plate, b.exp, b.sig)) return fail(new Error('This link has expired. Ask the greeter for a new one.'));
    if (!b.token) return fail(new Error('Card details missing.'));
    return ok(await clover.updateCard({ token: b.token, plate, email: b.email }));
  } catch (e) { return fail(e); }
}

// Customer (signed link): the email on file, so they can confirm or change it
export async function PUT(req) {
  try {
    const b = await req.json();
    const plate = plateKey(b.plate);
    if (!checkLink(plate, b.exp, b.sig)) return fail(new Error('This link has expired. Ask the greeter for a new one.'));
    if (!clover.isLive()) return ok({ email: null });
    return ok({ email: await clover.emailOnFile(plate) });
  } catch (e) { return fail(e); }
}
