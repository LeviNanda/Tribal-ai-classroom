import React from 'react';
import { presenterMedia, presenterName } from '../art.jsx';

/**
 * Avatar rendering is isolated from the lesson engine.
 *
 * Today: presenter photo with idle/speaking states.
 * To add lip-sync or a generated video avatar, implement an avatar provider
 * (e.g. a service returning a video/stream URL per sentence) and swap the
 * <img> below for its output. The classroom logic does not need to change.
 */
export default function Presenter({ presenterId, meta, speaking = false }) {
  const pm = presenterMedia(presenterId);
  const name = presenterName(meta, presenterId);
  return (
    <div className={'stage-presenter' + (speaking ? ' is-speaking' : '')}>
      <div className="avatar-wrap stage-avatar">
        <span className="avatar-fallback" aria-hidden="true">{pm.initials}</span>
        <img className="presenter-img" src={pm.img} alt={pm.alt} width="600" height="750"
          loading="lazy" decoding="async" onError={e => e.currentTarget.remove()} />
      </div>
      <span className="stage-presenter-name">{name}</span>
    </div>
  );
}
