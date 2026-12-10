import { readData } from '../../lib/sign';
import Receipt from '../join/Receipt';
import { walletReady } from '../../lib/wallet';
import '../join/join.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Receipt' };

// A member's receipt at its own link: the data is in the link, signed
export default function ReceiptPage({ searchParams }) {
  const r = readData(searchParams?.d);
  return (
    <main className="j-wrap">
      {r ? <Receipt r={r} url={null} passUrl={walletReady() ? `/api/pass?d=${searchParams.d}` : null} /> : <div className="card"><h1 className="cond">Receipt not found</h1><p>This link is incomplete. Ask the wash to resend it.</p></div>}
    </main>
  );
}
