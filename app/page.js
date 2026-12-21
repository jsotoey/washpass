'use client';
import AboutLine from './AboutLine';
import DemoMenu from './DemoMenu';
import { demoOnHere } from '../lib/demoMode';
import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import './greeter.css';
import PlateScanner, { autoScanOn } from './PlateScanner';
import { HOME_STATE, STATES, maxLen, verifiedLimit, cleanPlate, plateKey, showPlate, splitKey } from '../lib/plates';
import { useOffline, OfflineBar, localLookup, queueVisit, isNetError, reportNetError, reportNetOk } from '../lib/offline';
import { inCloverApp, onCloverDevice, payOnDevice, printSlipOnDevice, printSlipWhy, printNote, exitToClover, onHardwareKey, setSideButton, deviceRole, setDeviceRole } from '../lib/native';
import { slipForDevice, slipDueLine } from '../lib/slip';
import DayPicker, { dayLabel } from './DayPicker';
import { can } from '../lib/perms';
import useDeviceSignIn from './useDeviceSignIn';
import usePrintStation from './usePrintStation';
import { ticketCode, barcodeSvg } from '../lib/barcode';

const money = (c) => '$' + ((c || 0) / 100).toFixed(2);
const fmt = (p) => showPlate(p);
// "3 days ago", "2 weeks ago", "4 months ago"
function ago(t) {
  const d = Math.max(1, Math.round((Date.now() - Number(t)) / 86400000));
  if (d < 14) return `${d} day${d === 1 ? '' : 's'} ago`;
  if (d < 60) return `${Math.round(d / 7)} weeks ago`;
  return `${Math.round(d / 30)} months ago`;
}
const clock = (t) => new Date(Number(t)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
const weekdayOf = (t) => new Date(Number(t)).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/New_York' });
const hr = (t) => new Date(Number(t)).toLocaleTimeString('en-US', { hour: 'numeric', timeZone: 'America/New_York' });
const when = (t) => (t ? new Date(Number(t)).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : '');
const sky = (code, chance) => (code >= 71 && code <= 77 ? '❄️' : chance >= 50 || (code >= 51 && code <= 67) || code >= 80 ? '🌧️' : code >= 2 ? '⛅' : '☀️');
const LABEL = { member: 'Active member', payfail: 'Payment failed', regular: 'Not a member', new: 'New car', unknown: 'Check failed' };

function getPin() { try { return localStorage.getItem('wp_pin') || ''; } catch { return ''; } }
function setPinStore(p) { try { localStorage.setItem('wp_pin', p); } catch {} }
function getRole() { try { return localStorage.getItem('wp_role') || 'owner'; } catch { return 'owner'; } }
function setRoleStore(r) { try { localStorage.setItem('wp_role', r); } catch {} }
function getName() { try { return localStorage.getItem('wp_name') || ''; } catch { return ''; } }
function setNameStore(n) { try { localStorage.setItem('wp_name', n || ''); } catch {} }

// Which wash a plan includes: the package whose words all appear in the
// plan name ("Super Wash Unlimited" → Super Wash), same rule as the server
function coversFor(plan, packages) {
  const words = (x) => x.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && w !== 'wash');
  const pw = new Set(words(plan.name));
  let best = null; let score = 0;
  for (const p of packages || []) {
    const w = words(p.name); const hit = w.filter((x) => pw.has(x)).length;
    const sc = w.length && hit === w.length ? 100 + w.length : hit;
    if (sc > score) { best = p; score = sc; }
  }
  return best;
}

function price(info, pkgName) {
  const pkg = info.packages.find((p) => p.name === pkgName) || info.packages[0];
  if (!pkg) return { due: 0, note: '' };
  if (info.status === 'unknown') return { due: pkg.price, note: 'Membership not checked: regular price' };
  if (info.status === 'member' && info.memberWashUsed) return { due: pkg.price, note: 'Regular price: member wash used today' };
  if (info.status === 'member') {
    const cov = info.packages.find((p) => p.name === info.membership?.covers);
    const credit = Math.min(pkg.price, cov ? cov.price : pkg.price);
    const due = pkg.price - credit;
    return { due, note: due > 0 ? `Upgrade from ${info.membership.covers}` : 'Member wash' };
  }
  const L = info.loyaltyWashes || 10;
  if (info.punches >= L) {
    const cov = info.freeCovers || pkg;
    const due = Math.max(0, pkg.price - Math.min(pkg.price, cov.price));
    return { due, note: due > 0 ? `Free ${cov.name}, pays the upgrade` : `Free wash (${L} paid)` };
  }
  if (info.offline) return { due: pkg.price, note: info.status === 'payfail' ? 'Membership payment failed: regular price' : 'Offline: loyalty punches not checked' };
  return { due: pkg.price, note: info.status === 'payfail' ? 'Membership payment failed: regular price' : `Punch ${Math.min(L, info.punches + (info.pendingPunches || 0) + 1)} of ${L}` };
}

// Light lines for the empty screen; one per 10 minutes
const LINES = [
  'Rain tomorrow? Pitch unlimited today. They\'ll be back Saturday.',
  'Pollen season: the best ad campaign ever, run entirely by trees.',
  'A clean car doesn\'t drive faster. It just feels like it does.',
  'A bird just landed on Washington St. Business is about to pick up.',
  'Every member who comes back is a member who stays.',
  'Salt on the roads means salt on the cars. Undercarriage, anyone?',
  'Sunny and quiet? Perfect time to text the members.',
  'The 11th wash is free. The smile on the 11th wash is also free.',
];

// "9 AM", "12 PM", "5:45 PM"
function clockLabel(h) {
  const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
  const ap = hh >= 12 && hh < 24 ? 'PM' : 'AM';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return mm ? `${h12}:${String(mm).padStart(2, '0')} ${ap}` : `${h12} ${ap}`;
}

function Glance({ stats, day, setDay }) {
  const line = LINES[Math.floor(Date.now() / 600000) % LINES.length];
  if (!stats) return <section className="card glance"><div className="glance-head"><DayPicker value={day} onChange={setDay} full /></div><p className="glance-line">{day ? 'Loading…' : line}</p></section>;
  const t = stats.today;
  const isToday = stats.isToday !== false;
  const ahead = stats.weeks > 0 ? Math.round(t.cars - (isToday ? stats.usualByNow.cars : stats.usualDay.cars)) : null;
  const usualName = stats.basis === 'recent' ? 'day' : stats.weekday;
  // One column per business hour (open to close, from Settings). Index into
  // todayHours/usualHours is hours since dayStartHour.
  const open = Math.floor(stats.openHour ?? 9), close = Math.ceil(stats.closeHour ?? 18);
  const hoursOpen = Array.from({ length: Math.max(1, close - open) }, (_, k) => open + k);
  const at = (h) => ((h - stats.dayStartHour) + 24) % 24;
  const nowWall = (stats.dayStartHour + stats.nowHour) % 24;
  // Usual hours are averages (e.g. 3.67), so round the scale up to a whole car
  const top = Math.max(2, Math.ceil(Math.max(...hoursOpen.map((h) => Math.max(stats.todayHours[at(h)] || 0, stats.usualHours[at(h)] || 0)))));
  const ticks = [top, Math.round(top / 2)];
  // Peak: the busiest usual hour and its neighbours within 70% of it
  let brk = null;
  if (stats.weeks) {
    const u = (h) => stats.usualHours[at(h)];
    const ahead2 = hoursOpen.filter((h) => h > nowWall);
    if (ahead2.length) {
      const q = ahead2.reduce((b, h) => (u(h) < u(b) ? h : b), ahead2[0]);
      const n = Math.round(u(q));
      brk = `Best time for a break: around ${clockLabel(q)} (usually ${n === 0 ? 'no cars' : `about ${n} car${n === 1 ? '' : 's'}`})`;
    }
  }
  return (
    <section className="card glance">
      <div className="glance-head">
        <DayPicker value={day} onChange={setDay} full />
        {ahead !== null && (
          <span className={`glance-vs ${ahead >= 0 ? 'up' : 'down'}`}>
            {ahead === 0 ? `Right on a usual ${usualName}` : `${Math.abs(ahead)} car${Math.abs(ahead) === 1 ? '' : 's'} ${ahead > 0 ? (isToday ? 'ahead of' : 'more than') : (isToday ? 'behind' : 'fewer than')} a usual ${usualName}`}
          </span>
        )}
      </div>
      <div className="glance-nums">
        <div><b>{t.cars}</b><small>{isToday ? 'cars today' : 'cars'}</small></div>
        <div><b>{t.members}</b><small>member washes</small></div>
        <div className={t.open ? 'warn' : ''}><b>{t.open}</b><small>{isToday ? 'not paid yet' : 'not paid'}</small></div>
      </div>
      <div className="glance-plot">
        <div className="gc-axis" aria-hidden="true">
          {ticks.map((v) => <span key={v} style={{ bottom: `${(v / top) * 100}%` }}>{v}</span>)}
          <span style={{ bottom: 0 }}>0</span>
        </div>
        <div>
          <div className="gc-area" style={{ gridTemplateColumns: `repeat(${hoursOpen.length}, 1fr)` }} aria-label={`Cars per hour today vs a usual ${usualName}, ${clockLabel(stats.openHour)} to ${clockLabel(stats.closeHour)}`}>
            {ticks.map((v) => <i key={v} className="gc-grid" style={{ bottom: `${(v / top) * 100}%` }} />)}
            {hoursOpen.map((h) => {
              const td = stats.todayHours[at(h)], us = stats.usualHours[at(h)];
              const now = h === nowWall, past = h < nowWall;
              const th = Math.max(td > 0 ? 3 : 0, (td / top) * 100);
              return (
                <div key={h} className={`gc-col${now ? ' now' : ''}${past ? ' past' : ''}`}>
                  <span className="gc-usual" style={{ height: `${Math.max(us > 0 ? 3 : 0, (us / top) * 100)}%` }} />
                  <span className="gc-today" style={{ height: `${th}%` }} />
                  {td > 0 && <em className="gc-n" style={{ bottom: `calc(${th}% + 3px)` }}>{td}</em>}
                </div>
              );
            })}
          </div>
          <div className="gc-labels" style={{ gridTemplateColumns: `repeat(${hoursOpen.length}, 1fr)` }}>
            {hoursOpen.map((h) => <small key={h} className={h === nowWall ? 'now' : ''}>{h === open || h === 12 ? clockLabel(h) : (h % 12 || 12)}</small>)}
          </div>
        </div>
      </div>
      <p className="glance-key"><i className="k-today" /> {isToday ? 'today' : dayLabel(stats.date).toLowerCase()} <i className="k-usual" /> usual {usualName}{stats.weeks ? ` (last ${stats.weeks} ${stats.basis === 'recent' ? 'days open' : stats.weekday + 's'})` : ' (no history yet)'}{stats.weeks ? ` · usually ${Math.round(stats.usualDay.cars)} cars a day` : ''} · open {clockLabel(stats.openHour)} to {clockLabel(stats.closeHour)}</p>
      {brk && isToday && <p className="glance-peak glance-break">☕ {brk}</p>}
    </section>
  );
}

export default function Greeter() {
  const [plate, setPlate] = useState('');
  const [state, setState] = useState(HOME_STATE);
  const [blocked, setBlocked] = useState(false); // member's daily wash already used
  const [payFull, setPayFull] = useState(false);
  const [info, setInfo] = useState(null);
  const [pkg, setPkg] = useState('');
  const [size, setSize] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [mode, setMode] = useState('once');
  const [wxOpen, setWxOpen] = useState(false);
  const [stats, setStats] = useState(null);
  const infoRef = useRef(null);
  const [mats, setMats] = useState(0);
  const [joinPlan, setJoinPlan] = useState(null);
  const [showTest, setShowTest] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [toast, setToast] = useState('');
  const [tickets, setTickets] = useState([]);
  const [live, setLive] = useState(null);
  const [needPin, setNeedPin] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinErr, setPinErr] = useState('');
  const [pinShow, setPinShow] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [join, setJoin] = useState(null); // { step, planId, url, qr, done }
  const [wx, setWx] = useState(null);
  const [detail, setDetail] = useState(null); // ticket detail sheet
  const [tool, setTool] = useState(null); // cancel / change-plate sheet
  const [find, setFind] = useState(null); // search by email, phone or name
  const [onDev, setOnDev] = useState(false); // running inside the WashPass app on a Clover device
  useEffect(() => {
    const d = inCloverApp(); setOnDev(d);
    if (!d) return;
    document.body.classList.add('on-clover');
    // Sandra's device opens straight to the counter screen
    if (deviceRole() === 'counter') window.location.replace('/counter?device=clover');
  }, []);
  // Owner sees money and Settings; staff don't (the server enforces it too)
  const [role, setRole] = useState('owner');
  useEffect(() => { setRole(getRole()); }, []);
  // On the iPad the plate box uses the big keypad below instead of the
  // iPad keyboard (no switching between letters and numbers).
  const [touch, setTouch] = useState(false);
  const [kpOpen, setKpOpen] = useState(false); // keypad pops up when the plate box is tapped
  const [kbNative, setKbNative] = useState(false); // staff can switch to the iPad keyboard
  useEffect(() => { try { setKbNative(localStorage.getItem('wp-kb') === 'native'); } catch {} }, []);
  const usePad = touch && !kbNative;
  function setKb(native) {
    setKbNative(native); setKpOpen(!native);
    try { localStorage.setItem('wp-kb', native ? 'native' : 'pad'); } catch {}
    setTimeout(() => { inputRef.current?.blur(); inputRef.current?.focus(); }, 30);
  }
  useEffect(() => { setTouch(window.matchMedia('(pointer: coarse)').matches); }, []);
  const press = (k) => {
    lastTap.current = Date.now();
    if (k === 'DEL') setPlate((p) => p.slice(0, -1));
    else setPlate((p) => cleanPlate(p + k, state));
  };
  const [slip, setSlip] = useState(null); // last ticket, for AirPrint
  // After a ticket: a 'grab the slip' card with a Scan next plate button,
  // instead of popping the scanner open on its own
  const [sent, setSent] = useState(null);
  const sentState = sent ? `${sent.id}:${sent.state}` : '';
  const [loyalQR, setLoyalQR] = useState(null);
  // Next car: scan or type first (each greeter picks; remembered on this iPad)
  const [nextWay, setNextWay] = useState('scan');
  useEffect(() => { try { setNextWay(localStorage.getItem('wp-next') || 'scan'); } catch {} }, []);
  const setNextWayStore = (w) => { setNextWay(w); try { localStorage.setItem('wp-next', w); } catch {} };
  const [biz, setBiz] = useState('Car Wash');
  const [demoHere, setDemoHereState] = useState(false);
  useEffect(() => { setDemoHereState(demoOnHere()); }, []);
  useEffect(() => { fetch('/api/join').then((r) => r.json()).then((d) => d.business && setBiz(d.business)).catch(() => {}); }, []);
  const inputRef = useRef(null);
  const toastTimer = useRef(null);

  const net = useOffline();
  const netRef = useRef(net);
  netRef.current = net;
  // Offline: the camera stays available but the plate box opens on Type
  const scanWay = (m) => (netRef.current.offline && m === 'scan' ? 'type' : m);
  const api = useCallback(async (path, opts = {}) => {
    const res = await fetch(path, {
      ...opts,
      headers: { 'Content-Type': 'application/json', 'x-staff-pin': getPin(), ...(opts.headers || {}) },
    });
    if (res.status === 401) { setNeedPin(true); throw new Error('Enter the staff PIN'); }
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    return data;
  }, []);

  // ---- Lock: PIN again after idle time (from Settings), or the Lock button ----
  const [lockMinutes, setLockMinutes] = useState(5);
  const [cfg, setCfg] = useState({}); // wash settings the screen uses (weather, auto-next, upsell)

  // Menus close on any tap outside them (and never sit on top of a sheet)
  useEffect(() => {
    const close = (e) => document.querySelectorAll('details.gear[open], details.ct-menu[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; });
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  // Clover devices: signed in as whoever is signed in on the device (no PIN)
  usePrintStation(api, biz);
  const devAuth = useDeviceSignIn(({ token, name, role: r }) => {
    setPinStore(token); setNameStore(name); setRoleStore(r); setRole(r);
    lastTap.current = Date.now(); setNeedPin(false); loadTickets();
  });
  useEffect(() => { if (needPin && devAuth.device) devAuth.refresh(); }, [needPin, devAuth.device]); // eslint-disable-line react-hooks/exhaustive-deps
  const devAuthRef = useRef(false);
  devAuthRef.current = Boolean(devAuth.device);
  const canDo = (action) => can({ role }, action, cfg);
  const [typing, setTyping] = useState(false); // home: plate box open instead of the big Scan button
  const [scanMode, setScanMode] = useState('scan'); // which tab the find-the-car sheet opens on
  useEffect(() => { if (scanning) document.querySelectorAll('details.gear[open]').forEach((d) => { d.open = false; }); }, [scanning]);
  const [reports, setReports] = useState(false); // owner view: chart, past days, every ticket
  useEffect(() => { setReports(new URLSearchParams(window.location.search).get('view') === 'reports'); }, []);
  // After the slip prints, go back to the big Scan button on its own (Settings: autoNext seconds, 0 = stay)
  useEffect(() => {
    const secs = Number(cfg.autoNext ?? 4);
    if (!sent || secs <= 0 || sent.state === 'sending' || sent.state === 'noprint') return undefined;
    const t = setTimeout(() => { setSent(null); setTyping(false); }, secs * 1000);
    return () => clearTimeout(t);
  }, [sentState, cfg.autoNext]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastTap = useRef(Date.now());
  function lockNow() {
    try { localStorage.removeItem('wp_pin'); } catch {}
    setInfo(null); setPlate(''); setJoin(null); setDetail(null); setTool(null); setBlocked(false); setSlip(null);
    setPinInput(''); setPinErr(''); setPinShow(false); setNeedPin(true);
  }
  useEffect(() => {
    fetch('/api/settings', { headers: { 'x-staff-pin': getPin() } }).then((r) => r.json())
      .then((d) => { if (d.settings) { setLockMinutes(Number(d.settings.lockMinutes)); setCfg(d.settings); } }).catch(() => {});
  }, [needPin]);
  useEffect(() => {
    const touch = () => { lastTap.current = Date.now(); };
    const check = () => { if (lockMinutes > 0 && !needPin && !devAuthRef.current && Date.now() - lastTap.current > lockMinutes * 60 * 1000) lockNow(); };
    const evs = ['pointerdown', 'keydown', 'touchstart'];
    evs.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    // The iPad pauses timers while asleep, so also check when it wakes up
    document.addEventListener('visibilitychange', check);
    const t = setInterval(check, 15 * 1000);
    return () => { evs.forEach((e) => window.removeEventListener(e, touch)); document.removeEventListener('visibilitychange', check); clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lockMinutes, needPin]);

  const say = (m) => {
    setToast(m);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 8000);
  };

  // Today's tickets drive the live screen (Return keys, sign-ups). Picking a
  // past day only changes the How busy card and the ticket list below it.
  const loadTickets = useCallback(async () => {
    try { const d = await api('/api/tickets'); setTickets(d.tickets); setLive(d.live); } catch {}
  }, [api]);
  const [day, setDay] = useState(''); // '' = today; else 'YYYY-MM-DD'
  const dayRef = useRef('');
  dayRef.current = day;
  const [dayTickets, setDayTickets] = useState(null);
  const [activity, setActivity] = useState(null);
  const shown = day ? (dayTickets || []) : tickets;
  // Activity log for the day shown in Reports (who changed, deleted, cancelled)
  useEffect(() => {
    if (!reports) return;
    setActivity(null);
    api(`/api/activity${day ? `?day=${day}` : ''}`).then(setActivity).catch(() => setActivity({ allowed: false, entries: [] }));
  }, [reports, day, api]);
  useEffect(() => {
    setDayTickets(null);
    if (!day) return;
    api(`/api/tickets?day=${day}`).then((d) => { if (dayRef.current === day) setDayTickets(d.tickets); }).catch(() => {});
  }, [day, api]);

  // Coming back from an in-person sign-up or card update: look the plate up again
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('plate');
    if (p) {
      window.history.replaceState(null, '', '/');
      const [pl, st] = p.split('-');
      if (st) setState(st);
      setPlate(pl);
      setTimeout(() => lookup(p), 50);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function memberAction(action) {
    setBusy(true); setErr('');
    try {
      const d = await api('/api/membership', { method: 'POST', body: JSON.stringify({ plate: info.plate, action }) });
      setInfo(d); setTool(null);
      say(action === 'cancel' ? `${fmt(info.plate)} membership cancelled. No more monthly charges.` : `${fmt(info.plate)} membership restarted.`);
    } catch (e) { setErr(e.message.replace(/^[^:]+ failed \(\d+\): /, '')); } finally { setBusy(false); }
  }

  async function movePlate() {
    setBusy(true); setErr('');
    try {
      const to = plateKey(tool.to, state);
      const d = await api('/api/plate', { method: 'POST', body: JSON.stringify({ from: info.plate, to }) });
      setInfo(d); setPlate(cleanPlate(tool.to, state)); setTool(null);
      say(`Moved to ${fmt(to)}.`);
    } catch (e) { setErr(e.message.replace(/^[^:]+ failed \(\d+\): /, '')); } finally { setBusy(false); }
  }

  // Talk to text for the car care note (Safari on iPad supports this; when
  // it doesn't, the iPad keyboard's own mic button still works)
  const rec = useRef(null);
  const [listening, setListening] = useState(false);
  const canTalk = typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  function talk() {
    if (listening) { rec.current?.stop(); return; }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    const r = new SR();
    r.lang = 'en-US'; r.interimResults = false; r.continuous = false;
    r.onresult = (ev) => {
      let said = Array.from(ev.results).map((x) => x[0].transcript).join(' ').trim();
      if (!said) return;
      said = said.charAt(0).toUpperCase() + said.slice(1);
      if (!/[.!?]$/.test(said)) said += '.';
      setTool((t) => (t ? { ...t, note: `${t.note ? `${t.note.trim()} ` : ''}${said}`.slice(0, 140) } : t));
    };
    r.onerror = () => setListening(false);
    r.onend = () => setListening(false);
    rec.current = r;
    setListening(true);
    r.start();
  }

  async function saveNote() {
    setBusy(true); setErr('');
    try {
      const d = await api('/api/notes', { method: 'POST', body: JSON.stringify({ plate: info.plate, note: tool.note }) });
      setInfo((i) => ({ ...i, careNote: d.careNote }));
      setTool(null);
      say(d.careNote ? 'Car care note saved. It prints on the next ticket.' : 'Car care note removed.');
    } catch (e) { setErr(e.message.replace(/^[^:]+ failed \(\d+\): /, '')); } finally { setBusy(false); }
  }

  async function runFind(e) {
    e?.preventDefault();
    if (!find || find.q.trim().length < 3) return;
    setFind((f) => ({ ...f, busy: true, err: '', results: null }));
    try {
      const d = await api(`/api/search?q=${encodeURIComponent(find.q.trim())}`);
      setFind((f) => ({ ...f, busy: false, results: d.results }));
    } catch (er) { setFind((f) => ({ ...f, busy: false, err: er.message.replace(/^[^:]+ failed \(\d+\): /, '') })); }
  }

  function openFound(key) {
    const [pl, st] = key.split('-');
    setState(st || HOME_STATE); setPlate(pl); setFind(null);
    setTimeout(() => lookup(key), 30);
  }

  async function moveFound(from, to) {
    setFind((f) => ({ ...f, busy: true, err: '' }));
    try {
      const d = await api('/api/plate', { method: 'POST', body: JSON.stringify({ from, to }) });
      const k = splitKey(to);
      setInfo(d); setState(k.state); setPlate(k.plate); setFind(null);
      setBlocked(Boolean(d.memberWashUsed)); setPayFull(false);
      setPkg((d.status === 'member' ? d.membership?.covers : null) || d.packages[0]?.name || '');
      setSize(d.sizes?.[0]?.id || null);
      say(`Moved ${fmt(from)} to ${fmt(to)}. Membership, loyalty and history came with it.`);
    } catch (er) { setFind((f) => ({ ...f, busy: false, err: er.message.replace(/^[^:]+ failed \(\d+\): /, '') })); }
  }

  async function cardLink() {
    try {
      const d = await api(`/api/card?plate=${encodeURIComponent(info.plate)}`);
      const qr = await QRCode.toDataURL(d.url, { width: 480, margin: 1, color: { dark: '#0c2236', light: '#ffffff' } });
      setJoin({ step: 'card', url: d.url, qr });
    } catch (e) { setErr(e.message); }
  }

  useEffect(() => {
    const load = () => fetch('/api/weather').then((r) => r.json()).then((d) => !d.error && setWx(d)).catch(() => {});
    load();
    const t = setInterval(load, 20 * 60 * 1000);
    return () => clearInterval(t);
  }, []);

  async function openTicket(id) {
    setDetail({ loading: true });
    try { setDetail(await api(`/api/tickets/${id}`)); } catch (e) { setDetail({ error: e.message }); }
  }

  // Greeter devices set to auto-scan: open the camera when the app opens or
  // comes back to the front, if no car is on screen
  // Only on a fresh launch of the app (not when coming back from Return
  // keys or another app): sessionStorage is cleared when the app is closed
  useEffect(() => {
    if (needPin || !autoScanOn()) return;
    let fresh = true;
    try { fresh = !sessionStorage.getItem('wp-launched'); sessionStorage.setItem('wp-launched', '1'); } catch {}
    if (fresh && !infoRef.current) { setKpOpen(false); setScanMode(scanWay('scan')); setScanning(true); }
  }, [needPin]);


  useEffect(() => {
    loadTickets();
    const t = setInterval(loadTickets, 30000);
    return () => clearInterval(t);
  }, [loadTickets]);

  async function lookup(p = plate, st = state) {
    setSent(null);
    setSlip((s) => (s && s.plate !== plateKey(p, st) ? null : s));
    if (cleanPlate(p, st).length < 2) return;
    setKpOpen(false);
    const q = encodeURIComponent(plateKey(p, st));
    setBusy(true); setErr('');
    try {
      let d;
      if (netRef.current.offline) d = localLookup(plateKey(p, st));
      else {
        try { d = await api(`/api/lookup?plate=${q}`); reportNetOk(); } catch (e) {
          if (!isNetError(e)) throw e;
          reportNetError(); d = localLookup(plateKey(p, st));
        }
      }
      if (!d) throw new Error('Offline and no member list saved on this device yet. Ring the wash up in Clover Register.');
      setInfo(d);
      setPayFull(false);
      setBlocked(Boolean(d.memberWashUsed));
      const free = d.status !== 'member' && d.punches >= (d.loyaltyWashes || 10) ? d.freeCovers?.name : null;
      const cov = d.status === 'member' ? d.membership?.covers : free;
      setPkg(cov || d.packages[0]?.name || '');
      setSize(d.sizes?.[0]?.id || null);
      setMode('once'); setJoinPlan(null); setShowTest(false); setMats(0);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  // Wrong car, wrong wash or a duplicate: delete the unpaid ticket in Clover.
  // "Change" deletes it, then brings the car back up to pick again.
  async function fixTicket(d, how) {
    setDetail((x) => ({ ...x, busy: true }));
    try {
      await api(`/api/tickets/${d.id}?how=${how === 'change' ? 'change' : 'delete'}`, { method: 'DELETE' });
      setDetail(null); setSlip(null); setSent(null);
      loadTickets();
      if (how === 'change') {
        say(`Old ticket for ${fmt(d.plate)} deleted. Pick the right wash and start it again.`);
        const k = splitKey(d.plate);
        setState(k.state); setPlate(k.plate);
        lookup(k.plate, k.state);
      } else {
        say(`Ticket for ${fmt(d.plate)} deleted from Clover.`);
      }
    } catch (e) {
      setDetail((x) => ({ ...x, busy: false, confirmDel: false, fixErr: e.message.replace(/^[^:]+ failed \(\d+\): /, '') }));
    }
  }

  // The Flex's side scan button (or any spare hardware button) opens the
  // plate camera from anywhere in the greeter
  // Clover keeps the side button for its own barcode scanner; taking it
  // over for the plate camera fought Clover for the camera (black screen on
  // the Flex, Dec 19). Leave it to Clover; plates use the on-screen button.
  useEffect(() => {
    const v = (navigator.userAgent.match(/WashPassClover\/(\d+)\.(\d+)\.(\d+)/) || []).slice(1).map(Number);
    const atLeast041 = v.length === 3 && (v[0] > 0 || v[1] > 4 || (v[1] === 4 && v[2] >= 1));
    setSideButton(atLeast041 ? 'plate' : 'barcode');
  }, []);
  useEffect(() => onHardwareKey((k) => {
    if (typeof window !== 'undefined' && window.localStorage?.getItem('wp_keydebug') === '1') say(`Button: ${k?.name} (${k?.code})`);
    setKpOpen(false); setScanMode(scanWay('scan')); setScanning(true);
  }), []);

  // No internet: print an OFFLINE slip and note the visit; the counter rings
  // it up in Clover Register (works offline). Sent to WashPass when back online.
  function startOffline(opts = {}, snap = null) {
    const i = snap?.info || info; const wantPkg = opts.packageName || snap?.pkg || pkg;
    const pk = i.packages.find((x) => x.name === wantPkg) || i.packages[0];
    const member = i.status === 'member';
    const pr0 = price(i, pk?.name);
    const sz = (i.sizes || []).find((x) => x.id === (snap?.size ?? size));
    const due = (member ? pr0.due : pk?.price || 0) + (sz?.price || 0) + mats * (i.matPrice || 100);
    const tag = member && pr0.due === 0 ? 'MEMBER' : 'PAIDWASH';
    const ref = queueVisit({ plate: i.plate, pkg: pk?.name, size: sz?.name || null, mats, due, tag, plan: i.membership?.planName || null, join: opts.joinPlan || null });
    const sl = {
      plate: i.plate, offline: true, offlineRef: ref, tag, due, time: Date.now(),
      pkg: [pk?.name, sz && sz.name !== 'Car' ? sz.name : null, mats ? `${mats} mat${mats > 1 ? 's' : ''}` : null].filter(Boolean).join(' · '),
      note: member ? (tag === 'MEMBER' ? `${i.membership?.planName || 'Member'}: ring up "Member Wash" $0` : `${i.membership?.planName}: upgrade`) : (i.status === 'payfail' ? 'Membership payment failed' : ''),
      join: opts.joinPlan || null,
    };
    clear(true);
    setSlip(sl);
    let why = 'Not on a Clover device';
    if (onDev && onCloverDevice()) why = printSlipWhy(slipForDevice(sl, biz));
    setSent({ id: Date.now(), plate: i.plate, state: why ? 'noprint' : 'printing', member: tag === 'MEMBER', washN: 0, L: 0, freeNow: false, pkg: pk?.name, due, printError: why ? `Offline slip not printed: ${why}` : null, printNote: 'OFFLINE: ring up in Clover Register' });
    say(`Offline ticket ${fmt(i.plate)}: ${sl.pkg}, ${money(due)}. Ring it up in Clover Register.`);
  }

  async function startTicket(opts = {}) {
    if (netRef.current.offline || info?.offline) { startOffline(opts); return; }
    // Clear the screen right away so the greeter can take the next car; the
    // ticket finishes in the background (Clover re-checks every rule, ~5-8s).
    // If it fails, the car comes back on screen with the reason.
    const saved = { info, plate, pkg, size, payFull };
    const devPrint = onDev && onCloverDevice();
    const wantPkg = opts.packageName || pkg;
    const body = JSON.stringify({ plate: info.plate, packageName: wantPkg, payFull, sizeId: size, mats, localPrint: devPrint, joinPlan: opts.joinPlan || null });
    const care = info.careNote || null;
    const note = info.status === 'member' ? (info.membership?.planName || 'Member') : `Loyalty ${Math.min(info.loyaltyWashes || 10, (info.punches || 0) + (info.pendingPunches || 0) + 1)} of ${info.loyaltyWashes || 10}`;
    setErr('');
    say(`Sending ${fmt(info.plate)} to Clover…`);
    clear(true);
    const sentId = Date.now();
    const member = info.status === 'member' && !info.memberWashUsed;
    const L = info.loyaltyWashes || 10;
    const washN = Math.min(L, (info.punches || 0) + (info.pendingPunches || 0) + 1);
    const freeNow = !member && (info.punches || 0) >= L;
    setSent({ id: sentId, plate: info.plate, state: 'sending', member, washN, L, freeNow });
    // Their loyalty card QR, made while Clover opens the ticket
    if (!member) {
      api('/api/loyalty', { method: 'POST', body: JSON.stringify({ plate: info.plate }) })
        .then((r) => QRCode.toDataURL(r.url, { margin: 1, width: 300 }))
        .then((qr) => setSent((x) => (x && x.id === sentId ? { ...x, qr } : x)))
        .catch(() => {});
    }
    try {
      const d = await api('/api/tickets', { method: 'POST', body });
      setSent((x) => (x && x.id === sentId ? { ...x, state: d.printed ? 'printing' : 'noprint', pkg: d.package, due: d.due, printError: d.printError } : x));
      const newSlip = { orderId: d.orderId, plate: d.plate, pkg: [d.package, d.size && d.size !== 'Car' ? d.size : null, d.mats ? `${d.mats} mat${d.mats > 1 ? 's' : ''}` : null].filter(Boolean).join(' · '), due: d.due, tag: d.tag, time: Date.now(), care, note, joinPrice: opts.joinPlan ? (() => { const pl = (info.plans || []).find((x) => x.name === opts.joinPlan); return pl ? money(pl.amount) : null; })() : null, pitch: !opts.joinPlan && cfg.upsellOnSlip !== false && info.status !== 'member' && info.history?.pitch ? info.history.pitch.planName : null, join: opts.joinPlan || null };
      setSlip(newSlip);
      // Started on a phone or tablet: the Clover device with WashPass open prints the slip
      if (!devPrint && d.printVia === 'station') {
        api('/api/printq', { method: 'POST', body: JSON.stringify({ slip: newSlip, biz }) })
          .then(() => setSent((x) => (x && x.id === sentId ? { ...x, state: 'printing', printNote: 'Printing on the Clover device' } : x)))
          .catch(() => api(`/api/tickets/${d.orderId}`, { method: 'PUT' }).catch(() => {}));
      }
      // The device prints its own slip with the ticket barcode for the counter
      if (devPrint) {
        const why = printSlipWhy(slipForDevice(newSlip, biz));
        if (!why) setSent((x) => (x && x.id === sentId ? { ...x, state: 'printing', printNote: printNote() || null } : x));
        else {
          // The app couldn't print itself: have Clover print its order slip on this device instead
          api(`/api/tickets/${d.orderId}`, { method: 'PUT' })
            .then(() => setSent((x) => (x && x.id === sentId ? { ...x, state: 'printing', printNote: `Printed by Clover (no barcode; WashPass printer: ${why})` } : x)))
            .catch((e2) => setSent((x) => (x && x.id === sentId ? { ...x, state: 'noprint', printError: `${why}; Clover print: ${e2.message.replace(/^[^:]+ failed \(\d+\): /, '')}` } : x)));
        }
      }
      say(`Ticket ${fmt(d.plate)} sent to the cashier: ${d.package}${d.size && d.size !== 'Car' ? ` (${d.size})` : ''}${d.mats ? ` + ${d.mats} mat${d.mats > 1 ? 's' : ''}` : ''}, ${money(d.due)} due. ${d.printed ? 'Sent to printer.' : 'Not printed: ' + (d.printError || '')}`);
      loadTickets();
    } catch (e) {
      if (isNetError(e)) { reportNetError(); setSent(null); startOffline(opts, saved); return; }
      setScanning(false); setSent(null);
      setInfo(saved.info); setPlate(saved.plate); setPkg(saved.pkg); setSize(saved.size); setPayFull(saved.payFull); setKpOpen(false);
      if (/Daily limit/.test(e.message)) { setInfo((i) => ({ ...i, memberWashUsed: true })); setBlocked(true); }
      const msg = e.message.replace(/^[^:]+ failed \(\d+\): /, '');
      setErr(`Ticket for ${fmt(saved.info.plate)} didn't go through: ${msg}`);
      say(`Ticket for ${fmt(saved.info.plate)} didn't go through. It's back on screen.`);
    }
  }

  function clear(noScan = false) {
    setInfo(null); setPlate(''); setErr(''); setJoin(null); setBlocked(false); setPayFull(false); setTyping(false);
    if (noScan === true) { setKpOpen(false); return; }
    setSent(null);
    if (autoScanOn()) { setKpOpen(false); setScanMode(scanWay('scan')); setScanning(true); return; }
    if (touch) setKpOpen(true);
    setTimeout(() => inputRef.current?.focus(), 50);
  }

  // QR the customer scans to keep their punch card on their phone
  async function showLoyalty() {
    try {
      const d = await api('/api/loyalty', { method: 'POST', body: JSON.stringify({ plate: info.plate }) });
      const qr = await QRCode.toDataURL(d.url, { margin: 1, width: 360 });
      setLoyalQR({ url: d.url, qr, plate: info.plate });
    } catch (e) { setErr(e.message); }
  }

  async function showQR(planId) {
    let url;
    try {
      url = (await api('/api/join', { method: 'PUT', body: JSON.stringify({ plate: info.plate, planId }) })).url;
    } catch (e) { setErr(e.message); return; }
    const qr = await QRCode.toDataURL(url, { width: 480, margin: 1, color: { dark: '#0c2236', light: '#ffffff' } });
    setJoin({ step: 'qr', planId, url, qr });
  }

  // Pick up new builds: reload when idle (no car, no modal open)
  const idleRef = useRef(true);
  idleRef.current = !info && !join && !scanning;
  useEffect(() => {
    let first = null;
    const check = async () => {
      try {
        const { v } = await fetch('/api/version', { cache: 'no-store' }).then((r) => r.json());
        if (!first) { first = v; return; }
        if (v !== first && idleRef.current) location.reload();
      } catch {}
    };
    check();
    const t = setInterval(check, 60000);
    return () => clearInterval(t);
  }, []);

  // While the QR is up, watch for the sign-up to land. One cheap check every
  // 2s (today's orders for this plate). The server prints the member slip
  // itself the moment the sign-up goes through; the iPad only steps in if
  // that ticket hasn't shown up 10 seconds later.
  // How busy: cars per hour today vs a usual same weekday (no money; the
  // server strips totals for staff anyway). Refreshes every 5 min.
  useEffect(() => {
    if (needPin) return;
    const want = day;
    const load = () => api(`/api/stats${want ? `?day=${want}` : ''}`).then((d) => { if (dayRef.current === want) setStats(d.stats); }).catch(() => {});
    setStats((st) => (st && (st.isToday ? '' : st.date) === want ? st : null));
    load();
    if (want) return undefined; // a past day doesn't change
    const t = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(t);
  }, [api, needPin, day]);

  useEffect(() => {
    if (join?.step !== 'qr' || !info) return;
    const plateNow = info.plate;
    let stop = false;
    let seenAt = null;
    let fellBack = false;
    const finish = async (ticket, orderId = null) => {
      stop = true;
      let d = null;
      try { d = await api(`/api/lookup?plate=${encodeURIComponent(plateNow)}`); } catch {}
      if (d) { setInfo(d); setPkg(d.membership?.covers || d.packages?.[0]?.name); }
      const memberSlip = { orderId, plate: plateNow, pkg: d?.membership?.covers || '', due: 0, tag: 'MEMBER', time: Date.now(), care: d?.careNote || null, note: d?.membership?.planName || 'Member' };
      setSlip(memberSlip);
      // New member gets their slip from the Flex too
      let printErr = '';
      if (onDev && onCloverDevice()) printErr = printSlipWhy(slipForDevice(memberSlip, biz));
      setJoin((j) => (j ? { ...j, step: 'done', planName: d?.membership?.planName || j.planName, ticket, due: 0, printErr } : j));
      loadTickets();
    };
    const tick = async () => {
      if (stop) return;
      try {
        const w = await api(`/api/join?watch=${encodeURIComponent(plateNow)}`);
        if (stop) return;
        if (w.memberTicket) return finish('printed', w.ticketId);
        if (w.signedUp) {
          if (!seenAt) { seenAt = Date.now(); setJoin((j) => (j ? { ...j, landed: true } : j)); }
          if (!fellBack && Date.now() - seenAt > 10000) {
            fellBack = true;
            try {
              const d = await api(`/api/lookup?plate=${encodeURIComponent(plateNow)}`);
              const t = await api('/api/tickets', { method: 'POST', body: JSON.stringify({ plate: plateNow, packageName: d.membership?.covers, payFull: false, sizeId: size, mats, localPrint: onDev && onCloverDevice() }) });
              return finish('printed', t.orderId);
            } catch (e) {
              if (/Daily limit/.test(e.message)) return finish('printed');
              stop = true;
              setJoin((j) => (j ? { ...j, step: 'done', ticket: 'failed', ticketErr: e.message.replace(/^[^:]+ failed \(\d+\): /, '') } : j));
              return;
            }
          }
        }
      } catch {}
      if (!stop) setTimeout(tick, 2000);
    };
    tick();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [join?.step === 'qr' ? 'qr' : 'x', info?.plate]);

  const pr0 = info ? price(info, pkg) : null;
  const sz = info?.sizes?.find((z) => z.id === size) || null;
  infoRef.current = info;
  const canJoin = info && !['member', 'unknown', 'payfail'].includes(info.status);
  const joinPlans = (info?.plans || []).filter((pl) => !/test/i.test(pl.name)).sort((a, b) => a.amount - b.amount);
  const pr1 = pr0 && sz?.price ? { due: pr0.due + sz.price, note: `${pr0.note} · ${sz.name.replace(/\s*\(.*\)\s*/, '')} +${money(sz.price)}` } : pr0;
  const matCost = mats * (info?.matPrice || 100);
  const pr = pr1 && mats > 0 ? { due: pr1.due + matCost, note: `${pr1.note} · ${mats} mat${mats > 1 ? 's' : ''} +${money(matCost)}` } : pr1;

  return (
    <>
      <OfflineBar s={net} />
      {(() => {
        const showWx = wx && (cfg.showWeather === 'all' || (cfg.showWeather !== 'off' && role !== 'staff'));
        const waiting = tickets.filter((t) => !t.keys).length; // cars still on the lot
        const goReports = (on) => { window.history.replaceState(null, '', on ? '/?view=reports' : '/'); setReports(on); setDay(''); };
        return (
          <div className="bar">
            {reports
              ? <button type="button" className="hbtn" onClick={() => goReports(false)}>‹ Back</button>
              : <div className="brand cond"><i />WashPass</div>}
            {reports && <div className="brand cond" style={{ marginRight: 'auto' }}>Reports</div>}
            {showWx && (
              <button type="button" className={`wxchip ${wx.nextRain ? 'wet' : ''}`} aria-expanded={wxOpen} onClick={() => setWxOpen((o) => !o)} title="Weather: tap for the week">
                {wx.nextRain ? '🌧️' : sky(wx.days[0].code, wx.days[0].rainChance)} {wx.days[0].hi}°<span className="wx-more"> · {wx.nextRain ? `rain ~${hr(wx.nextRain.t)}` : 'dry 12h'}</span>
              </button>
            )}
            <div className="bar-r">
              {live === false && <span className="tag warn">Demo data</span>}
              {demoHere && <span className="hbtn" style={{ background: '#fff7d6', color: '#7a5b00', fontWeight: 800 }}>🧪 DEMO</span>}
              {!reports && <a className="hbtn" href={onDev ? '/counter?device=clover' : '/counter'} onClick={() => { try { setDeviceRole('counter'); } catch {} }} style={{ fontWeight: 700 }}>⇄ Counter</a>}
              {!reports && (
                <a href="/queue" className={`hbtn keys ${waiting ? 'has' : ''}`} aria-label={`Return keys, ${waiting} waiting`}>🔑 {waiting}</a>
              )}
              <details className="gear">
                <summary className="hbtn" aria-label="Menu">☰</summary>
                <div className="gear-menu">
                  <DemoMenu />
                  <button type="button" onClick={(e) => { e.currentTarget.closest('details').open = false; goReports(false); setScanMode('type'); setScanning(true); }}>⌨️ Type a plate</button>
                  <button type="button" onClick={(e) => { e.currentTarget.closest('details').open = false; setFind({ q: '', from: null, results: null, busy: false, err: '' }); }}>🔎 Find by name or phone</button>
                  <a href="/queue">🔑 Return keys</a>
                  <button type="button" onClick={(e) => { e.currentTarget.closest('details').open = false; goReports(true); }}>📅 Past days and reports</button>
                  {canDo('members') && <a href="/members">Members</a>}
                  {canDo('settings') && <a href="/settings">Settings</a>}
                  {onDev && <button type="button" onClick={() => { setDeviceRole('counter'); window.location.replace('/counter?device=clover'); }}>Use this device as the counter</button>}
                  {onDev && <button type="button" onClick={() => exitToClover()}>⏏ Exit to Clover home</button>}
                  <AboutLine />
                  {!devAuth.device && <button type="button" onClick={lockNow}>🔒 Lock</button>}
                  <span className="gear-role">{devAuth.device ? 'Clover device · ' : ''}Signed in as {getName() || (role === 'owner' ? 'owner' : 'staff')}{getName() && role !== 'staff' ? ` (${role})` : ''}</span>
                </div>
              </details>
            </div>
          </div>
        );
      })()}

      {wx && wxOpen && (
        <div className="wx" onClick={() => setWxOpen(false)}>
          <div className="wx-now">
            <b>{wx.nextRain ? `🌧️ Rain likely around ${hr(wx.nextRain.t)}` : `${sky(wx.days[0].code, wx.days[0].rainChance)} No rain expected next 12 hrs`}</b>
            <span>{wx.place} · today {wx.days[0].hi}°/{wx.days[0].lo}° · {wx.days[0].rainChance}% rain</span>
          </div>
          <div className="wx-days">
            {wx.days.slice(1, 7).map((d) => (
              <div key={d.day} className={d.rainChance >= 50 ? 'wet' : ''}>
                <small>{weekdayOf(d.day)}</small><span>{sky(d.code, d.rainChance)}</span><b>{d.rainChance}%</b>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className={`g-main ${info ? '' : 'idle'}`}>
        {!reports && !info && !sent && !typing && !plate && !scanning && (
          <section className="home" style={{ gridColumn: '1 / -1' }}>
            <button type="button" className="home-scan" onClick={() => { setKpOpen(false); setScanMode(scanWay('scan')); setScanning(true); }}>
              <span aria-hidden="true">📷</span>Scan plate
            </button>
            <div className="home-links">
              <button type="button" onClick={() => { setKpOpen(false); setScanMode('type'); setScanning(true); }}>⌨️ Type plate</button>
              <button type="button" onClick={() => setFind({ q: '', from: null, results: null, busy: false, err: '' })}>🔎 Name or phone</button>
            </div>
            {(() => {
              const cars = tickets.length;
              const members = tickets.filter((t) => t.tag === 'MEMBER').length;
              const counter = tickets.filter((t) => !t.paid && t.tag !== 'MEMBER' && t.total !== 0).length;
              return (
                <>
                <button type="button" className="home-nums" onClick={() => { window.history.replaceState(null, '', '/?view=reports'); setReports(true); setDay(''); }} aria-label="Today's cars, past days and reports">
                  <div><b>{cars}</b><small>cars today</small></div>
                  <div><b>{members}</b><small>members</small></div>
                  <div className={counter ? 'warn' : ''}><b>{counter}</b><small>at the counter</small></div>
                </button>
                <button type="button" className="home-past" onClick={() => { window.history.replaceState(null, '', '/?view=reports'); setReports(true); setDay(''); }}>📅 Past days ›</button>
                </>
              );
            })()}
            {err && <div className="err">{err}</div>}
          </section>
        )}
        {!reports && (info || typing || plate || sent) && !sent && (
        <section className="card">
          <form onSubmit={(e) => { e.preventDefault(); lookup(); }}>
            <div className="plate-row">
              <select className="platestate2" value={state} aria-label="Plate state"
                onChange={(e) => { setState(e.target.value); setPlate((p) => cleanPlate(p, e.target.value)); setInfo(null); setTimeout(() => inputRef.current?.focus(), 30); }}>
                {STATES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <div className="plate-in-wrap">
                <input
                  ref={inputRef} className="platein2 cond" value={plate} autoFocus inputMode={usePad ? 'none' : 'text'}
                  onClick={() => usePad && setKpOpen(true)}
                  onChange={(e) => setPlate(cleanPlate(e.target.value, state))}
                  placeholder="PLATE" aria-label="License plate" autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck="false" maxLength={maxLen(state)}
                />
                {plate && <button type="button" className="plate-x" onClick={clear} aria-label="Clear plate">✕</button>}
                <button type="button" className="plate-cam" onClick={() => { setKpOpen(false); setScanMode(scanWay('scan')); setScanning(true); }} aria-label="Scan plate with the camera">📷</button>
              </div>
              <button className="go plate-go" type="submit" disabled={busy || cleanPlate(plate, state).length < 2}>{busy ? '…' : 'Look up'}</button>
            </div>
            {usePad && kpOpen && (
              <div className="kp" aria-label="Plate keypad">
                {['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'].map((row) => (
                  <div className="kp-row" key={row}>
                    {row === 'ZXCVBNM' && <button type="button" className="kp-del kp-hide" onClick={() => setKpOpen(false)} aria-label="Hide keypad" disabled={false}>Hide</button>}
                    {row.split('').map((k) => (
                      <button type="button" key={k} onClick={() => press(k)} disabled={plate.length >= maxLen(state)}>{k}</button>
                    ))}
                    {row === 'ZXCVBNM' && <button type="button" className="kp-del" onClick={() => press('DEL')} aria-label="Delete" disabled={false}>⌫</button>}
                  </div>
                ))}
              </div>
            )}
          </form>
          <div className="under-plate">
            <div className="plate-links">
              {touch && (usePad
                ? <>{!kpOpen && <button type="button" className="linkbtn" onClick={() => setKpOpen(true)}>Show keypad</button>}<button type="button" className="linkbtn" onClick={() => setKb(true)}>{onDev ? 'Use device keyboard' : 'Use iPad keyboard'}</button></>
                : <button type="button" className="linkbtn" onClick={() => setKb(false)}>Use plate keypad</button>)}
              <button type="button" className="linkbtn"
                onClick={() => setFind({ q: '', from: info && info.status === 'new' ? info.plate : null, results: null, busy: false, err: '' })}>
                Find by email, phone or name
              </button>
            </div>
          </div>
          {live === false && (
            <p className="lbl" style={{ marginTop: 14 }}>Sample plates: K42LMP (member), N19TRV (past due), Y77BKD (free wash due), or any new plate.</p>
          )}
          {err && <div className="err">{err}</div>}
        </section>
        )}

        {info && (
        <section key={info.plate} className="card arrive" aria-live="polite">
          {(
            <>
              <div className="head">
                <div className="bigplate cond">{fmt(info.plate)}</div>
                <div className="head-tags">
                  <span className={`badge ${info.status}`}>{LABEL[info.status]}</span>
                  {info.status === 'member' && (
                    <span className={`today-chip ${info.memberWashUsed ? 'used' : ''}`} title="Member washes today">
                      {info.dailyLimit > 0 ? `${info.memberWashesToday}/${info.dailyLimit} today` : 'Unlimited'}
                    </span>
                  )}
                </div>
              </div>
              {info.status === 'member' && (
                <p className="who"><b>{info.membership.planName}</b> · includes {info.membership.covers}{info.customer?.name ? ` · ${info.customer.name}` : ''}</p>
              )}
              {info.status === 'unknown' && (
                <div className="alert"><b>Couldn&apos;t reach Clover to check membership.</b> Tap Look up again. If it keeps failing, charge regular price.</div>
              )}

              {['regular', 'new', 'payfail'].includes(info.status) && info.visitsToday?.length > 0 && (
                <div className="alert" style={{ background: '#fff8e1', borderColor: '#f2d27a' }}>
                  <b>Last visit: today at {clock(info.visitsToday[0].time)}</b>
                </div>
              )}
              {info.status === 'payfail' && (
                <>
                  <p className="who">{info.customer?.name || 'Member'} · {info.membership.planName}</p>
                  <div className="alert"><b>Monthly payment failed.</b> Clover tried their card several times and paused the membership. Tap <b>Update their card</b>, then <b>Restart membership</b>. Until then it&apos;s regular price.</div>
                  <button className="linkbtn" type="button" onClick={() => memberAction('restart')}>Restart membership (after the card is updated)</button>
                </>
              )}
              {info.status === 'regular' && info.membership?.cancelled && (
                <div className="alert" style={{ background: '#f3f6fa', borderColor: '#d5dde8' }}>Former member: {info.membership.planName}{info.membership.ended ? `, cancelled ${info.membership.ended}` : ''}.</div>
              )}
              {(info.status === 'regular' || info.status === 'new') && (
                <>
                  <div className="loyal">
                    <span className="loyal-t">{info.status === 'new' ? 'First visit' : (info.customer?.name || 'Regular')} · <b>{Math.min(info.punches, info.loyaltyWashes || 10)}/{info.loyaltyWashes || 10}</b> to free{info.pendingPunches ? ` (+${info.pendingPunches} today)` : ''}{info.punches >= (info.loyaltyWashes || 10) ? ` · this one is free${info.freeCovers ? ` (${info.freeCovers.name})` : ''}` : ''}</span>
                    <div className="punch sm">
                      {Array.from({ length: info.loyaltyWashes || 10 }, (_, i) => <span key={i} className={i < info.punches ? 'on' : i < info.punches + (info.pendingPunches || 0) ? 'pend' : ''} />)}
                      <span className="free" title="Free wash" />
                    </div>
                  </div>
                  <button type="button" className="linkbtn loyal-qr" onClick={showLoyalty}>📱 Loyalty card on their phone</button>
                </>
              )}
              {canJoin && (
                <div className="mode" role="tablist" aria-label="Wash or membership">
                  <button type="button" role="tab" aria-selected={mode === 'once'} onClick={() => setMode('once')}>One-time wash</button>
                  <button type="button" role="tab" aria-selected={mode === 'monthly'} onClick={() => setMode('monthly')}>{info.membership?.cancelled ? 'Re-join membership' : 'Monthly membership'}</button>
                </div>
              )}
              {mode === 'monthly' && canJoin ? (
                <>
                  <p className="lbl" style={{ marginTop: 12 }}>Membership plan · unlimited washes</p>
                  <div className="pk">
                    {joinPlans.map((pl) => (
                      <button key={pl.id} type="button" aria-pressed={pl.id === joinPlan} onClick={() => setJoinPlan(pl.id)}>
                        <span className="cond" style={{ fontSize: 23 }}>{pl.name.replace(/\s*unlimited/i, '')}</span>
                        <small>{money(pl.amount)}/mo</small>
                      </button>
                    ))}
                  </div>
                  {(() => {
                    const pl = (info.plans || []).find((x) => x.id === joinPlan);
                    const cov = pl ? coversFor(pl, info.packages) : null;
                    return (
                      <>
                        <div className="total">
                          <span>{pl ? `Includes ${cov?.name || 'their wash'}, one a day · billed monthly` : 'Pick a plan'}</span>
                          <b className="cond">{pl ? `${money(pl.amount)}/mo` : ''}</b>
                        </div>
                        <div className="acts">
                          <button className="go" type="button" disabled={!pl}
                            onClick={() => (cfg.joinAt === 'phone' ? showQR(pl.id) : startTicket({ joinPlan: pl.name, packageName: cov?.name || pkg }))}>
                            {pl ? `${cfg.joinAt === 'phone' ? 'Sign up' : 'Send to counter to join'} · ${money(pl.amount)}/mo` : 'Pick a plan first'}
                          </button>
                        </div>
                        <p className="lbl" style={{ marginTop: 8, textAlign: 'center' }}>
                          {cfg.joinAt === 'phone' ? 'They scan a code and pay on their own phone.' : 'Prints a JOINING slip. At the counter they sign and dip their card; today\'s wash is included.'}
                        </p>
                        {cfg.joinAt !== 'phone' && pl && <button type="button" className="linkbtn" style={{ display: 'block', margin: '4px auto 0' }} onClick={() => showQR(pl.id)}>Or let them sign up on their phone</button>}
                      </>
                    );
                  })()}
                </>
              ) : (
                <>
              <p className="lbl" style={{ marginTop: 8 }}>Wash package · one time</p>
              <div className="pk">
                {info.packages.map((p) => {
                  // Members get their plan's package or anything cheaper.
                  // Upgrades come later; charging regular price unlocks all.
                  const cov = info.packages.find((x) => x.name === info.membership?.covers);
                  const locked = info.status === 'member' && !payFull && !info.memberWashUsed && cov && p.price > cov.price;
                  return (
                    <button key={p.name} type="button" aria-pressed={p.name === pkg} disabled={locked}
                      title={locked ? 'Not included in their membership' : undefined}
                      style={locked ? { opacity: 0.35, cursor: 'not-allowed' } : undefined}
                      onClick={() => setPkg(p.name)}>
                      <span className="cond" style={{ fontSize: 23 }}>{p.name}</span><small>{locked ? 'Not in plan' : money(p.price)}</small>
                    </button>
                  );
                })}
              </div>
              {info.sizes?.length > 0 && (
                <>
                  <p className="lbl">Vehicle</p>
                  <div className="sz">
                    {info.sizes.map((z) => (
                      <button key={z.id} type="button" aria-pressed={z.id === size} onClick={() => setSize(z.id)}>
                        {/* "Large Vehicle (Van, Pickup, 4x4)" → "Large Vehicle", details below */}
                        <span>{z.name.replace(/\s*\(.*\)\s*/, '')}</span>
                        <small>{[z.name.match(/\((.*)\)/)?.[1], z.price ? `+${money(z.price)}` : null].filter(Boolean).join(' · ') || 'Standard'}</small>
                      </button>
                    ))}
                  </div>
                </>
              )}
              <div className="mats">
                <span><b>Floor mats</b><small>{money(info.matPrice || 100)} each</small></span>
                <div className="step">
                  <button type="button" aria-label="One less mat" disabled={mats <= 0} onClick={() => setMats((m) => Math.max(0, m - 1))}>−</button>
                  <b aria-live="polite">{mats}</b>
                  <button type="button" aria-label="One more mat" disabled={mats >= 8} onClick={() => setMats((m) => Math.min(8, m + 1))}>+</button>
                </div>
              </div>
              <div className="total"><span>{pr.note}</span><b className="cond">{money(pr.due)}</b></div>
              <div className="acts">
                {(info.memberWashUsed || info.status === 'unknown') && !payFull ? (
                  <button className="warnbtn" type="button" disabled={busy} onClick={() => setPayFull(true)}>
                    Charge regular price instead
                  </button>
                ) : (
                  <button className="go" type="button" disabled={busy} onClick={startTicket}>
                    {payFull ? 'Start ticket at regular price' : 'Start ticket'} · {money(pr.due)}
                  </button>
                )}
              </div>
                </>
              )}
              <div className="after">
              {info.status === 'regular' && info.history?.lastVisit && !(info.visitsToday?.length > 0) && (
                <div className="insight">
                  <b>Last visit: {new Date(info.history.lastVisit).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' })} ({ago(info.history.lastVisit)})</b>
                  {info.history.everyDays ? <span>Comes about every {info.history.everyDays} day{info.history.everyDays === 1 ? '' : 's'}{info.history.usual ? `, usually ${info.history.usual}` : ''}</span>
                    : info.history.usual ? <span>Usually gets {info.history.usual}</span> : null}
                </div>
              )}
              {info.status === 'regular' && info.history?.pitch && (
                <div className="insight pitch">
                  <b>Membership pitch</b>
                  <span>Spends about {money(info.history.pitch.monthlySpend)} a month here. {info.history.pitch.planName} is {money(info.history.pitch.amount)}/mo{info.history.pitch.saves > 0 ? `, about ${money(info.history.pitch.saves)} a month less` : ' for unlimited washes'}.</span>
                </div>
              )}
              {info.status !== 'unknown' && (
                info.careNote ? (
                  <div className="care">
                    <span><b>Car care:</b> {info.careNote}</span>
                    <button type="button" className="linkbtn" onClick={() => setTool({ kind: 'note', note: info.careNote, had: true })}>Edit</button>
                  </div>
                ) : (
                  <button type="button" className="linkbtn" onClick={() => setTool({ kind: 'note', note: '' })}>+ Add car care note (how they like their car)</button>
                )
              )}
              </div>
              {['member', 'payfail'].includes(info.status) && (
                <details className="fold manage" open={info.status === 'payfail'}>
                  <summary>Manage membership</summary>
                  <div className="kv-mini">
                    {info.membership?.nextCharge && <span>Next charge <b>{new Date(String(info.membership.nextCharge).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</b></span>}
                    {info.customer?.email && <span>{info.customer.email}{info.customer.phone ? ` · ${info.customer.phone}` : ''}</span>}
                  </div>
                  <div className="mem-tools">
                    <button className="linkbtn" type="button" onClick={cardLink}>Update their card</button>
                    {canDo('changePlate') && <button className="linkbtn" type="button" onClick={() => setTool({ kind: 'plate', to: '' })}>Change plate</button>}
                    {info.status === 'member' && canDo('cancelMembership') && <button className="linkbtn" type="button" style={{ color: 'var(--bad)' }} onClick={() => setTool({ kind: 'cancel' })}>Cancel membership</button>}
                  </div>
                </details>
              )}
            </>
          )}
        </section>
        )}

        {reports && <Glance stats={stats} day={day} setDay={setDay} />}
        {!info && sent && (
          <div key={sent.id} className="sentcard arrive" role="status">
            <div className="sent-top"><span className="sent-check" aria-hidden="true">✓</span><div><b className="cond">{fmt(sent.plate)}</b><span>{sent.state === 'sending' ? 'Opening the ticket in Clover…' : sent.pkg ? `${sent.pkg} · ${money(sent.due)} due at the counter` : 'Ticket sent to Clover'}</span></div></div>
            <p className="sent-say">
              {sent.member ? 'Member wash. Hand them the slip.' : sent.freeNow ? <>Free reward wash. Hand them the slip.</> : <>Hand them the slip. Loyalty: wash <b>{sent.washN} of {sent.L}</b>.</>}
            </p>
            <p className="sent-msg">
              {sent.state === 'printing' && 'Slip printing.'}
              {sent.printNote && sent.state === 'printing' && sent.printNote}
              {sent.state === 'noprint' && `Ticket is open in Clover, but the slip didn't print${sent.printError ? `: ${sent.printError}` : ''}. Use Print slip if they want paper.`}
            </p>
            {(() => {
              const doScan = () => { setSent(null); setKpOpen(false); setScanMode(scanWay('scan')); setScanning(true); };
              const doType = () => { setSent(null); setKpOpen(false); setScanMode('type'); setScanning(true); };
              const first = nextWay === 'scan' ? ['📷 Scan next plate', doScan] : ['⌨️ Type next plate', doType];
              const other = nextWay === 'scan' ? ['Type it instead', doType] : ['Scan it instead', doScan];
              return (
                <>
                  <button className="go" type="button" style={{ width: '100%', minHeight: 64, fontSize: 20 }} onClick={first[1]}>{first[0]}</button>
                  {sent.state !== 'sending' && sent.state !== 'noprint' && Number(cfg.autoNext ?? 4) > 0 && <p className="lbl" style={{ textAlign: 'center', margin: '6px 0 0' }}>Back to the start in {Number(cfg.autoNext ?? 4)} seconds</p>}
                  <div className="next-row">
                    <button className="linkbtn" type="button" onClick={other[1]}>{other[0]}</button>
                    <button className="linkbtn next-def" type="button" onClick={() => setNextWayStore(nextWay === 'scan' ? 'type' : 'scan')}>Make {nextWay === 'scan' ? 'typing' : 'scanning'} my default</button>
                  </div>
                </>
              );
            })()}
          </div>
        )}

        {reports && (
        <section className="card" style={{ gridColumn: '1 / -1' }}>
          <h2 className="cond" style={{ margin: '0 0 8px', fontSize: 24 }}>{day ? `Tickets · ${dayLabel(day)}` : 'Today in Clover'}</h2>
          {day && !dayTickets && <p className="lbl">Loading…</p>}
          {canDo('money') && shown.length > 0 && (
            <p className="lbl" style={{ margin: '0 0 6px' }}>{money(shown.filter((t) => t.paid).reduce((a, t) => a + (t.total || 0), 0))} paid</p>
          )}
          {(() => {
            const members = shown.filter((t) => t.tag === 'MEMBER');
            return (
              <details className="fold">
                <summary>Members checked in {day ? '' : 'today '}<b>{new Set(members.map((t) => t.plate)).size}</b></summary>
                <div className="list" style={{ marginTop: 8 }}>
                  {members.length === 0 && <p className="lbl">{day ? 'No members that day.' : 'No members yet today.'}</p>}
                  {members.map((t) => (
                    <div className="trow" key={`m${t.id}`} role="button" tabIndex={0} onClick={() => openTicket(t.id)} onKeyDown={(e) => e.key === 'Enter' && openTicket(t.id)}>
                      <span className="p">{fmt(t.plate)}</span>
                      <span className="tdesc"><b>Member wash</b><small>{t.time ? new Date(Number(t.time)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''}</small></span>
                      <span className="pill pill-member">Member</span>
                    </div>
                  ))}
                </div>
              </details>
            );
          })()}
          <details className="fold" open>
            <summary>{day ? 'All tickets' : 'All tickets today'} <b>{shown.length}</b></summary>
          <div className="list" style={{ marginTop: 8 }}>
            {shown.length === 0 && <p className="lbl">{day ? 'No tickets that day.' : 'No tickets yet today.'}</p>}
            {shown.map((t) => (
              <div className="trow" key={t.id} role="button" tabIndex={0} onClick={() => openTicket(t.id)} onKeyDown={(e) => e.key === 'Enter' && openTicket(t.id)}>
                <span className="p">{fmt(t.plate)}</span>
                <span className="tdesc"><b>{t.tag === 'MEMBER' ? 'Member wash' : t.tag === 'FREEWASH' ? 'Free loyalty wash' : t.tag === 'MEMBERPAID' ? 'Member extra wash' : 'Regular wash'}</b><small>{t.time ? new Date(Number(t.time)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''}</small></span>
                <span className={`pill ${t.tag === 'MEMBER' ? 'pill-member' : t.paid || t.total === 0 ? 'pill-paid' : 'pill-open'}`}>
                  {t.tag === 'MEMBER' ? 'Member' : t.paid ? 'Paid' : t.total === 0 ? 'No charge' : 'Not paid'}{t.total ? ` · ${money(t.total)}` : ''}
                </span>
              </div>
            ))}
          </div>
          </details>
        </section>
        )}
        {reports && activity?.allowed && (
          <section className="card" style={{ gridColumn: '1 / -1' }}>
            <h2 className="cond" style={{ margin: '0 0 8px', fontSize: 24 }}>Activity</h2>
            {!activity.on && <p className="lbl">The activity log needs storage turned on in Vercel (Storage › Upstash Redis). Until then it only goes to the server log.</p>}
            {activity.on && activity.entries.length === 0 && <p className="lbl">No changes, deletes or cancellations{day ? ' that day' : ' today'}.</p>}
            <div className="list">
              {(activity.entries || []).map((a, i) => {
                const what = { 'ticket.delete': 'deleted the ticket', 'ticket.change': 'changed the ticket', 'plate.change': `moved the membership from ${fmt(a.from || '')}`, 'membership.cancel': 'cancelled the membership', 'membership.restart': 'restarted the membership', 'membership.join': `started ${a.plan || 'a membership'}`, 'card.update': 'put a new card on file' }[a.what] || a.what;
                return (
                  <div className="trow act" key={i}>
                    <span className="p">{fmt(a.plate || '')}</span>
                    <span className="tdesc"><b>{a.who} {what}</b><small>{new Date(a.t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}{a.before?.items?.length ? ` · was ${a.before.items.join(', ')}` : ''}{a.before?.started ? ` · started ${new Date(Number(a.before.started)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}</small></span>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {scanning && (
        <PlateScanner
          onClose={() => setScanning(false)}
          onFind={() => { setScanning(false); setFind({ q: '', from: null, results: null, busy: false, err: '' }); }}
          startMode={scanMode}
          state={state} pin={getPin()}
          onRead={(read, readState, how) => {
            const st = readState && STATES.includes(readState) ? readState : state;
            const p = cleanPlate(read, st);
            setScanning(false); setState(st); setPlate(p);
            if (!how?.typed) say(readState ? `Read ${p} (${st}) from the camera. Check it matches the car.` : `Read ${p} from the camera. State not clear, kept ${st}: change it if the plate is from another state.`);
            lookup(p, st);
          }}
        />
      )}
      {tool && info && (
        <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && setTool(null)}>
          <div className="sheet">
            <button type="button" className="sheet-x" onClick={() => setTool(null)} aria-label="Close">✕</button>
            {tool.kind === 'cancel' && (
              <>
                <h3 className="cond" style={{ fontSize: 30, margin: '0 0 6px', color: 'var(--bad)' }}>Cancel membership?</h3>
                <p><b>{fmt(info.plate)}</b> · {info.membership?.planName} · {money(info.membership?.amount)}/month</p>
                <p className="lbl">No more monthly charges after this. Already-paid time isn&apos;t refunded here; do refunds in Clover if the owner allows it.</p>
                <div className="row2">
                  <button className="ghost" type="button" onClick={() => setTool(null)}>Keep it</button>
                  <button className="warnbtn" type="button" disabled={busy} onClick={() => memberAction('cancel')}>Yes, cancel</button>
                </div>
              </>
            )}
            {tool.kind === 'note' && (
              <>
                <h3 className="cond" style={{ fontSize: 28, margin: '0 0 6px' }}>Car care note · {fmt(info.plate)}</h3>
                <p className="lbl">How they like their car. Shows on every visit and prints on the station slip for the crew.</p>
                <textarea className="field" rows={3} maxLength={140} value={tool.note} autoFocus spellCheck autoCorrect="on" autoCapitalize="sentences"
                  style={{ width: '100%', boxSizing: 'border-box', font: 'inherit', fontSize: 17, padding: 12, borderRadius: 12, resize: 'vertical' }}
                  onChange={(e) => setTool({ ...tool, note: e.target.value })}
                  placeholder="Extra attention on the center console. Don't open the trunk, it's full." aria-label="Car care note" />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                  <span className="lbl">Tip: tap the mic on the keyboard to talk.</span>
                  <span className="lbl">{tool.note.length}/140</span>
                </div>
                {err && <p className="err">{err}</p>}
                <div className="row2" style={{ marginTop: 10 }}>
                  <button className="ghost" type="button" onClick={() => setTool(null)}>Back</button>
                  <button className="go" type="button" disabled={busy || (!tool.note.trim() && !tool.had)} onClick={saveNote}>{tool.note.trim() || !tool.had ? 'Save note' : 'Remove note'}</button>
                </div>
              </>
            )}
            {tool.kind === 'plate' && (
              <>
                <h3 className="cond" style={{ fontSize: 28, margin: '0 0 6px' }}>Change plate</h3>
                <p className="lbl">New car or a typo. Moves {fmt(info.plate)}&apos;s membership, loyalty and history to the new plate ({state}).</p>
                <input className="field cond" style={{ fontSize: 30, textAlign: 'center' }} value={tool.to} maxLength={maxLen(state)} autoCapitalize="characters" autoCorrect="off" spellCheck="false"
                  onChange={(e) => setTool({ ...tool, to: cleanPlate(e.target.value, state) })} placeholder="NEW PLATE" aria-label="New plate" />
                {err && <p className="err">{err}</p>}
                <div className="row2" style={{ marginTop: 10 }}>
                  <button className="ghost" type="button" onClick={() => setTool(null)}>Back</button>
                  <button className="go" type="button" disabled={busy || tool.to.length < 2} onClick={movePlate}>Move to {tool.to || '…'}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {loyalQR && (
        <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && setLoyalQR(null)}>
          <div className="sheet" style={{ textAlign: 'center' }}>
            <button type="button" className="sheet-x" onClick={() => setLoyalQR(null)} aria-label="Close">✕</button>
            <h3 className="cond" style={{ fontSize: 28, margin: 0 }}>Their loyalty card</h3>
            <p className="lbl">{fmt(loyalQR.plate)} · scan with the phone camera. Adds to Apple Wallet.</p>
            <img className="qr" src={loyalQR.qr} alt="Loyalty card QR code" />
            <button className="go" type="button" style={{ width: '100%' }} onClick={() => setLoyalQR(null)}>Done</button>
          </div>
        </div>
      )}

      {find && (
        <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && setFind(null)}>
          <div className="sheet ds">
            <button type="button" className="sheet-x" onClick={() => setFind(null)} aria-label="Close">✕</button>
            <h3 className="cond" style={{ fontSize: 28, margin: '0 0 4px' }}>Find a customer</h3>
            <p className="lbl">Email, phone number or name. Members gave an email at sign-up.</p>
            <form onSubmit={runFind} className="row2" style={{ marginTop: 6 }}>
              <input className="field" style={{ flex: 3 }} value={find.q} autoFocus autoCapitalize="none" autoCorrect="off" spellCheck="false"
                onChange={(e) => setFind({ ...find, q: e.target.value })} placeholder="jane@email.com, 201 555 0134 or Jane" aria-label="Email, phone or name" />
              <button className="go" type="submit" disabled={find.busy || find.q.trim().length < 3}>{find.busy && !find.results ? 'Searching…' : 'Search'}</button>
            </form>
            {find.err && <p className="err">{find.err}</p>}
            {find.results && find.results.length === 0 && <p className="lbl" style={{ marginTop: 12 }}>No one found. Try their email, or the last 4 digits of their phone.</p>}
            {find.results && find.results.length > 0 && (() => {
              // One person, many cars: group by phone, then email, then name
              const key = (r) => (String(r.phone || '').replace(/\D/g, '').slice(-10)) || (r.email || '').toLowerCase() || (r.name || '').toLowerCase() || r.plate;
              const groups = [];
              for (const r of find.results) {
                const k = key(r);
                const g = groups.find((x) => x.k === k);
                if (g) g.cars.push(r); else groups.push({ k, cars: [r] });
              }
              // The car on screen, if it's a new plate not in the results:
              // offer "move here" (the customer came in with a different car)
              const here = find.from && !find.results.some((r) => r.plate === find.from) ? find.from : null;
              return (
                <div className="list" style={{ marginTop: 10 }}>
                  {groups.map((g) => {
                    const p = g.cars[0];
                    return (
                      <section className="ds-card fc-person" key={g.k}>
                        <div className="fc-head">
                          <b>{p.name || 'No name'}</b>
                          <span>{[p.phone, g.cars.length > 1 ? `${g.cars.length} cars` : null].filter(Boolean).join(' · ')}</span>
                        </div>
                        {g.cars.map((r) => {
                          const ed = find.edit?.from === r.plate ? find.edit : null;
                          return (
                            <div className="fc-car" key={r.plate}>
                              <div className="kv">
                                <span className="cond fc-plate">{fmt(r.plate)}</span>
                                <b className={r.membership?.active ? 'st-member' : ''}>{r.membership ? (r.membership.active ? r.membership.planName : `${r.membership.planName} (not active)`) : 'Not a member'}</b>
                              </div>
                              {r.email && <div className="fc-email">{r.email}</div>}
                              {!ed && (
                                <div className="row2" style={{ marginTop: 6 }}>
                                  <button className="ghost" type="button" onClick={() => openFound(r.plate)}>Open</button>
                                  {here ? (
                                    <button className="go" type="button" disabled={find.busy} onClick={() => moveFound(r.plate, here)}>Move to {fmt(here)}</button>
                                  ) : (
                                    <button className="ghost" type="button" disabled={find.busy} onClick={() => setFind((f) => ({ ...f, edit: { from: r.plate, to: '', st: splitKey(r.plate).state } }))}>Change plate</button>
                                  )}
                                </div>
                              )}
                              {ed && (
                                <div className="fc-edit">
                                  <p className="lbl">New plate for this car only (was {fmt(r.plate)})</p>
                                  <div className="row2">
                                    <select className="field" style={{ flex: '0 0 84px' }} value={ed.st} onChange={(e) => setFind((f) => ({ ...f, edit: { ...f.edit, st: e.target.value, to: cleanPlate(f.edit.to, e.target.value) } }))} aria-label="State">
                                      {STATES.map((x) => <option key={x} value={x}>{x}</option>)}
                                    </select>
                                    <input className="field cond" style={{ fontSize: 24, textAlign: 'center' }} value={ed.to} autoFocus maxLength={maxLen(ed.st)}
                                      autoCapitalize="characters" autoCorrect="off" spellCheck="false" placeholder="NEW PLATE"
                                      onChange={(e) => setFind((f) => ({ ...f, edit: { ...f.edit, to: cleanPlate(e.target.value, f.edit.st) } }))} aria-label="New plate" />
                                  </div>
                                  <div className="row2" style={{ marginTop: 6 }}>
                                    <button className="ghost" type="button" onClick={() => setFind((f) => ({ ...f, edit: null }))}>Back</button>
                                    <button className="go" type="button" disabled={find.busy || ed.to.length < 2 || plateKey(ed.to, ed.st) === r.plate}
                                      onClick={() => moveFound(r.plate, plateKey(ed.to, ed.st))}>{find.busy ? 'Moving…' : `Move to ${ed.to ? fmt(plateKey(ed.to, ed.st)) : '…'}`}</button>
                                  </div>
                                  <p className="lbl" style={{ marginTop: 4 }}>Membership, loyalty and history move with it. Their other cars stay as they are.</p>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </section>
                    );
                  })}
                </div>
              );
            })()}
            <button className="ghost" type="button" style={{ width: '100%', marginTop: 8 }} onClick={() => setFind(null)}>Close</button>
          </div>
        </div>
      )}

      {detail && (
        <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && setDetail(null)}>
          <div className="sheet ds">
            <button type="button" className="sheet-x" onClick={() => setDetail(null)} aria-label="Close">✕</button>
            {detail.loading && <p className="lbl">Loading ticket…</p>}
            {detail.error && (<><p className="err">{detail.error.replace(/^[^:]+ failed \(\d+\): /, '')}</p><button className="ghost" type="button" style={{ width: '100%' }} onClick={() => setDetail(null)}>Close</button></>)}
            {detail.id && (() => {
              const c = detail.customer || {};
              const tagName = detail.tag === 'MEMBER' ? 'Member wash' : detail.tag === 'FREEWASH' ? 'Free loyalty wash' : detail.tag === 'MEMBERPAID' ? 'Member extra wash' : 'Regular wash';
              const state = detail.paid ? 'paid' : detail.total === 0 && !detail.beforeTax ? 'free' : detail.paymentsHidden ? 'unknown' : 'open';
              return (
                <>
                  <header className="ds-head">
                    <div className="ds-plate cond">{fmt(detail.plate)}</div>
                    <span className={`ds-pill ${state}`}>{state === 'paid' ? 'Paid' : state === 'free' ? 'No charge' : state === 'open' ? 'Not paid' : 'Status hidden'}</span>
                  </header>
                  <div className="ds-sub">{[c.name, tagName, detail.created ? new Date(Number(detail.created)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : null].filter(Boolean).join(' · ')}</div>

                  {/* Who they are, in one row of chips */}
                  <div className="ds-chips">
                    {c.membership ? (<>
                      <span className={`chip st-${c.status}`}>{LABEL[c.status] || 'Member'} · {c.membership.planName}</span>
                      {c.membership.nextCharge && <span className="chip">Next {new Date(c.membership.nextCharge + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>}
                      <span className="chip">{c.dailyLimit > 0 ? `${c.memberWashesToday}/${c.dailyLimit} today` : 'Unlimited daily'}</span>
                    </>) : (<>
                      <span className={`chip st-${c.status}`}>{LABEL[c.status] || 'Not a member'}</span>
                      <span className="chip">Loyalty {(c.punches ?? 0) + (c.pendingPunches ?? 0)}/{c.loyaltyWashes || 10}</span>
                    </>)}
                    {(c.visitsToday ?? 0) > 1 && <span className="chip">{c.visitsToday} visits today</span>}
                  </div>
                  {c.careNote && <div className="ds-note">📝 {c.careNote}</div>}

                  <section className="ds-card">
                    {detail.lines.map((l, i) => (
                      <div className="kv" key={i}><span>{l.qty > 1 ? `${l.qty} × ` : ''}{l.name}{l.refunded ? ' (refunded)' : ''}</span><b>{money(l.price * l.qty)}</b></div>
                    ))}
                    {detail.discounts.map((d, i) => (
                      <div className="kv disc" key={'d' + i}><span>{d.name}</span><b>{d.amount != null ? `−${money(Math.abs(d.amount))}` : `−${d.percentage}%`}</b></div>
                    ))}
                    {detail.total ? (
                      <div className="kv tot"><span>Total with tax</span><b>{money(detail.total)}</b></div>
                    ) : (
                      <div className="kv tot"><span>Due before tax</span><b>{money(detail.beforeTax || 0)}</b></div>
                    )}
                    {detail.payments.map((p, i) => (
                      <div className="kv" key={'p' + i}><span>{p.card || p.tender}{p.entry ? ` · ${p.entry.toLowerCase()}` : ''} · {when(p.time)}</span><b>{money(p.amount)}{p.tip ? ` + ${money(p.tip)} tip` : ''}</b></div>
                    ))}
                    {detail.paymentsHidden && !detail.paid && <p className="lbl" style={{ margin: '6px 0 0' }}>Payments can&apos;t be read with this Clover key.</p>}
                    {detail.employee && <p className="lbl" style={{ margin: '6px 0 0' }}>Rung by {detail.employee}</p>}
                  </section>

                  {!detail.paid && !(detail.payments || []).length && inCloverApp() && (
                    <>
                      <button className="go" type="button" style={{ width: '100%', minHeight: 60, fontSize: 20 }} disabled={detail.paying}
                        onClick={async () => {
                          setDetail((x) => ({ ...x, paying: true, payErr: null }));
                          const r = await payOnDevice(detail.id);
                          if (r.ok) { setDetail(null); loadTickets(); }
                          else setDetail((x) => (x ? { ...x, paying: false, payErr: r.error || 'Payment not finished.' } : x));
                        }}>
                        {detail.paying ? 'Waiting for payment…' : `Pay ${money(detail.total || detail.beforeTax || 0)}`}
                      </button>
                      {detail.payErr && <p className="err">{detail.payErr}</p>}
                    </>
                  )}

                  {detail.id && detail.plate && (
                    <button className="ghost" type="button" style={{ width: '100%', marginTop: 8 }}
                      onClick={() => {
                        const sl = { orderId: detail.id, plate: detail.plate, tag: detail.tag, due: detail.paid ? 0 : (detail.total || detail.beforeTax || 0), time: Number(detail.created) || Date.now(),
                          pkg: (detail.lines || []).filter((l) => !l.refunded).map((l) => l.name).join(' · '), paid: Boolean(detail.paid), note: '', care: detail.customer?.careNote || null, join: detail.joinPlan || null };
                        if (!onDev) { setSlip(sl); setTimeout(() => window.print(), 50); return; }
                        const why = printSlipWhy(slipForDevice(sl, biz));
                        if (!why) setToast(printNote() || `Slip for ${fmt(detail.plate)} sent to printer`);
                        else api(`/api/tickets/${detail.id}`, { method: 'PUT' }).then(() => setToast('Printed by Clover (no barcode)')).catch((e2) => setToast(`Couldn't print: ${why}; ${e2.message}`));
                      }}>🖨 Reprint slip</button>
                  )}
                  {!detail.paid && !(detail.payments || []).length && detail.tag && (
                    <div className="ds-fixrow">
                      {(!detail.created || Number(detail.created) >= Date.now() - 20 * 3600000) && !day && (
                        <button className="ghost" type="button" disabled={detail.busy} onClick={() => { if (reports) { window.history.replaceState(null, '', '/'); setReports(false); } fixTicket(detail, 'change'); }}>Change wash</button>
                      )}
                      <button className={detail.confirmDel ? 'danger' : 'ghost ds-del'} type="button" disabled={detail.busy}
                        onClick={() => (detail.confirmDel ? fixTicket(detail, 'delete') : setDetail((x) => ({ ...x, confirmDel: true })))}>
                        {detail.busy ? 'Working…' : detail.confirmDel ? 'Tap to delete' : 'Delete'}
                      </button>
                    </div>
                  )}
                  {detail.confirmDel && <p className="lbl" style={{ margin: '6px 0 0' }}>Removes it from Clover&apos;s open orders. Throw away the old slip.</p>}
                  {detail.fixErr && <p className="err">{detail.fixErr}</p>}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {join && info && (
        <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && setJoin(null)}>
          <div className="sheet">
            <button type="button" className="sheet-x" onClick={() => setJoin(null)} aria-label="Close">✕</button>
            {join.step === 'plan' && (
              <>
                <h3 className="cond" style={{ fontSize: 28, margin: '0 0 4px' }}>Join for {fmt(info.plate)}</h3>
                <p className="lbl">{cfg.joinAt === 'phone' ? 'Pick the plan. The customer pays on their own phone.' : 'Pick the plan. The slip goes to the counter, where they dip their card to join.'}</p>
                <div className="plans">
                  {info.plans.length === 0 && <div className="err">No membership plans found in Clover. Create one under Recurring Payments.</div>}
                  {info.plans.map((p) => (
                    <button key={p.id} type="button" onClick={() => (cfg.joinAt === 'phone' ? showQR(p.id) : (setJoin(null), startTicket({ joinPlan: p.name, packageName: p.covers || pkg })))}>
                      <span>{p.name}</span><b>{money(p.amount)}/mo</b>
                    </button>
                  ))}
                </div>
                <button className="ghost" type="button" style={{ width: '100%' }} onClick={() => setJoin(null)}>Cancel</button>
              </>
            )}
            {join.step === 'qr' && join.landed && (
              <>
                <h3 className="cond" style={{ fontSize: 30, margin: '0 0 6px', color: 'var(--ok)' }}>They&apos;re in</h3>
                <p>{fmt(info.plate)} paid. Printing today&apos;s member slip…</p>
              </>
            )}
            {join.step === 'qr' && !join.landed && (
              <>
                <h3 className="cond" style={{ fontSize: 28, margin: 0 }}>Scan to join</h3>
                <p className="lbl">Camera app on their phone. Card goes straight to Clover.</p>
                <img className="qr" src={join.qr} alt="Sign-up QR code" />
                <p className="linkbox">{join.url}</p>
                <p className="lbl">Waiting for payment… this screen updates on its own.</p>
                <a className="go" href={`${join.url}&kiosk=1&back=${encodeURIComponent(typeof location !== 'undefined' ? location.origin : '')}`} style={{ display: 'block', textAlign: 'center', textDecoration: 'none', marginBottom: 8 }}>No phone? Sign up on this iPad</a>
                <button className="ghost" type="button" style={{ width: '100%' }} onClick={() => setJoin(null)}>Close</button>
              </>
            )}
            {join.step === 'card' && (
              <>
                <h3 className="cond" style={{ fontSize: 28, margin: 0 }}>Update card</h3>
                <p className="lbl">They scan this and type the new card. The link works for 30 minutes.</p>
                <img className="qr" src={join.qr} alt="Update card QR code" />
                <a className="go" href={`${join.url}&kiosk=1&back=${encodeURIComponent(typeof location !== 'undefined' ? location.origin : '')}`} style={{ display: 'block', textAlign: 'center', textDecoration: 'none', marginBottom: 8 }}>Update on this iPad</a>
                <button className="ghost" type="button" style={{ width: '100%' }} onClick={() => setJoin(null)}>Close</button>
              </>
            )}
            {join.step === 'done' && (
              <>
                <h3 className="cond" style={{ fontSize: 30, margin: '0 0 6px', color: 'var(--ok)' }}>They&apos;re in</h3>
                <p>{fmt(info.plate)} is now on {join.planName}. Today&apos;s wash is covered.</p>
                {join.ticket === 'working' && <p className="lbl">Starting today&apos;s member ticket…</p>}
                {(join.ticket === 'printed' || join.ticket === 'made') && (
                  <p className="joined-ticket">✓ Member ticket {join.ticket === 'printed' ? 'printed' : 'started'}{join.due === 0 ? ' · $0.00, they check out at the counter (close as WashPass)' : ` · ${money(join.due)} due at the counter`}</p>
                )}
                {!join.ticket && !info?.memberWashUsed && (
                  <button className="go" type="button" style={{ width: '100%', marginBottom: 8 }} onClick={() => { setJoin(null); startTicket(); }}>Print today&apos;s member ticket</button>
                )}
                {join.printErr && <p className="err">Slip didn&apos;t print: {join.printErr}</p>}
                {join.ticket === 'failed' && <p className="err">Couldn&apos;t start the ticket: {join.ticketErr}. Tap Next car, look up the plate and start it.</p>}
                <button className="go" type="button" style={{ width: '100%' }} onClick={() => { setJoin(null); if (join.ticket === 'printed' || join.ticket === 'made') clear(); }}>{join.ticket === 'printed' || join.ticket === 'made' ? 'Next car' : 'Back to ticket'}</button>
              </>
            )}
          </div>
        </div>
      )}

      {needPin && devAuth.device !== null && !devAuth.device && (
        <div className="modal lockscreen" role="dialog" aria-modal="true">
          <div className="lock-top">
            <img src="/washpass-logo.png" alt="" width="96" height="96" style={{ borderRadius: 22, display: "block", margin: "0 auto 10px" }} />
            <div className="lock-brand cond"><i />WashPass</div>
            {biz && biz !== 'WashPass' && <div className="lock-biz">{biz}</div>}
            <LockClock />
          </div>
          <form className="sheet lock-card" onSubmit={async (e) => {
            e.preventDefault();
            if (!pinInput || pinBusy) return;
            setPinBusy(true); setPinErr('');
            try {
              const r = await fetch('/api/pin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: pinInput }) });
              const d = await r.json();
              if (d.ok) {
                setPinStore(d.token || pinInput); setNameStore(d.name); setErr(''); setRoleStore(d.role || 'owner'); setRole(d.role || 'owner'); lastTap.current = Date.now(); setNeedPin(false); setPinShow(false); loadTickets();
              } else { setPinErr(d.error || 'Wrong PIN, try again.'); setPinInput(''); }
            } catch { setPinErr('No connection. Check the Wi-Fi and try again.'); } finally { setPinBusy(false); }
          }}>
            <h3 className="cond" style={{ fontSize: 26, margin: '0 0 2px' }}>Sign in</h3>
            <p className="lbl" style={{ margin: '0 0 10px' }}>Use your Clover employee PIN, the same one you use on the register.{getName() ? ` Last signed in: ${getName()}.` : ''}</p>
            <div className={`lock-dots ${pinErr ? 'bad' : ''}`} aria-hidden="true">
              {Array.from({ length: Math.max(4, pinInput.length) }).map((_, i) => <span key={i} className={i < pinInput.length ? 'on' : ''}>{pinShow && pinInput[i] ? pinInput[i] : ''}</span>)}
            </div>
            <input className="lock-input" type={pinShow ? 'text' : 'password'} inputMode={touch ? 'none' : 'numeric'} value={pinInput} autoFocus aria-label="Your PIN"
              onChange={(e) => { setPinInput(e.target.value.replace(/\D/g, '').slice(0, 8)); setPinErr(''); }} />
            {pinErr && <p className="err" role="alert" style={{ margin: '6px 0 0', textAlign: 'center' }}>{pinErr}</p>}
            {devAuth.error && !pinErr && <p className="lbl" style={{ margin: '6px 0 0', textAlign: 'center' }}>{devAuth.error}</p>}
            <div className="lock-pad">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'show', '0', 'del'].map((k) => (
                <button key={k} type="button" className={k.length > 1 ? 'lk-fn' : ''} aria-label={k === 'del' ? 'Delete' : k === 'show' ? (pinShow ? 'Hide PIN' : 'Show PIN') : k}
                  onClick={() => { setPinErr(''); if (k === 'del') setPinInput((p) => p.slice(0, -1)); else if (k === 'show') setPinShow((v) => !v); else setPinInput((p) => (p + k).slice(0, 8)); }}>
                  {k === 'del' ? '⌫' : k === 'show' ? (pinShow ? 'Hide' : 'Show') : k}
                </button>
              ))}
            </div>
            <button className="go" type="submit" disabled={pinBusy || !pinInput} style={{ width: '100%', marginTop: 12, minHeight: 58, fontSize: 20 }}>{pinBusy ? 'Checking…' : 'Unlock'}</button>
            <p className="lbl" style={{ margin: '10px 0 0', textAlign: 'center', fontSize: 13 }}>
              Forgot your PIN? Ask a manager; PINs are set in Clover.{lockMinutes > 0 ? ` Locks after ${lockMinutes} min of no use.` : ''}
            </p>
          </form>
        </div>
      )}

      {blocked && info && (
        <div className="stop-back" role="alertdialog" aria-modal="true" aria-labelledby="stop-h"
          onClick={(e) => e.target === e.currentTarget && setBlocked(false)}>
          <div className="stop" style={{ position: 'relative' }}>
            <button type="button" className="stop-close" onClick={() => setBlocked(false)} aria-label="Close, back to this customer">✕</button>
            <div className="stop-x">✕</div>
            <h2 id="stop-h" className="cond">Not allowed</h2>
            <p className="stop-sub">Already washed today</p>
            <div className="stop-plate cond">{fmt(info.plate)}</div>
            <div className="stop-count cond">{info.memberWashesToday} of {info.dailyLimit}</div>
            <p className="stop-lbl">member wash{info.dailyLimit > 1 ? 'es' : ''} used today{info.visitsToday?.[0] ? ` · last at ${clock(info.visitsToday[0].time)}` : ''}</p>
            <p className="stop-note">{info.membership?.planName} allows {info.dailyLimit} wash{info.dailyLimit > 1 ? 'es' : ''} per day. Resets tomorrow morning.</p>
            <div className="row2">
              <button className="ghost" type="button" onClick={clear}>Next car</button>
              <button className="warnbtn" type="button" onClick={() => { setPayFull(true); setBlocked(false); }}>Charge regular price</button>
            </div>
            <button type="button" className="linkbtn" style={{ marginTop: 12 }} onClick={() => setBlocked(false)}>Back to {fmt(info.plate)} (update card, notes, plate)</button>
          </div>
        </div>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
      {slip && !detail && !join && !tool && !find && (
        <button className="printfab" type="button"
          onClick={() => {
            if (!onDev) return window.print();
            { const why = printSlipWhy(slipForDevice(slip, biz)); if (!why) setToast(printNote() || 'Slip sent to printer'); else if (slip.orderId) api(`/api/tickets/${slip.orderId}`, { method: 'PUT' }).then(() => setToast('Printed by Clover (no barcode)')).catch((e2) => setToast(`Couldn't print: ${why}; ${e2.message}`)); else setToast(`Couldn't print: ${why}`); }
          }}
          title={onDev ? 'Print this ticket on the Clover printer' : 'Print this ticket on an AirPrint printer'}>
          Print slip · {fmt(slip.plate)}
        </button>
      )}
      {/* Only this shows when printing (2-inch receipt paper) */}
      {slip && (
        <div id="slip" aria-hidden="true">
          <div className="s-biz">{biz}</div>
          <div className="s-plate">{fmt(slip.plate)}</div>
          <div className="s-pkg">{slip.pkg}</div>
          <div className="s-row"><b>{slipDueLine(slip)}</b></div>
          <div className="s-note">{slip.note}</div>
          {slip.care && <div className="s-note" style={{ fontWeight: 700 }}>Car: {slip.care}</div>}
          <div className="s-time">{new Date(slip.time).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}</div>
          {slip.orderId && ticketCode(slip.orderId) && (
            <div className="s-bars" dangerouslySetInnerHTML={{ __html: barcodeSvg(ticketCode(slip.orderId), 44) + `<div class="s-code">${ticketCode(slip.orderId)}</div>` }} />
          )}
          <div className="s-foot">Pay at the counter · plate {slip.plate}</div>
        </div>
      )}
    </>
  );
}

// Time and date on the lock screen, ticking every 20 seconds
function LockClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 20000); return () => clearInterval(t); }, []);
  return (
    <div className="lock-clock">
      <b className="cond">{now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}</b>
      <span>{now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/New_York' })}</span>
    </div>
  );
}
