'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { showPlate, plateKey } from '../../lib/plates';
import { orderFromCode } from '../../lib/barcode';
import { slipForDevice } from '../../lib/slip';
import {
  inCloverApp, onCloverDevice, payOnDevice, canPayCard, exitToClover, canOpenRegister, payInRegister, canSaleOrder, saleOrderOnDevice, saveCardOnDevice, printSlipOnDevice, printSlipWhy,
  startScanOnDevice, onScan, canJoinCharge, joinChargeOnDevice, setSideButton, setDeviceRole,
} from '../../lib/native';
import { useOffline, OfflineBar, localLookup } from '../../lib/offline';
import AboutLine from '../AboutLine';
import DemoMenu from '../DemoMenu';
import SignaturePad from '../SignaturePad';
import QRCode from 'qrcode';
import DayPicker, { dayLabel } from '../DayPicker';
import useDeviceSignIn from '../useDeviceSignIn';
import usePrintStation from '../usePrintStation';
import './counter.css';

// Sandra's screen at the counter. The customer hands over the paper slip:
// she scans its barcode (or types the plate, a name or a phone number), sees
// who it is and anything to mention, and takes payment on Clover's own screen.
// Memberships start here too: one dip saves the card and starts monthly billing.

const getPin = () => { try { return localStorage.getItem('wp_pin') || ''; } catch { return ''; } };
const money = (c) => `$${((c || 0) / 100).toFixed(2)}`;
const clock = (t) => (t ? new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : '');
const dayName = (iso) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '');
const looksLikePlate = (q) => /^[A-Z0-9]{2,8}(-[A-Z]{2})?$/i.test(q.replace(/\s+/g, ''));

export default function Counter() {
  const [pin, setPin] = useState(null); // null until read from storage
  const [pinIn, setPinIn] = useState('');
  const [onDev, setOnDev] = useState(false);
  const [q, setQ] = useState('');
  const [queue, setQueue] = useState([]);
  const [day, setDay] = useState(''); // '' = today
  const dayRef = useRef('');
  dayRef.current = day;
  const [results, setResults] = useState(null); // search results
  const [sel, setSel] = useState(null); // { plate, orderId }
  const [info, setInfo] = useState(null); // lookup for the plate
  const [ticket, setTicket] = useState(null); // ticket detail
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [toast, setToast] = useState('');
  const [join, setJoin] = useState(null); // { planId, name, phone, email, step }
  const [skipJoin, setSkipJoin] = useState(false);
  const joinRef = useRef(null);
  // On the Clover device the on-screen keyboard only opens when the field is tapped (scans don't need it)
  const [kb, setKb] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  useEffect(() => { fetch('/api/version', { cache: 'no-store' }).then((r) => r.json()).then((d) => setDemoMode(Boolean(d.demo))).catch(() => {}); }, []);
  const [note, setNote] = useState(null); // editing care note text
  const [confirmCancel, setConfirmCancel] = useState(false);
  const inputRef = useRef(null);
  const selRef = useRef(null);
  selRef.current = sel;

  const net = useOffline();
  const [offHit, setOffHit] = useState(null);
  const api = useCallback(async (path, opts = {}) => {
    const r = await fetch(path, { ...opts, cache: 'no-store', headers: { 'Content-Type': 'application/json', 'x-staff-pin': getPin(), ...(opts.headers || {}) } });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { try { localStorage.removeItem('wp_pin'); } catch {} setPin(''); throw new Error('Enter the staff PIN.'); }
    if (!r.ok || d.error) throw new Error(d.error || `Error ${r.status}`);
    return d;
  }, []);

  useEffect(() => {
    setPin(getPin());
    const d = inCloverApp();
    setOnDev(d);
    if (d) document.body.classList.add('on-clover');
  }, []);


  // Menus close on any tap outside them (and never sit on top of a sheet)
  useEffect(() => {
    const close = (e) => document.querySelectorAll('details.gear[open], details.ct-menu[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; });
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  // Clover devices: signed in as whoever is signed in on the device (no PIN)
  usePrintStation(api, 'Car Wash');
  const devAuth = useDeviceSignIn(({ token, name, role }) => {
    try { localStorage.setItem('wp_pin', token); localStorage.setItem('wp_role', role); localStorage.setItem('wp_name', name || ''); } catch {}
    setPin(token);
  });
  const say = (m) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? '' : t)), 3500); };
  const focusInput = () => setTimeout(() => inputRef.current?.focus(), 50);

  // Today's tickets, refreshed every 8 seconds
  const loadQueue = useCallback(() => {
    if (!getPin()) return;
    const want = dayRef.current;
    api(`/api/queue${want ? `?day=${want}` : ''}`)
      .then((d) => { if (dayRef.current === want) setQueue(d.tickets || []); })
      .catch(() => {});
  }, [api]);
  useEffect(() => {
    if (!pin) return undefined;
    setQueue([]);
    loadQueue();
    // Today refreshes every 8 seconds; a past day doesn't change much
    const t = setInterval(loadQueue, day ? 60000 : 8000);
    return () => clearInterval(t);
  }, [pin, day, loadQueue]);

  const clear = () => { setSkipJoin(false);
    setSel(null); setInfo(null); setTicket(null); setResults(null); setJoin(null); setNote(null);
    setConfirmCancel(false); setErr(''); setQ(''); focusInput();
  };

  // Open a car: its customer info, and today's ticket if there is one
  const open = useCallback(async ({ plate, orderId }) => {
    try { if (onCloverDevice()) document.activeElement?.blur?.(); } catch {}
    setErr(''); setResults(null); setJoin(null); setNote(null); setConfirmCancel(false);
    if (selRef.current?.plate !== plate) setSkipJoin(false);
    setSel({ plate, orderId }); setInfo(null); setTicket(null); setBusy('open');
    try {
      let oid = orderId;
      let tk = null;
      if (oid) {
        tk = await api(`/api/tickets/${oid}`);
        plate = tk.plate;
      } else {
        // Today's newest unpaid ticket for this plate, else the newest one
        const mine = (queue || []).filter((t) => t.plate === plate);
        const pick = mine.find((t) => !t.paid) || mine[0];
        if (pick) { oid = pick.id; tk = await api(`/api/tickets/${oid}`).catch(() => null); }
      }
      setSel({ plate, orderId: oid || null });
      setTicket(tk);
      const d = await api(`/api/lookup?plate=${encodeURIComponent(plate)}`);
      if (selRef.current && selRef.current.plate !== plate) return; // something else was opened meanwhile
      setInfo(d);
    } catch (e) { setErr(e.message); } finally { setBusy(''); }
  }, [api, queue]);

  // One entry point for typed text, USB scanner text and the device scanner
  const handle = useCallback(async (raw) => {
    const text = String(raw || '').trim();
    if (!text) return;
    const fromCode = orderFromCode(text);
    if (fromCode) {
      setQ('');
      // A slip's order: open it (a misread or a deleted ticket falls through to the search)
      const ok = await api(`/api/tickets/${fromCode}`).then((t) => Boolean(t?.id)).catch(() => false);
      if (ok) return open({ orderId: fromCode });
      setErr(`Scanned ticket ${fromCode.slice(-6)} isn't open today. Scan again, or type the plate.`);
      return;
    }
    // Short ticket ref printed on the slip (last 6 of the order id)
    const ref = text.toUpperCase().replace(/\s+/g, '');
    const byRef = /^[0-9A-Z]{6}$/.test(ref) && (queue || []).find((t) => String(t.id).toUpperCase().endsWith(ref));
    if (byRef) { setQ(''); return open({ orderId: byRef.id }); }
    if (looksLikePlate(text) && !/^\d{7,}$/.test(text)) {
      setQ('');
      return open({ plate: plateKey(text.replace(/\s+/g, '')) });
    }
    setBusy('search'); setErr(''); setSel(null); setInfo(null); setTicket(null);
    try {
      const d = await api(`/api/search?q=${encodeURIComponent(text)}`);
      setResults(d.results || []);
    } catch (e) { setErr(e.message); } finally { setBusy(''); }
  }, [api, open, queue]);

  // Device scanner (built-in or USB through Clover)
  useEffect(() => { setSideButton('barcode'); }, []);
  useEffect(() => onScan((code) => handle(code)), [handle]);

  // USB scanners that type like a keyboard: catch them even when the search
  // box isn't focused (fast keys ending in Enter)
  useEffect(() => {
    let buf = ''; let last = 0;
    const onKey = (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const now = Date.now();
      if (now - last > 80) buf = '';
      last = now;
      if (e.key === 'Enter') { if (buf.length >= 6) handle(buf); buf = ''; return; }
      if (e.key.length === 1) buf += e.key;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handle]);

  const refresh = async () => {
    if (!sel) return;
    await open({ plate: sel.plate, orderId: sel.orderId });
    loadQueue();
  };

  // ---------- Actions ----------
  // All payments happen in Clover: the ticket opens in Clover's Register
  // (cash with the drawer and change, card, split, tips), or Clover's card
  // screen for a quick card-only payment. WashPass never records money itself.
  const pay = async (how = 'register') => {
    if (!ticket?.id) return;
    if (!onDev) { say('Take payment on the Clover: Orders, then this plate.'); return; }
    setBusy('pay'); setErr('');
    let r;
    if (how === 'register' && canOpenRegister()) {
      const id = ticket.id, plateNow = sel?.plate;
      await payInRegister(id);
      // Back from Register: paid → ready for the next car; not paid → show the ticket
      let paid = false;
      for (let i = 0; i < 4 && !paid; i++) {
        const t = await api(`/api/tickets/${id}`).catch(() => null);
        paid = Boolean(t?.paid);
        if (!paid && i < 3) await new Promise((r) => setTimeout(r, 1000));
      }
      setBusy(''); loadQueue();
      if (paid) { say(`✓ ${showPlate(plateNow)} paid. Ready for the next car.`); clear(); }
      else await open({ plate: plateNow, orderId: id });
      return;
    }
    r = await payOnDevice(ticket.id, how === 'card' && canPayCard() ? due : null);
    setBusy('');
    if (r && r.ok) { say(`${showPlate(ticket.plate)} paid`); loadQueue(); setTimeout(clear, 1200); }
    else if (r && r.cancelled) say('Payment cancelled');
    else setErr(r?.error || 'Payment did not go through.');
  };

  joinRef.current = join;
  const contactOk = (j) => /\S+@\S+\.\S+/.test(j?.email || '') || String(j?.phone || '').replace(/\D/g, '').length >= 10;
  const termsFor = (p) => {
    const day = new Date().getDate();
    const sfx = [, 'st', 'nd', 'rd'][day % 10 > 3 || Math.floor(day / 10) === 1 ? 0 : day % 10] || 'th';
    return `${p.name}: ${money(p.amount)} today, then ${money(p.amount)} every month around the ${day}${sfx}, charged automatically to this card until I cancel. I can cancel anytime at the counter; cancelling stops future charges and already-paid time isn't refunded.`;
  };

  // The joining ticket already holds this plan's first month: charge that order.
  // Otherwise ring the first month on its own sign-up order.
  const ownsPlan = (plan) => Boolean(ticket && !ticket.paid && ticket.joinPlan === plan.name && (ticket.lines || []).some((l) => /- first month/i.test(l.name)));
  const signupFor = (plan) => (ownsPlan(plan)
    ? api('/api/counter', { method: 'POST', body: JSON.stringify({ action: 'prepJoin', orderId: ticket.id }) })
    : api('/api/counter', { method: 'POST', body: JSON.stringify({ action: 'signupOrder', plate: sel.plate, planId: plan.id }) }));

  // "Didn't join": a joining ticket that holds the first month goes back to a
  // plain wash ticket (same wash, size and mats); older ones just show Pay
  const didntJoin = async () => {
    if (!ticket || !(ticket.lines || []).some((l) => /- first month/i.test(l.name))) { setSkipJoin(true); return; }
    setErr(''); setBusy('unjoin');
    try {
      const r = await api('/api/counter', { method: 'POST', body: JSON.stringify({ action: 'unjoin', orderId: ticket.id }) });
      say(`${showPlate(sel.plate)}: back to a regular wash`);
      await open({ plate: sel.plate, orderId: r.orderId });
      loadQueue();
    } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };

  // Test account only: finish the sign-up as if the card was approved
  const demoJoin = async () => {
    const plan = (info?.plans || []).find((p) => p.id === join.planId);
    if (!plan) return;
    setErr(''); setJoin((j) => ({ ...j, step: 'saving' }));
    try {
      const agreement = { terms: termsFor(plan), signature: join.signature };
      const orderId = ticket && !ticket.paid && ticket.tag !== 'MEMBER' ? ticket.id : null;
      const r = await api('/api/counter', { method: 'POST', body: JSON.stringify({ action: 'demoJoin', plate: sel.plate, planId: plan.id, name: join.name, phone: join.phone, email: join.email || undefined, orderId, agreement }) });
      say(`${showPlate(sel.plate)} is now a member (demo)`);
      const done = { step: 'done', plan: r.plan, amount: r.amount, nextCharge: r.nextCharge, card: 'demo card', signed: Boolean(r.agreementSaved), warn: r.replaceError || null, welcome: r.welcome, demo: true };
      await open({ plate: sel.plate, orderId: r.memberTicket?.orderId || null });
      setJoin(done);
      loadQueue();
    } catch (e) { setJoin((j) => ({ ...j, step: 'sign' })); setErr(e.message); }
  };

  // Test account only: three demo members (member, washed today, card declined)
  const seedDemo = async () => {
    setErr(''); setBusy('seed');
    try {
      const r = await api('/api/counter', { method: 'POST', body: JSON.stringify({ action: 'demoSeed' }) });
      say(`Demo members ready: ${r.seeded.join(', ')}`);
      loadQueue();
    } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };

  const startJoin = async () => {
    const plan = (info?.plans || []).find((p) => p.id === join?.planId);
    if (!plan) return;
    if (!onDev || !onCloverDevice()) { setErr('Starting a membership needs the card reader on the Clover device.'); return; }
    if (!join.signature) { setErr('Have the customer sign first.'); return; }
    const agreement = { terms: termsFor(plan), signature: join.signature };
    setErr('');
    let token = null; let paidInStore = join.paidInStore || null; let last4 = '';
    if (paidInStore) {
      // First month already paid on an earlier try: only save the card now
      setJoin((j) => ({ ...j, step: 'dip2' }));
      const card = await saveCardOnDevice();
      if (!card?.ok || !card.token) { setJoin((j) => ({ ...j, step: 'dip2fail' })); setErr(card?.error || 'Card not saved. Try again.'); return; }
      token = card.token;
    } else if (canJoinCharge()) {
      // One tap: Clover saves the card, then charges the first month to it
      setJoin((j) => ({ ...j, step: 'dip' }));
      let so;
      try { so = await signupFor(plan); }
      catch (e) { setJoin((j) => ({ ...j, step: 'sign' })); setErr(e.message); return; }
      const sale = await joinChargeOnDevice(so.orderId, so.amount, `join-${sel.plate}`.slice(0, 32));
      if (!sale?.ok || !sale.token) {
        if (sale?.ok && sale.paymentId) { paidInStore = { orderId: so.orderId, paymentId: sale.paymentId }; setJoin((j) => ({ ...j, step: 'dip2fail', paidInStore })); setErr('First month is paid, but Clover did not return the saved card. Tap Try again to save it (no second charge).'); return; }
        // Nothing charged: remove the empty sign-up order
        if (!ownsPlan(plan)) api('/api/counter', { method: 'POST', body: JSON.stringify({ action: 'dropOrder', orderId: so.orderId }) }).catch(() => {});
        const noVault = /not enabled|vault/i.test(sale?.error || '');
        setJoin((j) => ({ ...j, step: 'sign', noVault }));
        setErr(noVault ? 'This Clover account can\'t save cards at the counter yet. Nothing was charged. Use "Sign up on their phone" below.' : (sale?.error || 'Card not charged. Try again.'));
        return;
      }
      paidInStore = { orderId: so.orderId, paymentId: sale.paymentId };
      token = sale.token; last4 = sale.last4 || '';
    } else if (canSaleOrder()) {
      // 1. First month as an in-store card sale on its own Clover order
      setJoin((j) => ({ ...j, step: 'dip' }));
      let so;
      try { so = await signupFor(plan); }
      catch (e) { setJoin((j) => ({ ...j, step: 'sign' })); setErr(e.message); return; }
      const sale = await saleOrderOnDevice(so.orderId, so.amount, `join-${sel.plate}`.slice(0, 32));
      if (!sale?.ok) { setJoin((j) => ({ ...j, step: 'sign' })); setErr(sale?.error || 'Card not charged. Try again.'); return; }
      paidInStore = { orderId: so.orderId, paymentId: sale.paymentId };
      token = sale.token || null; last4 = sale.last4 || '';
      // 2. Clover didn't hand back a saved card with the sale: one more tap to save it for monthly billing
      if (!token) {
        setJoin((j) => ({ ...j, step: 'dip2' }));
        const card = await saveCardOnDevice();
        if (!card?.ok || !card.token) { setJoin((j) => ({ ...j, step: 'dip2fail', paidInStore })); setErr(`First month is paid (order ${so.orderId.slice(-6)}), but the card wasn't saved for monthly billing: ${card?.error || 'try again'}.`); return; }
        token = card.token;
      }
    } else {
      // Older app build: save the card, first month charged online
      setJoin((j) => ({ ...j, step: 'dip' }));
      const card = await saveCardOnDevice();
      if (!card?.ok || !card.token) { setJoin((j) => ({ ...j, step: 'sign' })); setErr(card?.error || 'Card not saved. Try again.'); return; }
      token = card.token;
    }
    setJoin((j) => ({ ...j, step: 'saving' }));
    try {
      const convert = paidInStore && ticket && ticket.id === paidInStore.orderId ? ticket.id : null;
      const replace = !convert && ticket && !ticket.paid && ticket.id && ticket.tag !== 'MEMBER' ? ticket.id : null;
      const r = await api('/api/counter', { method: 'POST', body: JSON.stringify({ action: 'joinToken', token, plate: sel.plate, planId: plan.id, name: join.name, phone: join.phone, email: join.email || undefined, replaceOrderId: replace, convertOrderId: convert, paidInStore, agreement }) });
      const done = { step: 'done', plan: r.plan, amount: r.amount, nextCharge: r.nextCharge, card: r.receipt?.card || (last4 ? `card ending ${last4}` : null), signed: Boolean(r.agreementSaved), warn: r.subscriptionError || r.replaceError || null };
      say(`${showPlate(sel.plate)} is now a member`);
      await open({ plate: sel.plate, orderId: r.memberTicket?.orderId || null });
      setJoin(done);
      loadQueue();
    } catch (e) { setJoin((j) => ({ ...j, step: paidInStore ? 'dip2fail' : 'sign', paidInStore })); setErr(paidInStore ? `First month is paid, but the membership didn't start: ${e.message}. Don't charge again; tap Start membership to retry.` : e.message); }
  };

  // Customer signs up on their own phone (Clover's secure card page): QR code,
  // then wait for the membership and swap today's wash ticket for a member wash
  const phoneJoin = async () => {
    setErr('');
    try {
      const { url } = await api('/api/join', { method: 'PUT', body: JSON.stringify({ plate: sel.plate, planId: join.planId }) });
      const qr = await QRCode.toDataURL(url, { width: 420, margin: 1, color: { dark: '#0c2236', light: '#ffffff' } });
      const qrId = Date.now();
      setJoin((j) => ({ ...j, step: 'qr', qr, qrId }));
      const plate = sel.plate; const orderId = ticket && !ticket.paid ? ticket.id : null;
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        if (joinRef.current?.qrId !== qrId || joinRef.current.step !== 'qr' || selRef.current?.plate !== plate) return;
        const d = await api(`/api/lookup?plate=${encodeURIComponent(plate)}`).catch(() => null);
        if (d?.status === 'member') {
          const r = orderId ? await api('/api/counter', { method: 'POST', body: JSON.stringify({ action: 'memberSwap', plate, orderId }) }).catch((e) => ({ warn: e.message })) : null;
          say(`${showPlate(plate)} is now a member`);
          const done = { step: 'done', plan: d.membership?.planName, amount: d.membership?.amount, nextCharge: d.membership?.nextCharge, card: null, signed: false, warn: r?.warn || null };
          await open({ plate, orderId: r?.memberTicket?.orderId || null });
          setJoin(done);
          loadQueue();
          return;
        }
      }
    } catch (e) { setErr(e.message); }
  };

  const updateCard = async () => {
    if (!onDev || !onCloverDevice()) { setErr('Updating the card needs the card reader on the Clover device.'); return; }
    setBusy('card'); setErr('');
    const card = await saveCardOnDevice();
    if (!card?.ok || !card.token) { setBusy(''); setErr(card?.error || 'Card not saved.'); return; }
    try {
      const r = await api('/api/counter', { method: 'POST', body: JSON.stringify({ action: 'updateCardToken', token: card.token, plate: sel.plate }) });
      if (r.info) setInfo(r.info);
      say(r.restarted ? 'New card saved, membership back on' : 'New card saved');
    } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };

  const cancelMembership = async () => {
    setBusy('cancel'); setErr('');
    try {
      const d = await api('/api/membership', { method: 'POST', body: JSON.stringify({ plate: sel.plate, action: 'cancel' }) });
      setInfo(d); setConfirmCancel(false); say('Membership cancelled. No more monthly charges.');
    } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };

  const saveNote = async () => {
    setBusy('note'); setErr('');
    try {
      await api('/api/notes', { method: 'POST', body: JSON.stringify({ plate: sel.plate, note }) });
      setInfo((i) => (i ? { ...i, careNote: note || null } : i)); setNote(null); say('Note saved');
    } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };

  const reprint = () => {
    if (!ticket) return;
    const jp = (info?.plans || []).find((x) => x.name === ticket.joinPlan);
    const slip = { orderId: ticket.id, plate: ticket.plate, pkg: ticket.lines.filter((l) => !l.refunded).map((l) => l.name).join(' · '), due: ticket.total ?? ticket.beforeTax, tag: ticket.tag, time: ticket.created, care: info?.careNote || null, note: '',
      paid: Boolean(ticket.paid), join: ticket.paid ? null : ticket.joinPlan || null, joinPrice: jp ? money(jp.amount) : null };
    { const why = printSlipWhy(slipForDevice(slip, 'Car Wash')); say(why ? `Couldn't print: ${why}` : 'Slip sent to printer'); }
  };

  // ---------- PIN ----------
  if (pin === null) return null;
  if (!pin && devAuth.device === null) return null; // checking who is signed in on the device
  if (!pin) {
    return (
      <main className="ct-lock">
        <form className="ct-card" onSubmit={async (e) => {
          e.preventDefault();
          setErr('');
          try {
            const r = await fetch('/api/pin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: pinIn }) });
            const d = await r.json();
            if (!d.ok) { setErr(d.error || 'Wrong PIN, try again.'); setPinIn(''); return; }
            try { localStorage.setItem('wp_pin', d.token || pinIn); localStorage.setItem('wp_role', d.role || 'staff'); localStorage.setItem('wp_name', d.name || ''); } catch {}
            setPin(d.token || pinIn); setPinIn('');
          } catch { setErr('No connection. Check the Wi-Fi and try again.'); }
        }}>
          <h1>Counter · Enter your PIN</h1>
          {err && <p className="ct-err" role="alert">{err}</p>}
          {devAuth.error && !err && <p className="ct-sub">{devAuth.error}</p>}
          <input className="ct-field" type="password" inputMode="numeric" autoFocus value={pinIn} onChange={(e) => setPinIn(e.target.value)} aria-label="Staff PIN" />
          <button className="ct-go" type="submit" disabled={!pinIn}>Unlock</button>
        </form>
      </main>
    );
  }

  const unpaid = (queue || []).filter((t) => !t.paid);
  const paidList = (queue || []).filter((t) => t.paid).slice(0, day ? 500 : 12);
  const status = info?.status;
  const m = info?.membership;
  const L = info?.loyaltyWashes || 10;
  const freeReady = status !== 'member' && (info?.punches || 0) >= L;
  const due = ticket ? (ticket.total ?? ticket.beforeTax) : null;
  // Greeter sent this car to join: the membership is the sale, not the wash
  const joining = Boolean(ticket?.joinPlan && !ticket.paid && info && (info.status === 'new' || info.status === 'regular'));

  return (
    <div className="ct">
      <OfflineBar s={net} />
      {net.offline && (
        <div className="ct-offline">
          <p><b>No internet.</b> Ring each car up in Clover Register: pick the wash from the slip (members: <b>Member Wash $0</b>). Cash and cards still work there. WashPass catches up when the internet is back.</p>
          {onDev && canOpenRegister() && <button type="button" className="ct-pay" onClick={() => payInRegister('')}>Open Clover Register</button>}
          <form onSubmit={(e) => { e.preventDefault(); const v = plateKey(e.currentTarget.plate.value.trim().toUpperCase().replace(/\s+/g, '')); const k = (localLookup(v) || {}); setOffHit(v ? { plate: v, status: k.status, plan: k.membership?.planName, covers: k.membership?.covers } : null); }}>
            <input name="plate" className="ct-field" placeholder="Check a plate (members list on this device)" autoCapitalize="characters" />
          </form>
          {offHit && <p>{offHit.plate}: {offHit.status === 'member' ? <b>Member · {offHit.plan}{offHit.covers ? ` (covers ${offHit.covers})` : ''}</b> : offHit.status === 'payfail' ? <b>Membership payment failed: charge regular price</b> : 'Not a member'}</p>}
        </div>
      )}
      <header className="ct-bar">
        <div className="ct-brand"><i />WashPass <span>Counter</span></div>
        <div className="ct-bar-r">
          {!day && <a className="ct-ghost" href="/queue" aria-label="Return keys">🔑 {(queue || []).filter((t) => !t.keys).length}</a>}
          <details className="ct-menu">
            <summary className="ct-ghost" aria-label="Menu">☰</summary>
            <div className="ct-menu-list">
              <a href="/queue">🔑 Return keys</a>
              <a href="/?view=reports">📅 Past days and reports</a>
              <a href="/members">Members</a>
              {onDev && <button type="button" onClick={() => { setDeviceRole('greeter'); window.location.replace('/?device=clover'); }}>Use this device as the greeter</button>}
              {onDev && <button type="button" onClick={() => exitToClover()}>⏏ Exit to Clover home</button>}
                  <DemoMenu />
                  <AboutLine />
              {!devAuth.device && <button type="button" onClick={() => { try { localStorage.removeItem('wp_pin'); } catch {} setPin(''); }}>🔒 Lock</button>}
            </div>
          </details>
        </div>
      </header>

      <div className={'ct-main' + (sel || results ? ' open' : '')}>
        {/* Left: scan / search and today's tickets */}
        <aside className="ct-left">
          <form className="ct-search" onSubmit={(e) => { e.preventDefault(); handle(q); }}>
            <input ref={inputRef} className="ct-field" autoFocus value={q} onChange={(e) => setQ(e.target.value)}
              inputMode={onDev && !kb ? 'none' : 'text'} onPointerDown={() => setKb(true)} onBlur={() => setKb(false)}
              placeholder="Scan slip, or plate / name / phone" aria-label="Scan or search" autoCapitalize="characters" autoComplete="off" />
            <button className="ct-go" type="submit" disabled={!q.trim() || busy === 'search'}>{busy === 'search' ? '…' : 'Find'}</button>
          </form>
          {onDev && onCloverDevice() && (
            <button type="button" className="ct-scan" onClick={() => { if (!startScanOnDevice()) say('Scanner not available on this device'); }}>Scan slip barcode</button>
          )}

          <div className="ct-day"><DayPicker value={day} onChange={(d) => { setDay(d); }} /></div>
          {day && queue.length > 0 && (
            <p className="ct-sum">
              {queue.length} cars · {money(queue.filter((t) => t.paid).reduce((a, t) => a + (t.total || 0), 0))} paid · {queue.filter((t) => t.tag === 'MEMBER').length} member washes
            </p>
          )}
          <h3 className="ct-h">{day ? `Not paid · ${dayLabel(day)}` : 'Waiting to pay'} <b>{unpaid.length}</b></h3>
          <div className="ct-list">
            {unpaid.length === 0 && <p className="ct-empty">{day ? 'Everything that day was paid.' : 'No unpaid tickets.'}</p>}
            {unpaid.map((t) => (
              <button type="button" key={t.id} className={`ct-row ${sel?.orderId === t.id ? 'on' : ''}`} onClick={() => open({ orderId: t.id })}>
                <span className="ct-plate">{showPlate(t.plate)}</span>
                <span className="ct-sub">{t.wash || '—'} · {clock(t.time)}{t.tag === 'MEMBER' ? ' · member' : t.joinPlan && !t.paid ? ` · joining ${t.joinPlan}` : t.total ? ` · ${money(t.total)}` : ''}</span>
              </button>
            ))}
          </div>
          {paidList.length > 0 && (
            <details className="ct-paid" open={Boolean(day)}>
              <summary>{day ? 'Paid' : 'Paid today'} ({(queue || []).filter((t) => t.paid).length})</summary>
              {paidList.map((t) => (
                <button type="button" key={t.id} className="ct-row small" onClick={() => open({ orderId: t.id })}>
                  <span className="ct-plate">{showPlate(t.plate)}</span><span className="ct-sub">{t.tag === 'MEMBER' ? 'member' : money(t.total)} · {clock(t.time)}</span>
                </button>
              ))}
            </details>
          )}
        </aside>

        {/* Right: the car */}
        <section className="ct-right">
          {err && <div className="ct-err" role="alert">{err}</div>}

          {results && (
            <div className="ct-card">
              <h2>{results.length ? 'Pick the customer' : 'Nobody found'}</h2>
              {results.map((r, i) => (
                <div key={i} className="ct-result">
                  <div><b>{r.name || 'No name'}</b> <span className="ct-sub">{[r.phone, r.email].filter(Boolean).join(' · ')}</span></div>
                  <div className="ct-chips">
                    <button type="button" className="ct-chip" onClick={() => open({ plate: r.plate })}>{showPlate(r.plate)}{r.membership?.planName ? ` · ${r.membership.planName}` : ''}</button>
                  </div>
                </div>
              ))}
              <button type="button" className="ct-ghost dark" onClick={clear}>Close</button>
            </div>
          )}

          {!sel && !results && (
            <div className="ct-idle">
              <div className="ct-idle-big">Scan the slip</div>
              <p>Or type the plate, a name or a phone number, or tap a car in the list.</p>
              {demoMode && (
                <p style={{ marginTop: 16 }}>
                  <button type="button" className="ct-ghost dark" onClick={seedDemo} disabled={busy === 'seed'}>🧪 Add demo members (DEMO1, DEMO2, DEMO3)</button>
                  <br /><small>Test account only. DEMO1 is a member, DEMO2 already washed today, DEMO3's card was declined.</small>
                </p>
              )}
            </div>
          )}

          {sel && (
            <div className="ct-car">
              <div className="ct-head">
                <div>
                  <div className="ct-bigplate">{showPlate(sel.plate)}</div>
                  <div className="ct-sub">{info?.customer?.name || (info ? 'No name on file' : busy === 'open' ? 'Loading…' : '')}{info?.customer?.phone ? ` · ${info.customer.phone}` : ''}</div>
                </div>
                <div className="ct-badges">
                  {status === 'member' && <span className="ct-badge ok">Member · {m?.planName}</span>}
                  {status === 'payfail' && <span className="ct-badge bad">Card declined</span>}
                  {status === 'regular' && m?.cancelled && <span className="ct-badge">Cancelled {dayName(m.ended)}</span>}
                  {(status === 'regular' && !m?.cancelled || status === 'new') && <span className="ct-badge">Not a member</span>}
                  {status === 'unknown' && <span className="ct-badge bad">Couldn't check membership</span>}
                </div>
                <button type="button" className="ct-x" onClick={clear} aria-label="Close">✕</button>
              </div>

              {/* Things to say or know, in order of importance */}
              {info && (
                <div className="ct-mention">
                  {joining && !skipJoin && <p className="good"><b>Joining {ticket.joinPlan}.</b> {join ? 'Today\'s wash is included.' : 'Tap Start, then have them sign and dip their card. Today\'s wash is included.'}</p>}
                  {status === 'payfail' && <p className="bad"><b>Monthly charge was declined.</b> Ask for a new card, then tap Update card. Their membership turns back on.</p>}
                  {info.memberWashUsed && ticket?.tag !== 'MEMBER' && <p className="bad"><b>Already used today's member wash</b> ({info.memberWashesToday}/{info.dailyLimit}). This one is at the regular price.</p>}
                  {freeReady && <p className="good"><b>Free wash earned!</b> {info.punches} of {L} washes. Tell them it's on the house.</p>}
                  {info.careNote && <p className="note"><b>Note:</b> {info.careNote}</p>}
                  {status !== 'member' && status !== 'payfail' && info.history?.pitch && (
                    <p className="pitch"><b>Membership pitch:</b> about {money(info.history.pitch.monthlySpend)} a month on washes. {info.history.pitch.planName} is {money(info.history.pitch.amount)}/month{info.history.pitch.saves > 0 ? `, saves ${money(info.history.pitch.saves)}` : ''}.</p>
                  )}
                  {status !== 'member' && !freeReady && !joining && <p className="muted">Loyalty: {info.punches || 0} of {L}{info.pendingPunches ? ` (+${info.pendingPunches} today)` : ''}</p>}
                  {status === 'member' && m?.nextCharge && <p className="muted">Next charge {money(m.amount)} on {dayName(m.nextCharge)} · member since {dayName(m.since)}</p>}
                </div>
              )}

              {/* Today's ticket */}
              {joining && !skipJoin ? (() => {
                const jp = (info.plans || []).find((p) => p.name === ticket.joinPlan);
                // New joining tickets carry the first month on the order itself
                if ((ticket.lines || []).some((l) => /- first month/i.test(l.name))) return (
                  <div className="ct-ticket">
                    <div className="ct-ticket-h"><span>Today · joining</span><span className="ct-paidtag">Not paid</span></div>
                    {ticket.lines.map((l, i) => <div key={i} className={`ct-line ${l.price === 0 ? 'disc' : ''}`}><span>{l.price === 0 ? `${l.name} · today's wash, included` : l.name}</span><span>{money(l.price * l.qty)}</span></div>)}
                    <div className="ct-line total"><span>{ticket.total != null ? 'Charge today' : 'Before tax'}</span><span>{money(due)}</span></div>
                  </div>
                );
                return (
                  <div className="ct-ticket">
                    <div className="ct-ticket-h"><span>Today · joining</span><span className="ct-paidtag">Not paid</span></div>
                    <div className="ct-line"><span>{ticket.joinPlan} · first month</span><span>{jp ? money(jp.amount) : ''}</span></div>
                    <div className="ct-line disc"><span>{(ticket.lines || []).filter((l) => !/mat/i.test(l.name))[0]?.name || 'Wash'} · included</span><span>$0.00</span></div>
                    {(() => {
                      const mats = (ticket.lines || []).filter((l) => /mat/i.test(l.name));
                      const wash = (ticket.lines || []).filter((l) => !/mat/i.test(l.name))[0];
                      const pk = wash && (info.packages || []).find((p) => wash.name.startsWith(p.name));
                      const sizeUp = wash && pk ? Math.max(0, wash.price - pk.price) : 0;
                      const extra = mats.reduce((t, l) => t + l.price * l.qty, 0) + sizeUp;
                      return extra > 0 ? <div className="ct-line"><span>Size / floor mats (stay on the member ticket)</span><span>{money(extra)}</span></div> : null;
                    })()}
                    <div className="ct-line total"><span>Charge today</span><span>{jp ? money(jp.amount) : ''}</span></div>
                  </div>
                );
              })() : ticket ? (
                <div className="ct-ticket">
                  <div className="ct-ticket-h">
                    <span>Ticket · {clock(ticket.created)}</span>
                    <span className={`ct-paidtag ${ticket.paid ? 'ok' : ''}`}>{ticket.paid ? 'Paid' : 'Not paid'}</span>
                  </div>
                  {ticket.lines.map((l, i) => <div key={i} className="ct-line"><span>{l.name}</span><span>{money(l.price * l.qty)}</span></div>)}
                  {ticket.discounts.map((d, i) => <div key={`d${i}`} className="ct-line disc"><span>{d.name}</span><span>{d.amount != null ? `−${money(Math.abs(d.amount))}` : `−${d.percentage}%`}</span></div>)}
                  <div className="ct-line total"><span>{ticket.total != null ? 'Total' : 'Before tax'}</span><span>{money(due)}</span></div>
                  {ticket.paid && ticket.payments.map((p, i) => <div key={`p${i}`} className="ct-sub">{p.tender}{p.card ? ` · ${p.card}` : ''} · {money(p.amount)}</div>)}
                </div>
              ) : info && <div className="ct-ticket empty">No ticket today for this car.</div>}

              {/* Actions */}
              {info && !join && note === null && !confirmCancel && (
                <div className="ct-actions">
                  {ticket && !ticket.paid && (!joining || skipJoin) && (
                    <>
                      <button type="button" className="ct-pay" onClick={() => pay('register')} disabled={busy === 'pay'}>
                        {busy === 'pay' ? 'In Clover…' : onDev ? `Pay ${money(due)} in Clover` : `Pay ${money(due)} in Clover Orders`}
                      </button>
                      {onDev && canPayCard() && (
                        <div className="ct-row2">
                          <button type="button" className="ct-ghost dark" onClick={() => pay('card')} disabled={busy === 'pay'}>Card only (fast)</button>
                        </div>
                      )}
                    </>
                  )}
                  {(status === 'new' || status === 'regular') && (info.plans || []).length > 0 && (
                    <button type="button" className={joining && !skipJoin ? 'ct-pay' : 'ct-join'} onClick={() => setJoin({ step: 'pick', planId: (ticket?.joinPlan && info.plans.find((p) => p.name === ticket.joinPlan)?.id) || (info.history?.pitch ? (info.plans.find((p) => p.name === info.history.pitch.planName)?.id) : null), name: info.customer?.name || '', phone: info.customer?.phone || '', email: info.customer?.email || '' })}>
                      {joining && !skipJoin ? `Start ${ticket.joinPlan}` : 'Start membership'}
                    </button>
                  )}
                  {joining && !skipJoin && <button type="button" className="linkbtn" style={{ display: 'block', margin: '6px auto' }} onClick={didntJoin}>Didn&apos;t join? Charge today&apos;s wash instead</button>}
                  <div className="ct-row2">
                    {(status === 'payfail' || status === 'member') && <button type="button" className="ct-ghost dark" onClick={updateCard} disabled={busy === 'card'}>{busy === 'card' ? 'Dip the new card…' : 'Update card'}</button>}
                    <button type="button" className="ct-ghost dark" onClick={() => setNote(info.careNote || '')}>{info.careNote ? 'Edit note' : 'Add note'}</button>
                    {onDev && onCloverDevice() && ticket && <button type="button" className="ct-ghost dark" onClick={reprint}>Reprint slip</button>}
                    {(status === 'member' || status === 'payfail') && <button type="button" className="ct-ghost dark danger" onClick={() => setConfirmCancel(true)}>Cancel membership</button>}
                    <button type="button" className="ct-ghost dark" onClick={refresh}>Refresh</button>
                  </div>
                </div>
              )}

              {/* Start membership */}
              {join && join.step === 'qr' && join.qr && (
                <div className="ct-join-box" style={{ textAlign: 'center' }}>
                  <h3>Sign up on their phone · {showPlate(sel.plate)}</h3>
                  <img src={join.qr} alt="Sign-up QR code" style={{ width: 260, maxWidth: '80%', display: 'block', margin: '8px auto' }} />
                  <p className="ct-sub">Customer scans with their phone camera and enters their card on Clover&apos;s secure page. This screen updates by itself when they finish.</p>
                  {err && <div className="ct-sub" style={{ color: 'var(--bad, #c0392b)', fontWeight: 600 }}>{err}</div>}
                  <button type="button" className="ct-ghost dark" onClick={() => setJoin((j) => ({ ...j, step: 'pick', qr: null, qrId: null }))}>Back</button>
                </div>
              )}
              {join && join.step !== 'done' && join.step !== 'qr' && (
                <div className="ct-join-box">
                  <h3>Start membership · {showPlate(sel.plate)}</h3>
                  <div className="ct-plans">
                    {(info?.plans || []).map((p) => (
                      <button type="button" key={p.id} className={`ct-plan ${join.planId === p.id ? 'on' : ''}`} onClick={() => setJoin((j) => ({ ...j, planId: p.id }))} disabled={join.step !== 'pick'}>
                        <b>{p.name}</b><span>{money(p.amount)}/mo</span>
                      </button>
                    ))}
                  </div>
                  <div className="ct-two">
                    <input className="ct-field" placeholder="Name (optional)" value={join.name} onChange={(e) => setJoin((j) => ({ ...j, name: e.target.value }))} disabled={join.step !== 'pick'} />
                    <input className="ct-field" placeholder="Mobile" inputMode="tel" value={join.phone} onChange={(e) => setJoin((j) => ({ ...j, phone: e.target.value }))} disabled={join.step !== 'pick'} />
                  </div>
                  <input className="ct-field" style={{ width: '100%', marginTop: 8 }} placeholder="Email" type="email" inputMode="email" autoCapitalize="off" value={join.email || ''} onChange={(e) => setJoin((j) => ({ ...j, email: e.target.value.trim() }))} disabled={join.step !== 'pick'} />
                  <p className="ct-sub" style={{ margin: '4px 0 0' }}>Email or mobile is required, so we can reach them if the card is declined.</p>
                  {join.planId && (() => {
                    const p = info.plans.find((x) => x.id === join.planId);
                    return (
                      <>
                        <p className="ct-terms">
                          Customer agrees: <b>{termsFor(p)}</b>
                          {ticket && !ticket.paid && ticket.tag !== 'MEMBER' ? ' Today\'s wash is included: the wash ticket is replaced by a $0 member wash, so only the first month is charged.' : ''}
                        </p>
                        {join.step !== 'pick' && <SignaturePad onChange={(sig) => setJoin((j) => ({ ...j, signature: sig }))} />}
                      </>
                    );
                  })()}
                  {err && <div className="ct-sub" style={{ color: 'var(--bad, #c0392b)', fontWeight: 600, margin: '8px 0' }}>{err}</div>}
                  {join.planId && ['pick', 'sign'].includes(join.step) && (
                    <button type="button" className={join.noVault ? 'ct-pay' : 'ct-ghost dark'} style={{ width: '100%', margin: '6px 0' }} onClick={phoneJoin}>Sign up on their phone (QR code)</button>
                  )}
                  {info?.demoMode && join.step === 'sign' && (
                    <button type="button" className="ct-ghost dark" style={{ width: '100%', margin: '6px 0', borderStyle: 'dashed' }} disabled={!join.signature} onClick={demoJoin}>
                      🧪 Demo sign-up: card approved (test account, no charge)
                    </button>
                  )}
                  <div className="ct-row2">
                    <button type="button" className="ct-ghost dark" onClick={() => (join.step === 'sign' ? setJoin((j) => ({ ...j, step: 'pick', signature: null })) : setJoin(null))} disabled={!['pick', 'sign'].includes(join.step)}>Back</button>
                    {join.step === 'pick' ? (
                      <button type="button" className="ct-join" onClick={() => setJoin((j) => ({ ...j, step: 'sign' }))} disabled={!join.planId || !contactOk(join)}>Customer signs</button>
                    ) : (
                      <button type="button" className="ct-join" onClick={startJoin} disabled={!join.signature || !['sign', 'dip2fail'].includes(join.step)}>
                        {join.step === 'dip' ? 'Tap, dip or swipe the card…' : join.step === 'dip2' ? 'Tap the card once more to save it…' : join.step === 'saving' ? 'Starting membership…' : join.step === 'dip2fail' ? 'Save card (already paid)' : 'Agreed · Dip card'}
                      </button>
                    )}
                  </div>
                </div>
              )}
              {join && join.step === 'done' && (
                <div className="ct-done">
                  <b>Member: {join.plan}</b> · {money(join.amount)} {join.demo ? 'first month (demo, nothing charged)' : 'charged'}{join.card ? ` on ${join.card}` : ''}. Next charge {dayName(join.nextCharge)}.{join.signed ? ' Signed agreement saved.' : ''}
                  {join.warn && <div className="ct-sub">Check in Clover: {join.warn}</div>}
                  {join.welcome && (
                    <div style={{ margin: '10px 0', padding: 12, borderRadius: 10, background: '#fff', border: '1px solid #d6dde5', color: '#0c2236', textAlign: 'left' }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}>WELCOME EMAIL{join.demo ? ' (PREVIEW)' : ''} · to {join.welcome.to}</div>
                      <div style={{ fontWeight: 700, margin: '4px 0' }}>{join.welcome.subject}</div>
                      <div style={{ whiteSpace: 'pre-wrap', fontSize: 14 }}>{join.welcome.body}</div>
                    </div>
                  )}
                  <button type="button" className="ct-ghost dark" onClick={() => setJoin(null)}>OK</button>
                </div>
              )}

              {note !== null && (
                <div className="ct-join-box">
                  <h3>Note for {showPlate(sel.plate)}</h3>
                  <textarea className="ct-field" rows={3} maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Extra attention on the console. Don't open the trunk." autoFocus />
                  <div className="ct-row2">
                    <button type="button" className="ct-ghost dark" onClick={() => setNote(null)}>Back</button>
                    <button type="button" className="ct-join" onClick={saveNote} disabled={busy === 'note'}>Save note</button>
                  </div>
                </div>
              )}

              {confirmCancel && (
                <div className="ct-join-box">
                  <h3>Cancel {m?.planName} for {showPlate(sel.plate)}?</h3>
                  <p>No more monthly charges. Already-paid time isn't refunded here.</p>
                  <div className="ct-row2">
                    <button type="button" className="ct-ghost dark" onClick={() => setConfirmCancel(false)}>Keep it</button>
                    <button type="button" className="ct-ghost dark danger" onClick={cancelMembership} disabled={busy === 'cancel'}>Yes, cancel</button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
      {toast && <div className="ct-toast" role="status">{toast}</div>}
    </div>
  );
}
