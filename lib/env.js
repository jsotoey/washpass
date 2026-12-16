// Clover keys for the active account. CLOVER_ENV=sandbox reads SANDBOX_* keys
// (the live keys stay untouched in Vercel), so switching back is one variable.
const SANDBOX_DEFAULTS = { CLOVER_MERCHANT_ID: '40ZKH2Y1TZCC1' };

export const cloverEnv = () => (process.env.CLOVER_ENV || 'production').toLowerCase();

export function ck(name) {
  if (cloverEnv() === 'sandbox') return process.env['SANDBOX_' + name] || SANDBOX_DEFAULTS[name] || '';
  return process.env[name] || '';
}
