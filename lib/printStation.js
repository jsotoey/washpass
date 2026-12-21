import { sget } from './store';

// Is a Clover device with WashPass open checking in for slips right now?
export async function stationOnline() {
  const s = await sget('printStation').catch(() => null);
  return Boolean(s && Date.now() - s.at < 45000);
}
