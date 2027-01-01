import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Shell from '../components/Shell.jsx';
import BookChaptersModal from '../components/BookChaptersModal.jsx';
import { ArtLoader, PageHead } from '../art.jsx';
import { api, getToken } from '../api.js';
import { useToast } from '../ui.jsx';

export default function AddChapter() {
  const toast = useToast();
  const navigate = useNavigate();
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [classId, setClassId] = useState('');
  const [classSubjectId, setClassSubjectId] = useState('');
  const [chapterNo, setChapterNo] = useState('');
  const [chapterName, setChapterName] = useState('');
  const [topicName, setTopicName] = useState('');
  const [topicText, setTopicText] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [topics, setTopics] = useState([]);
  const [topicsLoading, setTopicsLoading] = useState(false);
  const [topicsError, setTopicsError] = useState('');
  const [uploadingId, setUploadingId] = useState(null);
  const [deleteId, setDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [books, setBooks] = useState([]);
  const [booksLoading, setBooksLoading] = useState(false);
  const [chaptersBook, setChaptersBook] = useState(null);

  useEffect(() => {
    api('/classes')
      .then(setClasses)
      .catch(e => setError(e.message || 'Could not load classes.'))
      .finally(() => setLoading(false));
  }, []);

  const loadTopics = async (csId, chNo, { prefillChapter = false } = {}) => {
    const chapterNum = Number(chNo);
    if (!csId || !chapterNum || chapterNum < 1) { setTopics([]); setTopicsError(''); return; }
    setTopicsLoading(true);
    setTopicsError('');
    try {
      const r = await api(`/chapters/topics?classSubjectId=${encodeURIComponent(csId)}&chapterNo=${encodeURIComponent(chapterNum)}`);
      setTopics(r.topics || []);
      // Prefill chapter name when chapter exists / when switching chapter.
      if (prefillChapter) {
        setChapterName(r.chapterTitle || '');
      } else if (r.chapterTitle) {
        // If field is empty, keep in sync with existing chapter.
        setChapterName(prev => (prev.trim() ? prev : (r.chapterTitle || '')));
      }
      return r;
    } catch (e) {
      setTopics([]);
      setTopicsError(e.message || 'Could not load topics for this chapter.');
    } finally {
      setTopicsLoading(false);
    }
  };

  const loadBooks = async (cid, csId, subjectList = subjects) => {
    if (!cid || !csId) { setBooks([]); return; }
    const picked = (subjectList || []).find(s => String(s.classSubjectId || s.subjectId) === String(csId));
    const sid = picked?.subjectId;
    if (!sid) { setBooks([]); return; }
    setBooksLoading(true);
    try {
      const list = await api(`/books?classId=${encodeURIComponent(cid)}&subjectId=${encodeURIComponent(sid)}`);
      setBooks(Array.isArray(list) ? list : []);
    } catch {
      setBooks([]);
    } finally {
      setBooksLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => { loadTopics(classSubjectId, chapterNo, { prefillChapter: true }); }, 250);
    return () => clearTimeout(t);
  }, [classSubjectId, chapterNo]);

  const onClass = async (id) => {
    setClassId(id);
    setClassSubjectId('');
    setSubjects([]);
    setTopics([]);
    setBooks([]);
    setChapterName('');
    setTopicName('');
    setTopicText('');
    setError('');
    if (!id) return;
    try {
      setSubjects(await api(`/classes/${id}/subjects`));
    } catch (e) {
      setError(e.message || 'Could not load subjects.');
    }
  };

  const onSubject = (v) => {
    setClassSubjectId(v);
    setChapterName('');
    setTopicName('');
    setTopicText('');
    setTopics([]);
    setError('');
    loadBooks(classId, v, subjects);
  };

  const save = async () => {
    setError('');
    if (!classSubjectId) return setError('Choose a class and subject.');
    if (!chapterNo) return setError('Enter a chapter number.');
    if (!chapterName.trim()) return setError('Enter a chapter name.');
    if (!topicName.trim()) return setError('Enter a topic name.');
    if (!topicText.trim()) return setError('Enter topic text.');

    setSaving(true);
    try {
      const res = await api('/chapters', {
        method: 'POST',
        body: {
          classSubjectId: Number(classSubjectId),
          chapterNo: Number(chapterNo),
          chapterName: chapterName.trim(),
          topicName: topicName.trim(),
          content: topicText
        }
      });
      toast(res.updated ? 'Topic updated.' : 'Topic saved.');
      // Keep class, subject and chapter filled; clear only topic fields.
      setTopicName('');
      setTopicText('');
      await loadTopics(classSubjectId, chapterNo, { prefillChapter: false });
    } catch (e) {
      setError(e.message || 'Could not save topic.');
    } finally {
      setSaving(false);
    }
  };

  const editTopic = (t) => {
    setTopicName(t.title || '');
    setTopicText(t.content || '');
    setError('');
    toast('Topic loaded into the form. Edit and click Save topic.');
  };

  const deleteTopic = async (t) => {
    setDeletingId(t.id);
    setError('');
    try {
      await api(`/chapters/topics/${t.id}`, { method: 'DELETE' });
      toast('Topic deleted.');
      setDeleteId(null);
      if (topicName.trim().toLowerCase() === String(t.title || '').trim().toLowerCase()) {
        setTopicName('');
        setTopicText('');
      }
      await loadTopics(classSubjectId, chapterNo, { prefillChapter: false });
    } catch (e) {
      setError(e.message || 'Could not delete topic.');
      toast(e.message || 'Could not delete topic.');
    } finally {
      setDeletingId(null);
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
      await loadTopics(classSubjectId, chapterNo, { prefillChapter: false });
    } catch (e) {
      toast(e.message || 'Audio upload failed.');
    } finally {
      setUploadingId(null);
    }
  };

  return (
    <Shell active="master">
      <div className="mm-wrap">
        <PageHead title="Add chapter text" sub="Extract chapters automatically from an uploaded textbook PDF, or add/edit topics manually." />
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
                <select id="ac-subject" value={classSubjectId} onChange={e => onSubject(e.target.value)} disabled={!classId}>
                  <option value="">Choose subject</option>
                  {subjects.map(s => <option key={s.classSubjectId || s.subjectId} value={s.classSubjectId || s.subjectId}>{s.name}</option>)}
                </select>
              </div>
            </div>

            <div className="m2-ac-box" style={{ marginTop: 14, padding: 14, borderRadius: 12, border: '1px solid #e2cdb5', background: '#fff8ee' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <b style={{ color: 'var(--bark)' }}>Extract chapters from textbook PDF (AI / Model 2)</b>
                  <p className="sub" style={{ margin: '2px 0 0' }}>
                    {!classSubjectId
                      ? 'Choose a class and subject above to pick an uploaded textbook PDF and extract its chapters automatically.'
                      : booksLoading
                        ? 'Checking uploaded books for this class and subject…'
                        : books.length
                          ? 'Select a textbook below to extract its chapters, review sections, save topics here, or start an AI lesson.'
                          : 'No textbook PDF uploaded for this class and subject yet.'}
                  </p>
                </div>
                {classSubjectId && !booksLoading && !books.length ? (
                  <button type="button" className="btn ghost" onClick={() => navigate('/books')}>Upload PDF in Books</button>
                ) : null}
              </div>
              {classSubjectId && !booksLoading && books.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
                  {books.map(b => (
                    <div key={b.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '9px 12px', borderRadius: 10, background: '#fffdf9', border: '1px solid #eadcc9' }}>
                      <div style={{ minWidth: 0 }}>
                        <b>{b.title}</b>
                        <div className="sub" style={{ fontSize: 12 }}>
                          {b.file_name || 'PDF'}
                          {b.model2_outline_count > 0 ? ` · ${b.model2_outline_count} chapters found (${b.model2_prepared_count || 0} extracted)` : ''}
                        </div>
                      </div>
                      <button type="button" className="btn" onClick={() => setChaptersBook(b)}>
                        {b.model2_outline_count > 0 ? 'Choose & Import Chapter' : 'Extract Chapters'}
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid #ecdccc' }}>
              <h3 style={{ margin: '0 0 4px' }}>Manual topic entry (optional)</h3>
              <p className="sub" style={{ marginTop: 0 }}>Use this if you want to type or paste a single topic manually instead of extracting from a PDF.</p>
            </div>

            <div className="mm-form-grid">
              <div>
                <label htmlFor="ac-chapter-no">Chapter number</label>
                <input id="ac-chapter-no" type="number" min="1" max="500" value={chapterNo} onChange={e => setChapterNo(e.target.value)} placeholder="e.g. 1" />
              </div>
              <div>
                <label htmlFor="ac-chapter-name">Chapter name</label>
                <input id="ac-chapter-name" value={chapterName} onChange={e => setChapterName(e.target.value)} maxLength={200} placeholder="e.g. Water Cycle" />
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <label htmlFor="ac-topic-name">Topic name</label>
                <input id="ac-topic-name" value={topicName} onChange={e => setTopicName(e.target.value)} maxLength={200} placeholder="e.g. Evaporation" />
              </div>
            </div>

            <div style={{ marginTop: 14 }}>
              <label htmlFor="ac-content">Topic text</label>
              <textarea
                id="ac-content"
                value={topicText}
                onChange={e => setTopicText(e.target.value)}
                placeholder="Paste the topic text here..."
                rows={14}
                style={{ width: '100%', minHeight: 240, resize: 'vertical', padding: 12, borderRadius: 10, border: '1px solid #ecdccc', font: 'inherit', lineHeight: 1.5 }}
              />
              <p className="sub" style={{ marginTop: 6 }}>{topicText.length} characters</p>
            </div>

            {error ? <p role="alert" style={{ color: '#a33', marginTop: 10 }}>{error}</p> : null}

            <div style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn" disabled={saving} onClick={save}>{saving ? 'Saving...' : 'Save topic'}</button>
              <button type="button" className="btn ghost" onClick={() => { setTopicName(''); setTopicText(''); setError(''); }}>Clear topic fields</button>
            </div>

            <div style={{ marginTop: 22, borderTop: '1px solid #ecdccc', paddingTop: 16 }}>
              <h3 style={{ margin: '0 0 6px' }}>Chapter topics / Santali audio</h3>
              <p className="sub" style={{ marginTop: 0 }}>Topics are shown in order. Upload an approved Santali audio file (WAV or MP3) for each topic. Deleting a topic also removes its audio file and updates classroom topic lists.</p>
              {!classSubjectId || !chapterNo ? <p className="sub">Choose a class, subject, and chapter number to see topics.</p> : null}
              {topicsLoading ? <p className="sub">Loading topics...</p> : null}
              {topicsError ? <p role="alert" style={{ color: '#a33', marginTop: 6 }}>{topicsError}</p> : null}
              {!topicsLoading && !topicsError && classSubjectId && chapterNo && topics.length === 0 ? <p className="sub">No saved topics for this chapter yet. Save a topic first, then upload audio here.</p> : null}
              {!topicsLoading && !topicsError && topics.length > 0 ? (
                <div style={{ display: 'grid', gap: 10 }}>
                  {topics.map(t => (
                    <div key={t.id} style={{ padding: '10px 12px', border: '1px solid #ecdccc', borderRadius: 10, background: '#fffaf5' }}>
                      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontWeight: 600 }}>{t.position}. {t.title}</div>
                          <div className="sub" style={{ marginTop: 2 }}>
                            {t.hasSantaliAudio ? `Santali audio: ${t.santaliAudioName || 'Uploaded'}` : 'No Santali audio uploaded'}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                          <button type="button" className="btn ghost" onClick={() => editTopic(t)}>Edit</button>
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
                          <button type="button" className="btn ghost" style={{ color: '#a33' }} onClick={() => setDeleteId(deleteId === t.id ? null : t.id)} disabled={deletingId === t.id}>Delete</button>
                        </div>
                      </div>
                      {deleteId === t.id ? (
                        <div role="alert" style={{ marginTop: 10, padding: 10, border: '1px solid #f0caca', borderRadius: 8, background: '#fff7f7' }}>
                          <div style={{ color: '#7a1f1f', fontWeight: 600 }}>Delete this topic?</div>
                          <div className="sub" style={{ marginTop: 4 }}>
                            This will delete "{t.title}", its Santali audio file, and remove it from classroom topic lists. This cannot be undone.
                          </div>
                          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                            <button type="button" className="btn" style={{ background: '#a33', borderColor: '#a33' }} disabled={deletingId === t.id} onClick={() => deleteTopic(t)}>{deletingId === t.id ? 'Deleting...' : 'Yes, delete topic'}</button>
                            <button type="button" className="btn ghost" disabled={deletingId === t.id} onClick={() => setDeleteId(null)}>Cancel</button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        )}
      </div>

      {chaptersBook && (
        <BookChaptersModal
          book={chaptersBook}
          onClose={() => setChaptersBook(null)}
          onBookUpdated={() => loadBooks(classId, classSubjectId, subjects)}
          onImported={async (res) => {
            setChapterNo(String(res.chapterNo));
            setChapterName(res.title || '');
            await loadTopics(classSubjectId, res.chapterNo, { prefillChapter: false });
          }}
        />
      )}
    </Shell>
  );
}
