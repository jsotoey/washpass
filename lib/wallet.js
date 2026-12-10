import { PKPass } from 'passkit-generator';
import { ASSETS } from './walletAssets';
import { WALLET } from './walletCerts';
import { showPlate } from './plates';

// Apple Wallet member pass. The pass certificate and Apple's intermediate
// certificate are public and live in walletCerts.js; the private key that
// signs passes lives only in Vercel (WALLET_SIGNER_KEY, base64 of the PEM).
const key = () => (process.env.WALLET_SIGNER_KEY ? Buffer.from(process.env.WALLET_SIGNER_KEY, 'base64').toString() : '');
export const walletReady = () => Boolean(key() && WALLET.signerCert && WALLET.wwdr && WALLET.passTypeId && WALLET.teamId);

export async function makePass(r) {
  const buffers = {};
  for (const [name, b64] of Object.entries(ASSETS)) buffers[name] = Buffer.from(b64, 'base64');
  const since = new Date(r.time || Date.now()).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
  const pass = {
    formatVersion: 1,
    passTypeIdentifier: WALLET.passTypeId,
    teamIdentifier: WALLET.teamId,
    serialNumber: `${r.plate}-${r.ref || r.time}`,
    organizationName: r.business || 'Hoboken Car Wash',
    description: `${r.business || 'Hoboken Car Wash'} Unlimited Club`,
    logoText: 'Unlimited Club',
    foregroundColor: 'rgb(255, 255, 255)',
    backgroundColor: 'rgb(1, 14, 30)',
    labelColor: 'rgb(143, 211, 255)',
    storeCard: {
      primaryFields: [{ key: 'plate', label: 'PLATE', value: showPlate(r.plate) }],
      secondaryFields: [
        { key: 'plan', label: 'PLAN', value: r.plan },
        { key: 'status', label: 'STATUS', value: 'Active' },
      ],
      auxiliaryFields: [
        { key: 'since', label: 'MEMBER SINCE', value: since },
        ...(r.covers ? [{ key: 'covers', label: 'INCLUDES', value: r.covers }] : []),
      ],
      backFields: [
        { key: 'how', label: 'How to use', value: 'Show this pass at the counter. One member wash per day for this car.' },
        { key: 'cancel', label: 'Cancel', value: 'Tell the wash at least 7 days before your next charge.' },
        ...(r.ref ? [{ key: 'ref', label: 'Receipt', value: String(r.ref).slice(-8).toUpperCase() }] : []),
      ],
    },
    barcodes: [{ format: 'PKBarcodeFormatQR', message: `WASHPASS:${r.plate}`, messageEncoding: 'iso-8859-1', altText: showPlate(r.plate) }],
  };
  buffers['pass.json'] = Buffer.from(JSON.stringify(pass));
  const p = new PKPass(buffers, { wwdr: WALLET.wwdr, signerCert: WALLET.signerCert, signerKey: key() });
  return p.getAsBuffer();
}
