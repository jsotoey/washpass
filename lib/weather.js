// Rain forecast for the wash, from Open-Meteo (free, no key).
// Location defaults to Hoboken; set WASH_LAT / WASH_LON to move it.
let cache = null;

export async function forecast() {
  if (cache && Date.now() - cache.at < 20 * 60 * 1000) return cache.data;
  const lat = process.env.WASH_LAT || '40.7440';
  const lon = process.env.WASH_LON || '-74.0324';
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}`
    + '&hourly=precipitation_probability,precipitation&daily=precipitation_probability_max,precipitation_sum,temperature_2m_max,temperature_2m_min,weathercode'
    + '&temperature_unit=fahrenheit&precipitation_unit=inch&timezone=America%2FNew_York&forecast_days=7&timeformat=unixtime';
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`Forecast unavailable (${r.status})`);
  const d = await r.json();
  const days = d.daily.time.map((day, i) => ({
    day: day * 1000,
    rainChance: d.daily.precipitation_probability_max[i],
    rainIn: d.daily.precipitation_sum[i],
    hi: Math.round(d.daily.temperature_2m_max[i]),
    lo: Math.round(d.daily.temperature_2m_min[i]),
    code: d.daily.weathercode[i],
  }));
  // Next 12 hours from now
  const nowIdx = Math.max(0, d.hourly.time.findIndex((t) => t * 1000 >= Date.now() - 3600 * 1000));
  const hours = d.hourly.time.slice(nowIdx, nowIdx + 12).map((t, j) => ({
    t: t * 1000, chance: d.hourly.precipitation_probability[nowIdx + j], in: d.hourly.precipitation[nowIdx + j],
  }));
  // First hour in the next 12 with a 50%+ chance
  const nextRain = hours.find((h) => h.chance >= 50) || null;
  const data = { days, hours, nextRain, place: process.env.WASH_PLACE || 'Hoboken' };
  cache = { at: Date.now(), data };
  return data;
}
