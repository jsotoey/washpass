import crypto from 'crypto';
import { ck } from './env';

// Short-lived signed links (card update), so only staff can hand one out.
const secret = () => process.env.LINK_SECRET || ck('CLOVER_PRIVATE_KEY') || process.env.STAFF_PIN || 'washpass';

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

// Receipts: the data rides in the link, signed so it can't be edited
export function signData(obj) {
  const d = Buffer.from(JSON.stringify(obj)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret()).update(`r|${d}`).digest('base64url').slice(0, 22);
  return `${d}.${sig}`;
}

export function readData(token) {
  const [d, sig] = String(token || '').split('.');
  if (!d || !sig) return null;
  const want = crypto.createHmac('sha256', secret()).update(`r|${d}`).digest('base64url').slice(0, 22);
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  try { return JSON.parse(Buffer.from(d, 'base64url').toString()); } catch { return null; }
}

// Print-station key: lets a Clover device's WashPass app take slips to print
// in the background (no staff PIN). It can only read the print queue.
export function printKey() {
  return crypto.createHmac('sha256', secret()).update('print-station|v1').digest('base64url').slice(0, 32);
}
export function checkPrintKey(k) {
  const want = printKey();
  return typeof k === 'string' && k.length === want.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(k));
}
