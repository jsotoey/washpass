// Ticket barcode: a Clover order id written as digits and drawn as Code 128
// (set C, two digits per bar group), so any USB or built-in scanner reads it.
// Format: '7' + the order id in base 36 as 21 digits = 22 digits.
const CODES = ['11011001100', '11001101100', '11001100110', '10010011000', '10010001100', '10001001100', '10011001000', '10011000100', '10001100100', '11001001000', '11001000100', '11000100100', '10110011100', '10011011100', '10011001110', '10111001100', '10011101100', '10011100110', '11001110010', '11001011100', '11001001110', '11011100100', '11001110100', '11101101110', '11101001100', '11100101100', '11100100110', '11101100100', '11100110100', '11100110010', '11011011000', '11011000110', '11000110110', '10100011000', '10001011000', '10001000110', '10110001000', '10001101000', '10001100010', '11010001000', '11000101000', '11000100010', '10110111000', '10110001110', '10001101110', '10111011000', '10111000110', '10001110110', '11101110110', '11010001110', '11000101110', '11011101000', '11011100010', '11011101110', '11101011000', '11101000110', '11100010110', '11101101000', '11101100010', '11100011010', '11101111010', '11001000010', '11110001010', '10100110000', '10100001100', '10010110000', '10010000110', '10000101100', '10000100110', '10110010000', '10110000100', '10011010000', '10011000010', '10000110100', '10000110010', '11000010010', '11001010000', '11110111010', '11000010100', '10001111010', '10100111100', '10010111100', '10010011110', '10111100100', '10011110100', '10011110010', '11110100100', '11110010100', '11110010010', '11011011110', '11011110110', '11110110110', '10101111000', '10100011110', '10001011110', '10111101000', '10111100010', '11110101000', '11110100010', '10111011110', '10111101110', '11101011110', '11110101110', '11010000100', '11010010000', '11010011100'];
const STOP = '11000111010';

// The slip's barcode is the Clover order id itself (Code 128B), so Clover's
// own Orders app finds the ticket when it's scanned there too.
export function ticketCode(orderId) {
  const id = String(orderId || '').toUpperCase();
  return /^[0-9A-Z]{13}$/.test(id) ? id : null;
}

// Order id back from a scanned code; null if it isn't one of ours.
// Older slips carry '7' + the id in base 36 as 21 digits.
export function orderFromCode(code) {
  // Scanners can add a prefix, a suffix or spaces: keep letters and digits
  const s = String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (/^[0-9A-Z]{13}$/.test(s)) return s;
  const hit = s.match(/[0-9A-Z]{13}$/);
  if (hit && !/^7\d{21}$/.test(s) && s.length <= 16) return hit[0];
  if (!/^7\d{21}$/.test(s)) return null;
  let n = BigInt(s.slice(1));
  if (n === 0n) return null;
  let id = '';
  while (n > 0n) { id = (n % 36n).toString(36).toUpperCase() + id; n /= 36n; }
  return id.length <= 13 ? id.padStart(13, '0') : null; // Clover ids are 13 characters
}

// Code 128B (letters and digits), one character per symbol
export function code128b(text) {
  const vals = [104];
  for (const ch of String(text)) {
    const v = ch.charCodeAt(0) - 32;
    if (v < 0 || v > 94) throw new Error('Code 128B: unsupported character');
    vals.push(v);
  }
  let sum = vals[0];
  for (let i = 1; i < vals.length; i++) sum += vals[i] * i;
  vals.push(sum % 103);
  return vals.map((v) => CODES[v]).join('') + STOP + '11';
}

// Digits in pairs (set C), anything else set B
export function code128(text) {
  return /^(\d\d)+$/.test(String(text)) ? code128c(String(text)) : code128b(text);
}

// Bars and spaces as a string of 1s and 0s (one character per module)
export function code128c(digits) {
  if (!/^(\d\d)+$/.test(digits)) throw new Error('Code 128C needs an even number of digits');
  const vals = [105];
  for (let i = 0; i < digits.length; i += 2) vals.push(Number(digits.slice(i, i + 2)));
  let sum = vals[0];
  for (let i = 1; i < vals.length; i++) sum += vals[i] * i;
  vals.push(sum % 103);
  return vals.map((v) => CODES[v]).join('') + STOP + '11'; // stop pattern + 2-module end bar
}

// SVG for the printed slip (AirPrint). Quiet zone of 10 modules each side.
export function barcodeSvg(digits, height = 48) {
  const m = code128(digits);
  const w = m.length + 20;
  const x = 10; let rects = '';
  for (let i = 0; i < m.length;) {
    if (m[i] === '1') { let j = i; while (m[j] === '1') j++; rects += `<rect x="${x + i}" y="0" width="${j - i}" height="${height}"/>`; i = j; } else i++;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${height}" preserveAspectRatio="none" width="100%" height="${height}" shape-rendering="crispEdges">${rects}</svg>`;
}
