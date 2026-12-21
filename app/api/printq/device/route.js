import { NextResponse } from 'next/server';
import { checkPrintKey } from '../../../../lib/sign';
import { sset, sqtake, storeOn } from '../../../../lib/store';

export const dynamic = 'force-dynamic';

// The WashPass app's background printer on a Clover device: checks in and
// takes the slips waiting to print, already laid out for the device printer
export async function GET(req) {
  if (!checkPrintKey(req.headers.get('x-print-key') || '')) return NextResponse.json({ error: 'Bad print key' }, { status: 401 });
  try {
    if (!storeOn()) return NextResponse.json({ jobs: [] });
    await sset('printStation', { name: 'Clover device (background)' }, 60);
    await sset('printStationSeen', { name: 'Clover device (background)' }, 86400);
    const jobs = await sqtake('printq', 10);
    // Slips older than 15 minutes (device was off) are dropped, not printed late
    return NextResponse.json({ jobs: jobs.filter((j) => Date.now() - (j.at || 0) < 15 * 60000).map((j) => j.dev).filter(Boolean) });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
