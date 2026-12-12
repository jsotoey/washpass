// Who is using WashPass, and what they may do.
//
// Sign-in: a person types their own Clover employee PIN (the one they already
// use on the Clover devices). WashPass looks them up in Clover, then hands the
// screen a signed pass (name + role, good for one shift). Every request sends
// that pass in the x-staff-pin header, so no screen code changes.
// The old shared STAFF_PIN / OWNER_PIN env PINs keep working as a fallback.
//
// Roles, lowest to highest: staff < manager < owner. Clover roles map as
// EMPLOYEE -> staff, MANAGER -> manager, ADMIN/OWNER -> owner.
import crypto from 'crypto';

const SHIFT_MS = 14 * 60 * 60 * 1000;
import { LEVEL, atLeast } from './perms';
export { LEVEL, atLeast };

function secret() {
  const s = process.env.SESSION_SECRET || process.env.CLOVER_API_TOKEN || process.env.CLOVER_PRIVATE_KEY || process.env.OWNER_PIN || process.env.STAFF_PIN || 'washpass-dev';
  return crypto.createHash('sha256').update(`washpass-session:${s}`).digest();
}
const b64 = (buf) => Buffer.from(buf).toString('base64url');

export function signPass(who) {
  const body = b64(JSON.stringify({ n: who.name, r: who.role, e: who.id || null, x: Date.now() + SHIFT_MS }));
  const sig = b64(crypto.createHmac('sha256', secret()).update(body).digest());
  return `wp1.${body}.${sig}`;
}

function readPass(token) {
  const m = /^wp1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(token || ''));
  if (!m) return null;
  const want = b64(crypto.createHmac('sha256', secret()).update(m[1]).digest());
  if (want.length !== m[2].length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[2]))) return null;
  try {
    const p = JSON.parse(Buffer.from(m[1], 'base64url').toString());
    if (!p.x || p.x < Date.now() || !LEVEL[p.r]) return null;
    return { name: p.n || 'Staff', role: p.r, id: p.e || null };
  } catch { return null; }
}

// The person behind a request, or null. Open (no PINs set up yet) = owner.
export function whoIs(req) {
  const sent = (req.headers.get('x-staff-pin') || '').trim();
  const owner = (process.env.OWNER_PIN || '').trim();
  const staff = (process.env.STAFF_PIN || '').trim();
  const pass = readPass(sent);
  if (pass) return pass;
  const ownerHdr = (req.headers.get('x-owner-pin') || '').trim();
  if (owner && (sent === owner || ownerHdr === owner)) return { name: 'Owner', role: 'owner', id: null };
  if (staff && sent === staff) return { name: 'Staff', role: 'staff', id: null };
  if (!staff && !owner) return { name: 'Owner', role: 'owner', id: null };
  if (!staff) return { name: 'Staff', role: 'staff', id: null };
  return null;
}


export { DEFAULT_PERMS, PERM_LABELS, perms, can, cleanPerms } from './perms';
