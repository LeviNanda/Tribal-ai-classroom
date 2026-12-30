import React, { useEffect, useRef, useState } from 'react';
import { presenterName } from '../art.jsx';

const BODY_FRAMES = {
  normal: '/stage/body_normal.png',
  gesture: '/stage/body_gesture.png',
};
const HEAD_FRAMES = {
  normal: {
    closed: '/stage/head_normal_closed.png',
    half: '/stage/head_normal_half.png',
    open: '/stage/head_normal_open.png',
  },
  gesture: {
    closed: '/stage/head_gesture_closed.png',
    half: '/stage/head_gesture_half.png',
    open: '/stage/head_gesture_open.png',
  },
};
const MOUTH_KEYS = ['closed', 'half', 'open'];
const ALL_URLS = [
  BODY_FRAMES.normal,
  BODY_FRAMES.gesture,
  ...MOUTH_KEYS.map((k) => HEAD_FRAMES.normal[k]),
  ...MOUTH_KEYS.map((k) => HEAD_FRAMES.gesture[k]),
];

// Preload AND decode every rig frame once (module scope) so pose/mouth swaps never flash or flicker.
const PRELOADED = {};
let decodeReadyPromise = null;
if (typeof window !== 'undefined') {
  const tasks = ALL_URLS.map((url) => {
    const img = new Image();
    img.decoding = 'sync';
    img.src = url;
    PRELOADED[url] = img;
    if (typeof img.decode === 'function') {
      return img.decode().catch(() => {});
    }
    return new Promise((res) => {
      img.onload = res;
      img.onerror = res;
    });
  });
  decodeReadyPromise = Promise.all(tasks);
}

/**
 * Teacher stage avatar.
 * Splits the teacher into stationary body+necklace layers and rotating head+earrings
 * layers (all 1280x1276, pixel-aligned) for both the normal and explaining-gesture poses.
 * - Pose swaps are instant and fully opaque (no half-transparent double-figure flicker).
 * - All 8 frames are preloaded & decoded before gesture swaps activate, and never remount.
 * - Head tilts gently (up to +-1.6 deg) with small irregular nods from the base of the neck,
 *   while zoom and tilt stay shared across both poses so swaps never reset either transform.
 */
export default function Presenter({ presenterId, meta, speaking = false }) {
  const name = presenterName(meta, presenterId);
  const [frame, setFrame] = useState('closed');
  const [gesturing, setGesturing] = useState(false);
  const [framesReady, setFramesReady] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [headTilt, setHeadTilt] = useState(0);
  const [headNod, setHeadNod] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(() => (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  ));
  const timerRef = useRef(null);
  const lastRef = useRef('closed');
  const zoomTimerRef = useRef(null);
  const gestureTimerRef = useRef(null);
  const tiltTimerRef = useRef(null);
  const nodTimerRef = useRef(null);
  const nodResetTimerRef = useRef(null);

  useEffect(() => {
    let alive = true;
    if (decodeReadyPromise) {
      decodeReadyPromise.then(() => { if (alive) setFramesReady(true); });
    } else {
      setFramesReady(true);
    }
    return () => { alive = false; };
  }, []);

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

  // Lip-sync mouth timer (runs identically in both normal and gesture poses).
  useEffect(() => {
    if (!speaking) {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
      lastRef.current = 'closed';
      setFrame('closed');
      return;
    }

    const pickNext = () => {
      const prev = lastRef.current;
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

    timerRef.current = setTimeout(tick, 90);
    return () => {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    };
  }, [speaking]);

  // Occasional explaining hand-gesture pose (only after every frame is decoded).
  useEffect(() => {
    if (gestureTimerRef.current) { clearTimeout(gestureTimerRef.current); gestureTimerRef.current = null; }
    if (!speaking || reducedMotion || !framesReady) {
      setGesturing(false);
      return undefined;
    }

    let cancelled = false;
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
  }, [speaking, reducedMotion, framesReady]);

  // Subtle head tilt (max +-1.6 deg) and small irregular nods while audio plays.
  useEffect(() => {
    if (tiltTimerRef.current) { clearTimeout(tiltTimerRef.current); tiltTimerRef.current = null; }
    if (nodTimerRef.current) { clearTimeout(nodTimerRef.current); nodTimerRef.current = null; }
    if (nodResetTimerRef.current) { clearTimeout(nodResetTimerRef.current); nodResetTimerRef.current = null; }

    if (!speaking || reducedMotion) {
      setHeadTilt(0);
      setHeadNod(0);
      return undefined;
    }

    let cancelled = false;
    let dir = Math.random() < 0.5 ? -1 : 1;

    const scheduleTilt = () => {
      const nextAngle = +(dir * (0.65 + Math.random() * 0.95)).toFixed(2); // 0.65 to 1.60 deg
      dir *= -1;
      setHeadTilt(nextAngle);
      const delay = 1900 + Math.floor(Math.random() * 1501); // 1.9-3.4s
      tiltTimerRef.current = setTimeout(() => {
        if (!cancelled) scheduleTilt();
      }, delay);
    };

    const scheduleNod = () => {
      const wait = 2600 + Math.floor(Math.random() * 2801); // irregular 2.6-5.4s
      nodTimerRef.current = setTimeout(() => {
        if (cancelled) return;
        setHeadNod(3.5);
        nodResetTimerRef.current = setTimeout(() => {
          if (cancelled) return;
          setHeadNod(0);
          scheduleNod();
        }, 380);
      }, wait);
    };

    scheduleTilt();
    scheduleNod();

    return () => {
      cancelled = true;
      if (tiltTimerRef.current) { clearTimeout(tiltTimerRef.current); tiltTimerRef.current = null; }
      if (nodTimerRef.current) { clearTimeout(nodTimerRef.current); nodTimerRef.current = null; }
      if (nodResetTimerRef.current) { clearTimeout(nodResetTimerRef.current); nodResetTimerRef.current = null; }
    };
  }, [speaking, reducedMotion]);

  // Smooth zoom alternation (1.0 to 1.18) anchored near face; shared across both poses.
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

  const showGesture = !!(speaking && gesturing && !reducedMotion && framesReady);
  const tiltTransform = reducedMotion ? 'none' : `rotate(${headTilt}deg)`;
  const nodTransform = reducedMotion ? 'none' : `translateY(${headNod}px)`;

  return (
    <div className={'stage-presenter' + (speaking ? ' is-speaking' : '')}>
      <div className={'stage-teacher-avatar' + (zoomed && !reducedMotion ? ' is-zoomed' : '')}>
        {/* Normal pose layer (always mounted, permanently decoded, instant opaque swap) */}
        <div className={'stage-pose-layer' + (!showGesture ? ' is-active' : '')}>
          <img
            className="stage-body-frame"
            src={BODY_FRAMES.normal}
            alt={name || 'Teacher'}
            width="1280"
            height="1276"
            decoding="sync"
            loading="eager"
            draggable="false"
          />
          <div className="stage-head-pivot" style={{ transform: tiltTransform }}>
            <div className="stage-head-nod" style={{ transform: nodTransform }}>
              {MOUTH_KEYS.map((k) => (
                <img
                  key={'nh-' + k}
                  className={'stage-teacher-frame' + (frame === k ? ' is-visible' : '')}
                  src={HEAD_FRAMES.normal[k]}
                  alt=""
                  aria-hidden="true"
                  width="1280"
                  height="1276"
                  decoding="sync"
                  loading="eager"
                  draggable="false"
                />
              ))}
            </div>
          </div>
        </div>

        {/* Gesture pose layer (always mounted, permanently decoded, shares zoom, tilt & nod) */}
        <div className={'stage-pose-layer stage-pose-layer--gesture' + (showGesture ? ' is-active' : '')} aria-hidden="true">
          <img
            className="stage-body-frame"
            src={BODY_FRAMES.gesture}
            alt=""
            aria-hidden="true"
            width="1280"
            height="1276"
            decoding="sync"
            loading="eager"
            draggable="false"
          />
          <div className="stage-head-pivot" style={{ transform: tiltTransform }}>
            <div className="stage-head-nod" style={{ transform: nodTransform }}>
              {MOUTH_KEYS.map((k) => (
                <img
                  key={'gh-' + k}
                  className={'stage-teacher-frame' + (frame === k ? ' is-visible' : '')}
                  src={HEAD_FRAMES.gesture[k]}
                  alt=""
                  aria-hidden="true"
                  width="1280"
                  height="1276"
                  decoding="sync"
                  loading="eager"
                  draggable="false"
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
