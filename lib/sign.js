import crypto from 'crypto';

// Short-lived signed links (card update), so only staff can hand one out.
const secret = () => process.env.LINK_SECRET || process.env.CLOVER_PRIVATE_KEY || process.env.STAFF_PIN || 'washpass';

export function signLink(plate, minutes = 30) {
  const exp = Date.now() + minutes * 60 * 1000;
  const sig = crypto.createHmac('sha256', secret()).update(`${plate}|${exp}`).digest('hex').slice(0, 32);
  return { exp, sig };
}

export function checkLink(plate, exp, sig) {
  if (!plate || !exp || !sig || Number(exp) < Date.now()) return false;
  const want = crypto.createHmac('sha256', secret()).update(`${plate}|${exp}`).digest('hex').slice(0, 32);
  return want.length === String(sig).length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(String(sig)));
}
