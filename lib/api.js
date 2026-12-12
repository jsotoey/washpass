import { NextResponse } from 'next/server';
import { whoIs, atLeast } from './auth';

export const ok = (data) => NextResponse.json(data);

export function fail(e, status = 500) {
  console.error(e);
  return NextResponse.json({ error: e?.message || String(e), detail: e?.body || null }, { status: e?.status && e.status < 500 ? 400 : status });
}

// Staff routes need someone signed in: their Clover employee PIN (signed
// pass) or the shared staff/owner PIN.
export function staffOnly(req) {
  if (whoIs(req)) return null;
  return NextResponse.json({ error: 'Wrong or missing staff PIN' }, { status: 401 });
}

// Owner-level person (Clover admin/owner, or the OWNER_PIN)
export function isOwner(req) {
  return atLeast(whoIs(req), 'owner');
}

export { whoIs };
