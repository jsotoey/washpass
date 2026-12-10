import { ok, staffOnly } from '../../../lib/api';
import { plateKey } from '../../../lib/plates';
import { signData } from '../../../lib/sign';

export const dynamic = 'force-dynamic';

// Staff: the link a customer scans to get their loyalty card on their phone.
// Signed, so the plate in it can't be swapped for someone else's.
export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  const b = await req.json().catch(() => ({}));
  const plate = plateKey(b.plate);
  const origin = process.env.PUBLIC_BASE_URL || (/vercel\.app$/.test(new URL(req.url).hostname) ? 'https://washpass.getfixro.com' : new URL(req.url).origin);
  return ok({ url: `${origin}/l?d=${signData({ k: 'loyalty', plate })}` });
}
