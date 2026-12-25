import React, { useEffect, useState } from 'react';
import { SPRITE } from './spriteHtml.js';

export const GLYPH = {
  Santali: 'ᱥᱟᱱᱛᱟᱲᱤ', Ho: 'हो', Mundari: 'मुंडारी', Kui: 'କୁଇ', Hindi: 'हिन्दी'
};

export const PRESENTER_MEDIA = {
  female: { img: '/img/presenter-female.webp', alt: 'Female AI presenter, a friendly Indian teacher in a black polo shirt', initials: 'FP' },
  male: { img: '/img/presenter-male.webp', alt: 'Male AI presenter, a friendly Indian teacher in a black polo shirt', initials: 'MP' }
};
export const presenterMedia = id => PRESENTER_MEDIA[id] || { img: '', alt: 'AI presenter', initials: String(id || 'AI').slice(0, 2).toUpperCase() };
export const presenterName = (meta, id) => (meta?.presenters || []).find(p => p.id === id)?.name || id;

export function Sprite() {
  return <div aria-hidden="true" dangerouslySetInnerHTML={{ __html: SPRITE }} />;
}

export function Icon({ id, className = '', style }) {
  return (
    <svg className={'ico' + (className ? ' ' + className : '')} viewBox="0 0 24 24" aria-hidden="true" focusable="false" style={style}>
      <use href={'#i-' + id} />
    </svg>
  );
}

export const Use = ({ id, x, y, w, h, color }) => (
  <use href={'#w-' + id} x={x} y={y} width={w} height={h} style={{ color: color || 'currentColor' }} />
);

export function Logo() {
  return (
    <svg className="art logo" viewBox="0 0 40 64" aria-hidden="true">
      <use href="#w-tree" />
    </svg>
  );
}

const DANCER_COLORS = ['#7a3b1a', '#a35a2a'];

/** Full village scene used on the login screen. */
export function Scene() {
  return (
    <svg className="art art-scene anim-visible" viewBox="0 0 600 400" role="img" aria-label="Villagers dancing and drumming near a hut under the sun">
      <g className="sun-group"><Use id="sun" x={420} y={10} w={110} h={110} color="#e3a566" /></g>
      <use href="#w-bird" className="bird fly-1" x="250" y="46" width="34" height="18" style={{ color: '#b8672e' }} />
      <use href="#w-bird" className="bird fly-2" x="320" y="82" width="28" height="14" style={{ color: '#b8672e' }} />
      <use href="#w-bird" className="bird fly-3" x="380" y="38" width="24" height="12" style={{ color: '#b8672e' }} />
      <Use id="tree" x={20} y={210} w={60} h={96} color="#a35a2a" />
      <g className="smoke" style={{ color: '#b8672e' }}><Use id="smoke" x={150} y={204} w={20} h={40} /></g>
      <Use id="hut" x={90} y={230} w={150} h={120} />
      <Use id="tree" x={500} y={200} w={70} h={112} color="#a35a2a" />
      <use href="#w-petal" className="sal-petal" x="46" y="248" width="8" height="12" style={{ color: '#fff7ec' }} />
      <use href="#w-petal" className="sal-petal p2" x="72" y="268" width="7" height="11" style={{ color: '#fff7ec' }} />
      <use href="#w-petal" className="sal-petal p3" x="528" y="258" width="8" height="12" style={{ color: '#fff7ec' }} />
      <path d="M262 306h250" stroke="#b8672e" strokeWidth="3" fill="none" strokeDasharray="1 7" strokeLinecap="round" />
      <Use id="drummer" x={250} y={262} w={54} h={86} />
      {[0, 1, 2, 3, 4].map(i => (
        <g key={i} className="dancer" style={{ '--dance-delay': `-${(i * 0.13).toFixed(2)}s` }}>
          <Use id="dancer" x={318 + i * 40} y={i % 2 ? 268 : 258} w={44} h={88} color={DANCER_COLORS[i % 2]} />
        </g>
      ))}
      <path d="M0 352h600" stroke="#7a3b1a" strokeWidth="3" />
    </svg>
  );
}

/** Small hero scene for the dashboard. */
export function SceneSmall({ lively = false }) {
  return (
    <svg className={'art art-scene anim-visible hero-art' + (lively ? ' is-lively' : '')} viewBox="0 0 340 150" role="img" aria-label="Villagers dancing beside a hut">
      <g className="sun-group"><Use id="sun" x={270} y={6} w={44} h={44} color="#e3a566" /></g>
      <use href="#w-bird" className="bird fly-1" x="150" y="20" width="24" height="12" style={{ color: '#b8672e' }} />
      <use href="#w-bird" className="bird fly-2" x="186" y="38" width="18" height="9" style={{ color: '#b8672e' }} />
      <Use id="tree" x={6} y={60} w={36} h={58} color="#a35a2a" />
      <g className="smoke s2" style={{ color: '#b8672e' }}><Use id="smoke" x={82} y={58} w={14} h={28} /></g>
      <Use id="hut" x={44} y={70} w={90} h={72} />
      <Use id="drummer" x={150} y={66} w={34} h={76} />
      {[0, 1, 2].map(i => (
        <g key={i} className="dancer" style={{ '--dance-delay': `-${(i * 0.13).toFixed(2)}s` }}>
          <Use id="dancer" x={192 + i * 42} y={i === 1 ? 72 : 66} w={38} h={72} color={i === 1 ? '#a35a2a' : '#7a3b1a'} />
        </g>
      ))}
      {[3, 4].map(i => (
        <g key={i} className="dancer dancer-extra" style={{ '--dance-delay': `-${(i * 0.13).toFixed(2)}s` }}>
          <Use id="dancer" x={192 + i * 42} y={68} w={38} h={72} color="#7a3b1a" />
        </g>
      ))}
      <path d="M0 144h340" stroke="#7a3b1a" strokeWidth="3" />
    </svg>
  );
}

/** Animation toggle + day/night sun tint, persisted like the original. */
export function useAnimations() {
  const [enabled, setEnabled] = useState(() => localStorage.getItem('tribal.animations') !== '0');
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('anim-off', !enabled);
    const h = new Date().getHours();
    root.style.setProperty('--sun-tint', h >= 5 && h < 11 ? '#f0a35e' : h >= 11 && h < 16 ? '#e8b15e' : h >= 16 && h < 19 ? '#c2682b' : '#9aa6c4');
    root.style.setProperty('--sun-y', h >= 5 && h < 11 ? '8px' : h >= 11 && h < 16 ? '-4px' : h >= 16 && h < 19 ? '14px' : '18px');
    const scene = document.querySelectorAll('.art-scene');
    scene.forEach(el => el.classList.toggle('is-night', h >= 19 || h < 5));
  }, [enabled]);
  const toggle = v => {
    setEnabled(v);
    try { localStorage.setItem('tribal.animations', v ? '1' : '0'); } catch { /* ignore */ }
  };
  return { enabled, toggle };
}

/** Mini loading / empty states reusing the original art classes. */
export function ArtLoader({ text = 'Loading…' }) {
  return (
    <div className="art-loader" role="status" aria-live="polite">
      {[0, 1, 2].map(i => (
        <svg key={i} className="art-mini-dancer" viewBox="0 0 40 64" aria-hidden="true"><use href="#w-dancer" /></svg>
      ))}
      <span>{text}</span>
    </div>
  );
}

export function ArtEmpty({ text = 'Nothing here yet.' }) {
  return (
    <div className="empty">
      <svg className="art" viewBox="0 0 120 70" aria-hidden="true">
        <use href="#w-hut" x="18" y="12" width="72" height="54" />
        <g className="art-empty-smoke" style={{ color: '#b8672e' }}><use href="#w-smoke" x="48" y="4" width="16" height="34" /></g>
        <use href="#w-bird" className="bird fly-1" x="86" y="28" width="22" height="12" />
      </svg>
      <p className="sub">{text}</p>
    </div>
  );
}

export function PageHead({ title, sub }) {
  return (
    <>
      <h2>{title}</h2>
      {sub ? <p className="sub">{sub}</p> : null}
      <div className="band band--divider" aria-hidden="true" />
    </>
  );
}
