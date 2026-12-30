import React, { useEffect, useState } from 'react';
import Shell from '../components/Shell.jsx';
import { ArtLoader, PageHead } from '../art.jsx';
import { api, getToken } from '../api.js';
import { useToast } from '../ui.jsx';

export default function AddChapter() {
  const toast = useToast();
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [classId, setClassId] = useState('');
  const [classSubjectId, setClassSubjectId] = useState('');
  const [chapterNo, setChapterNo] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [topics, setTopics] = useState([]);
  const [topicsLoading, setTopicsLoading] = useState(false);
  const [topicsError, setTopicsError] = useState('');
  const [uploadingId, setUploadingId] = useState(null);

  useEffect(() => {
    api('/classes')
      .then(setClasses)
      .catch(e => setError(e.message || 'Could not load classes.'))
      .finally(() => setLoading(false));
  }, []);

  const loadTopics = async (csId, chNo) => {
    const chapterNum = Number(chNo);
    if (!csId || !chapterNum || chapterNum < 1) { setTopics([]); setTopicsError(''); return; }
    setTopicsLoading(true);
    setTopicsError('');
    try {
      const r = await api(`/chapters/topics?classSubjectId=${encodeURIComponent(csId)}&chapterNo=${encodeURIComponent(chapterNum)}`);
      setTopics(r.topics || []);
    } catch (e) {
      setTopics([]);
      setTopicsError(e.message || 'Could not load topics for this chapter.');
    } finally {
      setTopicsLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => { loadTopics(classSubjectId, chapterNo); }, 250);
    return () => clearTimeout(t);
  }, [classSubjectId, chapterNo]);

  const onClass = async (id) => {
    setClassId(id);
    setClassSubjectId('');
    setSubjects([]);
    setTopics([]);
    setError('');
    if (!id) return;
    try {
      setSubjects(await api(`/classes/${id}/subjects`));
    } catch (e) {
      setError(e.message || 'Could not load subjects.');
    }
  };

  const save = async () => {
    setError('');
    if (!classSubjectId) return setError('Choose a class and subject.');
    if (!chapterNo) return setError('Enter a chapter number.');
    if (!title.trim()) return setError('Enter a chapter name.');
    if (!content.trim()) return setError('Paste the chapter text.');

    setSaving(true);
    try {
      const res = await api('/chapters', {
        method: 'POST',
        body: {
          classSubjectId: Number(classSubjectId),
          chapterNo: Number(chapterNo),
          title: title.trim(),
          content
        }
      });
      toast(res.updated ? 'Chapter updated.' : 'Chapter saved.');
      // Keep class/subject/chapter selected so teacher can upload Santali audio for the saved topics.
      setTitle('');
      setContent('');
      await loadTopics(classSubjectId, chapterNo);
    } catch (e) {
      setError(e.message || 'Could not save chapter.');
    } finally {
      setSaving(false);
    }
  };

  const uploadAudio = async (lesson, file) => {
    if (!file) return;
    const name = file.name || '';
    const okType = /\.(wav|mp3)$/i.test(name) || ['audio/wav','audio/x-wav','audio/wave','audio/mpeg','audio/mp3'].includes(file.type);
    if (!okType) { toast('Only WAV or MP3 files are allowed.'); return; }
    if (file.size > 25 * 1024 * 1024) { toast('Audio file is too large (max 25 MB).'); return; }
    setUploadingId(lesson.id);
    try {
      // Try direct upload to Filebase (presigned), fall back to multipart.
      let done = false;
      try {
        const signed = await api('/chapters/audio/upload-url', {
          method: 'POST',
          body: { lessonId: lesson.id, filename: name, contentType: file.type || (name.toLowerCase().endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav'), size: file.size }
        });
        const uploadUrl = signed?.uploadUrl || signed?.url;
        if (uploadUrl && signed?.key) {
          const put = await fetch(uploadUrl, { method: 'PUT', headers: signed.headers || { 'Content-Type': file.type || 'audio/wav' }, body: file });
          if (!put.ok) throw new Error('Upload to storage failed. Please try again.');
          await api('/chapters/audio/finalize', { method: 'POST', body: { lessonId: lesson.id, key: signed.key, fileName: name } });
          done = true;
        }
      } catch (e) {
        if (e?.code === 'DIRECT_UPLOAD_UNAVAILABLE' || /not configured/i.test(e?.message || '')) {
          // fallback below
        } else if (e?.message) {
          throw e;
        }
      }
      if (!done) {
        const fd = new FormData();
        fd.append('lessonId', String(lesson.id));
        fd.append('file', file);
        const r = await fetch('/api/chapters/audio', { method: 'POST', headers: { Authorization: 'Bearer ' + getToken() }, body: fd });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'Audio upload failed.');
      }
      toast('Santali audio saved for this topic.');
      await loadTopics(classSubjectId, chapterNo);
    } catch (e) {
      toast(e.message || 'Audio upload failed.');
    } finally {
      setUploadingId(null);
    }
  };

  return (
    <Shell active="master">
      <div className="mm-wrap">
        <PageHead title="Add chapter text" sub="Paste textbook chapter content for a class and subject." />
        {loading ? <ArtLoader text="Loading..." /> : (
          <div className="card" style={{ maxWidth: 980, margin: '0 auto' }}>
            <div className="mm-form-grid">
              <div>
                <label htmlFor="ac-class">Class</label>
                <select id="ac-class" value={classId} onChange={e => onClass(e.target.value)}>
                  <option value="">Choose class</option>
                  {classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="ac-subject">Subject</label>
                <select id="ac-subject" value={classSubjectId} onChange={e => { setClassSubjectId(e.target.value); setError(''); }} disabled={!classId}>
                  <option value="">Choose subject</option>
                  {subjects.map(s => <option key={s.classSubjectId || s.subjectId} value={s.classSubjectId || s.subjectId}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="ac-chapter-no">Chapter number</label>
                <input id="ac-chapter-no" type="number" min="1" max="500" value={chapterNo} onChange={e => setChapterNo(e.target.value)} placeholder="e.g. 1" />
              </div>
              <div>
                <label htmlFor="ac-title">Chapter name</label>
                <input id="ac-title" value={title} onChange={e => setTitle(e.target.value)} maxLength={200} placeholder="e.g. Water Cycle" />
              </div>
            </div>

            <div style={{ marginTop: 14 }}>
              <label htmlFor="ac-content">Chapter text</label>
              <textarea
                id="ac-content"
                value={content}
                onChange={e => setContent(e.target.value)}
                placeholder="Paste the chapter text here..."
                rows={16}
                style={{ width: '100%', minHeight: 280, resize: 'vertical', padding: 12, borderRadius: 10, border: '1px solid #ecdccc', font: 'inherit', lineHeight: 1.5 }}
              />
              <p className="sub" style={{ marginTop: 6 }}>{content.length} characters</p>
            </div>

            {error ? <p role="alert" style={{ color: '#a33', marginTop: 10 }}>{error}</p> : null}

            <div style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn" disabled={saving} onClick={save}>{saving ? 'Saving...' : 'Save chapter'}</button>
            </div>

            <div style={{ marginTop: 22, borderTop: '1px solid #ecdccc', paddingTop: 16 }}>
              <h3 style={{ margin: '0 0 6px' }}>Lesson topics / Santali audio</h3>
              <p className="sub" style={{ marginTop: 0 }}>Upload an approved Santali audio file (WAV or MP3) for each lesson topic. It will play in Live class when language is Santali.</p>
              {!classSubjectId || !chapterNo ? <p className="sub">Choose a class, subject, and chapter number to see topics.</p> : null}
              {topicsLoading ? <p className="sub">Loading topics...</p> : null}
              {topicsError ? <p role="alert" style={{ color: '#a33', marginTop: 6 }}>{topicsError}</p> : null}
              {!topicsLoading && !topicsError && classSubjectId && chapterNo && topics.length === 0 ? <p className="sub">No saved topics for this chapter yet. Save the chapter first, then upload audio here.</p> : null}
              {!topicsLoading && !topicsError && topics.length > 0 ? (
                <div style={{ display: 'grid', gap: 10 }}>
                  {topics.map(t => (
                    <div key={t.id} style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', border: '1px solid #ecdccc', borderRadius: 10, background: '#fffaf5', flexWrap: 'wrap' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600 }}>{t.position}. {t.title}</div>
                        <div className="sub" style={{ marginTop: 2 }}>
                          {t.hasSantaliAudio ? `Santali audio: ${t.santaliAudioName || 'Uploaded'}` : 'No Santali audio uploaded'}
                        </div>
                      </div>
                      <label className="btn ghost" style={{ margin: 0, cursor: uploadingId === t.id ? 'wait' : 'pointer', opacity: uploadingId === t.id ? 0.7 : 1 }}>
                        {uploadingId === t.id ? 'Uploading...' : (t.hasSantaliAudio ? 'Replace audio' : 'Upload audio')}
                        <input
                          type="file"
                          accept=".wav,.mp3,audio/wav,audio/mpeg,audio/mp3"
                          style={{ display: 'none' }}
                          disabled={uploadingId === t.id}
                          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; uploadAudio(t, f); }}
                        />
                      </label>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </Shell>
  );
}
