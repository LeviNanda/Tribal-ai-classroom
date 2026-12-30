import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Shell from '../components/Shell.jsx';
import Presenter from '../components/Presenter.jsx';
import Smartboard from '../components/Smartboard.jsx';
import { Icon } from '../art.jsx';
import { api, getToken, getUser } from '../api.js';
import { useConfirm, useToast } from '../ui.jsx';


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
  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);
  const manualElRef = useRef(null);
  const [manualAudioUrl, setManualAudioUrl] = useState('');

  useEffect(() => {
    api('/classrooms/' + id).then(setD).catch(x => toast(x.message));
    api('/meta').then(setMeta).catch(() => {});
  }, [id, toast]);

  const loadQuestions = () => api('/classrooms/' + id + '/questions').then(setQuestions).catch(() => {});
  useEffect(() => { loadQuestions(); }, [id]);
  useEffect(() => () => { stopAudio(); }, []);

  const stopAudio = () => {
    const a = audioRef.current;
    if (a) { a.pause(); a.currentTime = 0; }
    if (audioUrlRef.current && audioUrlRef.current.startsWith('blob:')) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    setSpeaking(false);
  };

  const playUrl = async (url) => {
    stopAudio();
    const a = manualElRef.current || audioRef.current || new Audio();
    audioRef.current = a;
    audioUrlRef.current = url;
    a.src = url;
    a.playbackRate = speed;
    a.onended = () => setSpeaking(false);
    a.onerror = (e) => { console.error('Lesson audio playback error', e); setSpeaking(false); };
    setSpeaking(true);
    try {
      await a.play();
    } catch (e) {
      console.error('Lesson audio play() failed', e);
      setSpeaking(false);
      if (e?.name === 'NotAllowedError') toast('Tap Play on the audio player to allow sound in this browser.');
      else toast('Could not play audio automatically. Use the Play button.');
    }
  };

  const speak = async (n, lessonId) => {
    if (!n?.text && !lessonId) return;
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
          setManualAudioUrl(url);
        } else {
          const blob = await r.blob();
          url = URL.createObjectURL(blob);
          setManualAudioUrl(url);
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
        const ct = r.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const data = await r.json();
          url = data.audioUrl;
        } else {
          const blob = await r.blob();
          url = URL.createObjectURL(blob);
        }
      }
      if (!url) throw new Error('Speech failed.');
      await playUrl(url);
    } catch (e) {
      console.error('Lesson speech/audio failed', e);
      setSpeaking(false);
      toast(e.message || 'Speech unavailable.');
    }
  };

  const ctl = async (action, value) => {
    try {
      // Local pause/resume for currently playing audio
      if (action === 'pause') {
        const a = audioRef.current;
        if (a && !a.paused) { a.pause(); setSpeaking(false); }
        const r = await api(`/classrooms/${id}/control`, { method: 'POST', body: { action, value } });
        setD(r);
        return;
      }
      if (action === 'resume') {
        const a = audioRef.current;
        if (a && a.paused && a.src) {
          try { await a.play(); setSpeaking(true); } catch (e) { console.error('Resume play() failed', e); }
          const r = await api(`/classrooms/${id}/control`, { method: 'POST', body: { action, value } });
          setD(r);
          return;
        }
        // no local audio to resume - fall through to fetch/play
      }

      const r = await api(`/classrooms/${id}/control`, { method: 'POST', body: { action, value } });
      setD(r);
      if (action === 'slower' || action === 'faster') { if (audioRef.current) audioRef.current.playbackRate = r.session?.speed || speed; }
      const cur = Math.min(Math.max(1, r.session?.current_lesson || 1), Math.max(1, (r.lessons || []).length));
      const lessonId = r.lessons?.[cur - 1]?.id;
      await speak(r.narration, lessonId);
    } catch (x) { console.error('Classroom control failed', x); toast(x.message || 'Failed'); }
  };

  const start = async () => {
    setBusy(true);
    try {
      const r = await api(`/classrooms/${id}/start`, { method: 'POST' });
      setD(r);
      const cur = Math.min(Math.max(1, r.session?.current_lesson || 1), Math.max(1, (r.lessons || []).length));
      const lessonId = r.lessons?.[cur - 1]?.id;
      const narration = r.narration || { text: r.lessons?.[cur - 1]?.content || 'Lesson started.' };
      await speak(narration, lessonId);
    }
    catch (x) { toast(x.message || 'Could not start class.'); }
    finally { setBusy(false); }
  };

  const endClass = async () => {
    if (!await confirm({ title: 'End this class?', text: 'This will end the live class for everyone in the room.', confirmLabel: 'End class' })) return;
    try {
      await api(`/classrooms/${id}/end`, { method: 'POST' });
      navigate('/home');
    } catch (x) { toast(x.message || 'Failed'); }
  };

  const ask = async () => {
    const question = q.trim();
    if (!question) return;
    try {
      const r = await api(`/classrooms/${id}/ask`, { method: 'POST', body: { question } });
      setAns(r.text);
      setQ('');
      loadQuestions();
      speak(r);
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

  const fullscreen = () => {
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    stageRef.current?.requestFullscreen?.().catch(() => toast('Fullscreen is not available here.'));
  };

  const c = d?.classroom;
  const sObj = d?.session;
  const cur = d ? Math.min(Math.max(1, sObj?.current_lesson || 1), Math.max(1, d.lessons.length)) : 1;
  const lesson = d?.lessons?.[cur - 1] || { title: 'No topics yet', content: '' };
  const progress = d?.lessons?.length ? Math.round((cur / d.lessons.length) * 100) : 0;
  const isSantali = /santali/i.test(String(c?.language || ''));
  const lessonId = lesson?.id;

  useEffect(() => {
    let cancelled = false;
    if (!isSantali || !lessonId || !lesson?.hasSantaliAudio) { setManualAudioUrl(''); return; }
    (async () => {
      try {
        const r = await fetch(`/api/lessons/${lessonId}/audio`, { headers: { Authorization: 'Bearer ' + getToken() } });
        if (!r.ok) { if (!cancelled) setManualAudioUrl(''); return; }
        const ct = (r.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = await r.json();
          if (!cancelled) setManualAudioUrl(data.audioUrl || '');
        } else {
          const blob = await r.blob();
          const url = URL.createObjectURL(blob);
          if (!cancelled) setManualAudioUrl(url);
          else if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        }
      } catch (e) {
        console.error('Failed to load Santali audio URL', e);
        if (!cancelled) setManualAudioUrl('');
      }
    })();
    return () => { cancelled = true; };
  }, [isSantali, lessonId, lesson?.hasSantaliAudio]);

  if (!d) return <Shell active="classes"><p className="sub">Loading class...</p></Shell>;

  const s = sObj;
  return (
    <Shell active="classes">
      <h2>Class {c.class_no} · {c.subject} · {c.module}</h2>
      <p className="sub">
        {c.language} · <span className={'tag' + (s ? ' live' : '')}>{s ? (s.paused ? 'paused' : 'live') : c.status}</span> · {d.participants} students asking
      </p>
      <div className="band band--divider" aria-hidden="true" />

      <div className="live-wrap">
        <div>
          <div className={'stage live-stage' + (speaking ? ' is-speaking' : '')} ref={stageRef}>
            {/* AI HOOK: replace with presenter video/avatar stream */}
            <Presenter presenterId={c.presenter} meta={meta} speaking={speaking} />
            <div className="stage-body">
              <h3>{lesson.title}</h3>
              <p>{lesson.content}</p>
              <div className="mm-progress" style={{ maxWidth: 320 }} aria-label={`Topic ${cur} of ${d.lessons.length}`}>
                <i style={{ width: progress + '%' }} />
              </div>
              <small className="sub" style={{ display: 'block', marginTop: 4 }}>Topic {cur} of {d.lessons.length}</small>
            </div>
            <div className="stage-drummer" aria-hidden="true">
              <svg viewBox="0 0 40 64" style={{ width: '100%', height: '100%' }}><use href="#w-drummer" x="0" y="0" width="40" height="64" /></svg>
            </div>
          </div>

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
              <button className="btn" disabled={busy} onClick={start}>{busy ? 'Starting…' : 'Start class'}</button>
            ) : null}
            <select value={speed} onChange={e => { const v = +e.target.value; setSpeed(v); if (audioRef.current) audioRef.current.playbackRate = v; }} style={{ width: 'auto' }} aria-label="Playback speed">
              {[0.75, 1, 1.25, 1.5].map(v => <option key={v} value={v}>{v}×</option>)}
            </select>
            <button className="btn ghost" onClick={fullscreen}>Fullscreen</button>
            <button className="btn ghost" aria-pressed={boardOpen} onClick={() => setBoardOpen(v => !v)}>Smartboard</button>
          </div>

          {isSantali ? (
            <div className="card" style={{ marginTop: 12, padding: 12 }}>
              <b style={{ display: 'block', marginBottom: 6 }}>Santali lesson audio</b>
              {lesson?.hasSantaliAudio ? (
                manualAudioUrl
                  ? <audio ref={manualElRef} controls preload="metadata" src={manualAudioUrl} style={{ width: '100%' }}
                    onPlay={() => setSpeaking(true)}
                    onPause={() => setSpeaking(false)}
                    onEnded={() => setSpeaking(false)}
                    onError={(e) => console.error('Santali audio element error', e)} />
                  : <p className="sub" style={{ margin: 0 }}>Loading audio...</p>
              ) : (
                <p className="sub" style={{ margin: 0 }}>No Santali audio uploaded for this topic yet.</p>
              )}
            </div>
          ) : null}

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
