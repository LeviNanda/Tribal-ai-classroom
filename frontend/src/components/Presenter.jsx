import React, { useEffect, useRef, useState } from 'react';
import { presenterName } from '../art.jsx';

const FRAMES = {
  closed: '/stage/closed.png',
  half: '/stage/half.png',
  open: '/stage/open.png',
};
const FRAME_KEYS = ['closed', 'half', 'open'];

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
  const timerRef = useRef(null);
  const lastRef = useRef('closed');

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

  return (
    <div className={'stage-presenter' + (speaking ? ' is-speaking' : '')}>
      <div className="avatar-wrap stage-avatar stage-teacher-avatar">
        {FRAME_KEYS.map((k) => (
          <img
            key={k}
            className={'presenter-img stage-teacher-frame' + (frame === k ? ' is-visible' : '')}
            src={FRAMES[k]}
            alt={k === 'closed' ? (name || 'Teacher') : ''}
            aria-hidden={k === 'closed' ? undefined : true}
            width="600"
            height="750"
            decoding="async"
            loading="eager"
            draggable="false"
          />
        ))}
      </div>
      <span className="stage-presenter-name">{name}</span>
    </div>
  );
}
