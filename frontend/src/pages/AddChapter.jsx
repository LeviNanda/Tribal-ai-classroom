import React, { useEffect, useState } from 'react';
import Shell from '../components/Shell.jsx';
import { ArtLoader, PageHead } from '../art.jsx';
import { api } from '../api.js';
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

  useEffect(() => {
    api('/classes')
      .then(setClasses)
      .catch(e => setError(e.message || 'Could not load classes.'))
      .finally(() => setLoading(false));
  }, []);

  const onClass = async (id) => {
    setClassId(id);
    setClassSubjectId('');
    setSubjects([]);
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
      setChapterNo('');
      setTitle('');
      setContent('');
    } catch (e) {
      setError(e.message || 'Could not save chapter.');
    } finally {
      setSaving(false);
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
          </div>
        )}
      </div>
    </Shell>
  );
}
