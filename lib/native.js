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
