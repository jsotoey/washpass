// Plates and states, shared by the greeter, the join page and the server.
// The wash's home state is the default; a plate from another state is stored
// with the state after it (ABC1234-NY) so the same letters in two states
// stay two different cars.

export const HOME_STATE = 'NJ';

// Most letters/numbers a passenger plate can carry in each state, standard or
// personalized, from each state's DMV (checked Dec 2026). Spaces and dashes
// are not counted: the greeter types letters and numbers only.
//   NJ 7 (MVC)   NY 8 (DMV)   PA 7 (PennDOT)   CT 7 (DMV)   MA 6 (RMV)
//   MD 7 (MVA)   VT 7   NH 7   ME 7   UT 7   VA 7 (hyphen/space counted as half)
// States not listed here are held to 8, the most any state allows, until checked.
const MAX = { NJ: 7, NY: 8, PA: 7, CT: 7, MA: 6, MD: 7, VT: 7, NH: 7, ME: 7, UT: 7, VA: 7 };
export const verifiedLimit = (state) => MAX[state] !== undefined;
export const maxLen = (state) => MAX[state] || 8;

export const STATES = [
  'NJ', 'NY', 'PA', 'CT', 'DE', 'MD', 'MA', 'FL',
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'DC', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME',
  'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NM', 'NC', 'ND', 'OH', 'OK', 'OR', 'RI', 'SC', 'SD',
  'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
];

// Letters and digits only, cut to the state's limit
export function cleanPlate(s, state = HOME_STATE) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, maxLen(state));
}

// The id we store in Clover: plate alone for home-state cars, PLATE-ST otherwise
export function plateKey(raw, state) {
  const txt = String(raw || '').toUpperCase();
  const m = txt.match(/^([A-Z0-9 ]+)-([A-Z]{2})$/); // already a key
  const st = (m ? m[2] : String(state || HOME_STATE).toUpperCase());
  const st2 = STATES.includes(st) ? st : HOME_STATE;
  const plate = cleanPlate(m ? m[1] : txt, st2);
  return st2 === HOME_STATE ? plate : `${plate}-${st2}`;
}

// Split a key back into plate and state
export function splitKey(key) {
  const [plate, state] = String(key || '').split('-');
  return { plate: plate || '', state: STATES.includes(state) ? state : HOME_STATE };
}

// "ABC1234-NY" -> "ABC1234 · NY"
export function showPlate(key) {
  const { plate, state } = splitKey(key);
  // Shown exactly as on the plate: states space and dash plates differently
  return state === HOME_STATE ? plate : `${plate} · ${state}`;
}
