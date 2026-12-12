// Activity log: who changed, deleted or cancelled what, and when. Kept in the
// WashPass store by New York business day. Without the store it still goes to
// the server log, and Reports says the log needs storage turned on.
import { spush, slist, storeOn } from './store';

const nyDay = (t = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));

// what: 'ticket.delete' | 'ticket.change' | 'plate.change' | 'membership.cancel' | 'membership.restart' | 'membership.join' | 'card.update'
export async function logActivity(who, what, info = {}) {
  const entry = { t: Date.now(), who: who?.name || 'Unknown', role: who?.role || null, what, ...info };
  console.log('ACTIVITY', JSON.stringify(entry));
  try { await spush(`act:${nyDay(entry.t)}`, entry); } catch {}
  return entry;
}

export async function readActivity(day) {
  if (!storeOn()) return { on: false, entries: [] };
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(day || '')) ? day : nyDay();
  return { on: true, entries: (await slist(`act:${d}`)) || [] };
}
