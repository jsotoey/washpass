'use client';
// Talks to the WashPass app on Clover devices (window.CloverBridge). In a
// normal browser none of this exists and every check returns false.

const waiters = {};
function ensureHub() {
  if (typeof window === 'undefined') return;
  if (window.WashPassNative) return;
  window.WashPassNative = {
    on(event, data) {
      const list = waiters[event] || [];
      waiters[event] = [];
      list.forEach((fn) => fn(data));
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
export function payOnDevice(orderId) {
  return waitFor('pay', () => window.CloverBridge.pay(orderId), 5 * 60 * 1000);
}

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
  try { return Boolean(window.CloverBridge?.printSlip(JSON.stringify(slip))); } catch { return false; }
}

// Built-in scanner (Flex camera, Mini/Duo). Scans arrive through onScan().
export function startScanOnDevice() {
  try { return Boolean(window.CloverBridge?.startScan()); } catch { return false; }
}

// Every barcode the device reads, built-in or USB scanner. Returns an unsubscribe.
const scanListeners = new Set();
export function onScan(fn) {
  ensureHub();
  if (typeof window !== 'undefined' && !window.WashPassNative.__scanHooked) {
    const prev = window.WashPassNative.on;
    window.WashPassNative.on = (event, data) => {
      if (event === 'scan') { scanListeners.forEach((f) => f(data?.code || '')); return; }
      prev(event, data);
    };
    window.WashPassNative.__scanHooked = true;
  }
  scanListeners.add(fn);
  return () => scanListeners.delete(fn);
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
