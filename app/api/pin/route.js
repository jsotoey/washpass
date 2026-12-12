import { NextResponse } from 'next/server';
import { signPass } from '../../../lib/auth';
import { employeeByPin, isLive } from '../../../lib/clover';

export const dynamic = 'force-dynamic';

// Sign in at the lock screen with your own Clover employee PIN (or the
// shared staff/owner PIN). Returns a signed pass for this shift. A few wrong
// tries per network are allowed, then it waits 15 minutes.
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
  const typed = String(pin || '').trim();
  const staff = (process.env.STAFF_PIN || '').trim();
  const owner = (process.env.OWNER_PIN || '').trim();
  const done = (who) => { tries.delete(ip); return NextResponse.json({ ok: true, role: who.role, name: who.name, token: signPass(who) }); };

  if (owner && typed === owner) return done({ name: 'Owner', role: 'owner' });
  let emp = null;
  if (isLive()) { try { emp = await employeeByPin(typed); } catch (e) { console.error('employee pin', e.message); } }
  if (emp) return done(emp);
  if (staff && typed === staff) return done({ name: 'Staff', role: 'staff' });
  if (!staff && !owner) return done({ name: 'Owner', role: 'owner' });

  recent.push(now);
  tries.set(ip, recent);
  const left = MAX - recent.length;
  return NextResponse.json({ ok: false, error: left > 0 ? `Wrong PIN, try again.${left <= 3 ? ` ${left} tr${left === 1 ? 'y' : 'ies'} left.` : ''}` : 'Too many wrong PINs. Wait 15 minutes, or ask the owner.' }, { status: 401 });
}
