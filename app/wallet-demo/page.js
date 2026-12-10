import Receipt from '../join/Receipt';
import { walletReady } from '../../lib/wallet';

export const dynamic = 'force-dynamic';
import '../join/join.css';

export const metadata = { title: 'Member pass preview' };

// Preview of the member receipt and wallet pass, with sample data
export default function WalletDemo() {
  const r = { business: 'Hoboken Car Wash', plate: 'UYTUJY-IL', plan: 'Super Wash Unlimited', amount: 7500, time: Date.now(), covers: 'Super Wash', card: 'Visa •••• 4242', ref: 'DEMO1234', nextCharge: '2027-01-10', billingDay: 10, name: 'Jonathan Soto' };
  return <main className="j-wrap"><Receipt r={r} url={null} passUrl={walletReady() ? '/api/pass?demo=1' : null} /></main>;
}
