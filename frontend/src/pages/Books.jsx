import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Shell from '../components/Shell.jsx';
import SubjectCard from '../components/SubjectCard.jsx';
import BookChaptersModal from '../components/BookChaptersModal.jsx';
import { ArtEmpty, ArtLoader, PageHead } from '../art.jsx';
import { api, getToken } from '../api.js';
import { useConfirm, useToast } from '../ui.jsx';

const fmtBytes = n => { const x = Number(n); if (!Number.isFinite(x) || x < 0) return '—'; return x < 1024 ? x + ' B' : x < 1048576 ? (x / 1024).toFixed(0) + ' KB' : (x / 1048576).toFixed(1) + ' MB'; };
const fmtDate = s => {
  const d = new Date(s);
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
};

const freshWizard = () => ({
  step: 1, classId: '', subjectId: '', file: null, name: '', size: '',
  title: '', author: '', edition: '', year: '', pageCount: ''
});

export default function Books() {
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [classes, setClasses] = useState([]);
  const [groups, setGroups] = useState([]);
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');
  const [subjectCards, setSubjectCards] = useState(null);
  const [w, setW] = useState(freshWizard);
  const [preview, setPreview] = useState(null);
  const [upload, setUpload] = useState(null);
  const [pdfView, setPdfView] = useState(null);
  const [chaptersBook, setChaptersBook] = useState(null);
  const replaceRef = useRef(null);
  const replaceId = useRef(null);
  const fileRef = useRef(null);

  const [tab, setTab] = useState('class'); // class | history
  const [openClassId, setOpenClassId] = useState(null);
  const [historySearch, setHistorySearch] = useState('');
  const [historyClass, setHistoryClass] = useState('all');

  const load = async () => {
    setLoadErr('');
    const [c, g, b] = await Promise.all([api('/classes'), api('/class-subjects'), api('/books')]);
    setClasses(Array.isArray(c) ? c : []);
    setGroups(Array.isArray(g) ? g : []);
    setBooks(Array.isArray(b) ? b : []);
  };

  useEffect(() => {
    load().catch(x => setLoadErr(x.message || 'Could not load books.')).finally(() => setLoading(false));
  }, []);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url);
    if (pdfView) URL.revokeObjectURL(pdfView.url);
  }, [preview, pdfView]);

  const pickClass = async (id) => {
    setW(x => ({ ...x, classId: id, subjectId: '', step: 2 }));
    setSubjectCards(null);
    try { setSubjectCards(await api('/classes/' + id + '/subjects')); } catch (x) { toast(x.message); }
  };

  const fileError = file => {
    if (!file) return 'Choose a PDF file.';
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return 'Only PDF files are allowed.';
    if (!file.size) return 'That file is empty.';
    return null;
  };

  const pickFile = async (file) => {
    const err = fileError(file);
    if (err) return toast(err);
    const ok = await new Promise(res => {
      const r = new FileReader();
      r.onload = () => res(new TextDecoder().decode(new Uint8Array(r.result).slice(0, 5)).startsWith('%PDF'));
      r.onerror = () => res(false);
      r.readAsArrayBuffer(file.slice(0, 5));
    });
    if (!ok) return toast('That file is not a valid PDF.');
    setW(x => ({ ...x, file, name: file.name, size: file.size }));
  };

  const openPreview = () => {
    if (!w.file || !w.title.trim()) return;
    setUpload(null);
    setPreview({ url: URL.createObjectURL(w.file) });
  };
  const closePreview = () => {
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview(null);
    setUpload(null);
  };

  const xhrRequest = ({ method, url, headers = {}, body, onProgress }) => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    if (onProgress) xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(Math.round(e.loaded / e.total * 100)); };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { data = { raw: xhr.responseText }; }
      if (xhr.status >= 200 && xhr.status < 300) resolve({ status: xhr.status, data });
      else reject(Object.assign(new Error(data.error || 'Upload failed. Please retry.'), { status: xhr.status, data }));
    };
    xhr.onerror = () => reject(new Error('Upload failed. Check your connection and retry.'));
    xhr.send(body);
  });

  const submit = async () => {
    if (upload && upload.busy) return;
    const meta = {
      classId: w.classId, subjectId: w.subjectId, title: w.title.trim(),
      author: w.author || '', edition: w.edition || '', year: w.year || '', pageCount: w.pageCount || '',
    };
    setUpload({ busy: true, progress: 0, ok: null, msg: 'Preparing upload...' });
    try {
      let direct = null;
      try {
        const presign = await api('/books/upload-url', {
          method: 'POST',
          body: { classId: meta.classId, subjectId: meta.subjectId, filename: w.file.name, contentType: w.file.type || 'application/pdf', size: w.file.size }
        });
        if (presign && presign.uploadUrl && presign.key) direct = presign;
      } catch (e) {
        if (!(e.status === 400 && e.data?.code === 'DIRECT_UPLOAD_UNAVAILABLE')) throw e;
      }

      if (direct) {
        setUpload({ busy: true, progress: 0, ok: null, msg: 'Uploading your book...' });
        await xhrRequest({ method: direct.method || 'PUT', url: direct.uploadUrl, headers: direct.headers || { 'Content-Type': w.file.type || 'application/pdf' }, body: w.file, onProgress: progress => setUpload(u => ({ ...u, progress })) });
        setUpload(u => ({ ...u, progress: 100, msg: 'Saving book details...' }));
        await api('/books/finalize', { method: 'POST', body: { ...meta, key: direct.key, fileName: w.file.name } });
      } else {
        const fd = new FormData();
        Object.entries(meta).forEach(([k, v]) => fd.append(k, v));
        fd.append('file', w.file);
        setUpload({ busy: true, progress: 0, ok: null, msg: 'Uploading your book...' });
        await xhrRequest({ method: 'POST', url: '/api/books', headers: { Authorization: 'Bearer ' + getToken() }, body: fd, onProgress: progress => setUpload(u => ({ ...u, progress })) });
      }

      setUpload({ busy: false, progress: 100, ok: true, msg: 'Book uploaded successfully.' });
      load().catch(() => {});
    } catch (x) {
      setUpload({ busy: false, progress: 0, ok: false, msg: x.message || 'Upload failed. Please retry.' });
    }
  };

  const finishUpload = () => {
    closePreview();
    setW(freshWizard());
    toast('Book uploaded');
  };

  const viewBook = async (id) => {
    try {
      const r = await fetch('/api/books/' + id + '/file', { headers: { Authorization: 'Bearer ' + getToken() } });
      if (!r.ok) throw new Error('Could not open the book.');
      setPdfView({ url: URL.createObjectURL(await r.blob()) });
    } catch (x) { toast(x.message); }
  };

  const replaceBook = async (file) => {
    if (!file || !replaceId.current) return;
    const err = fileError(file);
    if (err) return toast(err);
    try {
      let direct = null;
      try {
        const presign = await api('/books/' + replaceId.current + '/replace-upload-url', {
          method: 'POST',
          body: { filename: file.name, contentType: file.type || 'application/pdf', size: file.size }
        });
        if (presign && presign.uploadUrl && presign.key) direct = presign;
      } catch (e) {
        if (!(e.status === 400 && e.data?.code === 'DIRECT_UPLOAD_UNAVAILABLE')) throw e;
      }

      if (direct) {
        await xhrRequest({ method: direct.method || 'PUT', url: direct.uploadUrl, headers: direct.headers || { 'Content-Type': file.type || 'application/pdf' }, body: file });
        await api('/books/' + replaceId.current + '/replace-finalize', { method: 'POST', body: { key: direct.key, fileName: file.name } });
      } else {
        const fd = new FormData();
        fd.append('file', file);
        const r = await fetch('/api/books/' + replaceId.current, { method: 'PUT', headers: { Authorization: 'Bearer ' + getToken() }, body: fd });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Could not replace the book.');
      }
      toast('Book replaced');
      await load();
    } catch (x) { toast(x.message); }
  };

  const deleteBook = async (id) => {
    if (!await confirm({ title: 'Delete this book?', text: 'The PDF and its record will be permanently removed.', confirmLabel: 'Delete book' })) return;
    try { await api('/books/' + id, { method: 'DELETE' }); toast('Book deleted'); await load(); }
    catch (x) { toast(x.message); }
  };

  // Derived data (no extra API calls)
  const countsByClass = new Map();
  for (const b of books) {
    if (b.class_id == null) continue;
    countsByClass.set(String(b.class_id), (countsByClass.get(String(b.class_id)) || 0) + 1);
  }
  const classCards = classes.map(c => ({ ...c, bookCount: countsByClass.get(String(c.id)) || 0 }));

  const selectedClass = classes.find(c => String(c.id) === String(openClassId));
  const booksInClass = books
    .filter(b => String(b.class_id) === String(openClassId))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

  const historyBooks = books
    .filter(b => {
      const q = historySearch.toLowerCase().trim();
      const matchQ = !q || String(b.title || '').toLowerCase().includes(q) || String(b.subject_name || '').toLowerCase().includes(q) || String(b.class_name || '').toLowerCase().includes(q);
      const matchClass = historyClass === 'all' || (historyClass === 'unassigned' ? b.class_id == null : String(b.class_id) === String(historyClass));
      return matchQ && matchClass;
    })
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

  const classChoices = classes;

  const cls = classes.find(c => String(c.id) === String(w.classId));
  const subjectName = groups.find(g => String(g.id) === String(w.classId))?.subjects
    .find(s => String(s.subjectId) === String(w.subjectId))?.name || '—';

  const progress = (
    <div className="mm-progress-steps" aria-label="Upload progress">
      {['Choose class', 'Choose subject', 'Upload book'].map((label, i) => {
        const n = i + 1;
        const state = n === w.step ? 'on' : n < w.step ? 'done' : '';
        return (
          <div key={label} className={'mm-progress-step ' + state}
            role={n < w.step ? 'button' : undefined} tabIndex={n < w.step ? 0 : undefined}
            onClick={() => n < w.step && setW(x => ({ ...x, step: n }))}
            onKeyDown={e => { if (n < w.step && (e.key === 'Enter' || e.key === ' ')) setW(x => ({ ...x, step: n })); }}>
            <span className="mm-step-num" aria-hidden="true">{n < w.step ? '✓' : n}</span>
            <span>{label}</span>
          </div>
        );
      })}
    </div>
  );

  let screen = null;
  if (w.step === 1) {
    screen = (
      <>
        <div className="mm-step-grid">
          {classChoices.map(c => (
            <button type="button" key={c.id} className={'mm-choice' + (String(w.classId) === String(c.id) ? ' on' : '')} onClick={() => pickClass(c.id)}>
              <b>{c.name}</b><small>{c.subject_count || 0} subjects</small>
            </button>
          ))}
        </div>
        {!classChoices.length && (
          <div className="mm-empty-state">
            <ArtEmpty text="No classes or subjects yet. Add them first." />
            <button type="button" className="btn" onClick={() => navigate('/master')}>Open Classes &amp; Subjects</button>
          </div>
        )}
      </>
    );
  } else if (w.step === 2) {
    screen = subjectCards === null ? <ArtLoader text="Loading subjects..." /> : subjectCards.length ? (
      <div className="subject-cards" role="radiogroup" aria-label="Subjects in this class">
        {subjectCards.map(s => (
          <SubjectCard key={s.subjectId} s={s} selected={String(w.subjectId) === String(s.subjectId)}
            meta={s.chapterCount + ' chapter' + (s.chapterCount === 1 ? '' : 's')}
            onClick={() => setW(x => ({ ...x, subjectId: s.subjectId, step: 3 }))} />
        ))}
      </div>
    ) : <div className="mm-empty-state"><ArtEmpty text="No subjects assigned to this class yet." /></div>;
  } else {
    screen = (
      <>
        <div className="mm-form-grid">
          <div><label htmlFor="mm-book-title">Book title *</label><input id="mm-book-title" value={w.title} maxLength={120} placeholder="e.g. Science for Class 5" onChange={e => setW(x => ({ ...x, title: e.target.value }))} /></div>
          <div><label htmlFor="mm-book-author">Author (optional)</label><input id="mm-book-author" value={w.author} maxLength={120} onChange={e => setW(x => ({ ...x, author: e.target.value }))} /></div>
          <div><label htmlFor="mm-book-edition">Edition (optional)</label><input id="mm-book-edition" value={w.edition} maxLength={60} onChange={e => setW(x => ({ ...x, edition: e.target.value }))} /></div>
          <div><label htmlFor="mm-book-year">Year (optional)</label><input id="mm-book-year" value={w.year} maxLength={10} onChange={e => setW(x => ({ ...x, year: e.target.value }))} /></div>
          <div><label htmlFor="mm-book-pages">Pages (optional)</label><input id="mm-book-pages" type="number" min="1" value={w.pageCount} onChange={e => setW(x => ({ ...x, pageCount: e.target.value }))} /></div>
        </div>
        <div className="mm-drop" tabIndex={0} role="button" aria-label="Choose or drop a PDF file"
          onClick={() => fileRef.current?.click()}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}
          onDragOver={e => { e.preventDefault(); e.currentTarget.classList.add('drag'); }}
          onDragLeave={e => { e.preventDefault(); e.currentTarget.classList.remove('drag'); }}
          onDrop={e => { e.preventDefault(); e.currentTarget.classList.remove('drag'); if (e.dataTransfer.files[0]) pickFile(e.dataTransfer.files[0]); }}>
          <b>{w.file ? 'Selected: ' + w.name : 'Drop a PDF here or click to choose'}</b>
          <span>{w.file ? fmtBytes(w.size) + ' · ready to review' : 'PDF only'}</span>
        </div>
        <input ref={fileRef} type="file" accept="application/pdf,.pdf" hidden onChange={e => e.target.files[0] && pickFile(e.target.files[0])} />
      </>
    );
  }

  const BookRow = ({ b, showClass }) => {
    const chStatus = b.model2_status || 'none';
    const chLabel = chStatus === 'processing'
      ? 'Scanning…'
      : chStatus === 'needs_pages'
        ? 'Needs pages'
        : b.model2_outline_count > 0
          ? `${b.model2_outline_count} ch · ${b.model2_prepared_count || 0} ready`
          : '';
    return (
      <div className="mm-bookrow" role="row">
        <div className="mm-bookname" role="cell">
          <div className="mm-pdficon" aria-hidden="true">PDF</div>
          <div className="mm-bookname-text">
            <b title={b.title}>{b.title}</b>
            <small>
              {b.subject_name || 'Unassigned subject'}
              {chLabel ? <span className={'m2-inline-pill ' + chStatus}>{chLabel}</span> : null}
            </small>
          </div>
        </div>
        <div className="mm-bookmeta mm-bookmeta-stacked" role="cell">
          <span className="mm-bookmeta-item">{showClass ? (b.class_name || 'Unassigned') : (b.subject_name || '—')}</span>
          <span className="mm-bookmeta-sep" aria-hidden="true">•</span>
          <span className="mm-bookmeta-item mm-nowrap">{fmtBytes(b.file_size)}</span>
          <span className="mm-bookmeta-sep" aria-hidden="true">•</span>
          <span className="mm-bookmeta-item mm-nowrap">{fmtDate(b.created_at)}</span>
        </div>
        <div className="mm-bookmeta-col" role="cell">{showClass ? (b.class_name || 'Unassigned') : (b.subject_name || '—')}</div>
        <div className="mm-bookmeta-col mm-nowrap" role="cell">{fmtBytes(b.file_size)}</div>
        <div className="mm-bookmeta-col mm-nowrap" role="cell">{fmtDate(b.created_at)}</div>
        <div className="mm-row-actions" role="cell">
          <button type="button" className="btn" onClick={() => setChaptersBook(b)}>Chapters</button>
          <button type="button" className="btn ghost" onClick={() => viewBook(b.id)}>View PDF</button>
          <button type="button" className="btn ghost" onClick={() => { replaceId.current = b.id; replaceRef.current?.click(); }}>Replace</button>
          <button type="button" className="btn ghost danger" onClick={() => deleteBook(b.id)}>Delete</button>
        </div>
      </div>
    );
  };

  return (
    <Shell active="books">
      <div className="mm-wrap">
        <PageHead title="Book Repository" sub="Upload, review and manage books for your classes." />
        {loading ? <ArtLoader text="Loading books..." /> : loadErr ? (
          <div className="card"><div className="mm-empty-state"><p role="alert">{loadErr}</p><button type="button" className="btn" onClick={() => { setLoading(true); load().catch(x=>setLoadErr(x.message||'Could not load books.')).finally(()=>setLoading(false)); }}>Try again</button></div></div>
        ) : (
          <>
            <div className="mm-book-layout">
              <section className="card mm-wizard-card">
                <div className="band band--thin mm-card-band" aria-hidden="true" />
                <h3>Upload a book</h3>
                <p className="sub">Add a PDF and review it before submitting.</p>
                {progress}
                {screen}
                <div className="mm-wizard-actions">
                  {w.step > 1 ? <button type="button" className="btn ghost" onClick={() => setW(x => ({ ...x, step: Math.max(1, x.step - 1) }))}>Back</button> : null}
                  {w.step === 1 && w.classId ? <button type="button" className="btn" onClick={() => setW(x => ({ ...x, step: 2 }))}>Continue</button> : null}
                  {w.step === 2 && w.subjectId ? <button type="button" className="btn" onClick={() => setW(x => ({ ...x, step: 3 }))}>Continue</button> : null}
                  {w.step === 3 ? <button type="button" className="btn" disabled={!w.title.trim() || !w.file} onClick={openPreview}>Review &amp; Upload</button> : null}
                </div>
              </section>

              <section className="card mm-booklist-card">
                <div className="band band--thin mm-card-band" aria-hidden="true" />
                <h3>Uploaded books</h3>
                <p className="sub">Browse by class or view full upload history.</p>

                <div className="mm-tabbar" role="tablist" aria-label="Book views">
                  <button type="button" role="tab" aria-selected={tab === 'class'} className="mm-tabbtn" onClick={() => setTab('class')}>Class-wise Books</button>
                  <button type="button" role="tab" aria-selected={tab === 'history'} className="mm-tabbtn" onClick={() => setTab('history')}>Upload History</button>
                </div>

                {tab === 'class' ? (
                  openClassId == null ? (
                    classCards.length ? (
                      <div className="mm-class-grid">
                        {classCards.map(c => (
                          <button type="button" key={c.id} className="mm-class-tile" onClick={() => setOpenClassId(c.id)}>
                            <b>{c.name}</b>
                            <small>{c.bookCount} book{c.bookCount === 1 ? '' : 's'}</small>
                          </button>
                        ))}
                      </div>
                    ) : <div className="mm-empty-state"><ArtEmpty text="No classes found yet. Add classes from Master Management." /></div>
                  ) : (
                    <div>
                      <button type="button" className="mm-backlink" onClick={() => setOpenClassId(null)}>← Back to Classes</button>
                      <div style={{ display:'flex', justifyContent:'space-between', gap:10, alignItems:'baseline', marginBottom:10, flexWrap:'wrap' }}>
                        <div>
                          <b style={{ color:'var(--bark)', fontSize:16 }}>{selectedClass?.name || 'Class'}</b>
                          <span className="sub" style={{ marginLeft:10 }}>{booksInClass.length} book{booksInClass.length === 1 ? '' : 's'}</span>
                        </div>
                      </div>
                      {booksInClass.length ? (
                        <div className="mm-bookrows" role="table" aria-label={`${selectedClass?.name || 'Class'} books`}>
                          <div className="mm-bookrow mm-bookrow-head" role="row">
                            <div role="columnheader">Book</div><div role="columnheader">Subject</div><div role="columnheader">File size</div><div role="columnheader">Uploaded</div><div role="columnheader">Actions</div>
                          </div>
                          {booksInClass.map(b => <BookRow key={b.id} b={b} showClass={false} />)}
                        </div>
                      ) : <div className="mm-empty-state"><ArtEmpty text={`No books uploaded for ${selectedClass?.name || 'this class'} yet.`} /></div>}
                    </div>
                  )
                ) : (
                  <div>
                    <div className="mm-history-tools">
                      <input type="search" placeholder="Search book, subject or class" aria-label="Search books" value={historySearch} onChange={e => setHistorySearch(e.target.value)} />
                      <select aria-label="Filter by class" value={historyClass} onChange={e => setHistoryClass(e.target.value)}>
                        <option value="all">All classes</option>
                        {classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                        {books.some(b => b.class_id == null) ? <option value="unassigned">Unassigned</option> : null}
                      </select>
                      {(historySearch || historyClass !== 'all') ? <button type="button" className="btn ghost" onClick={() => { setHistorySearch(''); setHistoryClass('all'); }}>Clear</button> : null}
                      <span className="sub" style={{ marginLeft: 'auto' }}>{historyBooks.length} result{historyBooks.length === 1 ? '' : 's'}</span>
                    </div>
                    {books.length === 0 ? <div className="mm-empty-state"><ArtEmpty text="No books uploaded yet." /></div> : historyBooks.length ? (
                      <div className="mm-bookrows" role="table" aria-label="Upload history">
                        <div className="mm-bookrow mm-bookrow-head" role="row">
                          <div role="columnheader">Book</div><div role="columnheader">Class</div><div role="columnheader">File size</div><div role="columnheader">Uploaded</div><div role="columnheader">Actions</div>
                        </div>
                        {historyBooks.map(b => <BookRow key={b.id} b={b} showClass={true} />)}
                      </div>
                    ) : <div className="mm-empty-state"><p className="sub">No books found matching your search.</p></div>}
                  </div>
                )}
              </section>
            </div>
            <div className="mm-tip card" aria-label="Quick tip">
              <div>
                <b>Quick tip</b>
                <p className="sub" style={{ margin: '4px 0 0' }}>Select a class to view its books or upload a new book.</p>
              </div>
            </div>
            <input ref={replaceRef} type="file" accept="application/pdf,.pdf" hidden
              onChange={e => { const f = e.target.files[0]; e.target.value = ''; if (f) replaceBook(f); }} />
          </>
        )}
      </div>

      {preview && (
        <div className="modal-wrap" onClick={e => e.target === e.currentTarget && !upload?.busy && closePreview()}>
          <div className="modal mm-preview" role="dialog" aria-modal="true" aria-labelledby="mm-preview-title">
            <div className="band band--thin modal-band" aria-hidden="true" />
            <div className="mm-preview-head">
              <h3 id="mm-preview-title">Review book details</h3>
              <button type="button" className="mm-x" aria-label="Close preview" disabled={upload?.busy} onClick={closePreview}>×</button>
            </div>
            <div className="mm-preview-body">
              <dl className="mm-preview-summary">
                <div className="mm-summary-card"><dt>Class</dt><dd>{cls?.name || '—'}</dd></div>
                <div className="mm-summary-card"><dt>Subject</dt><dd>{subjectName}</dd></div>
                <div className="mm-summary-card"><dt>Book title</dt><dd>{w.title}</dd></div>
                <div className="mm-summary-card"><dt>File name</dt><dd>{w.name}</dd></div>
                <div className="mm-summary-card"><dt>File size</dt><dd>{fmtBytes(w.size)}</dd></div>
                <div className="mm-summary-card"><dt>Pages</dt><dd>{w.pageCount || '—'}</dd></div>
              </dl>
              <iframe className="mm-pdf" src={preview.url} title="PDF preview" />
              {upload ? (
                <>
                  <div className="mm-progress"><i style={{ width: (upload.progress || 0) + '%' }} /></div>
                  <p className={'mm-upload-msg' + (upload.ok === true ? ' ok' : upload.ok === false ? ' bad' : '')} role="status">{upload.msg}</p>
                </>
              ) : null}
              <div className="mm-preview-actions">
                {upload?.ok ? (
                  <button type="button" className="btn" autoFocus onClick={finishUpload}>Done</button>
                ) : (
                  <>
                    <button type="button" className="btn ghost" disabled={upload?.busy} onClick={() => { closePreview(); setW(x => ({ ...x, step: 3 })); }}>No, edit</button>
                    <button type="button" className="btn" disabled={upload?.busy} onClick={submit}>{upload?.ok === false ? 'Retry' : 'Yes, submit'}</button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {chaptersBook && (
        <BookChaptersModal
          book={chaptersBook}
          onClose={() => setChaptersBook(null)}
          onBookUpdated={() => load().catch(() => {})}
        />
      )}

      {pdfView && (
        <div className="modal-wrap" onClick={e => e.target === e.currentTarget && setPdfView(null)}>
          <div className="modal mm-preview" role="dialog" aria-modal="true" aria-labelledby="mm-view-title">
            <div className="band band--thin modal-band" aria-hidden="true" />
            <div className="mm-preview-head">
              <h3 id="mm-view-title">Book preview</h3>
              <button type="button" className="mm-x" aria-label="Close" onClick={() => setPdfView(null)}>×</button>
            </div>
            <div className="mm-preview-body">
              <iframe className="mm-pdf" src={pdfView.url} title="Book PDF" />
            </div>
          </div>
        </div>
      )}
    </Shell>
  );
}
