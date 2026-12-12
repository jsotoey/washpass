import { platform, isLive } from '../../../lib/clover';
import { ping as storePing } from '../../../lib/store';
import { staffOnly } from '../../../lib/api';

export const dynamic = 'force-dynamic';

// Read-only check of what the merchant's Clover account supports.
// Returns yes/no flags and device models only: no keys, ids or account numbers.
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  const store = await storePing();
  if (!isLive()) return Response.json({ live: false, store });
  const out = { live: true, store };
  try {
    const g = await platform('/gateway');
    out.gateway = {};
    for (const [k, v] of Object.entries(g || {})) {
      if (typeof v === 'boolean') out.gateway[k] = v;
    }
    out.gatewayFields = Object.keys(g || {});
  } catch (e) {
    out.gatewayError = e.status || String(e.message).slice(0, 200);
  }
  try {
    const d = await platform('/devices');
    out.devices = (d.elements || []).map((x) => ({ model: x.model || x.deviceTypeName, productName: x.productName }));
  } catch (e) {
    out.devicesError = e.status || String(e.message).slice(0, 200);
  }
  return Response.json(out);
}
