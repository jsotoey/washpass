'use client';
import { useEffect, useRef, useState } from 'react';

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
  const scale = Math.min(1, 1000 / w);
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

// The green frame plus a margin, as a JPEG for the plate service. Only what
// the greeter aimed at: other cars or plates around it are cut out.
function frameJpeg(video) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const fw = vw * FRAME_W;
  const fh = fw / FRAME_RATIO;
  const w = Math.min(vw, fw * 1.15);
  const h = Math.min(vh, fh * 1.5);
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
async function getStream() {
  if (shared && shared.getVideoTracks().some((t) => t.readyState === 'live')) return shared;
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

const AUTO_KEY = 'wp-autoscan';
export function autoScanOn() { try { return localStorage.getItem(AUTO_KEY) === '1'; } catch { return false; } }

export default function PlateScanner({ onRead, onClose, state, pin }) {
  const [auto, setAuto] = useState(autoScanOn);
  const [svc, setSvc] = useState(false); // Plate Recognizer set up?
  const [hint, setHint] = useState('');
  const busyRef = useRef(false);
  const doneRef = useRef(false);
  const videoRef = useRef(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [miss, setMiss] = useState(false);

  useEffect(() => {
    let stop = false;
    getWorker().catch(() => {}); // start loading the reader while the camera opens
    fetch('/api/plate-read', { headers: { 'x-staff-pin': pin || '' } }).then((r) => r.json()).then((d) => setSvc(Boolean(d.enabled))).catch(() => {});
    (async () => {
      try {
        const stream = await getStream();
        if (stop) return;
        const v = videoRef.current;
        v.srcObject = stream;
        await v.play();
        setReady(true);
      } catch (e) {
        setErr(/denied|NotAllowed/i.test(String(e?.name || e)) ? 'Camera access is off. Allow the camera for this site in Safari (aA › Website Settings › Camera), then try again.' : 'Couldn\'t open the camera on this device.');
      }
    })();
    // The camera stays on between scans (no new permission prompt each car)
    return () => { stop = true; };
  }, []);

  // Auto-read: when the picture holds still, send one frame to the plate
  // service. At most one try every 1.5 s and 8 tries per car.
  useEffect(() => {
    if (!ready || !svc || err) return;
    let prev = null; let still = 0; let tries = 0; let last = 0;
    const small = document.createElement('canvas'); small.width = 48; small.height = 24;
    const g = small.getContext('2d', { willReadFrequently: true });
    setHint('Hold the plate in the frame…');
    const t = setInterval(async () => {
      const v = videoRef.current;
      if (!v?.videoWidth || busyRef.current || doneRef.current) return;
      const fw = v.videoWidth * FRAME_W; const fh = fw / FRAME_RATIO;
      g.drawImage(v, (v.videoWidth - fw) / 2, (v.videoHeight - fh) / 2, fw, fh, 0, 0, 48, 24);
      const d = g.getImageData(0, 0, 48, 24).data;
      let diff = 0; let lo = 255; let hi = 0;
      const cur = new Uint8Array(48 * 24);
      for (let i = 0, k = 0; i < d.length; i += 4, k++) {
        const y = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10; cur[k] = y;
        if (y < lo) lo = y; if (y > hi) hi = y;
        if (prev) diff += Math.abs(y - prev[k]);
      }
      const moving = !prev || diff / cur.length > 6;
      prev = cur;
      still = moving ? 0 : still + 1;
      // Still for ~1 s, with some contrast in the frame (not a blank wall)
      if (still < 2 || hi - lo < 60 || Date.now() - last < 1500 || tries >= 8) {
        if (tries >= 8) setHint('Couldn\'t get it automatically. Tap Read plate or type it.');
        return;
      }
      last = Date.now(); tries += 1; busyRef.current = true; setBusy(true); setHint('Reading…');
      try {
        const r = await fetch('/api/plate-read', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin || '' },
          body: JSON.stringify({ image: frameJpeg(v), state }),
        }).then((x) => x.json());
        if (r.plate && (r.score ?? 0) >= 0.8 && r.plate.length >= 2) { doneRef.current = true; onRead(r.plate, r.state || null); return; }
        setHint('Hold the plate in the frame…');
      } catch { setHint(''); }
      finally { busyRef.current = false; setBusy(false); still = 0; }
    }, 500);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, svc, err]);

  async function read() {
    const v = videoRef.current;
    if (!v?.videoWidth) return;
    setBusy(true); setMiss(false); busyRef.current = true;
    try {
      // Plate Recognizer first, when it's set up; the iPad's own reader otherwise
      try {
        const r = await fetch('/api/plate-read', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-staff-pin': pin || '' },
          body: JSON.stringify({ image: frameJpeg(v), state }),
        }).then((x) => x.json());
        if (r.enabled && r.plate) { onRead(r.plate, r.state || null); return; }
        if (r.enabled && !r.error) { setMiss(true); return; }
      } catch {}
      const canvas = cropFrame(v);
      const w = await getWorker();
      let { data } = await w.recognize(canvas);
      let plate = pickPlate(data);
      if (!plate) {
        // Second try in "sparse text" mode, then put the setting back
        await w.setParameters({ tessedit_pageseg_mode: '11' });
        ({ data } = await w.recognize(canvas));
        plate = pickPlate(data);
        await w.setParameters({ tessedit_pageseg_mode: '6' });
      }
      if (plate) onRead(plate);
      else setMiss(true);
    } catch {
      setErr('Couldn\'t read the plate. Type it instead.');
    } finally { setBusy(false); busyRef.current = false; }
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Scan a plate" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet scan">
        <button type="button" className="sheet-x" aria-label="Close" onClick={onClose}>✕</button>
        <h2 className="cond">Scan plate</h2>
        <p className="lbl">{svc ? 'Point at the plate. It reads on its own.' : 'Fill the box with the plate, then tap Read plate.'}</p>
        <div className="scan-view">
          <video ref={videoRef} playsInline muted autoPlay />
          <div className="scan-frame" style={{ width: `${FRAME_W * 100}%` }} />
        </div>
        {hint && !err && <p className="scan-hint">{hint}</p>}
        {err && <div className="err">{err}</div>}
        {miss && !err && <div className="err">Couldn&apos;t make out the plate. Move closer, avoid glare, and try again, or type it.</div>}
        <div className="acts" style={{ marginTop: 10 }}>
          <button type="button" className="go" disabled={!ready || busy || Boolean(err)} onClick={read}>
            {busy ? 'Reading…' : err ? 'Camera unavailable' : ready ? 'Read plate' : 'Opening camera…'}
          </button>
          <button type="button" className="ghost" onClick={onClose}>Type it instead</button>
        </div>
        <label className="scan-auto">
          <input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); try { localStorage.setItem(AUTO_KEY, e.target.checked ? '1' : '0'); } catch {} }} />
          Open the camera automatically on this device
        </label>
      </div>
    </div>
  );
}
