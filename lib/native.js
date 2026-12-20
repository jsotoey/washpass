'use client';
// Talks to the WashPass app on Clover devices (window.CloverBridge). In a
// normal browser none of this exists and every check returns false.

const waiters = {};
const subs = {}; // standing listeners: event -> Set(fn)
function ensureHub() {
  if (typeof window === 'undefined') return;
  if (window.WashPassNative) return;
  window.WashPassNative = {
    on(event, data) {
      const list = waiters[event] || [];
      waiters[event] = [];
      list.forEach((fn) => fn(data));
      (subs[event] || new Set()).forEach((fn) => { try { fn(data); } catch {} });
    },
  };
}

export function inCloverApp() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.CloverBridge);
}

export function onCloverDevice() {
  try { return Boolean(window.CloverBridge?.isClover()); } catch { return false; }
}

function waitFor(event, start, timeoutMs) {
  ensureHub();
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, error: 'No answer from the device.' }), timeoutMs);
    (waiters[event] = waiters[event] || []).push((d) => { clearTimeout(timer); resolve(d || { ok: false }); });
    try { start(); } catch (e) { clearTimeout(timer); resolve({ ok: false, error: String(e) }); }
  });
}

// Clover's own payment screen for a WashPass ticket (Clover order)
// Card: Clover's secure card screen for this amount on this ticket (needs app 0.3.6+).
// Without an amount, or on older app builds, Clover's full pay screen.
export function payOnDevice(orderId, amount = null) {
  const b = window.CloverBridge;
  if (amount && typeof b?.payCard === 'function') return waitFor('pay', () => b.payCard(orderId, Math.round(amount)), 5 * 60 * 1000);
  return waitFor('pay', () => b.pay(orderId), 5 * 60 * 1000);
}
export const canPayCard = () => typeof window.CloverBridge?.payCard === 'function';

// Customer taps/dips; resolves { ok, token, last4 } (token only, never the card)
export function saveCardOnDevice() {
  return waitFor('vault', () => window.CloverBridge.vaultCard(), 2 * 60 * 1000);
}

// Prints lines on the device's own printer, no cloud queue
export function printOnDevice(lines) {
  try { return Boolean(window.CloverBridge?.printLines(JSON.stringify(lines))); } catch { return false; }
}

// Ticket slip with barcode on the device printer (see SlipImage.kt)
export function printSlipOnDevice(slip) {
  return printSlipWhy(slip) === '';
}

let lastPrintNote = '';
export const printNote = () => lastPrintNote;

// "" when the slip went to the printer, otherwise why not (older app builds: a short reason)
export function printSlipWhy(slip) {
  const b = window.CloverBridge;
  if (!b) return 'not a Clover device';
  try {
    if (typeof b.printSlipWhy === 'function') {
      const w = b.printSlipWhy(JSON.stringify(slip));
      // Printed as plain text (no barcode): keep the reason so we can see it
      if (w && w.startsWith('text-only')) { lastPrintNote = `Printed without barcode: ${w.slice(11, -1)}`; try { localStorage.setItem('wp_lastprint', `${new Date().toLocaleTimeString()} ${lastPrintNote}`); } catch {} return ''; }
      lastPrintNote = '';
      try { localStorage.setItem('wp_lastprint', w ? `${new Date().toLocaleTimeString()} not printed: ${w}` : `${new Date().toLocaleTimeString()} printed with barcode`); } catch {}
      return w || '';
    }
    return b.printSlip(JSON.stringify(slip)) ? '' : 'device printer';
  } catch (e) { return String(e.message || e); }
}

// Built-in scanner (Flex camera, Mini/Duo). Scans arrive through onScan().
export function startScanOnDevice() {
  try { return Boolean(window.CloverBridge?.startScan()); } catch { return false; }
}

// Every barcode the device reads, built-in or USB scanner. Returns an unsubscribe.
export function onScan(fn) {
  return listen('scan', (d) => fn(d?.code || ''));
}

function listen(event, fn) {
  ensureHub();
  (subs[event] = subs[event] || new Set()).add(fn);
  return () => subs[event].delete(fn);
}

// Who is signed in on this Clover device (with a Clover token the server checks)
export function whoOnDevice() {
  return waitFor('who', () => window.CloverBridge.who(), 20000);
}
// Called again whenever someone else signs in on the device. Returns an unsubscribe.
export function onWhoChange(fn) {
  return listen('who', fn);
}

export function deviceInfo() {
  try { return JSON.parse(window.CloverBridge?.info() || 'null'); } catch { return null; }
}

// Which job this device does: 'greeter' (scans plates, prints tickets) or
// 'counter' (Sandra: scans tickets, takes payment). Flex defaults to greeter.
export function deviceRole() {
  try {
    const saved = localStorage.getItem('wp_device_role');
    if (saved === 'greeter' || saved === 'counter') return saved;
  } catch {}
  const m = String(deviceInfo()?.model || '');
  return /flex|^C40/i.test(m) ? 'greeter' : 'counter';
}
export function setDeviceRole(role) { try { localStorage.setItem('wp_device_role', role); } catch {} }

// Back to the Clover home screen (needs app 0.3.7+; older builds: the back button)
export function exitToClover() {
  const b = window.CloverBridge;
  if (typeof b?.exitApp === 'function') { b.exitApp(); return true; }
  try { history.length > 1 ? history.back() : window.close(); } catch {}
  return false;
}

// Open the ticket in Clover's own Register to take payment (needs app 0.3.8+).
// Resolves when staff come back to WashPass.
export const canOpenRegister = () => typeof window.CloverBridge?.openInRegister === 'function';
export function payInRegister(orderId) {
  return waitFor('register', () => window.CloverBridge.openInRegister(orderId), 30 * 60 * 1000);
}

// Card-present sale on a Clover order (membership first month). Resolves with
// { ok, paymentId, last4, token? } (needs app 0.3.8+).
export const canSaleOrder = () => typeof window.CloverBridge?.saleOrder === 'function';
export function saleOrderOnDevice(orderId, amount, externalId) {
  return waitFor('sale', () => window.CloverBridge.saleOrder(orderId, Math.round(amount), String(externalId || orderId)), 5 * 60 * 1000);
}

// Membership sign-up, one tap: save the card, then charge the first month to it (app 0.4.6+)
export const canJoinCharge = () => typeof window.CloverBridge?.joinCharge === 'function';
export function joinChargeOnDevice(orderId, amount, externalId) {
  return waitFor('sale', () => window.CloverBridge.joinCharge(orderId, Math.round(amount), String(externalId || orderId)), 5 * 60 * 1000);
}

// Hardware buttons (the Flex's side scan button): fn({ code, name })
export function onHardwareKey(fn) { return listen('hwkey', fn); }

// Flex side button: 'plate' (greeter: opens the plate camera) or 'barcode'
// (counter: Clover's barcode scanner, for the slip). Needs app 0.4.0+.
export function setSideButton(mode) {
  try { window.CloverBridge?.setSideButton?.(mode); } catch {}
}
