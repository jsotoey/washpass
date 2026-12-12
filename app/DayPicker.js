'use client';
// Pick which business day's tickets to show: ‹ date › and a Today button.
// value is 'YYYY-MM-DD' (New York) or '' for today.

export const todayNY = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const shiftDay = (day, n) => {
  const [y, m, d] = (day || todayNY()).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
};
export const dayLabel = (day) => {
  if (!day || day === todayNY()) return 'Today';
  if (day === shiftDay(todayNY(), -1)) return 'Yesterday';
  return new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
};

export const fullDay = (day) => new Date(`${day || todayNY()}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });

export default function DayPicker({ value, onChange, dark = false, full = false }) {
  const today = todayNY();
  const cur = value || today;
  const isToday = cur === today;
  const set = (d) => onChange(d >= today ? '' : d);
  const btn = { minHeight: 44, minWidth: 44, padding: '0 12px', borderRadius: 12, border: `1px solid ${dark ? '#ffffff40' : '#c9d4df'}`, background: dark ? 'transparent' : '#fff', color: dark ? '#fff' : '#0b2034', fontWeight: 700, fontSize: 18 };
  return (
    <div style={full ? { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, width: '100%', flexWrap: 'nowrap' } : { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
      <button type="button" style={btn} onClick={() => set(shiftDay(cur, -1))} aria-label="Day before">‹</button>
      <label style={{ position: 'relative', display: 'inline-flex' }}>
        {full ? (
          <span className="dp-full" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, padding: '0 4px', whiteSpace: 'nowrap', font: "700 21px 'Barlow Condensed', sans-serif", color: dark ? '#fff' : '#0b2034', borderBottom: '2px dashed #c9d4df' }}>
            {fullDay(cur)}{isToday ? <small style={{ font: '600 13px system-ui, sans-serif', color: '#3c5a0a', background: '#e9f6c8', borderRadius: 999, padding: '2px 8px' }}>Today</small> : null}
            {!isToday && <span aria-hidden="true" style={{ fontSize: 14, color: '#64748b' }}>▾</span>}
          </span>
        ) : (
          <span style={{ ...btn, display: 'inline-flex', alignItems: 'center', fontSize: 16 }}>{dayLabel(cur)}</span>
        )}
        <input type="date" value={cur} max={today} onChange={(e) => e.target.value && set(e.target.value)}
          aria-label="Pick a day" style={{ position: 'absolute', inset: 0, opacity: 0, width: '100%', cursor: 'pointer' }} />
      </label>
      <button type="button" style={{ ...btn, opacity: isToday ? 0.35 : 1 }} disabled={isToday} onClick={() => set(shiftDay(cur, 1))} aria-label="Next day">›</button>
      {!isToday && !full && <button type="button" style={{ ...btn, fontSize: 15 }} onClick={() => onChange('')}>Today</button>}
    </div>
  );
}
