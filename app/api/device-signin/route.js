import { NextResponse } from 'next/server';
import { signPass } from '../../../lib/auth';
import { ck } from '../../../lib/env';

export const dynamic = 'force-dynamic';

// Sign-in on a Clover device: no WashPass PIN. The WashPass app sends who is
// signed in on the device plus a Clover token for this app. We ask Clover,
// with that token, for that employee on this merchant. Only if Clover answers
// do we hand out a shift pass with their name and role.
const ROLE = (e) => (e.isOwner || ['ADMIN', 'OWNER'].includes(String(e.role || '').toUpperCase()) ? 'owner'
  : String(e.role || '').toUpperCase() === 'MANAGER' ? 'manager' : 'staff');

export async function POST(req) {
  const b = await req.json().catch(() => ({}));
  const mid = (ck('CLOVER_MERCHANT_ID') || '').trim();
  const id = String(b.id || '');
  const token = String(b.token || '');
  if (!mid || !/^[A-Z0-9]{8,20}$/i.test(id) || token.length < 8) return NextResponse.json({ ok: false, error: 'Missing device sign-in details.' }, { status: 400 });
  if (b.merchantId && b.merchantId !== mid) return NextResponse.json({ ok: false, error: 'This device belongs to a different Clover account.' }, { status: 403 });

  // Only ever call Clover's own API hosts with the token
  let base = 'https://api.clover.com';
  try {
    const u = new URL(String(b.baseUrl || base));
    if (u.protocol === 'https:' && /(^|\.)clover(dev)?\.com$/i.test(u.hostname)) base = u.origin;
  } catch {}

  try {
    const r = await fetch(`${base}/v3/merchants/${mid}/employees/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, cache: 'no-store',
    });
    if (!r.ok) {
      console.error('device-signin', r.status);
      return NextResponse.json({ ok: false, error: r.status === 401 ? 'Clover didn\'t accept this device. Sign in with your PIN.' : `Clover check failed (${r.status}).` }, { status: 401 });
    }
    const e = await r.json();
    if (e.id !== id || e.deletedTime) return NextResponse.json({ ok: false, error: 'That employee is no longer active in Clover.' }, { status: 401 });
    const who = { id: e.id, name: e.nickname || e.name || 'Staff', role: ROLE(e) };
    return NextResponse.json({ ok: true, ...who, token: signPass(who), device: true });
  } catch (err) {
    console.error('device-signin', err.message);
    return NextResponse.json({ ok: false, error: 'No connection to Clover. Sign in with your PIN.' }, { status: 502 });
  }
}
