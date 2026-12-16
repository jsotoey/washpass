// Clover keys for the active account. CLOVER_ENV=sandbox reads SANDBOX_* keys
// (the live keys stay untouched in Vercel), so switching back is one variable.
const SANDBOX_DEFAULTS = { CLOVER_MERCHANT_ID: '40ZKH2Y1TZCC1' };

let forced = null; // set only while copying setup from the live account
export const forceEnv = (e) => { forced = e; };
export const configuredEnv = () => (process.env.CLOVER_ENV || 'production').toLowerCase();
export const cloverEnv = () => forced || configuredEnv();

// A key pasted with extra text around it (e.g. a copied "Name  Value" row)
// keeps only its last word; real Clover keys never contain spaces.
const clean = (v) => { const w = String(v || '').trim().split(/\s+/).filter(Boolean); return w.length ? w[w.length - 1] : ''; };

export function ck(name) {
  if (cloverEnv() === 'sandbox') return clean(process.env['SANDBOX_' + name]) || SANDBOX_DEFAULTS[name] || '';
  return clean(process.env[name]);
}
