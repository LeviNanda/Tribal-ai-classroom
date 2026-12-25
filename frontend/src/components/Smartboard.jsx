import React, { useEffect, useRef, useState } from 'react';

const BG = '#fffdf9';

/**
 * Local interactive smartboard: pen, highlighter, eraser, undo/redo,
 * clear, save (localStorage) and PNG export.
 * It is per-browser; real-time sharing needs a backend channel.
 */
export default function Smartboard({ storageKey = 'default', height = 320 }) {
  const ref = useRef(null);
  const drawing = useRef(false);
  const undoStack = useRef([]);
  const redoStack = useRef([]);
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState('#7a3b1a');
  const [size, setSize] = useState(3);
  const [saved, setSaved] = useState('');

  const ctx = () => ref.current.getContext('2d');
  const fillBg = (c) => { const x = c.getContext('2d'); x.fillStyle = BG; x.fillRect(0, 0, c.width, c.height); };

  const restore = (url) => {
    const c = ref.current, img = new Image();
    img.onload = () => {
      const x = c.getContext('2d');
      x.save(); x.setTransform(1, 0, 0, 1, 0, 0);
      x.clearRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0);
      x.restore();
    };
    img.src = url;
  };

  useEffect(() => {
    const c = ref.current;
    const rect = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(320, Math.round(rect.width));
    c.width = w * dpr;
    c.height = height * dpr;
    c.style.height = height + 'px';
    const x = c.getContext('2d');
    x.scale(dpr, dpr);
    x.lineCap = 'round';
    x.lineJoin = 'round';
    x.fillStyle = BG;
    x.fillRect(0, 0, w, height);
    try {
      const stored = localStorage.getItem('tribal.board.' + storageKey);
      if (stored) restore(stored);
    } catch { /* ignore */ }
  }, [storageKey, height]);

  const snapshot = () => {
    const c = ref.current;
    undoStack.current.push(c.toDataURL());
    if (undoStack.current.length > 25) undoStack.current.shift();
    redoStack.current = [];
  };

  const pos = (e) => {
    const r = ref.current.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const down = (e) => {
    e.preventDefault();
    ref.current.setPointerCapture?.(e.pointerId);
    snapshot();
    drawing.current = true;
    const x = ctx(), p = pos(e);
    x.beginPath();
    x.moveTo(p.x, p.y);
  };

  const move = (e) => {
    if (!drawing.current) return;
    const x = ctx(), p = pos(e);
    x.strokeStyle = tool === 'eraser' ? BG : color;
    x.lineWidth = tool === 'eraser' ? 18 : size;
    x.globalAlpha = tool === 'highlighter' ? 0.35 : 1;
    x.lineTo(p.x, p.y);
    x.stroke();
  };

  const up = () => { drawing.current = false; };

  const undo = () => {
    const url = undoStack.current.pop();
    if (!url) return;
    redoStack.current.push(ref.current.toDataURL());
    restore(url);
  };

  const redo = () => {
    const url = redoStack.current.pop();
    if (!url) return;
    undoStack.current.push(ref.current.toDataURL());
    restore(url);
  };

  const clear = () => {
    snapshot();
    const c = ref.current, x = c.getContext('2d');
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0);
    x.fillStyle = BG; x.fillRect(0, 0, c.width, c.height);
    x.restore();
    setSaved('');
  };

  const save = () => {
    try {
      localStorage.setItem('tribal.board.' + storageKey, ref.current.toDataURL());
      setSaved('Board saved');
      setTimeout(() => setSaved(''), 1800);
    } catch { setSaved('Could not save the board'); }
  };

  const download = () => {
    const a = document.createElement('a');
    a.href = ref.current.toDataURL('image/png');
    a.download = 'smartboard.png';
    a.click();
  };

  return (
    <div className="card" style={{ marginTop: 14 }}>
      <b>Smartboard</b>
      <div className="mm-tools" style={{ marginTop: 10 }}>
        <button type="button" className={'mm-toggle' + (tool === 'pen' ? ' on' : '')} onClick={() => setTool('pen')}>Pen</button>
        <button type="button" className={'mm-toggle' + (tool === 'highlighter' ? ' on' : '')} onClick={() => setTool('highlighter')}>Highlight</button>
        <button type="button" className={'mm-toggle' + (tool === 'eraser' ? ' on' : '')} onClick={() => setTool('eraser')}>Eraser</button>
        <input type="color" aria-label="Pen colour" value={color} onChange={e => setColor(e.target.value)} style={{ width: 44, padding: 2 }} />
        <input type="range" aria-label="Pen size" min="1" max="12" value={size} onChange={e => setSize(+e.target.value)} style={{ width: 110 }} />
        <button type="button" className="mm-toggle" onClick={undo}>Undo</button>
        <button type="button" className="mm-toggle" onClick={redo}>Redo</button>
        <button type="button" className="mm-toggle" onClick={clear}>Clear</button>
        <button type="button" className="mm-toggle" onClick={save}>Save</button>
        <button type="button" className="mm-toggle" onClick={download}>Export PNG</button>
        {saved ? <span className="mm-summary" role="status">{saved}</span> : null}
      </div>
      <canvas
        ref={ref}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerLeave={up}
        style={{ width: '100%', display: 'block', borderRadius: 10, border: '1px solid var(--line)', touchAction: 'none', background: BG }}
        aria-label="Smartboard drawing area"
        role="img"
      />
    </div>
  );
}
