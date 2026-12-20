'use client';
import { useEffect, useRef, useState } from 'react';
import { STATES, cleanPlate, maxLen } from '../lib/plates';
import { onHardwareKey } from '../lib/native';

// Camera plate reader. Opens the back camera with a plate-shaped frame; on
// "Read plate" it crops the frame, cleans up the image and reads it on the
// device (tesseract.js). No photos are stored or sent anywhere.

// US plates are about 2:1. The frame is 80% of the video's width.
const FRAME_W = 0.8;
const FRAME_RATIO = 2;

let workerPromise = null;
function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      // All reader files are served from WashPass itself, not a CDN
      const w = await createWorker('eng', 1, {
        workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr',
      });
      await w.setParameters({
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
        tessedit_pageseg_mode: '6', // one block of text: read best on test plates
      });
      return w;
    })().catch((e) => { workerPromise = null; throw e; });
  }
  return workerPromise;
}

// Pick the plate number: the tallest line of 4-8 letters/digits wins, since
// the number is the biggest text on a plate ("Garden State" is smaller).
export function pickPlate(data) {
  const cands = [];
  for (const l of data?.lines || []) {
    const t = String(l.text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const h = (l.bbox?.y1 || 0) - (l.bbox?.y0 || 0);
    if (t.length >= 4 && t.length <= 8) cands.push({ t, h, c: l.confidence || 0 });
  }
  for (const w of data?.words || []) {
    const t = String(w.text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const h = (w.bbox?.y1 || 0) - (w.bbox?.y0 || 0);
    if (t.length >= 2 && t.length <= 8) cands.push({ t, h, c: w.confidence || 0, word: true });
  }
  if (!cands.length) return '';
  // A plate split in two words ("ABC 1234"): join the two tallest neighbours
  const tall = Math.max(...cands.map((c) => c.h));
  const big = cands.filter((c) => c.h >= tall * 0.7);
  const line = big.filter((c) => !c.word).sort((a, b) => b.h - a.h || b.c - a.c)[0];
  if (line) return line.t;
  const joined = big.filter((c) => c.word).map((c) => c.t).join('');
  return joined.length >= 4 ? joined.slice(0, 8) : '';
}

function cropFrame(video) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const w = Math.round(vw * FRAME_W);
  const h = Math.round(w / FRAME_RATIO);
  const x = Math.round((vw - w) / 2);
  const y = Math.round((vh - h) / 2);
  const scale = Math.min(1, 720 / w);
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(video, x, y, w, h, 0, 0, c.width, c.height);
  // Grey and stretch the contrast so dark letters stand out
  const img = g.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  let lo = 255, hi = 0;
  for (let i = 0; i < d.length; i += 4) {
    const v = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0;
    d[i] = v;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    const v = ((d[i] - lo) * 255 / span) | 0;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  g.putImageData(img, 0, 0);
  return c;
}

// The green frame plus a margin (incl. the state name above and below), as a
// JPEG for the plate service. Other cars or plates further out are cut out.
function frameJpeg(video) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const fw = vw * FRAME_W;
  const fh = fw / FRAME_RATIO;
  // Tall enough to include the state name printed above/below the number
  const w = Math.min(vw, fw * 1.3);
  const h = Math.min(vh, fh * 2.4);
  const x = (vw - w) / 2;
  const y = (vh - h) / 2;
  const scale = Math.min(1, 1280 / w);
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  c.getContext('2d').drawImage(video, x, y, w, h, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.88);
}

// One camera stream for the whole visit: reopening the scanner reuses it, so
// Safari doesn't ask for the camera again after every car. It's released when
// WashPass goes to the background.
let shared = null;
function dropStream() { if (shared) { shared.getTracks().forEach((t) => t.stop()); shared = null; } }
async function getStream(fresh = false) {
  if (fresh) dropStream();
  // Clover's own scanner can grab the camera (side button): a muted track
  // looks "live" but shows a frozen picture, so open a new one
  if (shared && shared.getVideoTracks().some((t) => t.readyState === 'live' && !t.muted)) return shared;
  dropStream();
  shared = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
  });
  return shared;
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && shared) { shared.getTracks().forEach((t) => t.stop()); shared = null; }
  });
}

// Agreement between reads: the same plate twice anywhere in the recent
// reads, or three same-length reads that agree letter by letter (one odd
// letter out per position is outvoted).
function agree(reads) {
  const seen = {};
  for (const r of reads) { seen[r.plate] = (seen[r.plate] || 0) + 1; if (seen[r.plate] >= 2) return r; }
  const byLen = {};
  for (const r of reads) (byLen[r.plate.length] ||= []).push(r);
  for (const group of Object.values(byLen)) {
    if (group.length < 3) continue;
    const L = group[0].plate.length;
    let out = '';
    for (let i = 0; i < L; i++) {
      const n = {}; let best = '', bn = 0;
      for (const r of group) { const ch = r.plate[i]; n[ch] = (n[ch] || 0) + 1; if (n[ch] > bn) { bn = n[ch]; best = ch; } }
      if (bn < 2) { out = ''; break; }
      out += best;
    }
    if (out) return { ...group[group.length - 1], plate: out };
  }
  return null;
}

const AUTO_KEY = 'wp-autoscan';
const AUTO_READ_KEY = 'wp-autoread';
export function autoReadOn() { try { return localStorage.getItem(AUTO_READ_KEY) !== '0'; } catch { return true; } }
export function autoScanOn() { try { return localStorage.getItem(AUTO_KEY) === '1'; } catch { return false; } }

export default function PlateScanner({ onRead, onClose, onFind, state, pin, startMode = 'scan' }) {
  // One screen for finding the car: camera or typing, switch with the tabs.
  // The camera keeps running while typing so switching back is instant.
  const [mode, setMode] = useState(startMode);
  const [typed, setTyped] = useState('');
  const [st, setSt] = useState(state);
  const typeRef = useRef(null);
  useEffect(() => { if (mode === 'type') setTimeout(() => typeRef.current?.focus({ preventScroll: true }), 60); }, [mode]);
  const press = (k) => setTyped((p) => (k === 'DEL' ? p.slice(0, -1) : cleanPlate(p + k, st)));
  const submitTyped = (e) => { e?.preventDefault(); const p = cleanPlate(typed, st); if (p.length >= 2) onRead(p, st, { typed: true }); };
  const [auto, setAuto] = useState(autoScanOn);
  const [svc, setSvc] = useState(false); // Plate Recognizer set up?
  const [aspect, setAspect] = useState(null);
  const [hint, setHint] = useState('');
  const busyRef = useRef(false);
  const doneRef = useRef(false);
  const videoRef = useRef(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [miss, setMiss] = useState(false);
  // Read on its own (no tap). Safeguards: wait for the camera to settle,
  // accept a plate only after reading the same plate twice in a row (a
  // partial read like 9JRI20 never wins over 9JRI205), then show it with
  // the picture for a quick check before looking it up.
  const [autoRead, setAutoRead] = useState(autoReadOn);
  const [pending, setPending] = useState(null); // { plate, state, img, auto }
  const [countdown, setCountdown] = useState(0);
  const triesRef = useRef(0);
  const lastRef = useRef(null);
  const readsRef = useRef([]);
  const [seeing, setSeeing] = useState('');
  const AUTO_MS = 20000;
  const MIN_LEN = 5;
  useEffect(() => {
    if (!ready || mode !== 'scan' || !autoRead || pending) return undefined;
    readsRef.current = []; setSeeing('');
    const until = Date.now() + AUTO_MS;
    let alive = true;
    const loop = async () => {
      if (!alive || doneRef.current) return;
      if (Date.now() > until) { setMiss(true); return; }
      if (!busyRef.current) {
        const r = await readOnce({ quick: true });
        if (!alive) return;
        if (r && r.plate.length >= MIN_LEN) {
          // A partial read (part of a longer one already seen) is ignored
          if (!readsRef.current.some((x) => x.plate.length > r.plate.length && x.plate.includes(r.plate))) {
            readsRef.current = [...readsRef.current, r].slice(-5);
            setSeeing(r.plate);
            const ok = agree(readsRef.current);
            if (ok) { confirmPlate(ok, true); return; }
          }
        }
      }
      if (alive && !doneRef.current) setTimeout(loop, svc ? 900 : 250);
    };
    const t = setTimeout(loop, 1000); // time to aim and focus
    return () => { alive = false; clearTimeout(t); };
  }, [ready, mode, autoRead, pending]); // eslint-disable-line react-hooks/exhaustive-deps

  // The check screen: continues by itself after 3s when it came from auto-read
  useEffect(() => {
    if (!pending?.auto) return undefined;
    setCountdown(3);
    const t = setInterval(() => setCountdown((c) => {
      if (c <= 1) { clearInterval(t); usePending(); return 0; }
      return c - 1;
    }), 1000);
    return () => clearInterval(t);
  }, [pending]); // eslint-disable-line react-hooks/exhaustive-deps

  function snapshot() {
    try { const v = videoRef.current; const c = cropFrame(v); return c.toDataURL('image/jpeg', 0.7); } catch { return null; }
  }
  function confirmPlate(r, auto) { setPending({ ...r, img: r.img || snapshot(), auto }); }
  function usePending() {
    setPending((p) => {
      if (p && !doneRef.current) { doneRef.current = true; onRead(p.plate, p.state || null); }
      return p;
    });
  }
  function rescan() { doneRef.current = false; readsRef.current = []; setSeeing(''); setMiss(false); setPending(null); }
  function editPending() { const p = pending; setPending(null); doneRef.current = false; setTyped(p?.plate || ''); if (p?.state) setSt(p.state); setMode('type'); }

  useEffect(() => {
    let stop = false;
    getWorker().catch(() => {}); // start loading the reader while the camera opens
    fetch('/api/plate-read', { headers: { 'x-staff-pin': pin || '' } }).then((r) => r.json()).then((d) => setSvc(Boolean(d.enabled))).catch(() => {});
    openCam(false, () => stop);
    // Frozen picture (camera taken by another app): reopen it once
    const wd = setInterval(() => {
      const v = videoRef.current;
      if (!v || !v.srcObject) return;
      const t = v.currentTime;
      if (wdRef.current.t === t && Date.now() - wdRef.current.at > 2500 && !wdRef.current.reopened) {
        wdRef.current.reopened = true; openCam(true, () => stop);
      } else if (wdRef.current.t !== t) { wdRef.current = { t, at: Date.now(), reopened: wdRef.current.reopened }; }
    }, 800);
    // Side button while the camera is open: fresh camera, then snap
    const off = onHardwareKey(() => { openCam(true, () => stop).then(() => setTimeout(() => snap(), 700)); });
    // The camera stays on between scans (no new permission prompt each car)
    return () => { stop = true; clearInterval(wd); off?.(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const wdRef = useRef({ t: -1, at: Date.now(), reopened: false });
  async function openCam(fresh, stopped) {
    try {
      const stream = await getStream(fresh);
      if (stopped()) return;
      const v = videoRef.current;
      v.srcObject = stream;
      await v.play();
      wdRef.current = { t: -1, at: Date.now(), reopened: wdRef.current.reopened };
      setAspect(v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : null);
      setErr(''); setReady(true);
    } catch (e) {
      setErr(/denied|NotAllowed/i.test(String(e?.name || e)) ? 'Camera access is off. Allow the camera for this site in Safari (aA › Website Settings › Camera), then try again.' : 'Couldn\'t open the camera on this device. Close this and try again.');
    }
  }

  // One read of the frame in the box: { plate, state } or null
  async function readOnce({ quick = false, canvas: still = null } = {}) {
    const v = videoRef.current;
    if ((!v?.videoWidth && !still) || busyRef.current) return null;
    setBusy(true); busyRef.current = true;
    try {
      // Plate Recognizer first, when it's set up; the device's own reader otherwise
      try {
        if (svc) {
          const r = await fetch('/api/plate-read', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin || '' },
            body: JSON.stringify({ image: frameJpeg(v), state }),
          }).then((x) => x.json());
          if (r.enabled && r.plate) return { plate: r.plate, state: r.state || null };
          if (r.enabled && !r.error) return null;
        }
      } catch {}
      const canvas = still || cropFrame(v);
      const w = await getWorker();
      let { data } = await w.recognize(canvas);
      let plate = pickPlate(data);
      if (!plate && !quick) {
        await w.setParameters({ tessedit_pageseg_mode: '11' });
        ({ data } = await w.recognize(canvas));
        plate = pickPlate(data);
        await w.setParameters({ tessedit_pageseg_mode: '6' });
      }
      return plate ? { plate, state: null, img: canvas.toDataURL('image/jpeg', 0.7) } : null;
    } catch {
      setErr('Couldn\'t read the plate. Type it instead.');
      return null;
    } finally { setBusy(false); busyRef.current = false; }
  }

  // Snap: grab the picture the moment it's tapped (they can lower the device),
  // read it carefully, then the check screen. Two more frames break ties.
  const pendingRef = useRef(null);
  useEffect(() => { pendingRef.current = pending; }, [pending]);
  const [frozen, setFrozen] = useState(null);
  async function snap() {
    if (doneRef.current || pendingRef.current) return;
    const v = videoRef.current;
    if (!v?.videoWidth) return;
    // Wait for an auto-read in progress to finish
    for (let i = 0; i < 40 && busyRef.current; i++) await new Promise((r) => setTimeout(r, 100));
    setMiss(false);
    const shots = [cropFrame(v)];
    setFrozen(shots[0].toDataURL('image/jpeg', 0.7));
    await new Promise((r) => setTimeout(r, 120)); shots.push(cropFrame(v));
    await new Promise((r) => setTimeout(r, 120)); shots.push(cropFrame(v));
    const reads = [];
    for (const c of shots) {
      const r = await readOnce({ canvas: c });
      if (r && r.plate.length >= 2) reads.push({ ...r, img: shots[0].toDataURL('image/jpeg', 0.7) });
      if (svc && r) break; // the plate service reads once
      const ok = agree(reads); if (ok) break;
    }
    setFrozen(null);
    const best = agree(reads) || reads.sort((a, b) => b.plate.length - a.plate.length)[0];
    if (best) confirmPlate(best, false);
    else setMiss(true);
  }
  const read = snap;

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Scan a plate" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet scan">
        <button type="button" className="sheet-x" aria-label="Close" onClick={onClose}>✕</button>
        <h2 className="cond">Find the car</h2>
        <div className="scan-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'scan'} className={mode === 'scan' ? 'on' : ''} onClick={() => setMode('scan')}>📷 Scan</button>
          <button type="button" role="tab" aria-selected={mode === 'type'} className={mode === 'type' ? 'on' : ''} onClick={() => setMode('type')}>⌨️ Type</button>
        </div>
        <div style={{ display: mode === 'scan' ? 'block' : 'none' }}>
          <p className="lbl">{autoRead ? 'Fill the green box with the whole plate. It reads on its own, or tap Snap (or the side button).' : 'Fill the green box with the whole plate, then tap Snap or press the side button.'}</p>
          {/* The view takes the camera's own shape, so the green box sits over
              exactly the part of the picture that gets read */}
          <div className="scan-view" style={aspect ? { aspectRatio: String(aspect), width: `min(100%, calc(var(--scan-h) * ${aspect}))` } : undefined}>
            <video ref={videoRef} playsInline muted autoPlay onLoadedMetadata={(e) => { const v = e.currentTarget; if (v.videoWidth) setAspect(v.videoWidth / v.videoHeight); }} />
            <div className="scan-frame" style={{ width: `${FRAME_W * 100}%` }} />
            {frozen && <img className="scan-frozen" src={frozen} alt="" />}
          </div>
          {autoRead && seeing && !pending && !miss && <p className="lbl" style={{ textAlign: 'center', margin: '6px 0 0' }}>Seeing <b>{seeing}</b>… hold steady</p>}
          {err && <div className="err">{err}</div>}
          {miss && !err && <div className="err">Couldn&apos;t make out the plate. Move closer, avoid glare, or tap Type.</div>}
          <button type="button" className="go" style={{ width: '100%', marginTop: 10, minHeight: 60, fontSize: 20 }} disabled={!ready || Boolean(frozen) || Boolean(err)} onClick={snap}>
            {frozen ? 'Reading the picture…' : err ? 'Camera unavailable' : ready ? '📸 Snap plate' : 'Opening camera…'}
          </button>
          {pending && (
            <div className="scan-confirm" role="alertdialog" aria-label="Check the plate">
              {pending.img && <img src={pending.img} alt="What the camera read" />}
              <div className="cond scan-confirm-plate">{pending.plate}{pending.state ? ` · ${pending.state}` : ''}</div>
              <p className="lbl">Is this the plate on the car?</p>
              <button type="button" className="go" style={{ width: '100%', minHeight: 60, fontSize: 20 }} onClick={usePending}>
                ✓ Use {pending.plate}{pending.auto && countdown ? ` (${countdown})` : ''}
              </button>
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button type="button" className="ghost" style={{ flex: 1, minHeight: 52 }} onClick={rescan}>↻ Rescan</button>
                <button type="button" className="ghost" style={{ flex: 1, minHeight: 52 }} onClick={editPending}>✎ Fix it</button>
              </div>
            </div>
          )}
        </div>
        {mode === 'type' && (
          <form className="type-pane" onSubmit={submitTyped}>
            <div className="type-row">
              <select className="type-st" value={st} aria-label="Plate state" onChange={(e) => { setSt(e.target.value); setTyped((p) => cleanPlate(p, e.target.value)); }}>
                {STATES.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
              <input ref={typeRef} className="type-in cond" value={typed} placeholder="PLATE" aria-label="License plate"
                inputMode="none" autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck="false"
                maxLength={maxLen(st)} onChange={(e) => setTyped(cleanPlate(e.target.value, st))} />
            </div>
            <div className="kp" aria-label="Plate keypad">
              {['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'].map((row) => (
                <div className="kp-row" key={row}>
                  {row.split('').map((k) => <button type="button" key={k} onClick={() => press(k)} disabled={typed.length >= maxLen(st)}>{k}</button>)}
                  {row === 'ZXCVBNM' && <button type="button" className="kp-del" onClick={() => press('DEL')} aria-label="Delete">⌫</button>}
                </div>
              ))}
            </div>
            <button type="submit" className="go" style={{ width: '100%', minHeight: 60, fontSize: 20 }} disabled={cleanPlate(typed, st).length < 2}>Look up {typed || ''}</button>
            {onFind && <button type="button" className="linkbtn" style={{ marginTop: 6 }} onClick={onFind}>Find by name or phone instead</button>}
          </form>
        )}
        {mode === 'scan' && <label className="scan-auto">
          <input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); try { localStorage.setItem(AUTO_KEY, e.target.checked ? '1' : '0'); } catch {} }} />
          Open the camera automatically on this device
        </label>}
        {mode === 'scan' && <label className="scan-auto">
          <input type="checkbox" checked={autoRead} onChange={(e) => { setAutoRead(e.target.checked); try { localStorage.setItem(AUTO_READ_KEY, e.target.checked ? '1' : '0'); } catch {} }} />
          Read the plate automatically (no tap)
        </label>}
      </div>
    </div>
  );
}
