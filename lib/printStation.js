import { sget } from './store';

// Is a Clover device with WashPass checking in for slips right now?
export async function stationOnline() {
  const s = await sget('printStation').catch(() => null);
  return Boolean(s && Date.now() - s.at < 45000);
}

// Has one checked in today? Then phone slips wait in the queue for it (it may
// be asleep for a moment) instead of going to Clover's plain order print.
export async function stationSeenToday() {
  const s = await sget('printStationSeen').catch(() => null);
  return Boolean(s);
}

export async function stationInfo() {
  const [now, seen] = await Promise.all([sget('printStation').catch(() => null), sget('printStationSeen').catch(() => null)]);
  return { online: Boolean(now && Date.now() - now.at < 45000), lastSeen: (now || seen)?.at || null, name: (now || seen)?.value?.name || null };
}
