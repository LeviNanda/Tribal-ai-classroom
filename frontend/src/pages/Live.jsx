import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Shell from '../components/Shell.jsx';
import Presenter from '../components/Presenter.jsx';
import Smartboard from '../components/Smartboard.jsx';
import { Icon } from '../art.jsx';
import { api, getToken, getUser } from '../api.js';
import { useConfirm, useToast } from '../ui.jsx';

// Valid 20ms silent mono 8kHz 8-bit PCM WAV (160 samples of 0x80 silence).
// Generated lazily so we never rely on a 0-sample WAV that some browsers reject.
function makeSilentWavUrl() {
  const sampleRate = 8000;
  const numSamples = 160;
  const buf = new ArrayBuffer(44 + numSamples);
  const view = new DataView(buf);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples, true);
  new Uint8Array(buf, 44).fill(128);
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return 'data:audio/wav;base64,' + (typeof btoa === 'function' ? btoa(bin) : '');
}

const SILENT_WAV = makeSilentWavUrl();

function describeAudioError(err, mediaErr) {
  const name = err?.name || (
    mediaErr?.code === 2 ? 'NetworkError'
      : mediaErr?.code === 3 ? 'DecodeError'
        : mediaErr?.code === 4 ? 'NotSupportedError'
          : 'AudioPlaybackError'
  );
  if (name === 'NotAllowedError') {
    return { name, needsTap: true, message: 'Audio playback was blocked by the browser (NotAllowedError). Tap to play.' };
  }
  if (name === 'NotSupportedError') {
    return { name, needsTap: true, message: 'Audio could not be played: unsupported format or expired audio link (NotSupportedError). Tap to retry.' };
  }
  if (name === 'NetworkError') {
    return { name, needsTap: true, message: 'Network error while loading audio (NetworkError). Tap to retry.' };
  }
  if (name === 'DecodeError') {
    return { name, needsTap: true, message: 'Audio file could not be decoded (DecodeError). Tap to retry.' };
  }
  if (name === 'AbortError') {
    return { name, needsTap: true, message: 'Audio playback was interrupted (AbortError). Tap to play.' };
  }
  const detail = err?.message || mediaErr?.message || '';
  return { name, needsTap: true, message: `Could not play audio (${name})${detail ? ': ' + detail : ''}.` };
}

const BG_SETS = {
  fun_with_family_and_friends: ['fun_1', 'fun_2'],
  playing_together: ['playing_1', 'playing_2', 'playing_3'],
  activities_relationships_and_household_chores: ['activities_1', 'activities_2'],
  helping_one_another: ['helping_1', 'helping_2', 'helping_3'],
  having_fun_together_and_different_types_of_families: ['family_1', 'family_2'],
  singing_together: ['singing_1', 'singing_2'],
};
const BG_EXTS = ['.png', '.jpg', '.jpeg', '.webp'];

function normalizeAudioBase(audioName) {
  return String(audioName || '')
    .toLowerCase()
    .replace(/\.[^.]+$/, '') // remove extension
    .replace(/\(\d+\)/g, '') // remove " (1)" copy markers
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function pickBgSet(audioName) {
  const base = normalizeAudioBase(audioName);
  if (!base) return [];
  for (const [key, imgs] of Object.entries(BG_SETS)) {
    if (base === key || base.startsWith(key + '_') || base.startsWith(key) || key.startsWith(base)) return imgs;
  }
  for (const [key, imgs] of Object.entries(BG_SETS)) {
    if (base.includes(key)) return imgs;
  }
  return [];
}

function bgUrlsForAudio(audioName) {
  return pickBgSet(audioName).map((name) => '/stage/' + name + '.png'); // actual files are .png
}

const BG_INTERVAL_SECONDS = 7;

function StageBackground({ audioRef: aRef, audioName, active = false }) {
  const [slide, setSlide] = useState({ idx: 0, prevIdx: -1, seq: 0 });
  const urls = bgUrlsForAudio(audioName);
  const urlsKey = urls.join('|');
  const activeIdxRef = useRef(0);

  useEffect(() => {
    activeIdxRef.current = 0;
    setSlide({ idx: 0, prevIdx: -1, seq: 0 });
  }, [urlsKey]);

  useEffect(() => {
    if (urls.length <= 1) return undefined;
    const tick = () => {
      const a = aRef?.current;
      const cur = Number(a?.currentTime);
      if (!isFinite(cur) || cur < 0) return;
      const next = Math.floor(cur / BG_INTERVAL_SECONDS) % urls.length;
      if (next !== activeIdxRef.current) {
        const prev = activeIdxRef.current;
        activeIdxRef.current = next;
        setSlide((s) => ({ idx: next, prevIdx: prev, seq: s.seq + 1 }));
      }
    };
    tick();
    const t = setInterval(tick, 200);
    return () => clearInterval(t);
  }, [urlsKey, urls.length, aRef]);

  if (!urls.length) {
    return <div className="stage-bg stage-bg--plain" aria-hidden="true" />;
  }

  const solo = urls.length === 1;

  return (
    <div className={'stage-bg' + (active ? ' is-playing' : ' is-paused')} aria-hidden="true">
      {urls.map((url, i) => {
        const isActive = i === slide.idx;
        const isLeaving = !solo && i === slide.prevIdx && i !== slide.idx;
        const dirClass = i % 2 === 0 ? ' stage-bg-slide--a' : ' stage-bg-slide--b';
        return (
          <div
            key={url + (isActive ? '-' + slide.seq : isLeaving ? '-leave-' + slide.seq : '')}
            className={
              'stage-bg-slide' +
              dirClass +
              (solo ? ' stage-bg-slide--solo' : '') +
              (isActive ? ' is-active' : '') +
              (isLeaving ? ' is-leaving' : '')
            }
          >
            <div className="stage-bg-media">
              <img className="stage-bg-img" src={url} alt="" draggable="false" />
              {isActive ? (
                <span className="stage-ai-cover">AI-generated</span>
              ) : isLeaving ? (
                <span className="stage-ai-cover is-leaving-cover" aria-hidden="true" />
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function Live() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const confirm = useConfirm();
  const user = getUser();
  const isTeacher = user?.role !== 'student';
  const stageRef = useRef(null);

  const [d, setD] = useState(null);
  const [meta, setMeta] = useState(null);
  const [ans, setAns] = useState('');
  const [q, setQ] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [questions, setQuestions] = useState([]);
  const [boardOpen, setBoardOpen] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);
  const [stageError, setStageError] = useState('');
  const [stageFs, setStageFs] = useState(false); // full-window overlay fallback
  const [isNativeFs, setIsNativeFs] = useState(false);

  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);
  const unlockedRef = useRef(false);
  const playSeqRef = useRef(0);
  const lastErrorToastSeqRef = useRef(-1);
  const lastPlayRef = useRef({ narration: null, lessonId: null });

  const reportAudioError = (seq, info) => {
    setSpeaking(false);
    setNeedsTap(info.needsTap);
    setStageError(info.message);
    if (lastErrorToastSeqRef.current !== seq) {
      lastErrorToastSeqRef.current = seq;
      toast(info.message);
    }
  };

  const isSilentSrc = (a) => !a || a.src === SILENT_WAV || a.currentSrc === SILENT_WAV || (a.src || '').startsWith('data:audio/wav');

  const ensureAudio = () => {
    if (!audioRef.current) {
      const a = new Audio();
      a.preload = 'auto';
      a.addEventListener('playing', () => {
        if (isSilentSrc(a) || !audioUrlRef.current) return;
        setSpeaking(true);
        setNeedsTap(false);
        setStageError('');
      });
      a.addEventListener('pause', () => {
        if (isSilentSrc(a)) return;
        setSpeaking(false);
      });
      a.addEventListener('ended', () => {
        if (isSilentSrc(a)) return;
        setSpeaking(false);
      });
      a.addEventListener('waiting', () => {
        if (isSilentSrc(a)) return;
        setSpeaking(false);
      });
      a.addEventListener('error', () => {
        if (isSilentSrc(a) || !audioUrlRef.current) return;
        const info = describeAudioError(null, a.error);
        console.error('Lesson audio element error', { name: info.name, code: a.error?.code, message: a.error?.message, src: a.currentSrc || a.src });
        reportAudioError(playSeqRef.current, info);
      });
      audioRef.current = a;
    }
    return audioRef.current;
  };

  // Must be called synchronously inside a user click/tap handler.
  const unlockAudio = () => {
    const a = ensureAudio();
    if (unlockedRef.current) return a;
    const seqAtUnlock = playSeqRef.current;
    try {
      a.muted = true;
      a.src = SILENT_WAV;
      const p = a.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          // Never pause or rewind if real lesson audio has already replaced SILENT_WAV.
          if (playSeqRef.current === seqAtUnlock && isSilentSrc(a)) {
            try { a.pause(); a.currentTime = 0; } catch {}
          }
          a.muted = false;
          unlockedRef.current = true;
        }).catch((e) => {
          // Only unmute; do not mark unlocked if autoplay was blocked.
          a.muted = false;
          if (e?.name !== 'AbortError') {
            console.warn('Audio unlock failed', { name: e?.name, message: e?.message });
          }
        });
      } else {
        a.muted = false;
        unlockedRef.current = true;
      }
    } catch (e) {
      a.muted = false;
      console.warn('Audio unlock threw', { name: e?.name, message: e?.message });
    }
    return a;
  };

  useEffect(() => {
    api('/classrooms/' + id).then(setD).catch(x => toast(x.message));
    api('/meta').then(setMeta).catch(() => {});
  }, [id, toast]);

  const loadQuestions = () => api('/classrooms/' + id + '/questions').then(setQuestions).catch(() => {});
  useEffect(() => { loadQuestions(); }, [id]);

  const stopAudio = () => {
    playSeqRef.current += 1;
    const a = audioRef.current;
    audioUrlRef.current = null;
    if (a) { try { a.pause(); a.currentTime = 0; } catch {} }
    setSpeaking(false);
  };

  useEffect(() => () => {
    const prevUrl = audioUrlRef.current;
    stopAudio();
    if (prevUrl && prevUrl.startsWith('blob:')) URL.revokeObjectURL(prevUrl);
  }, []);

  const playUrl = async (url, { fromGesture = false } = {}) => {
    const a = ensureAudio();
    const seq = ++playSeqRef.current;
    const prevUrl = audioUrlRef.current;
    // Stop previous playback cleanly while keeping the single Audio element.
    audioUrlRef.current = url;
    try { a.pause(); } catch {}
    if (prevUrl && prevUrl.startsWith('blob:') && prevUrl !== url) {
      URL.revokeObjectURL(prevUrl);
    }
    a.muted = false;
    a.src = url;
    a.playbackRate = speed;
    try {
      await a.play();
      if (playSeqRef.current !== seq) return;
      unlockedRef.current = true;
      setNeedsTap(false);
      setStageError('');
      if (!a.paused) setSpeaking(true);
    } catch (e) {
      if (playSeqRef.current !== seq) return; // superseded by a newer play/stop
      const info = describeAudioError(e, a.error);
      console.error('Lesson audio play() failed', { name: info.name, rawName: e?.name, message: e?.message, code: a.error?.code, url: url.startsWith('blob:') ? 'blob:' : url });
      if (info.name === 'NotAllowedError') {
        setSpeaking(false);
        setNeedsTap(true);
        setStageError(info.message);
      } else {
        reportAudioError(seq, info);
      }
    }
  };

  const speak = async (n, lessonId, opts = {}) => {
    if (!n?.text && !lessonId) return;
    lastPlayRef.current = { narration: n, lessonId };
    const language = d?.classroom?.language || 'English';
    const presenter = d?.classroom?.presenter || 'female';
    try {
      let url;
      if (/santali/i.test(language)) {
        if (!lessonId) return; // no lesson audio to play
        const r = await fetch(`/api/lessons/${lessonId}/audio`, {
          headers: { Authorization: 'Bearer ' + getToken() }
        });
        if (!r.ok) {
          const err = await r.json().catch(() => ({}));
          throw new Error(err.error || 'Santali audio is not available for this topic.');
        }
        const ct = (r.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = await r.json();
          url = data.audioUrl;
          if (!url) throw new Error(data.error || 'Santali audio is not available for this topic.');
        } else {
          const blob = await r.blob();
          url = URL.createObjectURL(blob);
        }
      } else {
        if (!n?.text) return;
        const r = await fetch('/api/speech', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() },
          body: JSON.stringify({ text: n.text, language, presenter })
        });
        if (!r.ok) {
          const err = await r.json().catch(() => ({}));
          throw new Error(err.error || 'Speech failed.');
        }
        const ct = (r.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = await r.json();
          url = data.audioUrl;
        } else {
          const blob = await r.blob();
          url = URL.createObjectURL(blob);
        }
      }
      if (!url) throw new Error('Audio URL not available.');
      await playUrl(url, opts);
    } catch (e) {
      console.error('Lesson speech/audio failed', e);
      setSpeaking(false);
      setStageError(e.message || 'Speech unavailable.');
      toast(e.message || 'Speech unavailable.');
    }
  };

  const tapToPlay = async () => {
    unlockAudio();
    const { narration, lessonId } = lastPlayRef.current || {};
    if (narration || lessonId) {
      await speak(narration || { text: lesson?.content || '' }, lessonId || lesson?.id, { fromGesture: true });
      return;
    }
    // fallback: play current lesson
    await speak({ text: lesson?.content || '' }, lesson?.id, { fromGesture: true });
  };

  const ctl = async (action, value) => {
    try {
      // Unlock synchronously for actions that may trigger audio.
      if (['resume', 'next', 'previous', 'goto', 'repeat', 'language', 'presenter'].includes(action)) {
        unlockAudio();
      }

      // Local pause for currently playing audio
      if (action === 'pause') {
        const a = audioRef.current;
        if (a && !a.paused) { try { a.pause(); } catch {} setSpeaking(false); }
        const r = await api(`/classrooms/${id}/control`, { method: 'POST', body: { action, value } });
        setD(r);
        return;
      }
      if (action === 'resume') {
        const a = audioRef.current;
        if (a && a.paused && a.src && !isSilentSrc(a) && !a.error) {
          try {
            a.muted = false;
            await a.play();
            unlockedRef.current = true;
            setNeedsTap(false);
            setStageError('');
            const r = await api(`/classrooms/${id}/control`, { method: 'POST', body: { action, value } });
            setD(r);
            return;
          } catch (e) {
            console.error('Resume play() failed', { name: e?.name, message: e?.message });
          }
        }
        // no valid local audio to resume - fall through to fetch a fresh URL/blob and play
      }

      const r = await api(`/classrooms/${id}/control`, { method: 'POST', body: { action, value } });
      setD(r);
      if (action === 'slower' || action === 'faster') { if (audioRef.current) audioRef.current.playbackRate = r.session?.speed || speed; }
      const curLesson = Math.min(Math.max(1, r.session?.current_lesson || 1), Math.max(1, (r.lessons || []).length));
      const lid = r.lessons?.[curLesson - 1]?.id;
      await speak(r.narration, lid, { fromGesture: true });
    } catch (x) { console.error('Classroom control failed', x); setStageError(x.message || 'Failed'); toast(x.message || 'Failed'); }
  };

  const start = async () => {
    // Unlock audio synchronously in this click handler before async work.
    unlockAudio();
    setBusy(true);
    setStageError('');
    try {
      const r = await api(`/classrooms/${id}/start`, { method: 'POST' });
      setD(r);
      const curLesson = Math.min(Math.max(1, r.session?.current_lesson || 1), Math.max(1, (r.lessons || []).length));
      const lid = r.lessons?.[curLesson - 1]?.id;
      const narration = r.narration || { text: r.lessons?.[curLesson - 1]?.content || 'Lesson started.' };
      await speak(narration, lid, { fromGesture: true });
    }
    catch (x) { console.error('Start class failed', x); setStageError(x.message || 'Could not start class.'); toast(x.message || 'Could not start class.'); }
    finally { setBusy(false); }
  };

  const endClass = async () => {
    if (!await confirm({ title: 'End this class?', text: 'This will end the live class for everyone in the room.', confirmLabel: 'End class' })) return;
    try {
      await api(`/classrooms/${id}/end`, { method: 'POST' });
      stopAudio();
      navigate('/home');
    } catch (x) { toast(x.message || 'Failed'); }
  };

  const ask = async () => {
    const question = q.trim();
    if (!question) return;
    unlockAudio();
    try {
      const r = await api(`/classrooms/${id}/ask`, { method: 'POST', body: { question } });
      setAns(r.text);
      setQ('');
      loadQuestions();
      speak(r, null, { fromGesture: true });
    } catch (x) { toast(x.message || 'Failed'); }
  };

  const mic = () => {
    const R = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!R) return toast('Voice input is not supported in this browser');
    // AI HOOK: swap for MediaRecorder -> POST /api/ai/transcribe once the Santali/Ho/Mundari/Kui STT is ready
    const r = new R();
    r.lang = 'hi-IN';
    r.onresult = e => setQ(e.results[0][0].transcript);
    r.start();
  };

  const c = d?.classroom;
  const sObj = d?.session;
  const cur = d ? Math.min(Math.max(1, sObj?.current_lesson || 1), Math.max(1, d.lessons.length)) : 1;
  const lesson = d?.lessons?.[cur - 1] || { title: 'No topics yet', content: '' };
  const progress = d?.lessons?.length ? Math.round((cur / d.lessons.length) * 100) : 0;
  const isSantali = /santali/i.test(String(c?.language || ''));
  const lessonId = lesson?.id;
  const s = sObj;

  // Preload current and next topic background images to avoid late appearance.
  useEffect(() => {
    const names = [
      lesson?.santaliAudioName || lesson?.santali_audio_name || '',
      d?.lessons?.[cur]?.santaliAudioName || d?.lessons?.[cur]?.santali_audio_name || ''
    ];
    const urls = [...new Set(names.flatMap(bgUrlsForAudio))];
    urls.forEach((url) => { const img = new Image(); img.decoding = 'async'; img.src = url; });
  }, [lesson?.santaliAudioName, lesson?.santali_audio_name, cur, d?.lessons]);

  // When page opens on an already-started class, show Tap to play (no auto-play).
  useEffect(() => {
    if (s && isSantali && lesson?.hasSantaliAudio) {
      setNeedsTap(v => v || true);
      lastPlayRef.current = { narration: { text: lesson?.content || '' }, lessonId: lesson?.id };
    }
  }, [s?.id, isSantali, lesson?.id, lesson?.hasSantaliAudio]);

  // Fullscreen / overlay mode
  useEffect(() => {
    const onFs = () => setIsNativeFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    if (!stageFs) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => { if (e.key === 'Escape') setStageFs(false); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [stageFs]);

  const enterFullscreen = async () => {
    const el = stageRef.current;
    if (el?.requestFullscreen) {
      try { await el.requestFullscreen(); return; } catch (e) { console.error('Fullscreen request failed', e); }
    }
    // Fallback (e.g. some iPhones): full-window overlay
    setStageFs(true);
  };

  const exitFullscreen = async () => {
    if (document.fullscreenElement) {
      try { await document.exitFullscreen(); } catch (e) { console.error('Exit fullscreen failed', e); }
    }
    setStageFs(false);
  };

  if (!d) return <Shell active="classes"><p className="sub">Loading class...</p></Shell>;

  const showTapToPlay = !!(needsTap && (
    lastPlayRef.current?.lessonId ||
    lastPlayRef.current?.narration ||
    lesson?.hasSantaliAudio ||
    (!isSantali && lesson?.content)
  ));
  const hasStageBgImages = bgUrlsForAudio(lesson?.santaliAudioName || lesson?.santali_audio_name || '').length > 0;

  const renderStage = (fullscreenMode = false) => (
    <div className={'live-stage-shell' + (fullscreenMode ? ' is-fullscreen' : '')}>
      <div className={'stage live-stage' + (speaking ? ' is-speaking' : '')}>
        <StageBackground audioRef={audioRef} audioName={lesson?.santaliAudioName || lesson?.santali_audio_name || ''} active={!!speaking} />
        {/* AI HOOK: replace with presenter video/avatar stream */}
        <Presenter presenterId={c.presenter} meta={meta} speaking={speaking} />
        <div className="stage-hud">
          <div className="stage-hud-row">
            <div className="stage-progress-pill">
              <div className="mm-progress stage-progress-bar" aria-label={`Topic ${cur} of ${d.lessons.length}`}>
                <i style={{ width: progress + '%' }} />
              </div>
              <small className="stage-progress-label">Topic {cur} of {d.lessons.length}</small>
            </div>
            {hasStageBgImages ? <span className="stage-ai-fallback">AI-generated</span> : null}
          </div>
          {stageError ? (
            <div className="stage-error" role="alert">
              <span>{stageError}</span>
              <button type="button" className="stage-error-dismiss" onClick={() => setStageError('')} aria-label="Dismiss error">&times;</button>
            </div>
          ) : null}
        </div>
        {showTapToPlay ? (
          <div className="stage-tap-overlay">
            <button type="button" className="btn stage-tap-btn" onClick={tapToPlay}>Tap to play</button>
          </div>
        ) : null}
      </div>

      {fullscreenMode ? (
        <div className="live-fs-controls" aria-label="Presentation controls">
          {s && isTeacher ? (
            <>
              <button className="btn ghost" onClick={() => ctl(s.paused ? 'resume' : 'pause')}>{s.paused ? 'Resume' : 'Pause'}</button>
              <button className="btn ghost" onClick={stopAudio}>Stop</button>
              <button className="btn ghost" onClick={() => ctl('repeat')}>Repeat</button>
              <button className="btn ghost" onClick={() => ctl('next')}>Next</button>
            </>
          ) : null}
          <button className="btn" onClick={exitFullscreen}>Exit</button>
        </div>
      ) : null}
    </div>
  );

  const fullscreenActive = isNativeFs || stageFs;

  return (
    <Shell active="classes">
      <h2>Class {c.class_no} - {c.subject} - {c.module}</h2>
      <p className="sub">
        {c.language} - <span className={'tag' + (s ? ' live' : '')}>{s ? (s.paused ? 'paused' : 'live') : c.status}</span> - {d.participants} students asking
      </p>
      <div className="band band--divider" aria-hidden="true" />

      <div className="live-wrap">
        <div>
          <div ref={stageRef} className="live-stage-host">
            {/* In native element fullscreen the browser fullscreens this host; keep stage visible. */}
            {!stageFs ? renderStage(isNativeFs) : <div className="stage stage--placeholder" style={{ minHeight: 220 }} aria-hidden="true" />}
          </div>

          {stageFs ? (
            <div className="live-fs-overlay" role="dialog" aria-label="Teaching stage fullscreen">
              {renderStage(true)}
            </div>
          ) : null}

          <div className="ctrls">
            {s && isTeacher ? (
              <>
                <button className="btn ghost" onClick={() => ctl('previous')}>Previous</button>
                <button className="btn ghost" onClick={() => ctl(s.paused ? 'resume' : 'pause')}>{s.paused ? 'Resume' : 'Pause'}</button>
                <button className="btn ghost" onClick={stopAudio}>Stop</button>
                <button className="btn ghost" onClick={() => ctl('repeat')}>Repeat</button>
                <button className="btn ghost" onClick={() => ctl('next')}>Next</button>
                <select style={{ width: 'auto' }} value={c.language} onChange={e => ctl('language', e.target.value)} aria-label="Teaching language">
                  {(meta?.languages || []).map(l => <option key={l} value={l}>{l}</option>)}
                </select>
                <button className="btn red" onClick={endClass}>End class</button>
              </>
            ) : null}
            {!s && isTeacher ? (
              <button className="btn" disabled={busy} onClick={start}>{busy ? 'Starting...' : 'Start class'}</button>
            ) : null}
            <select value={speed} onChange={e => { const v = +e.target.value; setSpeed(v); if (audioRef.current) audioRef.current.playbackRate = v; }} style={{ width: 'auto' }} aria-label="Playback speed">
              {[0.75, 1, 1.25, 1.5].map(v => <option key={v} value={v}>{v}x</option>)}
            </select>
            <button className="btn ghost" onClick={enterFullscreen}>Fullscreen</button>
            <button className="btn ghost" aria-pressed={boardOpen} onClick={() => setBoardOpen(v => !v)}>Smartboard</button>
          </div>

          <div className="card" style={{ marginTop: 14 }}>
            <label htmlFor="q" style={{ marginTop: 0 }}>Ask a question</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input id="q" value={q} onChange={e => setQ(e.target.value)} placeholder="What is the water cycle?" onKeyDown={e => e.key === 'Enter' && ask()} />
              <button className="btn" onClick={mic} title="Speak">Mic</button>
              <button className="btn" onClick={ask}>Ask</button>
            </div>
            {ans ? <div className="ai">{ans}</div> : null}
          </div>

          {boardOpen ? <Smartboard storageKey={'classroom-' + id} /> : null}
        </div>

        <div>
          <div className="card lessons">
            <b>Lesson topics</b>
            <div style={{ marginTop: 8 }}>
              {d.lessons.map((l, i) => (
                <button key={l.id} className={i + 1 === cur ? 'on' : ''} aria-pressed={i + 1 === cur}
                  aria-disabled={!isTeacher}
                  onClick={() => isTeacher && s && ctl('goto', i + 1)}>
                  {i + 1}. {l.title}
                </button>
              ))}
            </div>
            <a className="btn ghost" style={{ display: 'block', textAlign: 'center', textDecoration: 'none', marginTop: 10 }}
              href={`#/quiz/${c.module_id}/${c.id}`}>Open quiz</a>
          </div>

          <div className="card" style={{ marginTop: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <b>Questions &amp; answers</b>
              <button type="button" className="mm-toggle" onClick={loadQuestions} aria-label="Refresh questions">Refresh</button>
            </div>
            <div style={{ marginTop: 8, maxHeight: 300, overflow: 'auto' }}>
              {questions.length ? questions.map(x => (
                <div className="mm-history-item" key={x.id}>
                  <b>{x.question}</b>
                  <div className="sub">{x.answer}</div>
                </div>
              )) : <p className="sub">No questions yet in this session.</p>}
            </div>
          </div>
        </div>
      </div>
    </Shell>
  );
}
