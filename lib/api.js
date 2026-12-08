import { NextResponse } from 'next/server';

export const ok = (data) => NextResponse.json(data);

export function fail(e, status = 500) {
  console.error(e);
  return NextResponse.json({ error: e?.message || String(e), detail: e?.body || null }, { status: e?.status && e.status < 500 ? 400 : status });
}

// Staff routes need the greeter PIN (sent as a header from the iPad)
export function staffOnly(req) {
  const pin = process.env.STAFF_PIN;
  if (!pin) return null;
  if (req.headers.get('x-staff-pin') === pin) return null;
  return NextResponse.json({ error: 'Wrong or missing staff PIN' }, { status: 401 });
}
