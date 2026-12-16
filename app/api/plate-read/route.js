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
    // Read any US plate; the service tells us which state it is
    form.append('regions', 'us');
    const res = await fetch('https://api.platerecognizer.com/v1/plate-reader/', {
      method: 'POST', headers: { Authorization: `Token ${token}` }, body: form, cache: 'no-store',
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return ok({ enabled: true, error: j?.detail || `Plate service ${res.status}` });
    // Several plates in view: take the biggest one nearest the middle (what
    // the greeter aimed at), not just the most confident read
    const W = j.image_width || 1; const H = j.image_height || 1;
    const rank = (r) => {
      const b = r.box || {};
      const area = Math.max(0, (b.xmax - b.xmin) * (b.ymax - b.ymin)) / (W * H);
      const cx = ((b.xmin + b.xmax) / 2) / W - 0.5; const cy = ((b.ymin + b.ymax) / 2) / H - 0.5;
      return area * 4 + (r.score || 0) - Math.hypot(cx, cy);
    };
    const best = (j.results || []).filter((r) => (r.score || 0) >= 0.5).sort((a, b) => rank(b) - rank(a))[0];
    // Only switch the state when the service is fairly sure: a wrong state
    // starts a second history for the same car. Unsure = keep the greeter's.
    const sureState = best?.region?.code && /^us-[a-z]{2}$/.test(best.region.code) && (best.region.score ?? 0) >= 0.6;
    return ok({
      enabled: true,
      plate: best ? String(best.plate || '').toUpperCase() : '',
      score: best?.score ?? null,
      region: best?.region?.code || null,
      // "us-ca" -> "CA" when the service is sure enough of the state
      state: sureState ? best.region.code.slice(3).toUpperCase() : null,
      stateScore: best?.region?.score ?? null,
    });
  } catch (e) {
    return ok({ enabled: true, error: e.message });
  }
}
