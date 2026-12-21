import { stationOnline, stationSeenToday } from '../../../lib/printStation';
import * as clover from '../../../lib/clover';
import { plateKey, splitKey } from '../../../lib/plates';
import * as demo from '../../../lib/demo';
import { ok, fail, staffOnly, whoIs } from '../../../lib/api';
import { waitUntil } from '@vercel/functions';

export const dynamic = 'force-dynamic';

// Today's WashPass tickets
export async function GET(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const pe = new URL(req.url).searchParams.get('print');
    if (pe) return ok(await clover.printStatus(pe));
    return ok({ tickets: clover.isLive() ? await clover.recentTickets(new URL(req.url).searchParams.get('day')) : demo.recentTickets(), live: clover.isLive() });
  } catch (e) {
    return fail(e);
  }
}

// Open a ticket in Clover and print the slip
export async function POST(req) {
  const denied = staffOnly(req);
  if (denied) return denied;
  try {
    const body = await req.json();
    const plate = plateKey(body.plate, body.state);
    if (splitKey(plate).plate.length < 2) return ok({ error: 'Enter a plate' });
    const args = { plate, packageName: body.packageName, payFull: Boolean(body.payFull), sizeId: body.sizeId || null, mats: Number(body.mats) || 0, localPrint: Boolean(body.localPrint), joinPlan: body.joinPlan ? String(body.joinPlan).slice(0, 60) : null, anyDevice: body.anyDevice !== false && process.env.PRINT_TO_DEVICE_ONLY !== '1', employeeId: whoIs(req)?.id || null };
    if (!clover.isLive()) return ok(demo.createTicket(args));
    // Started on a phone or tablet while a Clover device has WashPass open:
    // that device prints the WashPass slip (with barcode), so skip Clover's plain print
    let printVia = null;
    if (!args.localPrint && ((await stationOnline()) || (await stationSeenToday()))) { args.localPrint = true; printVia = 'station'; }
    const tk = await clover.createTicket(args);
    if (printVia) tk.printVia = printVia;
    // Printing marks items "fired" and the Clover device then won't delete the
    // order; clear that once the slip is out
    if (tk.printEventId) waitUntil(clover.unfireAfterPrint(tk.orderId, tk.printEventId));
    return ok(tk);
  } catch (e) {
    return fail(e);
  }
}
