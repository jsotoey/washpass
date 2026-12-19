// The ticket slip, shared by the greeter (prints it) and the counter (reprints it)
import { ticketCode, code128c } from './barcode';
import { showPlate as fmtPlate } from './plates';
const money = (c) => `$${((c || 0) / 100).toFixed(2)}`;

export function slipTagLabel(tag) {
  return tag === 'MEMBER' ? 'MEMBER WASH' : tag === 'FREEWASH' ? 'FREE LOYALTY WASH' : tag === 'MEMBERPAID' ? 'MEMBER EXTRA WASH' : 'PAID WASH';
}

// What the device printer draws (see android SlipImage.kt)
export function slipForDevice(slip, biz) {
  const code = slip.orderId ? ticketCode(slip.orderId) : null;
  const when = new Date(slip.time || Date.now()).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
  return {
    lines: [
      { t: biz || 'WashPass', size: 22 },
      { t: fmtPlate(slip.plate), size: 56, bold: true },
      { t: slip.pkg || '', size: 24, bold: true },
      { t: `${slipTagLabel(slip.tag)}  ${money(slip.due)}`, size: 24 },
      { t: slip.note || '', size: 20 },
      slip.care ? { t: `Car: ${slip.care}`, size: 22, bold: true } : null,
      { t: when, size: 20 },
      slip.offline ? { t: 'OFFLINE: RING UP IN CLOVER REGISTER', size: 24, bold: true } : { t: 'Pay at the counter', size: 20 },
      slip.join ? { t: `JOINING ${String(slip.join).toUpperCase()}`, size: 26, bold: true } : null,
      slip.join ? { t: 'Dip card at the counter to start', size: 20 } : null,
      slip.pitch ? { t: `ASK ABOUT ${String(slip.pitch).toUpperCase()}`, size: 22, bold: true } : null,
    ].filter(Boolean),
    bars: code ? code128c(code) : '',
    code: code || '',
    // Short ticket ref printed under the bars (last 6 of the Clover order id):
    // the counter can type it if a scan fails
    ref: slip.offlineRef || (slip.orderId ? String(slip.orderId).slice(-6).toUpperCase() : ''),
  };
}
