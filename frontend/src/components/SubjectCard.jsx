import React from 'react';
import { Icon } from '../art.jsx';

const initials = name => String(name || '').split(/\s+/).filter(Boolean).map(x => x[0]).join('').slice(0, 2).toUpperCase() || '?';

/** Cover card shared by the wizard, book repository and master management. */
export default function SubjectCard({ s, selected = false, onClick, meta }) {
  const name = String(s.name || '');
  const img = s.coverImage || s.cover_image || '/img/covers/default.svg';
  const isDefault = /\/default\.svg(\?|$)/.test(img);
  return (
    <button type="button" className={'subject-card' + (isDefault ? ' subject-card--default' : '')}
      role="radio" aria-checked={!!selected} aria-label={name} onClick={onClick}>
      <span className="subject-card__media">
        <span className="subject-card__fallback" aria-hidden="true">{initials(name)}</span>
        <img className="subject-card__img" src={img} alt={name + ' cover'} width="150" height="190"
          loading="lazy" decoding="async" onError={e => e.currentTarget.remove()} />
        <span className="subject-card__initials" aria-hidden="true">{initials(name)}</span>
        <span className="subject-card__check" aria-hidden="true"><Icon id="check" /></span>
        {s.hasBook ? <span className="subject-card__chip">Book added</span> : null}
      </span>
      <span className="subject-card__name">{name}</span>
      {meta ? <span className="subject-card__meta">{meta}</span> : null}
    </button>
  );
}
