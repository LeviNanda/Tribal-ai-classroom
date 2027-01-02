import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, getToken } from '../api.js';
import { useToast } from '../ui.jsx';

const OCR_OPTIONS = [
  { value: 'auto', label: 'Auto-detect language' },
  { value: 'ori', label: 'Odia (ori)' },
  { value: 'eng', label: 'English (eng)' },
  { value: 'hin', label: 'Hindi (hin)' },
  { value: 'ben', label: 'Bengali (ben)' },
  { value: 'tam', label: 'Tamil (tam)' },
  { value: 'tel', label: 'Telugu (tel)' }
];

const LANG_OPTIONS = [
  { value: 'sat', label: 'Santali (Ol Chiki) — auto' },
  { value: 'or', label: 'Odia' },
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi' }
];

const ocrToTeachLang = (ocr) => (ocr === 'ori' ? 'sat' : ({ eng: 'en', hin: 'hi' }[ocr] || 'sat'));

export default function BookChaptersModal({ book, onClose, onBookUpdated, onImported }) {
  const toast = useToast();
  const navigate = useNavigate();
  const pollRef = useRef(null);

  const [service, setService] = useState(null);
  const [data, setData] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [ocrLang, setOcrLang] = useState('auto');
  const [extracting, setExtracting] = useState(false);

  const [selectedNo, setSelectedNo] = useState(null);
  const [preparingNo, setPreparingNo] = useState(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualChapterNo, setManualChapterNo] = useState('1');
  const [firstPage, setFirstPage] = useState('');
  const [lastPage, setLastPage] = useState('');

  const [selectedSectionIds, setSelectedSectionIds] = useState([]);
  const [includeActivities, setIncludeActivities] = useState(false);
  const [teachLang, setTeachLang] = useState('sat');

  const [chapterTitleDraft, setChapterTitleDraft] = useState('');
  const [editingSecId, setEditingSecId] = useState(null);
  const [secTextDraft, setSecTextDraft] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const [starting, setStarting] = useState(false);

  const stopPolling = () => {
    if (pollRef.current) { clearTimeout(pollRef.current); pollRef.current = null; }
  };

  const applyOutline = useCallback((d) => {
    setData(d);
    if (d?.ocrLang && d.ocrLang !== 'auto') {
      setOcrLang(prev => (prev === 'auto' ? d.ocrLang : prev));
      setTeachLang(ocrToTeachLang(d.ocrLang));
    }
    if (d?.status === 'needs_pages') setManualOpen(true);
    if (typeof onBookUpdated === 'function') onBookUpdated();
  }, [onBookUpdated]);

  const fetchOutline = useCallback(async ({ silent = false } = {}) => {
    try {
      const d = await api(`/model2/books/${book.id}/outline?includeText=true`);
      setData(d);
      setError('');
      if (d?.status === 'processing') {
        stopPolling();
        pollRef.current = setTimeout(() => fetchOutline({ silent: true }), 2500);
      } else {
        stopPolling();
        if (d?.ocrLang && d.ocrLang !== 'auto') setTeachLang(ocrToTeachLang(d.ocrLang));
        if (d?.status === 'needs_pages') setManualOpen(true);
        if (typeof onBookUpdated === 'function') onBookUpdated();
      }
      return d;
    } catch (e) {
      stopPolling();
      if (!silent) setError(e.message || 'Could not load chapter information.');
      return null;
    }
  }, [book.id, onBookUpdated]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([
      api('/model2/status').catch(() => ({ configured: false, reachable: false })),
      api(`/model2/books/${book.id}/outline?includeText=true`).catch(e => {
        if (alive) setError(e.message || 'Could not load chapter information.');
        return null;
      }),
      api(`/model2/sessions?bookId=${book.id}`).catch(() => [])
    ]).then(([st, out, sess]) => {
      if (!alive) return;
      setService(st);
      if (out) {
        setData(out);
        if (out.ocrLang && out.ocrLang !== 'auto') {
          setOcrLang(out.ocrLang);
          setTeachLang(ocrToTeachLang(out.ocrLang));
        }
        if (out.status === 'needs_pages') setManualOpen(true);
        if (out.status === 'processing') {
          pollRef.current = setTimeout(() => fetchOutline({ silent: true }), 2500);
        }
      }
      setSessions(Array.isArray(sess) ? sess : []);
    }).finally(() => {
      if (alive) setLoading(false);
    });
    return () => { alive = false; stopPolling(); };
  }, [book.id, fetchOutline]);

  const preparedChapter = useMemo(() => {
    if (!data?.chapters || selectedNo == null) return null;
    return data.chapters.find(c => Number(c.number) === Number(selectedNo)) || null;
  }, [data, selectedNo]);

  useEffect(() => {
    if (!preparedChapter) {
      setSelectedSectionIds([]);
      setChapterTitleDraft('');
      setEditingSecId(null);
      return;
    }
    setChapterTitleDraft(preparedChapter.title || '');
    const secs = preparedChapter.sections || [];
    const defaultIds = secs
      .filter(s => s.kind === 'content' && (s.text || '').trim().length >= 80)
      .map(s => s.id);
    setSelectedSectionIds(
      defaultIds.length
        ? defaultIds
        : secs.filter(s => s.kind !== 'teacher_note' && (s.text || '').trim()).map(s => s.id)
    );
    setEditingSecId(null);
    setImportResult(null);
  }, [preparedChapter?.id, preparedChapter?.sections?.length]);

  const extractChapters = async () => {
    setExtracting(true);
    setError('');
    setSelectedNo(null);
    setImportResult(null);
    try {
      const started = await api(`/model2/books/${book.id}/extract`, {
        method: 'POST',
        body: { ocrLang }
      });
      applyOutline(started);
      toast('Reading contents pages…');
      stopPolling();
      pollRef.current = setTimeout(() => fetchOutline({ silent: true }), 2000);
    } catch (e) {
      setError(e.message || 'Could not start chapter extraction.');
      toast(e.message || 'Could not start chapter extraction.');
    } finally {
      setExtracting(false);
    }
  };

  const prepareChapter = async (number, opts = {}) => {
    const chNo = Number(number);
    if (!Number.isInteger(chNo) || chNo < 1) return setError('Enter a valid chapter number.');
    setPreparingNo(chNo);
    setError('');
    setImportResult(null);
    try {
      await api(`/model2/books/${book.id}/chapters/${chNo}/prepare`, {
        method: 'POST',
        body: opts.firstPage && opts.lastPage ? { firstPage: Number(opts.firstPage), lastPage: Number(opts.lastPage) } : {}
      });
      await fetchOutline();
      setSelectedNo(chNo);
      toast(`Chapter ${chNo} extracted and ready.`);
    } catch (e) {
      const msg = e.message || `Could not extract chapter ${chNo}.`;
      setError(msg);
      setManualChapterNo(String(chNo));
      setManualOpen(true);
      toast(msg);
    } finally {
      setPreparingNo(null);
    }
  };

  const selectChapter = async (entry) => {
    const chNo = Number(entry.number);
    setSelectedNo(chNo);
    setImportResult(null);
    const already = (data?.chapters || []).some(c => Number(c.number) === chNo);
    if (!already) {
      await prepareChapter(chNo);
    }
  };

  const toggleSection = (id) => {
    setSelectedSectionIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const saveChapterTitle = async () => {
    if (!preparedChapter || !chapterTitleDraft.trim()) return;
    setSavingEdit(true);
    try {
      const updated = await api(`/model2/books/${book.id}/titles`, {
        method: 'PATCH',
        body: { titles: { [preparedChapter.id]: chapterTitleDraft.trim() } }
      });
      setData(updated);
      toast('Chapter title updated.');
    } catch (e) {
      toast(e.message || 'Could not update title.');
    } finally {
      setSavingEdit(false);
    }
  };

  const saveSectionText = async (sectionId) => {
    if (secTextDraft.trim().length < 40) return toast('Section text must be at least 40 characters.');
    setSavingEdit(true);
    try {
      await api(`/model2/books/${book.id}/sections/${encodeURIComponent(sectionId)}/text`, {
        method: 'PUT',
        body: { text: secTextDraft.trim() }
      });
      setEditingSecId(null);
      await fetchOutline();
      toast('Section text updated and re-indexed.');
    } catch (e) {
      toast(e.message || 'Could not update text.');
    } finally {
      setSavingEdit(false);
    }
  };

  const importAsLesson = async () => {
    if (!preparedChapter) return;
    if (!selectedSectionIds.length) return toast('Select at least one section to save.');
    setImporting(true);
    setError('');
    try {
      const res = await api(`/model2/books/${book.id}/chapters/${preparedChapter.number}/import-lesson`, {
        method: 'POST',
        body: {
          title: chapterTitleDraft.trim() || preparedChapter.title,
          sectionIds: selectedSectionIds,
          includeActivities,
          language: teachLang,
          toOlChiki: teachLang === 'sat'
        }
      });
      setImportResult(res);
      toast(res.translated
        ? `Saved "${res.title}" (${res.lessonsCount} topics) translated to Ol Chiki.`
        : `Saved "${res.title}" (${res.lessonsCount} topics) to Lessons.`);
      if (typeof onImported === 'function') onImported(res);
      await fetchOutline({ silent: true });
    } catch (e) {
      setError(e.message || 'Could not save chapter to Lessons.');
      toast(e.message || 'Could not save chapter to Lessons.');
    } finally {
      setImporting(false);
    }
  };

  const autoTeachChapter = async (chNo, { useSelectedSections = false } = {}) => {
    setStarting(true);
    setError('');
    try {
      const res = await api(`/model2/books/${book.id}/chapters/${chNo}/auto-teach`, {
        method: 'POST',
        body: {
          sectionIds: useSelectedSections ? selectedSectionIds : [],
          language: teachLang,
          includeActivities
        }
      });
      toast(res.translated
        ? `Chapter ${chNo} converted to Ol Chiki — starting lesson!`
        : `Starting AI lesson for Chapter ${chNo}!`);
      onClose();
      navigate(`/textbook-lesson/${res.sessionId}`);
    } catch (e) {
      setError(e.message || 'Could not start AI lesson.');
      toast(e.message || 'Could not start AI lesson.');
    } finally {
      setStarting(false);
    }
  };

  const startAiLesson = async () => {
    if (!preparedChapter) return;
    if (!selectedSectionIds.length) return toast('Select at least one section to teach.');
    return autoTeachChapter(preparedChapter.number, { useSelectedSections: true });
  };

  const downloadH5 = async () => {
    try {
      const r = await fetch(`/api/model2/books/${book.id}/export-h5`, {
        headers: { Authorization: 'Bearer ' + getToken() }
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d.error || 'Could not download .h5 file.');
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${String(book.title || 'book').replace(/[^a-zA-Z0-9._-]+/g, '_')}.h5`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast('Downloaded .h5 file.');
    } catch (e) {
      toast(e.message || 'Could not download .h5 file.');
    }
  };

  const outline = data?.outline || [];
  const preparedSet = new Set((data?.preparedChapters || []).map(Number));
  const importedMap = data?.importedModules || {};
  const llm = service?.llm;
  const serviceDown = service && !service.reachable;

  return (
    <div className="modal-wrap" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal m2-modal" role="dialog" aria-modal="true" aria-labelledby="m2-modal-title">
        <div className="band band--thin modal-band" aria-hidden="true" />
        <div className="mm-preview-head">
          <div>
            <h3 id="m2-modal-title" style={{ margin: 0 }}>Extract Chapters &amp; AI Lesson</h3>
            <p className="sub" style={{ margin: '2px 0 0' }}>{book.title} {book.class_name ? `· ${book.class_name}` : ''} {book.subject_name ? `· ${book.subject_name}` : ''}</p>
          </div>
          <button type="button" className="mm-x" aria-label="Close" onClick={onClose}>×</button>
        </div>

        <div className="m2-modal-body">
          {serviceDown ? (
            <div className="m2-banner warn" role="alert">
              <b>Model 2 service is not reachable.</b>
              <span>
                {service?.error
                  ? service.error
                  : service?.configured
                    ? 'Make sure the Python Model 2 service is running at MODEL2_BASE_URL.'
                    : 'Set MODEL2_BASE_URL on the backend to connect the Python Model 2 engine.'}
              </span>
            </div>
          ) : llm ? (
            <div className={'m2-banner ' + (llm.enabled || service?.translator?.active === 'indictrans2' ? 'ok' : 'info')}>
              <b>
                {llm.enabled ? `AI Mode: ${llm.provider} (${llm.model})` : 'Offline Mode (no LLM key configured)'}
                {service?.translator?.active && service.translator.active !== 'none' ? ` · Ol Chiki translator: ${service.translator.active}` : ''}
              </b>
              <span>
                {llm.enabled || service?.translator?.active === 'indictrans2'
                  ? 'Pick a chapter and click Teach Now — OCR, Odia → Santali (Ol Chiki) conversion, saving, and lesson launch happen automatically inside.'
                  : 'Teaching reads extracted textbook sentences with fill-in-the-blank questions. Add GEMINI_API_KEY (or IndicTrans2 .pth) in Model 2 to enable automatic Ol Chiki lessons.'}
              </span>
            </div>
          ) : null}

          <div className="m2-toolbar">
            <label htmlFor="m2-ocr-lang">OCR language</label>
            <select id="m2-ocr-lang" value={ocrLang} onChange={e => setOcrLang(e.target.value)} disabled={extracting || data?.status === 'processing'}>
              {OCR_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <button type="button" className="btn" disabled={extracting || data?.status === 'processing' || serviceDown} onClick={extractChapters}>
              {data?.status === 'processing' ? 'Scanning contents…' : outline.length ? 'Re-extract Chapters' : 'Extract Chapters'}
            </button>
            <button type="button" className="btn ghost" onClick={() => setManualOpen(v => !v)} disabled={!data?.model2BookId}>
              {manualOpen ? 'Hide manual pages' : 'Enter PDF pages manually'}
            </button>
            {(data?.preparedChapters || []).length > 0 ? (
              <button type="button" className="btn ghost" onClick={downloadH5}>
                Download .h5
              </button>
            ) : null}
          </div>

          {error ? <div className="m2-banner err" role="alert"><span>{error}</span></div> : null}
          {data?.error && data.status !== 'none' ? <div className="m2-banner warn"><span>{data.error}</span></div> : null}

          {manualOpen && data?.model2BookId ? (
            <div className="m2-manual-box">
              <div>
                <label htmlFor="m2-m-ch">Chapter #</label>
                <input id="m2-m-ch" type="number" min="1" value={manualChapterNo} onChange={e => setManualChapterNo(e.target.value)} />
              </div>
              <div>
                <label htmlFor="m2-m-fp">First PDF page</label>
                <input id="m2-m-fp" type="number" min="1" value={firstPage} onChange={e => setFirstPage(e.target.value)} placeholder="e.g. 12" />
              </div>
              <div>
                <label htmlFor="m2-m-lp">Last PDF page</label>
                <input id="m2-m-lp" type="number" min="1" value={lastPage} onChange={e => setLastPage(e.target.value)} placeholder="e.g. 24" />
              </div>
              <button type="button" className="btn" disabled={preparingNo != null || !firstPage || !lastPage}
                onClick={() => prepareChapter(manualChapterNo, { firstPage, lastPage })}>
                {preparingNo != null ? 'Extracting…' : 'Extract Page Range'}
              </button>
            </div>
          ) : null}

          {loading ? (
            <div className="m2-empty">Loading chapter extraction status…</div>
          ) : data?.status === 'processing' ? (
            <div className="m2-empty">
              <b>Scanning the textbook contents pages with OCR…</b>
              <p className="sub">This usually takes 15–60 seconds for a scanned PDF. This window updates automatically.</p>
            </div>
          ) : !outline.length && !(data?.chapters || []).length ? (
            <div className="m2-empty">
              <b>No chapters extracted yet</b>
              <p className="sub">Choose the textbook language above and click <b>Extract Chapters</b> to scan the contents pages with Model 2.</p>
            </div>
          ) : (
            <div className="m2-grid">
              <aside className="m2-ch-list" aria-label="Extracted chapters">
                <div className="m2-col-head">Chapters ({outline.length || data.chapters.length})</div>
                {(outline.length ? outline : data.chapters).map(ch => {
                  const num = Number(ch.number);
                  const active = Number(selectedNo) === num;
                  const ready = preparedSet.has(num);
                  const imported = !!importedMap[String(num)];
                  const busy = preparingNo === num;
                  return (
                    <button type="button" key={num} className={'m2-ch-item' + (active ? ' on' : '')}
                      disabled={preparingNo != null} onClick={() => selectChapter(ch)}>
                      <div className="m2-ch-title">
                        <b>{num}. {ch.title}</b>
                        <small>{ch.printed ? `Printed p. ${ch.printed}` : (ch.start ? `PDF p. ${ch.start}–${ch.end}` : 'Manual pages')}</small>
                      </div>
                      <div className="m2-badges">
                        {busy ? <span className="m2-badge busy">Reading…</span> : null}
                        {!busy && ready ? <span className="m2-badge ready">Extracted</span> : null}
                        {imported ? <span className="m2-badge saved">Saved</span> : null}
                        <span
                          role="button"
                          tabIndex={0}
                          className="m2-quick-teach"
                          title="Auto-extract, convert to Ol Chiki, save & start teaching immediately"
                          onClick={(e) => { e.stopPropagation(); if (!starting) autoTeachChapter(num); }}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); if (!starting) autoTeachChapter(num); } }}
                        >
                          {starting ? '…' : (teachLang === 'sat' ? 'Teach Ol Chiki →' : 'Teach →')}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </aside>

              <section className="m2-ch-detail" aria-label="Chapter content and lesson controls">
                {preparingNo != null ? (
                  <div className="m2-empty">
                    <b>Reading Chapter {preparingNo} pages with OCR…</b>
                    <p className="sub">Large scanned chapters can take 1–3 minutes. Only this chapter is being read.</p>
                  </div>
                ) : !preparedChapter ? (
                  <div className="m2-empty">
                    <b>Select a chapter on the left</b>
                    <p className="sub">Model 2 will extract only that chapter so you can review it, save it to Lessons, or start an interactive AI teaching lesson.</p>
                  </div>
                ) : (
                  <>
                    <div className="m2-detail-head">
                      <div style={{ flex: 1, minWidth: 200 }}>
                        <label htmlFor="m2-ch-title-edit" style={{ fontSize: 11, fontWeight: 700, color: 'var(--mute)' }}>
                          Chapter {preparedChapter.number} title (PDF pages {preparedChapter.start}–{preparedChapter.end})
                        </label>
                        <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                          <input id="m2-ch-title-edit" value={chapterTitleDraft} onChange={e => setChapterTitleDraft(e.target.value)} style={{ flex: 1 }} />
                          <button type="button" className="btn ghost" disabled={savingEdit} onClick={saveChapterTitle}>Save title</button>
                        </div>
                      </div>
                    </div>

                    <div className="m2-sec-meta">
                      <span>{(preparedChapter.sections || []).length} section(s) found · {selectedSectionIds.length} selected</span>
                      <label className="m2-check">
                        <input type="checkbox" checked={includeActivities} onChange={e => setIncludeActivities(e.target.checked)} />
                        Include activities
                      </label>
                    </div>

                    <div className="m2-sections">
                      {(preparedChapter.sections || []).map(s => {
                        const checked = selectedSectionIds.includes(s.id);
                        const isEditing = editingSecId === s.id;
                        return (
                          <div key={s.id} className={'m2-sec-card' + (checked ? ' checked' : '')}>
                            <div className="m2-sec-head">
                              <label className="m2-check" style={{ flex: 1 }}>
                                <input type="checkbox" checked={checked} onChange={() => toggleSection(s.id)} />
                                <b>{s.title}</b>
                              </label>
                              <span className={'m2-kind ' + s.kind}>{s.kind}</span>
                              <span className="sub" style={{ fontSize: 11 }}>p. {s.pages?.[0]}{s.pages?.length > 1 ? `–${s.pages[s.pages.length - 1]}` : ''}</span>
                              {!isEditing ? (
                                <button type="button" className="btn ghost" style={{ padding: '3px 8px', fontSize: 12 }}
                                  onClick={() => { setEditingSecId(s.id); setSecTextDraft(s.text || ''); }}>
                                  Edit text
                                </button>
                              ) : null}
                            </div>
                            {isEditing ? (
                              <div style={{ marginTop: 8 }}>
                                <textarea rows={6} value={secTextDraft} onChange={e => setSecTextDraft(e.target.value)} style={{ width: '100%' }} />
                                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                                  <button type="button" className="btn" disabled={savingEdit} onClick={() => saveSectionText(s.id)}>Save fix</button>
                                  <button type="button" className="btn ghost" onClick={() => setEditingSecId(null)}>Cancel</button>
                                </div>
                              </div>
                            ) : (
                              <p className="m2-sec-text">{(s.text || '').slice(0, 320)}{(s.text || '').length > 320 ? '…' : ''}</p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="m2-actions-bar">
                      <div>
                        <label htmlFor="m2-teach-lang" style={{ fontSize: 11, fontWeight: 700, color: 'var(--mute)', display: 'block' }}>Teach in</label>
                        <select id="m2-teach-lang" value={teachLang} onChange={e => setTeachLang(e.target.value)}>
                          {LANG_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      </div>
                      <div className="m2-actions-btns">
                        <button type="button" className="btn ghost" disabled={importing || !selectedSectionIds.length} onClick={importAsLesson}>
                          {importing ? (teachLang === 'sat' ? 'Translating & Saving…' : 'Saving…') : (teachLang === 'sat' ? 'Save in Ol Chiki' : 'Save to Lessons')}
                        </button>
                        <button type="button" className="btn" disabled={starting || !selectedSectionIds.length} onClick={startAiLesson}>
                          {starting ? 'Converting & Starting…' : (teachLang === 'sat' ? 'Teach in Ol Chiki →' : 'Start AI Teaching Lesson')}
                        </button>
                      </div>
                    </div>

                    {importResult ? (
                      <div className="m2-banner ok" style={{ marginTop: 10 }}>
                        <b>
                          Saved "{importResult.title}" ({importResult.lessonsCount} topics) to Class {importResult.classNo} · {importResult.subject}
                          {importResult.translated ? ` · Converted to Ol Chiki (${importResult.translationProvider})` : ''}.
                        </b>
                        {importResult.translationError ? <span style={{ fontSize: 12 }}>Note: {importResult.translationError}</span> : null}
                        <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                          <button type="button" className="btn ghost" onClick={() => { onClose(); navigate('/classes/new/1'); }}>Open Classroom Wizard</button>
                          <button type="button" className="btn ghost" onClick={() => { onClose(); navigate('/add-chapter'); }}>Manage Topics &amp; Audio</button>
                        </div>
                      </div>
                    ) : null}
                  </>
                )}
              </section>
            </div>
          )}

          {sessions.length > 0 ? (
            <div className="m2-recent">
              <div className="m2-col-head">Recent AI lessons for this book</div>
              <div className="m2-recent-list">
                {sessions.slice(0, 5).map(s => (
                  <button type="button" key={s.id} className="m2-recent-item" onClick={() => { onClose(); navigate(`/textbook-lesson/${s.id}`); }}>
                    <span><b>Ch {s.chapter_number}:</b> {s.chapter_title}</span>
                    <span className="m2-badge ready">{s.status === 'finished' ? 'Completed' : 'Resume'}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
