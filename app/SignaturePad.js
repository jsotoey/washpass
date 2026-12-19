'use client';
import { useEffect, useRef, useState } from 'react';

// Finger signature on the device screen. onChange(dataUrl | null)
export default function SignaturePad({ onChange, height = 160 }) {
  const ref = useRef(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const r = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    c.width = r.width * dpr; c.height = height * dpr;
    const g = c.getContext('2d'); g.scale(dpr, dpr);
    g.lineWidth = 2.4; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#0b1b3a';
  }, [height]);
  const pt = (e) => { const r = ref.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const down = (e) => { e.preventDefault(); ref.current.setPointerCapture(e.pointerId); drawing.current = true; const g = ref.current.getContext('2d'); const [x, y] = pt(e); g.beginPath(); g.moveTo(x, y); };
  const move = (e) => { if (!drawing.current) return; const g = ref.current.getContext('2d'); const [x, y] = pt(e); g.lineTo(x, y); g.stroke(); if (empty) setEmpty(false); };
  const up = () => { if (!drawing.current) return; drawing.current = false; onChange?.(empty ? null : ref.current.toDataURL('image/png')); };
  const clear = () => { const c = ref.current; c.getContext('2d').clearRect(0, 0, c.width, c.height); setEmpty(true); onChange?.(null); };
  return (
    <div className="sig">
      <canvas ref={ref} style={{ width: '100%', height, touchAction: 'none', background: '#fff', border: '1.5px dashed #9aa6bf', borderRadius: 12, display: 'block' }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} />
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: '#5b6780', marginTop: 4 }}>
        <span>{empty ? 'Customer signs here' : 'Signed'}</span>
        <button type="button" className="linkbtn" onClick={clear}>Clear</button>
      </div>
    </div>
  );
}
