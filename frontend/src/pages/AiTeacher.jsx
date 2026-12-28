import React, { useEffect, useState } from 'react';
import Shell from '../components/Shell.jsx';
import { ArtEmpty, ArtLoader, PageHead } from '../art.jsx';
import { api } from '../api.js';
import { useToast } from '../ui.jsx';

export default function AiTeacher() {
  const toast = useToast();
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [chapters, setChapters] = useState([]);
  const [lessons, setLessons] = useState([]);
  const [approved, setApproved] = useState([]);

  const [classId, setClassId] = useState('');
  const [classSubjectId, setClassSubjectId] = useState('');
  const [moduleId, setModuleId] = useState('');
  const [lessonId, setLessonId] = useState('');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState(null);
  const [context, setContext] = useState(null);
  const [messages, setMessages] = useState([]);
  const [answer, setAnswer] = useState('');

  useEffect(() => { api('/classes').then(setClasses).catch(e => toast(e.message)).finally(() => setLoading(false)); }, []);

  const onClass = async (id) => {
    setClassId(id); setClassSubjectId(''); setModuleId(''); setLessonId(''); setSubjects([]); setChapters([]); setLessons([]); setApproved([]);
    if (!id) return;
    try { setSubjects(await api(`/classes/${id}/subjects`)); } catch (e) { toast(e.message); }
  };
  const onSubject = async (id) => {
    setClassSubjectId(id); setModuleId(''); setLessonId(''); setChapters([]); setLessons([]); setApproved([]);
    const subj = subjects.find(s => String(s.classSubjectId) === String(id));
    const cls = classes.find(c => String(c.id) === String(classId));
    if (!subj || !cls) return;
    const classNo = Number(String(cls.name).match(/\d+/)?.[0] || 0);
    try { setChapters(await api(`/modules?class=${classNo}&subject=${encodeURIComponent(subj.name)}`)); } catch (e) { toast(e.message); }
  };
  const onChapter = async (id) => {
    setModuleId(id); setLessonId(''); setLessons([]); setApproved([]);
    if (!id) return;
    try {
      const [ls, ap] = await Promise.all([api(`/modules/${id}/lessons`), api(`/ai/approved-lessons?classSubjectId=${encodeURIComponent(classSubjectId)}&moduleId=${encodeURIComponent(id)}`)]);
      setLessons(ls || []); setApproved(ap || []);
    } catch (e) { toast(e.message); }
  };

  const approvedLessonIds = new Set((approved || []).map(a => String(a.lesson_id)));
  const availableLessons = lessons.filter(l => approvedLessonIds.has(String(l.id)));

  const start = async () => {
    if (!classSubjectId || !moduleId || !lessonId) return toast('Choose class, subject, chapter and an approved topic.');
    setBusy(true);
    try {
      const d = await api('/ai/sessions', { method: 'POST', body: { classSubjectId: Number(classSubjectId), moduleId: Number(moduleId), lessonId: Number(lessonId) } });
      setSession(d.session); setContext(d.context); setMessages(d.messages || []); setAnswer('');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  };

  const send = async () => {
    if (!session || !answer.trim()) return;
    setBusy(true);
    try {
      const d = await api(`/ai/sessions/${session.id}/respond`, { method: 'POST', body: { answer: answer.trim() } });
      setSession(d.session);
      setMessages(m => [...m, { role: 'student', text: answer.trim(), stage: session.stage }, ...(d.messages || [])]);
      setAnswer('');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  };

  const reset = () => { setSession(null); setContext(null); setMessages([]); setAnswer(''); };

  return (
    <Shell active="ai-teacher">
      <div className="mm-wrap">
        <PageHead title="Santali AI Teacher" sub="Interactive text-based lesson (foundation). Uses teacher-approved Santali (Ol Chiki) lesson content only." />
        {loading ? <ArtLoader text="Loading..." /> : (
          <div className="card" style={{ maxWidth: 980, margin: '0 auto' }}>
            {!session ? (
              <>
                <h3 style={{ marginTop: 0 }}>Select lesson</h3>
                <div className="mm-form-grid">
                  <div><label>Class</label><select value={classId} onChange={e => onClass(e.target.value)}><option value="">Choose class</option>{classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
                  <div><label>Subject</label><select value={classSubjectId} onChange={e => onSubject(e.target.value)} disabled={!classId}><option value="">Choose subject</option>{subjects.map(s => <option key={s.classSubjectId} value={s.classSubjectId}>{s.name}</option>)}</select></div>
                  <div><label>Chapter</label><select value={moduleId} onChange={e => onChapter(e.target.value)} disabled={!classSubjectId}><option value="">Choose chapter</option>{chapters.map(m => <option key={m.id} value={m.id}>{m.chapter_no ? `Ch ${m.chapter_no}: ` : ''}{m.title}</option>)}</select></div>
                  <div><label>Topic (approved only)</label><select value={lessonId} onChange={e => setLessonId(e.target.value)} disabled={!moduleId}><option value="">{moduleId ? (availableLessons.length ? 'Choose approved topic' : 'No approved topic found') : 'Choose chapter first'}</option>{availableLessons.map(l => <option key={l.id} value={l.id}>{l.position}. {l.title}</option>)}</select></div>
                </div>
                {moduleId && !availableLessons.length ? <div className="mm-empty-state" style={{ padding: 16 }}><p className="sub">No teacher-approved Santali AI lesson content is available for this chapter yet. Add/approve lesson content first (foundation API/schema is ready).</p></div> : null}
                <div style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="btn" disabled={busy || !lessonId} onClick={start}>{busy ? 'Starting...' : 'Start Lesson'}</button>
                </div>
              </>
            ) : (
              <>
                <div style={{ display:'flex', justifyContent:'space-between', gap:10, flexWrap:'wrap', alignItems:'flex-start' }}>
                  <div>
                    <h3 style={{ marginTop: 0, marginBottom: 4 }}>{context?.lessonTitle || 'Santali Lesson'}</h3>
                    <p className="sub" style={{ margin: 0 }}>{context?.className} • {context?.subjectName} • {context?.chapterTitle} • {context?.topicTitle}</p>
                    <p className="sub" style={{ margin: '4px 0 0' }}>Language: {context?.language || 'Santali'} ({context?.script || 'Ol Chiki'}) • Stage: {session.stage}</p>
                  </div>
                  <button className="btn ghost" onClick={reset}>Choose another lesson</button>
                </div>
                <div style={{ marginTop: 14, display:'flex', flexDirection:'column', gap:10 }}>
                  {messages.map((m, i) => (
                    <div key={m.id || i} style={{ alignSelf: m.role === 'student' ? 'flex-end' : 'flex-start', maxWidth: '85%', background: m.role === 'student' ? '#f3e6d8' : '#fffaf3', border: '1px solid #ecdccc', borderRadius: 12, padding: '10px 12px' }}>
                      <div style={{ fontSize: 11, color: 'var(--mute)', marginBottom: 4, fontWeight: 700 }}>{m.role === 'student' ? 'Student' : 'AI Teacher'}</div>
                      <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{m.text}</div>
                    </div>
                  ))}
                  {!messages.length && <ArtEmpty text="No lesson messages yet." />}
                </div>
                {session.status !== 'completed' ? (
                  <div style={{ marginTop: 14, display:'flex', gap:8, flexWrap:'wrap' }}>
                    <input value={answer} onChange={e => setAnswer(e.target.value)} placeholder="Type your answer in Santali / Ol Chiki" aria-label="Your answer" style={{ flex: 1, minWidth: 220 }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); send(); } }} />
                    <button className="btn" disabled={busy || !answer.trim()} onClick={send}>{busy ? 'Sending...' : 'Send'}</button>
                  </div>
                ) : <div className="mm-empty-state" style={{ padding: 16 }}><p className="sub">Lesson completed. You can choose another approved lesson.</p></div>}
              </>
            )}
          </div>
        )}
      </div>
    </Shell>
  );
}
