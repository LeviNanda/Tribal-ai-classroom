import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Shell from '../components/Shell.jsx';
import { ArtEmpty, ArtLoader, PageHead } from '../art.jsx';
import { api, getToken } from '../api.js';
import { useToast } from '../ui.jsx';

const LANG_NAME = { or: 'Odia', en: 'English', hi: 'Hindi', sat: 'Santali' };

export default function TextbookLesson() {
  const { sid } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const feedEndRef = useRef(null);
  const audioRef = useRef(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [meta, setMeta] = useState(null);
  const [book, setBook] = useState(null);
  const [remote, setRemote] = useState(null);
  const [events, setEvents] = useState([]);
  const [busy, setBusy] = useState(false);

  const [answer, setAnswer] = useState('');
  const [doubtOpen, setDoubtOpen] = useState(false);
  const [doubt, setDoubt] = useState('');
  const [speakingIdx, setSpeakingIdx] = useState(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const d = await api(`/model2/sessions/${sid}`);
      setMeta(d.session);
      setBook(d.book);
      setRemote(d.remote);
      setEvents(d.remote?.history || []);
    } catch (e) {
      setError(e.message || 'Could not load teaching session.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    return () => {
      if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
    };
  }, [sid]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [events.length]);

  const refreshState = async () => {
    try {
      const d = await api(`/model2/sessions/${sid}`);
      setMeta(d.session);
      setRemote(d.remote);
      setEvents(d.remote?.history || []);
    } catch { /* ignore */ }
  };

  const next = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const ev = await api(`/model2/sessions/${sid}/next`, { method: 'POST' });
      setEvents(prev => [...prev, ev]);
      await refreshState();
    } catch (e) {
      toast(e.message || 'Could not continue lesson.');
    } finally {
      setBusy(false);
    }
  };

  const submitAnswer = async () => {
    const text = answer.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      setEvents(prev => [...prev, { type: 'student_answer', text }]);
      const ev = await api(`/model2/sessions/${sid}/answer`, { method: 'POST', body: { text } });
      setAnswer('');
      setEvents(prev => [...prev, ev]);
      await refreshState();
    } catch (e) {
      toast(e.message || 'Could not check answer.');
    } finally {
      setBusy(false);
    }
  };

  const askDoubt = async () => {
    const text = doubt.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      setEvents(prev => [...prev, { type: 'student_doubt', text }]);
      const ev = await api(`/model2/sessions/${sid}/doubt`, { method: 'POST', body: { text } });
      setDoubt('');
      setEvents(prev => [...prev, ev]);
    } catch (e) {
      toast(e.message || 'Could not answer doubt.');
    } finally {
      setBusy(false);
    }
  };

  const finishRecap = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const ev = await api(`/model2/sessions/${sid}/recap`, { method: 'POST' });
      setEvents(prev => [...prev, ev]);
      await refreshState();
    } catch (e) {
      toast(e.message || 'Could not finish lesson.');
    } finally {
      setBusy(false);
    }
  };

  const speak = async (text, idx) => {
    const langCode = meta?.language || remote?.plan?.language || 'en';
    if (langCode === 'sat') return toast('Santali voice is not available yet.');
    if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
    if (speakingIdx === idx) { setSpeakingIdx(null); return; }
    setSpeakingIdx(idx);
    try {
      const r = await fetch('/api/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() },
        body: JSON.stringify({ text: String(text || '').slice(0, 3900), language: LANG_NAME[langCode] || 'English', presenter: 'female' })
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d.error || 'Could not play speech.');
      }
      const ct = r.headers.get('content-type') || '';
      let url;
      if (ct.includes('application/json')) {
        const d = await r.json();
        url = d.audioUrl;
      } else {
        url = URL.createObjectURL(await r.blob());
      }
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => setSpeakingIdx(null);
      audio.onerror = () => setSpeakingIdx(null);
      await audio.play();
    } catch (e) {
      setSpeakingIdx(null);
      toast(e.message || 'Could not play speech.');
    }
  };

  const plan = remote?.plan;
  const finished = remote?.state === 'finished';
  const asking = remote?.state === 'asking';
  const steps = plan?.steps || [];
  const stepIdx = Math.min(remote?.step || 0, Math.max(0, steps.length - 1));
  const curStep = steps[stepIdx];
  const isLlmLesson = steps.some(s => s.llm_generated);
  const langCode = meta?.language || plan?.language || 'en';

  return (
    <Shell active="books">
      <div className="mm-wrap">
        <PageHead
          title={meta ? `Ch ${meta.chapter_number}: ${meta.chapter_title}` : 'AI Teaching Lesson'}
          sub={book ? `${book.title} · Taught in ${LANG_NAME[langCode] || langCode}${isLlmLesson ? ' · AI-adapted lesson' : ' · Extracted textbook mode'}` : 'Interactive chapter lesson'}
        />

        {loading ? <ArtLoader text="Loading AI lesson…" /> : error ? (
          <div className="card">
            <div className="mm-empty-state">
              <p role="alert">{error}</p>
              <button type="button" className="btn" onClick={() => navigate('/books')}>Back to Books</button>
            </div>
          </div>
        ) : (
          <div className="card m2-lesson-card">
            <div className="m2-lesson-top">
              <div>
                <span className={'m2-badge ' + (finished ? 'saved' : asking ? 'busy' : 'ready')}>
                  {finished ? 'Completed' : asking ? 'Waiting for answer' : 'Teaching'}
                </span>
                {curStep && !finished ? (
                  <span className="sub" style={{ marginLeft: 10 }}>
                    Topic {stepIdx + 1}/{steps.length}: <b>{curStep.title}</b>
                  </span>
                ) : null}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn ghost" onClick={() => navigate('/books')}>Back to Books</button>
                {!finished ? (
                  <button type="button" className="btn ghost" disabled={busy} onClick={finishRecap}>Finish &amp; Recap</button>
                ) : null}
              </div>
            </div>

            <div className="m2-feed" role="log" aria-live="polite">
              {!events.length ? (
                <div className="m2-empty">
                  <ArtEmpty text="Ready to start this lesson. Click Next to begin!" />
                </div>
              ) : null}
              {events.map((ev, i) => {
                const isStudent = ev.type === 'student_answer' || ev.type === 'student_doubt';
                const canSpeak = !isStudent && ev.text && langCode !== 'sat';
                return (
                  <div key={i} className={'m2-bubble ' + (isStudent ? 'student' : 'teacher') + ' kind-' + ev.type}>
                    <div className="m2-bubble-head">
                      <b>
                        {ev.type === 'student_answer' ? 'Answer'
                          : ev.type === 'student_doubt' ? 'Doubt'
                          : ev.type === 'question' ? 'AI Teacher · Question'
                          : ev.type === 'feedback' ? 'AI Teacher · Feedback'
                          : ev.type === 'doubt_answer' ? 'AI Teacher · Doubt Answer'
                          : ev.type === 'recap' ? 'Lesson Recap'
                          : 'AI Teacher'}
                      </b>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        {ev.pages?.[0] ? <span className="sub" style={{ fontSize: 11 }}>p. {ev.pages[0]}</span> : null}
                        {canSpeak ? (
                          <button type="button" className="m2-speak-btn" onClick={() => speak(ev.text, i)}>
                            {speakingIdx === i ? 'Stop' : 'Speak'}
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <div className={'m2-bubble-text' + (langCode === 'sat' ? ' m2-olchiki' : '')}>{ev.text}</div>
                    {ev.evaluation ? (
                      <div className="m2-eval-line">
                        <span className={'m2-badge ' + (ev.evaluation.verdict === 'correct' ? 'ready' : ev.evaluation.verdict === 'partial' ? 'busy' : 'warn')}>
                          {ev.evaluation.verdict}
                        </span>
                        <span className="sub" style={{ fontSize: 11 }}>checked by {ev.evaluation.method}{ev.evaluation.needs_review ? ' · teacher review recommended' : ''}</span>
                      </div>
                    ) : null}
                    {ev.type === 'doubt_answer' && ev.sources?.[0] ? (
                      <div className="sub" style={{ fontSize: 11, marginTop: 6 }}>
                        Source: PDF page {ev.sources[0].page} ({ev.sources[0].section_id})
                      </div>
                    ) : null}
                    {ev.type === 'recap' ? (
                      <div className="m2-recap-stats">
                        <span><b>Topics:</b> {(ev.topics || []).length}</span>
                        <span><b>Score:</b> {ev.score?.correct ?? 0}/{ev.score?.asked ?? 0}</span>
                        <span><b>Doubts:</b> {(ev.doubts || []).length}</span>
                        {ev.revise?.length ? <span><b>Revise:</b> {ev.revise.join(', ')}</span> : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
              <div ref={feedEndRef} />
            </div>

            {!finished ? (
              <div className="m2-controls">
                {asking ? (
                  <div className="m2-input-row">
                    <input value={answer} onChange={e => setAnswer(e.target.value)} placeholder="Type the student's answer…"
                      aria-label="Student answer" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submitAnswer(); } }} />
                    <button type="button" className="btn" disabled={busy || !answer.trim()} onClick={submitAnswer}>Submit Answer</button>
                  </div>
                ) : (
                  <div className="m2-input-row" style={{ justifyContent: 'space-between' }}>
                    <span className="sub">{!events.length ? 'Click Start / Next to hear the introduction.' : 'Continue when the class is ready.'}</span>
                    <button type="button" className="btn" disabled={busy} onClick={next}>
                      {busy ? 'Loading…' : (!events.length ? 'Start Lesson' : 'Next →')}
                    </button>
                  </div>
                )}

                <div className="m2-doubt-wrap">
                  <button type="button" className="btn ghost" onClick={() => setDoubtOpen(v => !v)}>
                    {doubtOpen ? 'Hide Doubt Box' : 'Ask a Doubt (keeps position)'}
                  </button>
                  {doubtOpen ? (
                    <div className="m2-input-row" style={{ marginTop: 8 }}>
                      <input value={doubt} onChange={e => setDoubt(e.target.value)} placeholder="Ask any question from this textbook…"
                        aria-label="Ask a doubt" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); askDoubt(); } }} />
                      <button type="button" className="btn" disabled={busy || !doubt.trim()} onClick={askDoubt}>Ask Doubt</button>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="m2-controls" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <span className="sub">This AI lesson is finished.</span>
                <button type="button" className="btn" onClick={() => navigate('/books')}>Return to Books</button>
              </div>
            )}
          </div>
        )}
      </div>
    </Shell>
  );
}
