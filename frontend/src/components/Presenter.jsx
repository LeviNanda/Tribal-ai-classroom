import React, { useEffect, useRef, useState } from 'react';
import { presenterName } from '../art.jsx';

const FRAMES = {
  closed: '/stage/closed.png',
  half: '/stage/half.png',
  open: '/stage/open.png',
  explaining: '/stage/explaining.png',
};
const FRAME_KEYS = ['closed', 'half', 'open', 'explaining'];

// Preload once (module scope) so switching is instant.
const PRELOADED = {};
if (typeof window !== 'undefined') {
  for (const k of FRAME_KEYS) {
    const img = new Image();
    img.decoding = 'async';
    img.src = FRAMES[k];
    PRELOADED[k] = img;
  }
}

/**
 * Teacher stage avatar.
 * Uses transparent aligned PNG frames (closed/half/open) and swaps frames while
 * lesson audio is playing. Audio loading/playback is handled by Live.jsx.
 */
export default function Presenter({ presenterId, meta, speaking = false }) {
  const name = presenterName(meta, presenterId);
  const [frame, setFrame] = useState('closed');
  const [gesturing, setGesturing] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() => (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  ));
  const timerRef = useRef(null);
  const lastRef = useRef('closed');
  const zoomTimerRef = useRef(null);
  const gestureTimerRef = useRef(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e) => setReducedMotion(!!e.matches);
    setReducedMotion(mq.matches);
    if (mq.addEventListener) {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  useEffect(() => {
    // Always return to closed mouth when not speaking/buffering/paused/stopped.
    if (!speaking) {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
      lastRef.current = 'closed';
      setFrame('closed');
      return;
    }

    // Natural, varied mouth movement while audio is playing.
    const pickNext = () => {
      const prev = lastRef.current;
      // Weighted choices: favor half/open while speaking, occasional closed for natural pauses.
      const choices = prev === 'open'
        ? ['half', 'open', 'half', 'closed', 'open']
        : prev === 'half'
          ? ['open', 'half', 'closed', 'open', 'half']
          : ['half', 'open', 'half', 'open', 'closed'];
      return choices[Math.floor(Math.random() * choices.length)];
    };

    const tick = () => {
      const next = pickNext();
      lastRef.current = next;
      setFrame(next);
      const delay = 120 + Math.floor(Math.random() * 61); // 120-180ms
      timerRef.current = setTimeout(tick, delay);
    };

    // Start quickly from closed -> half/open.
    timerRef.current = setTimeout(tick, 90);
    return () => {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    };
  }, [speaking]);

  useEffect(() => {
    if (gestureTimerRef.current) { clearTimeout(gestureTimerRef.current); gestureTimerRef.current = null; }
    if (!speaking || reducedMotion) {
      setGesturing(false);
      return undefined;
    }

    let cancelled = false;
    // Periodically show the explaining-hand gesture as an extra speaking pose (2.4-3.6s hold every 4.5-7s).
    const schedule = (showNext) => {
      const delay = showNext
        ? 4500 + Math.floor(Math.random() * 2501)
        : 2400 + Math.floor(Math.random() * 1201);
      gestureTimerRef.current = setTimeout(() => {
        if (cancelled) return;
        setGesturing(showNext);
        schedule(!showNext);
      }, delay);
    };
    schedule(true);

    return () => {
      cancelled = true;
      if (gestureTimerRef.current) { clearTimeout(gestureTimerRef.current); gestureTimerRef.current = null; }
    };
  }, [speaking, reducedMotion]);

  useEffect(() => {
    if (zoomTimerRef.current) { clearTimeout(zoomTimerRef.current); zoomTimerRef.current = null; }
    if (!speaking || reducedMotion) {
      setZoomed(false);
      return undefined;
    }

    let cancelled = false;
    const schedule = () => {
      const delay = 8000 + Math.floor(Math.random() * 4001); // 8-12 seconds
      zoomTimerRef.current = setTimeout(() => {
        if (cancelled) return;
        setZoomed((z) => !z);
        schedule();
      }, delay);
    };
    schedule();

    return () => {
      cancelled = true;
      if (zoomTimerRef.current) { clearTimeout(zoomTimerRef.current); zoomTimerRef.current = null; }
    };
  }, [speaking, reducedMotion]);

  const activeKey = speaking && gesturing && !reducedMotion ? 'explaining' : frame;

  return (
    <div className={'stage-presenter' + (speaking ? ' is-speaking' : '')}>
      <div className={'stage-teacher-avatar' + (zoomed && !reducedMotion ? ' is-zoomed' : '')}>
        {FRAME_KEYS.map((k) => (
          <img
            key={k}
            className={'stage-teacher-frame' + (activeKey === k ? ' is-visible' : '')}
            src={FRAMES[k]}
            alt={k === 'closed' ? (name || 'Teacher') : ''}
            aria-hidden={k === 'closed' ? undefined : true}
            width="1200"
            height="1276"
            decoding="async"
            loading="eager"
            draggable="false"
          />
        ))}
      </div>
    </div>
  );
}
