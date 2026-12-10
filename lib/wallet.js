import { PKPass } from 'passkit-generator';
import { ASSETS } from './walletAssets';
import { WALLET } from './walletCerts';
import { splitKey } from './plates';

const STATE_NAMES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'Washington DC', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };

// Apple Wallet member pass. The pass certificate and Apple's intermediate
// certificate are public and live in walletCerts.js; the private key that
// signs passes lives only in Vercel (WALLET_SIGNER_KEY, base64 of the PEM).
const key = () => (process.env.WALLET_SIGNER_KEY ? Buffer.from(process.env.WALLET_SIGNER_KEY, 'base64').toString() : '');
export const walletReady = () => Boolean(key() && WALLET.signerCert && WALLET.wwdr && WALLET.passTypeId && WALLET.teamId);

export async function makePass(r) {
  const buffers = {};
  for (const [name, b64] of Object.entries(ASSETS)) buffers[name] = Buffer.from(b64, 'base64');
  const k = splitKey(r.plate);
  const since = new Date(r.time || Date.now()).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
  const pass = {
    formatVersion: 1,
    passTypeIdentifier: WALLET.passTypeId,
    teamIdentifier: WALLET.teamId,
    serialNumber: `${r.plate}-${r.ref || r.time}`,
    organizationName: r.business || 'Hoboken Car Wash',
    description: `${r.business || 'Hoboken Car Wash'} Unlimited Club`,
    foregroundColor: 'rgb(255, 255, 255)',
    backgroundColor: 'rgb(1, 14, 30)',
    labelColor: 'rgb(143, 211, 255)',
    storeCard: {
      headerFields: [{ key: 'status', label: 'Status', value: 'Active' }],
      primaryFields: [{ key: 'plate', label: 'License plate', value: k.plate }],
      secondaryFields: [
        { key: 'state', label: 'State', value: STATE_NAMES[k.state] || k.state },
        { key: 'plan', label: 'Plan', value: r.plan, textAlignment: 'PKTextAlignmentRight' },
      ],
      auxiliaryFields: [
        { key: 'since', label: 'Member since', value: since },
        ...(r.covers ? [{ key: 'covers', label: 'Includes', value: r.covers, textAlignment: 'PKTextAlignmentRight' }] : []),
      ],
      backFields: [
        { key: 'how', label: 'How to use', value: 'Pull in and give the greeter your plate. Show this pass at the counter if asked. One member wash per day for this car.' },
        { key: 'cancel', label: 'Cancel', value: 'Tell the wash at least 7 days before your next charge.' },
        ...(r.ref ? [{ key: 'ref', label: 'Receipt', value: String(r.ref).slice(-8).toUpperCase() }] : []),
      ],
    },
  };
  buffers['pass.json'] = Buffer.from(JSON.stringify(pass));
  const p = new PKPass(buffers, { wwdr: WALLET.wwdr, signerCert: WALLET.signerCert, signerKey: key() });
  return p.getAsBuffer();
}

// Loyalty card pass for one-time customers: a snapshot of their count when
// they add it (scanning the greeter's code again gets a fresh one)
export async function makeLoyaltyPass({ plate, done, total, business }) {
  const buffers = {};
  for (const [name, b64] of Object.entries(ASSETS)) buffers[name] = Buffer.from(b64, 'base64');
  const k = splitKey(plate);
  const left = Math.max(0, total - done);
  const pass = {
    formatVersion: 1,
    passTypeIdentifier: WALLET.passTypeId,
    teamIdentifier: WALLET.teamId,
    serialNumber: `L-${plate}-${Date.now()}`,
    organizationName: business,
    description: `${business} loyalty card`,
    foregroundColor: 'rgb(255, 255, 255)',
    backgroundColor: 'rgb(1, 14, 30)',
    labelColor: 'rgb(143, 211, 255)',
    storeCard: {
      headerFields: [{ key: 'kind', label: 'Card', value: 'Loyalty' }],
      primaryFields: [{ key: 'count', label: 'Washes', value: `${done} of ${total}` }],
      secondaryFields: [
        { key: 'plate', label: 'Plate', value: k.plate },
        { key: 'state', label: 'State', value: STATE_NAMES[k.state] || k.state, textAlignment: 'PKTextAlignmentRight' },
      ],
      auxiliaryFields: [{ key: 'next', label: 'Next free wash', value: left === 0 ? 'Your next wash!' : `In ${left} wash${left === 1 ? '' : 'es'}` }],
      backFields: [
        { key: 'how', label: 'How it works', value: `Every ${total} washes, the ${total + 1}th is free. Your plate is your card. Scan the greeter's code anytime to refresh this count.` },
      ],
    },
  };
  buffers['pass.json'] = Buffer.from(JSON.stringify(pass));
  const p = new PKPass(buffers, { wwdr: WALLET.wwdr, signerCert: WALLET.signerCert, signerKey: key() });
  return p.getAsBuffer();
}
