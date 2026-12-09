import JoinForm from './JoinForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Join the wash club' };

export default function JoinPage({ searchParams }) {
  return <JoinForm plate={String(searchParams.plate || '')} planId={String(searchParams.plan || '')} kiosk={searchParams.kiosk === '1'} exp={String(searchParams.exp || '')} sig={String(searchParams.sig || '')} />;
}
