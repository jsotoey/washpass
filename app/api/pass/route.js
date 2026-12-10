import { readData } from '../../../lib/sign';
import { makePass, makeLoyaltyPass, walletReady } from '../../../lib/wallet';
import * as clover from '../../../lib/clover';

export const dynamic = 'force-dynamic';

// Add to Apple Wallet: builds the member's pass from their signed receipt link
export async function GET(req) {
  const q = new URL(req.url).searchParams;
  // Sample pass for the /wallet-demo page
  const r = q.get('demo') ? { business: 'Hoboken Car Wash', plate: 'UYTUJY-IL', plan: 'Super Wash Unlimited', amount: 7500, time: Date.now(), covers: 'Super Wash', ref: `S${Date.now()}` } : readData(q.get('d'));
  if (!r) return new Response('Pass link is incomplete.', { status: 400 });
  if (!walletReady()) return new Response('Apple Wallet passes are not set up yet.', { status: 503 });
  try {
    let buf;
    if (r.k === 'loyalty') {
      const info = await clover.lookup(r.plate);
      const total = info.loyaltyWashes || 10;
      buf = await makeLoyaltyPass({ plate: r.plate, done: Math.min(total, (info.punches || 0) + (info.pendingPunches || 0)), total, business: process.env.BUSINESS_NAME || 'Hoboken Car Wash' });
    } else buf = await makePass(r);
    return new Response(buf, { headers: { 'Content-Type': 'application/vnd.apple.pkpass', 'Content-Disposition': `attachment; filename="${r.plate}.pkpass"` } });
  } catch (e) {
    console.error('pass', e.message);
    return new Response('Could not make the pass.', { status: 500 });
  }
}
