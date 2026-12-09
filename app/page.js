'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import './greeter.css';
import { HOME_STATE, STATES, maxLen, verifiedLimit, cleanPlate, plateKey, showPlate } from '../lib/plates';

const money = (c) => '$' + ((c || 0) / 100).toFixed(2);
const fmt = (p) => showPlate(p);
const clock = (t) => new Date(Number(t)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
const day = (t) => new Date(Number(t)).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/New_York' });
const hr = (t) => new Date(Number(t)).toLocaleTimeString('en-US', { hour: 'numeric', timeZone: 'America/New_York' });
const when = (t) => (t ? new Date(Number(t)).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : '');
const sky = (code, chance) => (code >= 71 && code <= 77 ? '❄️' : chance >= 50 || (code >= 51 && code <= 67) || code >= 80 ? '🌧️' : code >= 2 ? '⛅' : '☀️');
const LABEL = { member: 'Active member', payfail: 'Payment failed', regular: 'Not a member', new: 'New car', unknown: 'Check failed' };

function getPin() { try { return localStorage.getItem('wp_pin') || ''; } catch { return ''; } }
function setPinStore(p) { try { localStorage.setItem('wp_pin', p); } catch {} }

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
  return { due: pkg.price, note: info.status === 'payfail' ? 'Membership payment failed: regular price' : `Punch ${Math.min(L, info.punches + (info.pendingPunches || 0) + 1)} of ${L}` };
}

export default function Greeter() {
  const [plate, setPlate] = useState('');
  const [state, setState] = useState(HOME_STATE);
  const [blocked, setBlocked] = useState(false); // member's daily wash already used
  const [payFull, setPayFull] = useState(false);
  const [info, setInfo] = useState(null);
  const [pkg, setPkg] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [toast, setToast] = useState('');
  const [tickets, setTickets] = useState([]);
  const [live, setLive] = useState(null);
  const [needPin, setNeedPin] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [join, setJoin] = useState(null); // { step, planId, url, qr, done }
  const [wx, setWx] = useState(null);
  const [detail, setDetail] = useState(null); // ticket detail sheet
  const [tool, setTool] = useState(null); // cancel / change-plate sheet
  const [slip, setSlip] = useState(null); // last ticket, for AirPrint
  const [biz, setBiz] = useState('Car Wash');
  useEffect(() => { fetch('/api/join').then((r) => r.json()).then((d) => d.business && setBiz(d.business)).catch(() => {}); }, []);
  const inputRef = useRef(null);
  const toastTimer = useRef(null);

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
  const lastTap = useRef(Date.now());
  function lockNow() {
    try { localStorage.removeItem('wp_pin'); } catch {}
    setInfo(null); setPlate(''); setJoin(null); setDetail(null); setTool(null); setBlocked(false); setSlip(null);
    setPinInput(''); setNeedPin(true);
  }
  useEffect(() => {
    fetch('/api/settings', { headers: { 'x-staff-pin': getPin() } }).then((r) => r.json())
      .then((d) => d.settings && setLockMinutes(Number(d.settings.lockMinutes))).catch(() => {});
  }, [needPin]);
  useEffect(() => {
    const touch = () => { lastTap.current = Date.now(); };
    const check = () => { if (lockMinutes > 0 && !needPin && Date.now() - lastTap.current > lockMinutes * 60 * 1000) lockNow(); };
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

  const loadTickets = useCallback(async () => {
    try { const d = await api('/api/tickets'); setTickets(d.tickets); setLive(d.live); } catch {}
  }, [api]);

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

  useEffect(() => {
    loadTickets();
    const t = setInterval(loadTickets, 30000);
    return () => clearInterval(t);
  }, [loadTickets]);

  async function lookup(p = plate) {
    setSlip((s) => (s && s.plate !== plateKey(p, state) ? null : s));
    if (cleanPlate(p, state).length < 2) return;
    const q = encodeURIComponent(plateKey(p, state));
    setBusy(true); setErr('');
    try {
      const d = await api(`/api/lookup?plate=${q}`);
      setInfo(d);
      setPayFull(false);
      setBlocked(Boolean(d.memberWashUsed));
      const free = d.status !== 'member' && d.punches >= (d.loyaltyWashes || 10) ? d.freeCovers?.name : null;
      const cov = d.status === 'member' ? d.membership?.covers : free;
      setPkg(cov || d.packages[0]?.name || '');
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  async function startTicket() {
    setBusy(true); setErr('');
    try {
      const d = await api('/api/tickets', { method: 'POST', body: JSON.stringify({ plate: info.plate, packageName: pkg, payFull }) });
      setSlip({ plate: d.plate, pkg: d.package, due: d.due, tag: d.tag, time: Date.now(), note: info.status === 'member' ? (info.membership?.planName || 'Member') : `Loyalty ${Math.min(info.loyaltyWashes || 10, (info.punches || 0) + (info.pendingPunches || 0) + 1)} of ${info.loyaltyWashes || 10}` });
      say(`Ticket ${fmt(d.plate)} sent to the cashier: ${d.package}, ${money(d.due)} due. ${d.printed ? 'Sent to printer' + (d.printState ? ' (' + d.printState + ')' : '') + '.' : 'Not printed: ' + (d.printError || '')}`);
      clear();
      loadTickets();
    } catch (e) {
      if (/Daily limit/.test(e.message)) { setInfo((i) => ({ ...i, memberWashUsed: true })); setBlocked(true); }
      else setErr(e.message.replace(/^[^:]+ failed \(\d+\): /, ''));
    } finally { setBusy(false); }
  }

  function clear() {
    setInfo(null); setPlate(''); setErr(''); setJoin(null); setBlocked(false); setPayFull(false);
    setTimeout(() => inputRef.current?.focus(), 50);
  }

  async function showQR(planId) {
    let url;
    try {
      url = (await api('/api/join', { method: 'PUT', body: JSON.stringify({ plate: info.plate, planId }) })).url;
    } catch (e) { setErr(e.message); return; }
    const qr = await QRCode.toDataURL(url, { width: 480, margin: 1, color: { dark: '#0c2236', light: '#ffffff' } });
    setJoin({ step: 'qr', planId, url, qr });
  }

  // While the QR is up, watch for the sign-up to land
  useEffect(() => {
    if (join?.step !== 'qr' || !info) return;
    const t = setInterval(async () => {
      try {
        const d = await api(`/api/lookup?plate=${encodeURIComponent(info.plate)}`);
        if (d.status === 'member') {
          setInfo(d);
          setPkg(d.membership?.covers || d.packages[0]?.name);
          setJoin((j) => ({ ...j, step: 'done', planName: d.membership?.planName }));
        }
      } catch {}
    }, 3000);
    return () => clearInterval(t);
  }, [join?.step, info, api]);

  const pr = info ? price(info, pkg) : null;

  return (
    <>
      <div className="bar">
        <div className="brand cond"><i />WashPass</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {live === false && <span className="tag warn">Demo mode: sample data, no Clover keys yet</span>}
          {live === true && <span className="tag">Live on Clover</span>}
          <a href="/members" style={{ color: '#b9cadb', fontSize: 14, marginRight: 8 }}>Members</a>
          <a href="/settings" style={{ color: '#b9cadb', fontSize: 14, marginRight: 8 }}>Settings</a>
          <button type="button" className="lockbtn" onClick={lockNow} aria-label="Lock the greeter">Lock</button>
        </div>
      </div>

      {wx && (
        <div className="wx">
          <div className="wx-now">
            <b>{wx.nextRain ? `🌧️ Rain likely around ${hr(wx.nextRain.t)}` : `${sky(wx.days[0].code, wx.days[0].rainChance)} No rain expected next 12 hrs`}</b>
            <span>{wx.place} · today {wx.days[0].hi}°/{wx.days[0].lo}° · {wx.days[0].rainChance}% rain</span>
          </div>
          <div className="wx-days">
            {wx.days.slice(1, 7).map((d) => (
              <div key={d.day} className={d.rainChance >= 50 ? 'wet' : ''}>
                <small>{day(d.day)}</small><span>{sky(d.code, d.rainChance)}</span><b>{d.rainChance}%</b>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="g-main">
        <section className="card">
          <p className="lbl">License plate</p>
          <form onSubmit={(e) => { e.preventDefault(); lookup(); }}>
            <div className="platebox">
              <input
                ref={inputRef} className="platein" value={plate} autoFocus
                onChange={(e) => setPlate(cleanPlate(e.target.value, state))}
                placeholder="ABC1234" aria-label="License plate" autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck="false" maxLength={maxLen(state)}
              />
              <select className="platestate" value={state} aria-label="Plate state"
                onChange={(e) => { setState(e.target.value); setPlate((p) => cleanPlate(p, e.target.value)); setInfo(null); setTimeout(() => inputRef.current?.focus(), 30); }}>
                {STATES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <p className="lbl" style={{ margin: '6px 2px 0', textAlign: 'right' }}>{plate.length}/{maxLen(state)} characters · {state}{verifiedLimit(state) ? '' : ' (limit not set for this state yet)'}</p>
            <div className="row2">
              <button className="go" type="submit" disabled={busy || cleanPlate(plate, state).length < 2}>Look up</button>
              <button className="ghost" type="button" onClick={clear}>Clear</button>
            </div>
          </form>
          {live === false && (
            <p className="lbl" style={{ marginTop: 14 }}>Sample plates: K42LMP (member), N19TRV (past due), Y77BKD (free wash due), or any new plate.</p>
          )}
          {err && <div className="err">{err}</div>}
        </section>

        <section className="card" aria-live="polite">
          {!info ? (
            <div className="empty"><div><div className="cond" style={{ fontSize: 28, color: 'var(--ink)' }}>Ready for the next car</div>Type a plate to check it in.</div></div>
          ) : (
            <>
              <div className="head">
                <div className="bigplate cond">{fmt(info.plate)}</div>
                <span className={`badge ${info.status}`}>{LABEL[info.status]}</span>
              </div>
              {info.status === 'member' && (
                <p className="who">{info.customer?.name || 'Member'} · {info.membership.planName} · covers {info.membership.covers}{info.membership.nextCharge ? ` · next charge ${new Date(String(info.membership.nextCharge).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}` : ''}</p>
              )}
              {info.status === 'unknown' && (
                <div className="alert"><b>Couldn&apos;t reach Clover to check membership.</b> Tap Look up again. If it keeps failing, charge regular price.</div>
              )}
              {info.status === 'member' && (
                <div className={`usage ${info.memberWashUsed ? 'used' : ''}`}>
                  <span>Member washes today</span>
                  <b className="cond">{info.dailyLimit > 0 ? `${info.memberWashesToday} of ${info.dailyLimit} used` : 'Unlimited'}</b>
                </div>
              )}
              {['member', 'payfail'].includes(info.status) && (
                <div className="mem-tools">
                  <button className="linkbtn" type="button" onClick={cardLink}>Update their card</button>
                  <button className="linkbtn" type="button" onClick={() => setTool({ kind: 'plate', to: '' })}>Change plate</button>
                  {info.status === 'member' && <button className="linkbtn danger" type="button" onClick={() => setTool({ kind: 'cancel' })}>Cancel membership</button>}
                </div>
              )}
              {info.status === 'member' && info.memberWashUsed && payFull && (
                <div className="alert"><b>Charging regular price.</b> Today&apos;s member wash is already used.</div>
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
                  <p className="who">{info.status === 'new' ? 'First visit. Clover saves this plate as a customer on the first ticket.' : (info.customer?.name || 'Regular customer')}</p>
                  <p className="lbl">Loyalty: {Math.min(info.punches, info.loyaltyWashes || 10)} of {info.loyaltyWashes || 10} paid washes{info.pendingPunches ? ` + ${info.pendingPunches} today, counts once paid` : ''}{info.punches >= (info.loyaltyWashes || 10) ? `, this one is free${info.freeCovers ? ` (${info.freeCovers.name})` : ''}` : ''}</p>
                  <div className="punch">
                    {Array.from({ length: info.loyaltyWashes || 10 }, (_, i) => <span key={i} className={i < info.punches ? 'on' : i < info.punches + (info.pendingPunches || 0) ? 'pend' : ''} />)}
                    <span className="free" title="Free wash" />
                  </div>
                </>
              )}
              <p className="lbl" style={{ marginTop: 12 }}>Wash package</p>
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
              <div className="total"><span>{pr.note}</span><b className="cond">{money(pr.due)}</b></div>
              <div className="acts">
                {(info.memberWashUsed || info.status === 'unknown') && !payFull ? (
                  <button className="warnbtn" type="button" disabled={busy} onClick={() => setPayFull(true)}>
                    Charge regular price instead
                  </button>
                ) : (
                  <button className="go" type="button" disabled={busy} onClick={startTicket}>
                    {payFull ? `Start ticket at regular price` : 'Start ticket'}
                  </button>
                )}
                {!['member', 'unknown', 'payfail'].includes(info.status) && (
                  <button className={info.status === 'payfail' ? 'warnbtn' : 'ghost'} type="button" onClick={() => setJoin({ step: 'plan' })}>
                    {info.status === 'payfail' || info.membership?.cancelled ? 'Re-join' : 'Join'}
                  </button>
                )}
              </div>
            </>
          )}
        </section>

        <section className="card" style={{ gridColumn: '1 / -1' }}>
          <h2 className="cond" style={{ margin: '0 0 8px', fontSize: 24 }}>Today&apos;s tickets in Clover</h2>
          <div className="list">
            {tickets.length === 0 && <p className="lbl">No tickets yet today.</p>}
            {tickets.map((t) => (
              <div className="trow" key={t.id} role="button" tabIndex={0} onClick={() => openTicket(t.id)} onKeyDown={(e) => e.key === 'Enter' && openTicket(t.id)}>
                <span className="p">{fmt(t.plate)}</span>
                <span>{t.tag === 'MEMBER' ? 'Member wash' : t.tag === 'FREEWASH' ? 'Free loyalty wash' : 'Paid wash'} <small>· {t.time ? new Date(Number(t.time)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''}</small></span>
                <span className={t.paid || t.total === 0 ? 'tpaid' : 'topen'}>{t.paid ? 'Paid' : t.total === 0 ? 'No charge' : 'Not paid'}{t.total != null ? ` · ${money(t.total)}` : ''}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {tool && info && (
        <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && setTool(null)}>
          <div className="sheet">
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

      {detail && (
        <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && setDetail(null)}>
          <div className="sheet ds">
            {detail.loading && <p className="lbl">Loading ticket…</p>}
            {detail.error && (<><p className="err">{detail.error.replace(/^[^:]+ failed \(\d+\): /, '')}</p><button className="ghost" type="button" style={{ width: '100%' }} onClick={() => setDetail(null)}>Close</button></>)}
            {detail.id && (() => {
              const c = detail.customer || {};
              const tagName = detail.tag === 'MEMBER' ? 'Member wash' : detail.tag === 'FREEWASH' ? 'Free loyalty wash' : 'Paid wash';
              const state = detail.paid ? 'paid' : detail.total === 0 ? 'free' : detail.paymentsHidden ? 'unknown' : 'open';
              return (
                <>
                  <header className="ds-head">
                    <div>
                      <div className="ds-plate cond">{fmt(detail.plate)}</div>
                      <div className="ds-sub">{c.name || 'No name on file'} · {tagName} · {when(detail.created)}</div>
                    </div>
                    <span className={`ds-pill ${state}`}>{state === 'paid' ? 'Paid' : state === 'free' ? 'No charge' : state === 'open' ? 'Not paid' : 'Status hidden'}</span>
                  </header>

                  <section className="ds-card">
                    <div className="ds-title">Customer</div>
                    <div className="kv"><span>Status</span><b className={`st-${c.status}`}>{LABEL[c.status] || '—'}</b></div>
                    {c.membership ? (<>
                      <div className="kv"><span>Plan</span><b>{c.membership.planName} · {money(c.membership.amount)}/mo</b></div>
                      {c.membership.covers && <div className="kv"><span>Covers</span><b>{c.membership.covers}</b></div>}
                      {c.membership.nextCharge && <div className="kv"><span>Next charge</span><b>{new Date(c.membership.nextCharge + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}</b></div>}
                      <div className="kv"><span>Member washes today</span><b>{c.dailyLimit > 0 ? `${c.memberWashesToday} of ${c.dailyLimit}` : 'Unlimited'}</b></div>
                    </>) : (
                      <div className="kv"><span>Loyalty</span><b>{(c.punches ?? 0) + (c.pendingPunches ?? 0)} of {c.loyaltyWashes || 10}{c.pendingPunches ? ` (${c.pendingPunches} pending)` : ''}</b></div>
                    )}
                    <div className="kv"><span>Visits today</span><b>{c.visitsToday ?? 0}</b></div>
                  </section>

                  <section className="ds-card">
                    <div className="ds-title">Ticket{detail.employee ? ` · rung by ${detail.employee}` : ''}</div>
                    {detail.lines.map((l, i) => (
                      <div className="kv" key={i}><span>{l.qty > 1 ? `${l.qty} × ` : ''}{l.name}{l.refunded ? ' (refunded)' : ''}</span><b>{money(l.price * l.qty)}</b></div>
                    ))}
                    {detail.discounts.map((d, i) => (
                      <div className="kv disc" key={'d' + i}><span>{d.name}</span><b>{d.amount != null ? `−${money(Math.abs(d.amount))}` : `−${d.percentage}%`}</b></div>
                    ))}
                    <div className="kv tot"><span>Total with tax</span><b>{money(detail.total)}</b></div>
                  </section>

                  <section className="ds-card">
                    <div className="ds-title">Payment</div>
                    {detail.payments.length > 0 ? (<>
                      {detail.payments.map((p, i) => (
                        <div className="kv" key={i}><span>{p.card || p.tender}{p.entry ? ` · ${p.entry.toLowerCase()}` : ''}<small>{when(p.time)}</small></span><b>{money(p.amount)}{p.tip ? <small>+ {money(p.tip)} tip</small> : null}</b></div>
                      ))}
                      <div className="kv tot"><span>Collected</span><b>{money(detail.paidTotal + detail.tips)}</b></div>
                    </>) : detail.paid ? (
                      <p className="lbl">Paid in Clover. Card details aren&apos;t shown because the API token can&apos;t read payments.</p>
                    ) : detail.paymentsHidden ? (
                      <p className="lbl">Can&apos;t see payments: the API token needs Payments read access.</p>
                    ) : detail.total === 0 ? (
                      <p className="lbl">Nothing to pay. Sandra closes it at the counter (add-ons like air fresheners still get charged).</p>
                    ) : (
                      <p className="lbl">Not paid yet. Sandra rings it up at the counter.</p>
                    )}
                  </section>

                  <button className="ghost" type="button" style={{ width: '100%', marginTop: 4 }} onClick={() => setDetail(null)}>Close</button>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {join && info && (
        <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && setJoin(null)}>
          <div className="sheet">
            {join.step === 'plan' && (
              <>
                <h3 className="cond" style={{ fontSize: 28, margin: '0 0 4px' }}>Join for {fmt(info.plate)}</h3>
                <p className="lbl">Pick the plan. The customer pays on their own phone.</p>
                <div className="plans">
                  {info.plans.length === 0 && <div className="err">No membership plans found in Clover. Create one under Recurring Payments.</div>}
                  {info.plans.map((p) => (
                    <button key={p.id} type="button" onClick={() => showQR(p.id)}>
                      <span>{p.name}</span><b>{money(p.amount)}/mo</b>
                    </button>
                  ))}
                </div>
                <button className="ghost" type="button" style={{ width: '100%' }} onClick={() => setJoin(null)}>Cancel</button>
              </>
            )}
            {join.step === 'qr' && (
              <>
                <h3 className="cond" style={{ fontSize: 28, margin: 0 }}>Scan to join</h3>
                <p className="lbl">Camera app on their phone. Card goes straight to Clover.</p>
                <img className="qr" src={join.qr} alt="Sign-up QR code" />
                <p className="linkbox">{join.url}</p>
                <p className="lbl">Waiting for payment… this screen updates on its own.</p>
                <a className="go" href={`${join.url}&kiosk=1`} style={{ display: 'block', textAlign: 'center', textDecoration: 'none', marginBottom: 8 }}>No phone? Sign up on this iPad</a>
                <button className="ghost" type="button" style={{ width: '100%' }} onClick={() => setJoin(null)}>Close</button>
              </>
            )}
            {join.step === 'card' && (
              <>
                <h3 className="cond" style={{ fontSize: 28, margin: 0 }}>Update card</h3>
                <p className="lbl">They scan this and type the new card. The link works for 30 minutes.</p>
                <img className="qr" src={join.qr} alt="Update card QR code" />
                <a className="go" href={`${join.url}&kiosk=1`} style={{ display: 'block', textAlign: 'center', textDecoration: 'none', marginBottom: 8 }}>Update on this iPad</a>
                <button className="ghost" type="button" style={{ width: '100%' }} onClick={() => setJoin(null)}>Close</button>
              </>
            )}
            {join.step === 'done' && (
              <>
                <h3 className="cond" style={{ fontSize: 30, margin: '0 0 6px', color: 'var(--ok)' }}>They&apos;re in</h3>
                <p>{fmt(info.plate)} is now on {join.planName}. Today&apos;s wash is covered.</p>
                <button className="go" type="button" style={{ width: '100%' }} onClick={() => setJoin(null)}>Back to ticket</button>
              </>
            )}
          </div>
        </div>
      )}

      {needPin && (
        <div className="modal lockscreen" role="dialog" aria-modal="true">
          <form className="sheet" onSubmit={(e) => { e.preventDefault(); setPinStore(pinInput); lastTap.current = Date.now(); setNeedPin(false); loadTickets(); }}>
            <h3 className="cond" style={{ fontSize: 28, margin: '0 0 8px' }}>Locked · Staff PIN</h3>
            <input className="field" type="password" inputMode="numeric" value={pinInput} onChange={(e) => setPinInput(e.target.value)} autoFocus aria-label="Staff PIN" />
            <button className="go" type="submit" style={{ width: '100%', marginTop: 12 }}>Unlock</button>
          </form>
        </div>
      )}

      {blocked && info && (
        <div className="stop-back" role="alertdialog" aria-modal="true" aria-labelledby="stop-h">
          <div className="stop">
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
          </div>
        </div>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
      {slip && (
        <button className="printfab" type="button" onClick={() => window.print()} title="Print this ticket on an AirPrint printer">
          Print slip · {fmt(slip.plate)}
        </button>
      )}
      {/* Only this shows when printing (2-inch receipt paper) */}
      {slip && (
        <div id="slip" aria-hidden="true">
          <div className="s-biz">{biz}</div>
          <div className="s-plate">{fmt(slip.plate)}</div>
          <div className="s-pkg">{slip.pkg}</div>
          <div className="s-row"><span>{slip.tag === 'MEMBER' ? 'MEMBER WASH' : slip.tag === 'FREEWASH' ? 'FREE LOYALTY WASH' : 'PAID WASH'}</span><b>{money(slip.due)}</b></div>
          <div className="s-note">{slip.note}</div>
          <div className="s-time">{new Date(slip.time).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}</div>
          <div className="s-foot">Pay at the counter · plate {slip.plate}</div>
        </div>
      )}
    </>
  );
}
