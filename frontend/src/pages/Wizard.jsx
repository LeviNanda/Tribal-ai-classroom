import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Shell from '../components/Shell.jsx';
import SubjectCard from '../components/SubjectCard.jsx';
import { GLYPH, Icon, presenterMedia, presenterName } from '../art.jsx';
import { api, getToken } from '../api.js';
import { useToast } from '../ui.jsx';
import { clearWiz, firstMissingStep, loadWiz, saveWiz } from '../wizardStore.js';

const STEPS = ['Pick Class', 'Pick Subject', 'Pick Chapter', 'Pick Topic(s)', 'Choose Teaching Language', 'Choose AI Presenter', 'Review & Start'];


export default function Wizard() {
  const { step } = useParams();
  const stepNo = Math.min(7, Math.max(1, +step || 1));
  const navigate = useNavigate();
  const toast = useToast();

  const [wiz, setWiz] = useState(loadWiz);
  const [meta, setMeta] = useState(null);
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState(null);
  const [chapters, setChapters] = useState([]);
  const [lessons, setLessons] = useState([]);
  const [chapterSearch, setChapterSearch] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [previewId, setPreviewId] = useState(null);
  const [previewState, setPreviewState] = useState('idle'); // idle | loading | playing | paused
  const previewAudioRef = useRef(null);
  const previewUrlRef = useRef(null);

  const stopPreview = () => {
    const a = previewAudioRef.current;
    if (a) { a.pause(); a.currentTime = 0; }
    if (previewUrlRef.current && previewUrlRef.current.startsWith('blob:')) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPreviewState('idle');
    setPreviewId(null);
  };

  useEffect(() => () => { stopPreview(); }, []);

  const setW = patch => {
    setWiz(w => {
      const n = { ...w, ...patch };
      saveWiz(n);
      return n;
    });
  };

  /* Load meta + classes once. */
  useEffect(() => {
    api('/meta').then(setMeta).catch(x => setErr(x.message));
    api('/classes').then(list => {
      setClasses(list);
      setWiz(w => {
        if (w.classNo && !w.classId) {
          const cl = list.find(c => c.no === w.classNo || c.id === w.classNo);
          if (cl) { const n = { ...w, classId: cl.id }; saveWiz(n); return n; }
        }
        return w;
      });
    }).catch(x => setErr(x.message));
  }, []);

  /* Subjects for the chosen class. */
  useEffect(() => {
    const key = wiz.classId || wiz.classNo;
    if (!key) { setSubjects([]); return; }
    let alive = true;
    const ep = wiz.classId
      ? '/classes/' + encodeURIComponent(wiz.classId) + '/subjects'
      : '/subjects?class=' + encodeURIComponent(wiz.classNo);
    api(ep).then(r => {
      if (!alive) return;
      setSubjects(wiz.classId
        ? r.map(x => ({ name: x.name, coverImage: x.coverImage, code: x.code, hasBook: x.hasBook, classSubjectId: x.classSubjectId, subjectId: x.subjectId, chapterCount: x.chapterCount }))
        : r.map(n => ({ name: n })));
    }).catch(x => { if (alive) setErr(x.message); });
    return () => { alive = false; };
  }, [wiz.classId, wiz.classNo]);

  /* Chapters for the chosen subject. */
  useEffect(() => {
    if (!wiz.subject || !wiz.classNo) { setChapters([]); return; }
    let alive = true;
    api('/modules?class=' + encodeURIComponent(wiz.classNo) + '&subject=' + encodeURIComponent(wiz.subject))
      .then(r => { if (alive) setChapters(r); }).catch(x => { if (alive) setErr(x.message); });
    return () => { alive = false; };
  }, [wiz.classNo, wiz.subject]);

  /* Topics for the chosen chapter. */
  useEffect(() => {
    if (!wiz.chapterId) { setLessons([]); return; }
    let alive = true;
    api('/modules/' + encodeURIComponent(wiz.chapterId) + '/lessons')
      .then(r => { if (alive) setLessons(r); }).catch(x => { if (alive) setErr(x.message); });
    return () => { alive = false; };
  }, [wiz.chapterId]);

  /* Never let the URL skip ahead of the data the user has picked. */
  useEffect(() => {
    const first = firstMissingStep(wiz);
    if (stepNo > first) navigate('/classes/new/' + first, { replace: true });
  }, [stepNo, wiz, navigate]);

  const chapter = chapters.find(c => c.id === wiz.chapterId);

  const pickClass = (cl) => {
    setW({ classNo: cl.no || cl.id, classId: cl.id, subject: null, chapterId: null, topicIds: [], language: null, presenter: null, scheduledFor: '' });
    setSubjects(null);
    navigate('/classes/new/2');
  };
  const pickSubject = (name) => {
    setW({ subject: name, chapterId: null, topicIds: [], language: null, presenter: null, scheduledFor: '' });
    navigate('/classes/new/3');
  };
  const pickChapter = (id) => {
    setW({ chapterId: id, topicIds: [], language: null, presenter: null, scheduledFor: '' });
    navigate('/classes/new/4');
  };
  const toggleTopic = (id) => {
    setW({ topicIds: wiz.topicIds.includes(id) ? wiz.topicIds.filter(x => x !== id) : [...new Set([...wiz.topicIds, id])] });
  };

  const previewVoice = async (id) => {
    const lang = wiz.language || 'English';
    if (/santali/i.test(lang)) return toast('Santali voice is not available yet.');
    const a = previewAudioRef.current;

    // toggle pause/resume for same presenter
    if (previewId === id && a) {
      if (previewState === 'playing') { a.pause(); setPreviewState('paused'); return; }
      if (previewState === 'paused') {
        try { await a.play(); setPreviewState('playing'); } catch (e) { if (e?.name === 'NotAllowedError') toast('Tap play to allow audio in this browser.'); }
        return;
      }
    }

    stopPreview();
    const name = presenterName(meta, id);
    const text = `Hello students! I am your ${name}. Let us learn together in ${lang}.`;
    setPreviewId(id);
    setPreviewState('loading');
    try {
      const r = await fetch('/api/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() },
        body: JSON.stringify({ text, language: lang, presenter: id })
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        throw new Error(err.error || 'Speech failed.');
      }
      const ct = r.headers.get('content-type') || '';
      let url;
      if (ct.includes('application/json')) {
        const data = await r.json();
        url = data.audioUrl;
      } else {
        const blob = await r.blob();
        url = URL.createObjectURL(blob);
      }
      if (!url) throw new Error('Speech failed.');
      const audio = previewAudioRef.current || new Audio();
      previewAudioRef.current = audio;
      previewUrlRef.current = url;
      audio.src = url;
      audio.onended = () => { setPreviewState('idle'); setPreviewId(null); };
      audio.onerror = () => { setPreviewState('idle'); setPreviewId(null); };
      setPreviewState('playing');
      try {
        await audio.play();
      } catch (e) {
        setPreviewState('paused');
        if (e?.name === 'NotAllowedError') toast('Tap play to allow audio in this browser.');
      }
    } catch (e) {
      setPreviewState('idle');
      setPreviewId(null);
      toast(e.message || 'Speech unavailable.');
    }
  };

  const save = async (now) => {
    if (saving) return;
    if (firstMissingStep(wiz) !== 7) { setErr('Complete all steps before starting a classroom.'); return; }
    setSaving(true); setErr('');
    try {
      const c = await api('/classrooms', {
        method: 'POST',
        body: {
          classNo: wiz.classNo, classId: wiz.classId, subject: wiz.subject, moduleId: wiz.chapterId,
          topicIds: wiz.topicIds, language: wiz.language, presenter: wiz.presenter,
          scheduledFor: wiz.scheduledFor || null, startNow: now
        }
      });
      clearWiz();
      if (now) navigate('/live/' + c.id);
      else { toast('Draft saved'); navigate('/classes'); }
    } catch (x) {
      setErr(x.message || 'Could not save. Please try again.');
      setSaving(false);
    }
  };

  const done = [!!wiz.classNo, !!wiz.subject, !!wiz.chapterId, !!wiz.topicIds.length, !!wiz.language, !!wiz.presenter, false];
  const chips = [];
  if (wiz.classNo) chips.push('Class ' + wiz.classNo);
  if (wiz.subject) chips.push(wiz.subject);
  if (chapter?.title) chips.push(chapter.title);
  if (wiz.topicIds.length) chips.push(wiz.topicIds.length + ' topic' + (wiz.topicIds.length === 1 ? '' : 's'));
  if (wiz.language) chips.push(wiz.language);
  if (wiz.presenter) chips.push(presenterName(meta, wiz.presenter));

  const back = () => stepNo === 1 ? navigate('/classes') : navigate('/classes/new/' + (stepNo - 1));

  const classChoices = classes;

  let subtitle = '', content = null, actions = null;

  if (stepNo === 1) {
    subtitle = 'Choose the class you want to teach.';
    content = classChoices.length ? (
      <>
        <div className="band band--thin wz-grid-band" aria-hidden="true" />
        <div className="wz-grid">
          {classChoices.map((cl, i) => {
            const v = cl.no || cl.id;
            return (
              <button type="button" key={cl.id} className={'wz-card' + (wiz.classNo === v ? ' sel' : '')} onClick={() => pickClass(cl)}>
                <span className="wz-card-top"><b>{cl.name}</b><span className="wz-card-check"><Icon id="check" /></span></span>
                <small>{wiz.classNo === v ? 'Selected class' : 'Tap to choose'}</small>
                <svg className="wz-card-art" viewBox="0 0 40 64" aria-hidden="true"><use href={'#w-' + (i % 2 ? 'hut' : 'tree')} /></svg>
              </button>
            );
          })}
        </div>
        <p className="wz-hint">Choosing a card moves to the next step automatically.</p>
      </>
    ) : <div className="empty wz-empty"><svg className="art" viewBox="0 0 80 64" aria-hidden="true"><use href="#w-hut" /></svg><p className="sub">No classes with chapters yet.</p></div>;
    actions = <button type="button" className="btn ghost" onClick={back}>Back</button>;
  }

  if (stepNo === 2) {
    subtitle = `Subjects available for Class ${wiz.classNo}.`;
    content = subjects === null ? <p className="sub">Loading subjects…</p> : subjects.length ? (
      <div className="subject-cards" role="radiogroup" aria-label={`Subjects for Class ${wiz.classNo}`}>
        {subjects.map(s => (
          <SubjectCard key={s.name} s={s} selected={wiz.subject === s.name} onClick={() => pickSubject(s.name)}
            meta={s.chapterCount !== undefined ? s.chapterCount + ' chapter' + (s.chapterCount === 1 ? '' : 's') : ''} />
        ))}
      </div>
    ) : <div className="empty wz-empty"><svg className="art" viewBox="0 0 80 64" aria-hidden="true"><use href="#w-hut" /></svg><p className="sub">No subjects found for Class {wiz.classNo}. Go back and pick another class.</p></div>;
    actions = (
      <>
        <button type="button" className="btn ghost" onClick={back}>Back</button>
        <button type="button" className="btn" disabled={!wiz.subject} onClick={() => navigate('/classes/new/3')}>Continue</button>
      </>
    );
  }

  if (stepNo === 3) {
    subtitle = `Chapters for ${wiz.subject} · Class ${wiz.classNo}.`;
    const filtered = chapters.filter(c => !chapterSearch || ((c.chapter_no ? 'Ch ' + c.chapter_no + ': ' : '') + c.title).toLowerCase().includes(chapterSearch.toLowerCase()));
    content = chapters.length ? (
      <>
        <div className="band band--thin wz-grid-band" aria-hidden="true" />
        {chapters.length > 12 && (
          <input type="search" placeholder="Search chapters" value={chapterSearch} onChange={e => setChapterSearch(e.target.value)} style={{ marginBottom: 12 }} />
        )}
        <div className="wz-grid">
          {filtered.map((c, i) => (
            <button type="button" key={c.id} className={'wz-card' + (wiz.chapterId === c.id ? ' sel' : '')} onClick={() => pickChapter(c.id)}>
              <span className="wz-card-top"><b>{(c.chapter_no ? 'Ch ' + c.chapter_no + ': ' : '') + c.title}</b><span className="wz-card-check"><Icon id="check" /></span></span>
              <small>Tap to choose</small>
              <svg className="wz-card-art" viewBox="0 0 40 64" aria-hidden="true"><use href={'#w-' + (i % 2 ? 'sun' : 'hut')} /></svg>
            </button>
          ))}
        </div>
      </>
    ) : <div className="empty wz-empty"><svg className="art" viewBox="0 0 80 64" aria-hidden="true"><use href="#w-hut" /></svg><p className="sub">No chapters yet for {wiz.subject} in Class {wiz.classNo}. Go back and choose another subject.</p></div>;
    actions = (
      <>
        <button type="button" className="btn ghost" onClick={back}>Back</button>
        <button type="button" className="btn" disabled={!wiz.chapterId} onClick={() => navigate('/classes/new/4')}>Continue</button>
      </>
    );
  }

  if (stepNo === 4) {
    subtitle = `Pick one or more topics from ${chapter?.title || 'this chapter'}.`;
    const all = lessons.length && wiz.topicIds.length === lessons.length;
    content = lessons.length ? (
      <>
        <div className="wz-tools">
          <button type="button" className="wz-tool" disabled={all} onClick={() => setW({ topicIds: lessons.map(l => l.id) })}>Select all</button>
          <button type="button" className="wz-tool" disabled={!wiz.topicIds.length} onClick={() => setW({ topicIds: [] })}>Clear</button>
          <span className="wz-count">{wiz.topicIds.length} of {lessons.length} selected</span>
        </div>
        <div className="band band--thin wz-grid-band" aria-hidden="true" />
        <div className="wz-grid wz-topics-grid">
          {lessons.map((l, i) => {
            const sel = wiz.topicIds.includes(l.id);
            return (
              <label className={'wz-card wz-topic' + (sel ? ' sel' : '')} key={l.id}>
                <span className="wz-check-line">
                  <input type="checkbox" checked={sel} onChange={() => toggleTopic(l.id)} />
                  <span className="wz-topic-num">{i + 1}</span>
                  <b>{l.title}</b>
                </span>
                <small>Topic {i + 1} of {lessons.length}</small>
                <svg className="wz-card-art" viewBox="0 0 40 64" aria-hidden="true"><use href="#w-tree" /></svg>
              </label>
            );
          })}
        </div>
      </>
    ) : <div className="empty wz-empty"><svg className="art" viewBox="0 0 80 64" aria-hidden="true"><use href="#w-hut" /></svg><p className="sub">This chapter has no topics yet. Go back and pick another chapter.</p></div>;
    actions = (
      <>
        <button type="button" className="btn ghost" onClick={back}>Back</button>
        <button type="button" className="btn" disabled={!wiz.topicIds.length} onClick={() => navigate('/classes/new/5')}>Continue</button>
      </>
    );
  }

  if (stepNo === 5) {
    subtitle = 'Choose the language the AI presenter will speak in class.';
    const langs = meta?.languages || ['Santali', 'Ho', 'Mundari', 'Kui'];
    content = (
      <>
        <div className="band band--thin wz-grid-band" aria-hidden="true" />
        <div className="wz-grid">
          {langs.map(l => {
            const sel = wiz.language === l;
            return (
              <button type="button" key={l} className={'wz-card wz-lang' + (sel ? ' sel' : '')} aria-pressed={sel} onClick={() => setW({ language: l })}>
                <span className="wz-card-check"><Icon id="check" /></span>
                <span className="glyph">{GLYPH[l] || l}</span>
                <b>{l}</b>
                <small>Teaching language</small>
              </button>
            );
          })}
        </div>
      </>
    );
    actions = (
      <>
        <button type="button" className="btn ghost" onClick={back}>Back</button>
        <button type="button" className="btn" disabled={!wiz.language} onClick={() => navigate('/classes/new/6')}>Continue</button>
      </>
    );
  }

  if (stepNo === 6) {
    subtitle = 'Choose the presenter your students will see on the live stage.';
    content = (
      <>
        <div className="band band--thin wz-grid-band" aria-hidden="true" />
        <div className="wz-grid presenter-grid">
          {(meta?.presenters || [{ id: 'female', name: 'Female Presenter' }, { id: 'male', name: 'Male Presenter' }]).map(p => {
            const sel = wiz.presenter === p.id, pm = presenterMedia(p.id);
            return (
              <div className={'wz-presenter' + (sel ? ' sel' : '')} key={p.id}>
                <button type="button" className="presenter-pick" aria-pressed={sel} aria-label={`Choose ${p.name}`} onClick={() => setW({ presenter: p.id })}>
                  <span className="avatar-wrap">
                    <span className="avatar-fallback" aria-hidden="true">{pm.initials}</span>
                    <img className="presenter-img" src={pm.img} alt={pm.alt} width="600" height="750" loading="lazy" decoding="async" onError={e => e.currentTarget.remove()} />
                    <span className="check-badge" aria-hidden="true"><Icon id="check" /></span>
                  </span>
                  <span className="presenter-name">{p.name}</span>
                  <span className="sel-label">{sel ? 'Selected' : 'Choose presenter'}</span>
                </button>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <button type="button" className="voice-btn" onClick={() => previewVoice(p.id)}>
                    <Icon id="speaker" /><span>{previewId === p.id && previewState === 'loading' ? 'Loading...' : (previewId === p.id && previewState === 'playing' ? 'Pause preview' : (previewId === p.id && previewState === 'paused' ? 'Resume preview' : 'Voice preview'))}</span>
                  </button>
                  {previewId === p.id && (previewState === 'playing' || previewState === 'paused') ? (
                    <button type="button" className="voice-btn" onClick={stopPreview}><span>Stop</span></button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </>
    );
    actions = (
      <>
        <button type="button" className="btn ghost" onClick={back}>Back</button>
        <button type="button" className="btn" disabled={!wiz.presenter} onClick={() => navigate('/classes/new/7')}>Continue</button>
      </>
    );
  }

  if (stepNo === 7) {
    subtitle = 'Check everything, add an optional schedule, then save or start.';
    const names = lessons.filter(l => wiz.topicIds.includes(l.id)).map(l => l.title);
    const rows = [
      ['Class', 'Class ' + wiz.classNo, 1],
      ['Subject', wiz.subject, 2],
      ['Chapter', chapter?.title || '', 3],
      ['Topics', names.length ? `${names.length} selected · ${names.join(', ')}` : 'None', 4],
      ['Teaching language', wiz.language, 5],
      ['AI presenter', presenterName(meta, wiz.presenter), 6]
    ];
    content = (
      <>
        <div className="band band--thin wz-grid-band" aria-hidden="true" />
        <div className="card wz-review">
          <dl>
            {rows.map(([k, v, n]) => (
              <div className="wz-review-row" key={k}>
                <dt>{k}</dt><dd>{v}</dd>
                <button type="button" className="wz-edit" onClick={() => navigate('/classes/new/' + n)}>Edit</button>
              </div>
            ))}
          </dl>
        </div>
        <label htmlFor="sc">Schedule (optional)</label>
        <input id="sc" type="datetime-local" value={wiz.scheduledFor || ''} onChange={e => setW({ scheduledFor: e.target.value })} />
        {err ? <p className="err wz-err" role="alert">{err}</p> : null}
      </>
    );
    actions = (
      <>
        <button type="button" className="btn ghost" onClick={back}>Back</button>
        <span className="wz-action-spacer" />
        <button type="button" className="btn ghost" disabled={saving} onClick={() => save(false)}>{saving ? 'Saving…' : 'Save as draft'}</button>
        <button type="button" className="btn" disabled={saving} onClick={() => save(true)}>{saving ? 'Starting…' : 'Start classroom'}</button>
      </>
    );
  }

  return (
    <Shell active="classes">
      <div className="wz-wrap">
        <div className="wz-progress" role="navigation" aria-label="Setup progress">
          {STEPS.map((name, i) => {
            const n = i + 1, isActive = n === stepNo, can = done[i] && !isActive;
            return (
              <button type="button" key={name} className={'wz-progress-step' + (isActive ? ' active' : '') + (done[i] ? ' done' : '')}
                disabled={!can} aria-current={isActive ? 'step' : undefined} onClick={() => can && navigate('/classes/new/' + n)}>
                <span className="wz-progress-num">{done[i] && !isActive ? <Icon id="check" /> : n}</span>
                <span className="wz-progress-label">{name}</span>
              </button>
            );
          })}
        </div>
        <div className="art-progress-track" style={{ '--progress': ((stepNo - 1) / 6).toFixed(3) }} aria-hidden="true">
          <span className="art-progress-runner"><svg viewBox="0 0 60 60"><use href="#w-sun" /></svg></span>
          <span className="art-progress-hut"><svg viewBox="0 0 80 64"><use href="#w-hut" /></svg></span>
        </div>
        <div className="wz-crumbs" aria-label="Choices so far">
          {chips.length ? chips.map((c, i) => (
            <React.Fragment key={c}>
              <span className="wz-chip">{c}</span>
              {i < chips.length - 1 ? <span className="wz-crumb-sep" aria-hidden="true">›</span> : null}
            </React.Fragment>
          )) : <span className="wz-chip muted">No choices yet</span>}
        </div>
        <section className="wz-screen slide-fwd" aria-labelledby="wz-heading">
          <div className="wz-screen-head">
            <h2 id="wz-heading" tabIndex={-1}>{STEPS[stepNo - 1]}</h2>
            <p className="sub">{subtitle}</p>
          </div>
          <div className="band band--divider wz-screen-band" aria-hidden="true" />
          {err && stepNo !== 7 ? <p className="err wz-err" role="alert">{err}</p> : null}
          {content}
          <div className="wz-actions">{actions}</div>
        </section>
      </div>
    </Shell>
  );
}
