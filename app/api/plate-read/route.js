import { ok, staffOnly } from '../../../lib/api';

export const dynamic = 'force-dynamic';

// Reads a plate from a camera frame with Plate Recognizer, when its key is
// set in Vercel (PLATE_RECOGNIZER_TOKEN). Without a key the iPad reads the
// plate itself. The photo is passed through and not kept here.
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  return ok({ enabled: Boolean(process.env.PLATE_RECOGNIZER_TOKEN) });
}

export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  const token = process.env.PLATE_RECOGNIZER_TOKEN;
  if (!token) return ok({ enabled: false });
  try {
    const { image, state } = await req.json();
    const m = /^data:image\/\w+;base64,(.+)$/.exec(image || '');
    if (!m) return ok({ error: 'No image' });
    const form = new FormData();
    form.append('upload', new Blob([Buffer.from(m[1], 'base64')], { type: 'image/jpeg' }), 'plate.jpg');
    // Hint the state so letters like O/0 read the right way
    if (state) form.append('regions', `us-${String(state).toLowerCase()}`);
    const res = await fetch('https://api.platerecognizer.com/v1/plate-reader/', {
      method: 'POST', headers: { Authorization: `Token ${token}` }, body: form, cache: 'no-store',
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return ok({ enabled: true, error: j?.detail || `Plate service ${res.status}` });
    const best = (j.results || []).sort((a, b) => (b.score || 0) - (a.score || 0))[0];
    return ok({
      enabled: true,
      plate: best ? String(best.plate || '').toUpperCase() : '',
      score: best?.score ?? null,
      region: best?.region?.code || null,
    });
  } catch (e) {
    return ok({ enabled: true, error: e.message });
  }
}
