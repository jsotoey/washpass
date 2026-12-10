// Counter sign-up through Clover's Cloud Pay Display: WashPass asks the Clover
// device (Mini, Flex, Duo customer screen) to take a card, and gets back only
// a card token. Card numbers never reach WashPass.
import crypto from 'crypto';
import { cfg, platform, CloverError } from './clover';

export async function devices() {
  const d = await platform('/devices');
  return (d.elements || []).map((x) => ({
    serial: x.serial, model: x.productName || x.model || 'Clover device',
  })).filter((x) => x.serial);
}

async function connect(path, serial, { method = 'POST', body } = {}) {
  const c = cfg();
  const res = await fetch(`${c.hosts.api}/connect${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${c.token}`,
      'X-Clover-Device-Id': serial,
      'X-POS-ID': 'WashPass',
      'Idempotency-Key': crypto.randomUUID(),
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = text; }
  if (!res.ok) throw new CloverError(`Pay Display ${path}`, res.status, data);
  return data;
}

export function ping(serial) {
  return connect('/v1/device/ping', serial);
}

export function showMessage(serial, text) {
  return connect('/v1/device/display', serial, { body: { text } }).catch(() => null);
}

export function welcome(serial) {
  return connect('/v1/device/welcome', serial).catch(() => null);
}

// The customer taps, dips or swipes on the device. Returns a token that the
// Ecommerce API accepts (clv_...), plus the card's brand and last 4.
export async function vaultCard(serial) {
  const d = await connect('/v1/card/tokens', serial, { body: { tokenType: 'ECOMM_COMPAT' } });
  const token = d.token || d.cardToken || d.vaultedCard?.token || d.card?.token || '';
  const card = d.card || d.vaultedCard || d;
  return {
    token,
    brand: card.cardType || card.brand || null,
    last4: card.last4 || null,
    fields: Object.keys(d || {}),
  };
}
