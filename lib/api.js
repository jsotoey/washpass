import { NextResponse } from 'next/server';

export const ok = (data) => NextResponse.json(data);

export function fail(e, status = 500) {
  console.error(e);
  return NextResponse.json({ error: e?.message || String(e), detail: e?.body || null }, { status: e?.status && e.status < 500 ? 400 : status });
}

// Staff routes need a PIN (sent as a header from the iPad). The owner's PIN
// works everywhere the staff PIN does.
export function staffOnly(req) {
  const pin = (process.env.STAFF_PIN || '').trim();
  if (!pin) return null;
  const sent = req.headers.get('x-staff-pin');
  const owner = (process.env.OWNER_PIN || '').trim();
  if (sent === pin || (owner && sent === owner)) return null;
  return NextResponse.json({ error: 'Wrong or missing staff PIN' }, { status: 401 });
}

// Owner sees the money (sales, monthly membership revenue). Logged in with
// OWNER_PIN, or anyone while OWNER_PIN isn't set yet.
export function isOwner(req) {
  const owner = (process.env.OWNER_PIN || '').trim();
  if (!owner) return true;
  return req.headers.get('x-staff-pin') === owner || req.headers.get('x-owner-pin') === owner;
}
