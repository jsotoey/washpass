import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Check the staff PIN at the lock screen. A few wrong tries per network are
// allowed, then it waits 15 minutes, so the PIN can't be guessed by trying
// every number.
const tries = new Map();
const WINDOW = 15 * 60 * 1000;
const MAX = 8;

export async function POST(req) {
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  const now = Date.now();
  const recent = (tries.get(ip) || []).filter((t) => now - t < WINDOW);
  if (recent.length >= MAX) {
    return NextResponse.json({ ok: false, error: 'Too many wrong PINs. Wait 15 minutes, or ask the owner.' }, { status: 429 });
  }
  const { pin } = await req.json().catch(() => ({}));
  const want = (process.env.STAFF_PIN || '').trim();
  const owner = (process.env.OWNER_PIN || '').trim();
  if (owner && String(pin || '').trim() === owner) {
    tries.delete(ip);
    return NextResponse.json({ ok: true, role: 'owner' });
  }
  if (!want || String(pin || '').trim() === want) {
    tries.delete(ip);
    return NextResponse.json({ ok: true, role: owner ? 'staff' : 'owner' });
  }
  recent.push(now);
  tries.set(ip, recent);
  const left = MAX - recent.length;
  return NextResponse.json({ ok: false, error: left > 0 ? `Wrong PIN, try again.${left <= 3 ? ` ${left} tr${left === 1 ? 'y' : 'ies'} left.` : ''}` : 'Too many wrong PINs. Wait 15 minutes, or ask the owner.' }, { status: 401 });
}
