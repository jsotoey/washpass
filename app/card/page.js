import CardForm from './CardForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Update your card' };

export default function CardPage({ searchParams }) {
  return <CardForm plate={String(searchParams.plate || '')} exp={String(searchParams.exp || '')} sig={String(searchParams.sig || '')} kiosk={searchParams.kiosk === '1'} />;
}
