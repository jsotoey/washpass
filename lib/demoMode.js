// Demo mode (test account only): this device fills in sample customer details
// and approves sign-ups without a card. A switch in the menu; off by default.
export const DEMO_CUSTOMER = { name: 'Alex Rivera', phone: '(201) 555-0142', email: 'slateswipellc@gmail.com' };
export function demoOnHere() { try { return localStorage.getItem('wp_demo') === '1'; } catch { return false; } }
export function setDemoHere(on) { try { localStorage.setItem('wp_demo', on ? '1' : '0'); } catch {} }
