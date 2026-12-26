import React, { useEffect, useRef, useState } from 'react';
import Shell from '../components/Shell.jsx';
import { ArtEmpty, Icon } from '../art.jsx';
import { api, getToken } from '../api.js';
import { useConfirm, useToast } from '../ui.jsx';

const MM_COLORS = [
  { c: '#7a3b1a', t: '#f5e6d7' }, { c: '#9a6417', t: '#f8ecd4' }, { c: '#5b6b32', t: '#ebf0dd' },
  { c: '#3f4f79', t: '#e6eaf3' }, { c: '#6b3b63', t: '#f2e6ef' }, { c: '#2f6159', t: '#e3efec' }
];
const mmColor = id => MM_COLORS[Math.abs(Number(id) || 0) % MM_COLORS.length];

function resizeImage(file, w, h) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fbf5ec'; ctx.fillRect(0, 0, w, h);
      const r = Math.max(w / img.width, h / img.height), dw = img.width * r, dh = img.height * r;
      ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      canvas.toBlob(b => b ? resolve(b) : reject(new Error('Could not process the image.')), 'image/webp', 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a valid image.')); };
    img.src = url;
  });
}

export default function Master() {
  const toast = useToast();
  const confirm = useConfirm();

  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [groups, setGroups] = useState([]);
  const [load, setLoad] = useState({ status: 'loading', error: '' });
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState(() => new Set());

  const [classQuery, setClassQuery] = useState('');
  const [classChip, setClassChip] = useState(null);
  const [subjectInput, setSubjectInput] = useState('');
  const [subjectChips, setSubjectChips] = useState([]);
  const [suggest, setSuggest] = useState({ field: null, options: [], active: -1 });
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const [prompt, setPrompt] = useState(null);
  const promptResolve = useRef(null);
  const [cover, setCover] = useState(null);
  const [history, setHistory] = useState(null);
  const [allSubjects, setAllSubjects] = useState(null);

  const askPrompt = (title, label, value) => new Promise(resolve => {
    promptResolve.current = resolve;
    setPrompt({ title, label, value: value || '' });
  });
  const finishPrompt = v => {
    const r = promptResolve.current;
    promptResolve.current = null;
    setPrompt(null);
    if (r) r(v);
  };

  const refreshAll = async () => {
    setLoad(l => ({ status: l.status === 'ready' ? 'ready' : 'loading', error: '' }));
    try {
      const [c, s, g] = await Promise.all([api('/classes'), api('/subjects'), api('/class-subjects')]);
      if (!Array.isArray(c)) throw new Error('Unexpected response from the server. Please restart the backend with the latest code.');
      setClasses(c);
      setSubjects(Array.isArray(s) ? s : []);
      setGroups(Array.isArray(g) ? g : []);
      setLoad({ status: 'ready', error: '' });
    } catch (x) {
      setLoad({ status: 'error', error: x.message || 'Could not load classes and subjects.' });
    }
  };

  useEffect(() => { refreshAll(); }, []);

  /* ---------- Subject chips for the selected class ---------- */
  const loadClassChips = async (chip) => {
    if (!chip?.id) { setSubjectChips([]); return; }
    try {
      const list = await api('/classes/' + chip.id + '/subjects');
      setSubjectChips(list.map(s => ({ csId: s.classSubjectId, name: s.name, isNew: false, remove: false })));
    } catch (x) { toast(x.message); }
  };

  const chooseClass = (chip) => {
    setClassChip(chip);
    setClassQuery(chip.name);
    setSubjectInput('');
    setSubjectChips([]);
    setSuggest({ field: null, options: [], active: -1 });
    setErr('');
    loadClassChips(chip);
  };

  /* ---------- Suggestions ---------- */
  const classOptions = (query) => {
    const q = query.toLowerCase().trim();
    const opts = [...classes]
      .sort((a, b) => (b.use_count || 0) - (a.use_count || 0) || a.name.localeCompare(b.name))
      .filter(c => c.name.toLowerCase().includes(q))
      .map(c => ({ type: 'existing', id: c.id, name: c.name, meta: `Used ${c.use_count || 0} times` }));
    if (q && !classes.some(c => c.name.toLowerCase() === q)) opts.push({ type: 'new', name: q, label: `Add '${q}' as new class`, meta: 'New' });
    return opts;
  };

  const subjectOptions = async (query) => {
    const q = query.toLowerCase().trim();
    let list = [];
    try { list = await api('/subjects/suggestions' + (classChip?.id ? '?classId=' + classChip.id : '')); } catch { list = []; }
    const opts = list.filter(s => s.name.toLowerCase().includes(q)).map(s => ({
      type: 'existing', id: s.id, name: s.name, already: s.alreadyInClass,
      meta: s.alreadyInClass ? 'Already added' : `Used ${s.use_count || 0} times`
    }));
    if (q && !list.some(s => s.name.toLowerCase() === q)) opts.push({ type: 'new', name: q, label: `Add '${q}' as new subject`, meta: 'New' });
    return opts;
  };

  const showClassSuggest = (value) => setSuggest({ field: 'class', options: classOptions(value), active: -1 });
  const showSubjectSuggest = async (value) => setSuggest({ field: 'subject', options: await subjectOptions(value), active: -1 });

  const pickOption = (o) => {
    if (!o || o.already) return;
    if (suggest.field === 'class') {
      chooseClass({ id: o.id || null, name: o.name, isNew: o.type === 'new' });
      return;
    }
    if (!classChip) { setErr('Choose a class first.'); return; }
    if (subjectChips.some(x => x.name.toLowerCase() === o.name.toLowerCase())) { setErr(`${o.name} is already in the list.`); return; }
    setSubjectChips(list => [...list, { csId: null, name: o.name, isNew: true, remove: false }]);
    setSubjectInput('');
    setSuggest({ field: null, options: [], active: -1 });
    setErr('');
  };

  const onKeyDown = (field, e) => {
    const opts = suggest.options || [];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!opts.length) return;
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      setSuggest(s => ({ ...s, active: (s.active + dir + opts.length) % opts.length }));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (suggest.active >= 0 && opts[suggest.active]) pickOption(opts[suggest.active]);
      else if (field === 'class') {
        const name = classQuery.trim();
        if (name) chooseClass({ id: null, name, isNew: true });
      } else {
        const name = subjectInput.trim();
        if (name && classChip) {
          setSubjectChips(list => list.some(x => x.name.toLowerCase() === name.toLowerCase()) ? list : [...list, { csId: null, name, isNew: true, remove: false }]);
          setSubjectInput('');
        }
      }
    } else if (e.key === 'Escape') {
      setSuggest({ field: null, options: [], active: -1 });
    }
  };

  /* ---------- Save class + subject changes ---------- */
  const saveChanges = async () => {
    if (!classChip || saving) return;
    let chips = [...subjectChips];
    const typed = subjectInput.trim();
    for (const part of typed.split(',').map(x => x.trim()).filter(Boolean)) {
      if (!chips.some(x => x.name.toLowerCase() === part.toLowerCase())) chips.push({ csId: null, name: part, isNew: true, remove: false });
    }
    const addNames = chips.filter(x => x.isNew && !x.remove).map(x => x.name);
    const removeIds = chips.filter(x => !x.isNew && x.remove && x.csId).map(x => x.csId);
    setSaving(true); setErr('');
    try {
      let classId = classChip.id;
      if (!classId) {
        const row = await api('/classes', { method: 'POST', body: { name: classChip.name } });
        classId = row.id;
        setClassChip({ ...classChip, id: row.id, isNew: false });
        toast('Class created');
      }
      if (addNames.length || removeIds.length) {
        await api('/class-subjects/sync', { method: 'POST', body: { classId, addNames, removeClassSubjectIds: removeIds } });
        toast(addNames.length
          ? (addNames.length === 1 ? `${addNames[0]} added` : `${addNames.length} subjects added`)
          : `${removeIds.length} subject${removeIds.length === 1 ? '' : 's'} removed`);
      }
      await refreshAll();
      setSubjectChips([]);
      setSubjectInput('');
      await loadClassChips({ id: classId, name: classChip.name });
    } catch (x) {
      setErr(x.message);
      toast(x.message);
    }
    setSaving(false);
  };

  /* ---------- Edit / remove ---------- */
  const editClass = async (g) => {
    const v = await askPrompt('Edit class', 'Class name', g.name);
    if (!v || v === g.name) return;
    try { await api('/classes/' + g.id, { method: 'PUT', body: { name: v } }); await refreshAll(); toast('Class updated'); }
    catch (x) { toast(x.message); }
  };

  const removeClass = async (g) => {
    const subjects = g.subjects.length, books = g.subjects.reduce((n, s) => n + (s.book_count || 0), 0);
    if (!await confirm({
      title: 'Remove this class?',
      text: `${g.name} has ${subjects} subject${subjects === 1 ? '' : 's'} and ${books} book${books === 1 ? '' : 's'} attached.`,
      confirmLabel: 'Remove class', cancelLabel: 'Keep class'
    })) return;
    try {
      await api('/classes/' + g.id, { method: 'DELETE' });
      toast('Class removed');
      await refreshAll();
    } catch (x) {
      if (x.status === 409) {
        const force = await confirm({ title: 'Class has dependencies', text: x.message, confirmLabel: 'Delete anyway', cancelLabel: 'Cancel' });
        if (!force) return;
        try {
          const r = await api('/classes/' + g.id + '?force=1', { method: 'DELETE' });
          toast(`Class deleted (${r.subjects} subjects, ${r.books} books removed)`);
          await refreshAll();
        } catch (y) { toast(y.message); }
      } else toast(x.message);
    }
  };

  const editSubject = async (s) => {
    const v = await askPrompt('Edit subject', 'Subject name', s.name);
    if (!v || v === s.name) return;
    try { await api('/subjects/' + s.subjectId, { method: 'PUT', body: { name: v } }); await refreshAll(); toast('Subject updated'); }
    catch (x) { toast(x.message); }
  };

  const removeSubject = async (s) => {
    if (!await confirm({ title: 'Remove this subject?', text: 'The subject will be removed from this class only.', confirmLabel: 'Remove subject' })) return;
    try { await api('/class-subjects/' + s.id, { method: 'DELETE' }); await refreshAll(); toast('Subject removed from class'); }
    catch (x) { toast(x.message); }
  };

  /* ---------- Cover upload ---------- */
  const openCover = (s) => setCover({
    s, img: s.cover_image || s.coverImage || '/img/covers/default.svg', status: '', err: ''
  });

  const onCoverFile = async (e) => {
    const f = e.target.files?.[0];
    if (!f || !cover) return;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { setCover(c => ({ ...c, err: 'Choose a JPG, PNG or WebP image.' })); return; }
    const previous = cover.img;
    const preview = URL.createObjectURL(f);
    setCover(c => ({ ...c, img: preview, status: 'Uploading...', err: '' }));
    try {
      const blob = await resizeImage(f, 600, 750);
      let d = null;
      // Prefer direct-to-R2 upload (preserves behavior, avoids serverless body limits).
      let direct = null;
      try {
        const presign = await api('/class-subjects/' + cover.s.id + '/cover/upload-url', {
          method: 'POST',
          body: { contentType: blob.type || 'image/webp', size: blob.size }
        });
        if (presign && presign.uploadUrl && presign.key) direct = presign;
      } catch (err) {
        if (!(err.status === 400 && err.data?.code === 'DIRECT_UPLOAD_UNAVAILABLE')) throw err;
      }

      if (direct) {
        const put = await fetch(direct.uploadUrl, { method: direct.method || 'PUT', headers: direct.headers || { 'Content-Type': blob.type || 'image/webp' }, body: blob });
        if (!put.ok) throw new Error('Upload failed.');
        d = await api('/class-subjects/' + cover.s.id + '/cover/finalize', { method: 'POST', body: { key: direct.key } });
      } else {
        const fd = new FormData();
        fd.append('cover', blob, 'cover.webp');
        const r = await fetch('/api/class-subjects/' + cover.s.id + '/cover', {
          method: 'POST', headers: { Authorization: 'Bearer ' + getToken() }, body: fd
        });
        d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Upload failed.');
      }

      URL.revokeObjectURL(preview);
      setCover(c => ({ ...c, img: d.coverImage, status: 'Saved.' }));
      toast('Cover updated');
      reloadAllSubjects();
      refreshAll().catch(() => {});
    } catch (x) {
      URL.revokeObjectURL(preview);
      setCover(c => ({ ...c, img: previous, status: '', err: x.message }));
    }
  };

  const resetCover = async () => {
    if (!cover) return;
    setCover(c => ({ ...c, status: 'Resetting…', err: '' }));
    try {
      const r = await fetch('/api/class-subjects/' + cover.s.id + '/cover', { method: 'DELETE', headers: { Authorization: 'Bearer ' + getToken() } });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not reset the cover.');
      setCover(c => ({ ...c, img: d.coverImage, status: 'Sample cover restored.' }));
      toast('Cover reset to sample');
      reloadAllSubjects();
      refreshAll().catch(() => {});
    } catch (x) { setCover(c => ({ ...c, status: '', err: x.message })); }
  };

  /* ---------- View all subjects / history ---------- */
  const openAllSubjects = () => setAllSubjects({ level: 'classes' });

  // Load one class's subject list into the open modal (keeps loading/error states apart).
  const loadAllSubjectsList = async (g) => {
    try {
      const list = await api('/classes/' + g.id + '/subjects');
      setAllSubjects(a => a && a.level === 'subjects' && a.cls.id === g.id
        ? { ...a, list: Array.isArray(list) ? list : [], loading: false, error: '' } : a);
    } catch (x) {
      setAllSubjects(a => a && a.level === 'subjects' && a.cls.id === g.id
        ? { ...a, loading: false, error: x.message || 'Could not load subjects.' } : a);
    }
  };

  const loadSuggestions = async (g) => {
    try {
      const list = await api('/subjects/suggestions?classId=' + g.id);
      setAllSubjects(a => a && a.level === 'subjects' && a.cls.id === g.id && Array.isArray(list)
        ? { ...a, suggestions: list } : a);
    } catch { /* suggestions are optional */ }
  };

  const openClassSubjects = async (g) => {
    setAllSubjects({
      level: 'subjects', cls: g, list: [], loading: true, error: '',
      addName: '', addBusy: false, suggestions: [], editing: null, search: '', category: ''
    });
    await loadAllSubjectsList(g);
    await loadSuggestions(g);
  };

  // Keep the open subject list in sync after a cover upload/reset.
  const reloadAllSubjects = async () => {
    if (!allSubjects || allSubjects.level !== 'subjects') return;
    await loadAllSubjectsList(allSubjects.cls);
  };

  const addSubjectToClass = async () => {
    const name = (allSubjects?.addName || '').trim();
    if (!name || allSubjects.addBusy) return;
    setAllSubjects(a => ({ ...a, addBusy: true, error: '' }));
    try {
      await api('/class-subjects/sync', { method: 'POST', body: { classId: allSubjects.cls.id, addNames: [name] } });
      toast(name + ' added to ' + allSubjects.cls.name);
      setAllSubjects(a => a && { ...a, addName: '', addBusy: false });
      await loadAllSubjectsList(allSubjects.cls);
      await loadSuggestions(allSubjects.cls);
      refreshAll();
    } catch (x) {
      setAllSubjects(a => a && { ...a, addBusy: false, error: x.message });
      toast(x.message);
    }
  };

  const removeClassSubject = async (s) => {
    const cls = allSubjects?.cls;
    if (!cls) return;
    const ok = await confirm({
      title: 'Remove this subject?',
      text: s.name + ' will be removed from ' + cls.name + ' only. The subject and its other classes stay.',
      confirmLabel: 'Remove', cancelLabel: 'Keep'
    });
    if (!ok) return;
    try {
      await api('/class-subjects/' + s.classSubjectId, { method: 'DELETE' });
      toast('Subject removed');
      await loadAllSubjectsList(cls);
      await loadSuggestions(cls);
      refreshAll();
    } catch (x) { toast(x.message); }
  };

  const startEditSubject = (s) => setAllSubjects(a => a && {
    ...a, editing: { classSubjectId: s.classSubjectId, subjectId: s.subjectId, orig: s.name, name: s.name }
  });
  const cancelEditSubject = () => setAllSubjects(a => a && { ...a, editing: null });
  const saveEditSubject = async () => {
    const ed = allSubjects?.editing;
    if (!ed) return;
    const name = ed.name.trim();
    if (!name || name === ed.orig) return cancelEditSubject();
    try {
      await api('/subjects/' + ed.subjectId, { method: 'PUT', body: { name } });
      toast('Subject updated');
      setAllSubjects(a => a && { ...a, editing: null });
      await loadAllSubjectsList(allSubjects.cls);
      await loadSuggestions(allSubjects.cls);
      refreshAll();
    } catch (x) { toast(x.message); }
  };

  const loadHistory = async (className = '') => {
    try {
      const rows = await api('/master-history' + (className ? '?className=' + encodeURIComponent(className) : ''));
      setHistory(h => ({ ...(h || {}), rows }));
    } catch (x) { toast(x.message); }
  };
  const openHistory = () => { setHistory({ rows: null, filter: '' }); loadHistory(''); };

  const term = search.toLowerCase().trim();
  const shownGroups = groups.filter(g => {
    if (!term) return true;
    if (g.name.toLowerCase().includes(term)) return true;
    return (g.subjects || []).some(s => String(s.name || '').toLowerCase().includes(term));
  });
  const totalSubjects = groups.reduce((n, g) => n + g.subjects.length, 0);

  /* View all subjects: derived list for the open class. */
  const allSub = allSubjects && allSubjects.level === 'subjects' ? allSubjects : null;
  const allSubTerm = (allSub?.search || '').toLowerCase().trim();
  const allSubCat = allSub?.category || '';
  const allSubCats = allSub ? [...new Set(allSub.list.map(s => s.category).filter(Boolean))].sort() : [];
  const allSubShown = allSub ? allSub.list.filter(s =>
    (!allSubTerm || s.name.toLowerCase().includes(allSubTerm)) &&
    (!allSubCat || s.category === allSubCat)) : [];

  return (
    <Shell active="master">
      <div className="mm-page-head">
        <div>
          <h2>Master Management</h2>
          <p className="sub">Organise classes and subjects for your school.</p>
        </div>
        <button type="button" className="btn" onClick={openAllSubjects}>
          <Icon id="book" /> View all subjects
        </button>
      </div>
      <div className="band band--divider" aria-hidden="true" />

      <div className="mm-panels">
        <section className="card mm-form-card">
          <div className="band band--thin mm-card-band" aria-hidden="true" />
          <h3>Classes &amp; Subjects</h3>
          <p className="sub">Choose a class, then add subjects in one step.</p>

          <label htmlFor="mm-class-input">Class</label>
          <div className="mm-combo">
            <input id="mm-class-input" role="combobox" aria-expanded={suggest.field === 'class'} aria-autocomplete="list"
              placeholder="Choose or add a class" value={classQuery} autoComplete="off" maxLength={40}
              onChange={e => { setClassQuery(e.target.value); showClassSuggest(e.target.value); }}
              onFocus={() => showClassSuggest(classQuery)}
              onKeyDown={e => onKeyDown('class', e)}
              onBlur={() => setTimeout(() => setSuggest(s => s.field === 'class' ? { field: null, options: [], active: -1 } : s), 150)} />
            {suggest.field === 'class' && (
              <div className="mm-suggest" role="listbox">
                <div className="mm-suggest-label">{suggest.options.length ? 'Recent' : 'No suggestions'}</div>
                {suggest.options.map((o, i) => (
                  <button type="button" key={i} className={'mm-option' + (suggest.active === i ? ' active' : '')} role="option"
                    aria-selected={suggest.active === i} disabled={o.already}
                    onMouseDown={e => e.preventDefault()} onClick={() => pickOption(o)}>
                    <span>{o.label || o.name}</span><small>{o.meta}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="mm-chips">
            {classChip ? (
              <span className="mm-pill">
                {classChip.name}{!classChip.id ? <small>New</small> : null}
                <button type="button" aria-label="Remove class" onClick={() => {
                  setClassChip(null); setClassQuery(''); setSubjectChips([]); setSubjectInput('');
                }}>×</button>
              </span>
            ) : null}
          </div>

          <label htmlFor="mm-subject-input">Subjects</label>
          <div className="mm-combo">
            <input id="mm-subject-input" role="combobox" aria-expanded={suggest.field === 'subject'} aria-autocomplete="list"
              placeholder="Type one or more subject names" value={subjectInput} autoComplete="off" maxLength={120}
              disabled={!classChip}
              onChange={e => { setSubjectInput(e.target.value); showSubjectSuggest(e.target.value); }}
              onFocus={() => showSubjectSuggest(subjectInput)}
              onKeyDown={e => onKeyDown('subject', e)}
              onBlur={() => setTimeout(() => setSuggest(s => s.field === 'subject' ? { field: null, options: [], active: -1 } : s), 150)} />
            {suggest.field === 'subject' && (
              <div className="mm-suggest" role="listbox">
                <div className="mm-suggest-label">{suggest.options.length ? 'Recent' : 'No suggestions'}</div>
                {suggest.options.map((o, i) => (
                  <button type="button" key={i} className={'mm-option' + (suggest.active === i ? ' active' : '')} role="option"
                    aria-selected={suggest.active === i} disabled={o.already}
                    onMouseDown={e => e.preventDefault()} onClick={() => pickOption(o)}>
                    <span>{o.label || o.name}</span><small>{o.meta}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="mm-chips">
            {subjectChips.map((x, i) => (
              <span key={i} className={'mm-pill' + (x.isNew ? ' new' : '') + (x.remove ? ' mm-pill--remove' : '')}>
                {x.name}{x.isNew ? <small>New</small> : null}{x.remove ? <small>to remove</small> : null}
                <button type="button" aria-label={(x.remove ? 'Undo removal of ' : 'Remove ') + x.name} onClick={() => {
                  setSubjectChips(list => x.isNew
                    ? list.filter((_, j) => j !== i)
                    : list.map((y, j) => j === i ? { ...y, remove: !y.remove } : y));
                }}>{x.remove ? 'Undo' : '×'}</button>
              </span>
            ))}
          </div>

          <p className="err mm-err" role="alert">{err}</p>
          <div className="mm-inline">
            <button type="button" className="btn" disabled={!classChip || saving} onClick={saveChanges}>{saving ? 'Saving…' : 'Save changes'}</button>
            <button type="button" className="btn ghost" onClick={openHistory}>History</button>
          </div>
        </section>

        <section className="card mm-table-card">
          <div className="band band--thin mm-card-band" aria-hidden="true" />
          <div className="mm-table-head">
            <h3>Classes &amp; Subjects</h3>
            <input type="search" placeholder="Search class or subject" aria-label="Search class or subject"
              value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <div className="mm-tools">
            <button type="button" className="mm-toggle" onClick={() => setCollapsed(new Set(groups.map(g => g.id)))}>Collapse all</button>
            <button type="button" className="mm-toggle" onClick={() => setCollapsed(new Set())}>Expand all</button>
            <span className="mm-summary">{groups.length} classes, {totalSubjects} subjects</span>
          </div>

          {!shownGroups.length ? <ArtEmpty text="No classes yet. Add your first class." /> : shownGroups.map(g => {
            const col = mmColor(g.id), isCollapsed = collapsed.has(g.id);
            return (
              <div className="mm-block" key={g.id} style={{ '--mm-accent': col.c, '--mm-tint': col.t }}>
                <div className="mm-block-head">
                  <div>
                    <button type="button" className="mm-chev" aria-expanded={!isCollapsed} aria-label={(isCollapsed ? 'Expand ' : 'Collapse ') + g.name}
                      onClick={() => setCollapsed(prev => {
                        const n = new Set(prev);
                        n.has(g.id) ? n.delete(g.id) : n.add(g.id);
                        return n;
                      })}>{isCollapsed ? '▸' : '▾'}</button>
                    <b>{g.name}</b>
                    <span className="mm-count">{g.subjects.length} subject{g.subjects.length === 1 ? '' : 's'}</span>
                  </div>
                  <div className="mm-block-actions">
                    <button type="button" className="mm-mini" onClick={() => editClass(g)}>Edit</button>
                    <button type="button" className="mm-mini danger" onClick={() => removeClass(g)}>Remove class</button>
                  </div>
                </div>
                <div className="band band--divider mm-block-band" aria-hidden="true" />
                {!isCollapsed && (g.subjects.length ? (
                  <table className="mm-table">
                    <thead><tr><th>Sl No.</th><th>Subject</th><th>Action</th></tr></thead>
                    <tbody>
                      {g.subjects.map((s, i) => (
                        <tr key={s.id}>
                          <td data-label="Sl No.">{i + 1}</td>
                          <td data-label="Subject">
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                              <img src={s.cover_image} alt="" width="32" height="40" loading="lazy"
                                style={{ width: 32, height: 40, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--line)', background: '#fff', flex: 'none' }} />
                              {s.name}
                            </span>
                          </td>
                          <td data-label="Action">
                            <span className="mm-cell-actions">
                              <button type="button" className="mm-mini" onClick={() => openCover(s)}>Cover</button>
                              <button type="button" className="mm-mini" onClick={() => editSubject(s)}>Edit</button>
                              <button type="button" className="mm-mini danger" onClick={() => removeSubject(s)}>Remove</button>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="mm-empty-state">No subjects added yet.</p>)}
              </div>
            );
          })}
        </section>
      </div>

      {/* ---------- Prompt modal ---------- */}
      {prompt && (
        <div className="modal-wrap">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mm-prompt-title">
            <div className="band band--thin modal-band" aria-hidden="true" />
            <div className="modal-body">
              <h3 id="mm-prompt-title">{prompt.title}</h3>
              <label htmlFor="mm-prompt-input">{prompt.label}</label>
              <input id="mm-prompt-input" maxLength={40} autoFocus value={prompt.value}
                onChange={e => setPrompt(p => ({ ...p, value: e.target.value }))}
                onKeyDown={e => { if (e.key === 'Enter') finishPrompt(prompt.value.trim() || null); if (e.key === 'Escape') finishPrompt(null); }} />
              <div className="ctrls" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn ghost" onClick={() => finishPrompt(null)}>Cancel</button>
                <button type="button" className="btn" onClick={() => finishPrompt(prompt.value.trim() || null)}>Save</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------- View all subjects modal ---------- */}
      {allSubjects && (
        <div className="modal-wrap" onClick={e => e.target === e.currentTarget && setAllSubjects(null)}>
          <div className="modal mm-subjects-modal" role="dialog" aria-modal="true" aria-labelledby="mm-all-subjects-title">
            <div className="band band--thin modal-band" aria-hidden="true" />
            <div className="mm-preview-head">
              <h3 id="mm-all-subjects-title">
                {allSubjects.level === 'classes' ? 'Subjects by Class' : allSubjects.cls.name}
              </h3>
              <button type="button" className="mm-x" aria-label="Close" onClick={() => setAllSubjects(null)}>×</button>
            </div>
            <div className="mm-preview-body">
              {allSubjects.level === 'classes' ? (
                <>
                  <p className="mm-allsub-intro">Select a class to explore and manage its subjects.</p>
                  {load.status === 'error' ? (
                    <div role="alert">
                      <p className="mm-err">{load.error}</p>
                      <button type="button" className="btn ghost" onClick={() => refreshAll()}>Try again</button>
                    </div>
                  ) : load.status === 'loading' && !classes.length ? (
                    <div className="mm-skeleton" role="status" aria-label="Loading classes">
                      <div className="mm-skel-row" /><div className="mm-skel-row" /><div className="mm-skel-row" />
                    </div>
                  ) : classes.length ? (
                    <div className="mm-class-grid">
                      {classes.map(g => {
                        const col = mmColor(g.id);
                        const n = g.subject_count || 0;
                        return (
                          <button type="button" key={g.id} className="mm-class-card"
                            style={{ '--accent': col.c, '--tint': col.t }} onClick={() => openClassSubjects(g)}>
                            <span className="mm-class-card__no" aria-hidden="true">{g.no ? String(g.no).padStart(2, '0') : '·'}</span>
                            <span className="mm-class-card__body">
                              <b>{g.name}</b>
                              <small>{n} subject{n === 1 ? '' : 's'} assigned</small>
                            </span>
                            <span className="mm-class-card__go" aria-hidden="true"><Icon id="chev" /></span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="mm-empty-state">No classes yet. Add your first class from Master Management.</p>
                  )}
                </>
              ) : (
                <>
                  <div className="mm-allsub-toolbar">
                    <button type="button" className="mm-back" onClick={() => setAllSubjects({ level: 'classes' })}>
                      <Icon id="chev" /> All classes
                    </button>
                    <input type="search" placeholder="Search subjects" aria-label="Search subjects"
                      value={allSubjects.search || ''}
                      onChange={e => setAllSubjects(a => a && ({ ...a, search: e.target.value }))} />
                    <select aria-label="Filter by category" value={allSubCat}
                      onChange={e => setAllSubjects(a => a && ({ ...a, category: e.target.value }))}>
                      <option value="">All categories</option>
                      {allSubCats.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <span className="mm-allsub-count">
                      {allSubShown.length} of {allSubjects.list.length} subject{allSubjects.list.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  {allSubjects.error ? <p className="mm-err" role="alert">{allSubjects.error}</p> : null}
                  {allSubjects.loading ? (
                    <div className="mm-skeleton" role="status" aria-label="Loading subjects">
                      <div className="mm-skel-row" /><div className="mm-skel-row" />
                    </div>
                  ) : allSubjects.list.length ? (
                    allSubShown.length ? (
                      <div className="mm-allsub-table-wrap">
                        <table className="mm-allsub-table">
                          <thead>
                            <tr><th>Sl No.</th><th>Subject</th><th>Category</th><th>Type</th><th>Action</th></tr>
                          </thead>
                          <tbody>
                            {allSubShown.map((s, i) => (
                              <tr key={s.classSubjectId}>
                                <td data-label="Sl No.">{i + 1}</td>
                                <td data-label="Subject">
                                  <div className="mm-allsub-subject">
                                    <img src={s.coverImage} alt="" width="34" height="44" loading="lazy" />
                                    <div>
                                      <b>{s.name}</b>
                                      <small>{s.textbook ? 'Textbook: ' + s.textbook : s.code ? String(s.code).toUpperCase() : 'No textbook'}</small>
                                    </div>
                                  </div>
                                  {allSubjects.editing && allSubjects.editing.classSubjectId === s.classSubjectId ? (
                                    <div className="mm-allsub-edit">
                                      <input value={allSubjects.editing.name} maxLength={80} autoFocus aria-label="Subject name"
                                        onChange={e => setAllSubjects(a => a && ({ ...a, editing: { ...a.editing, name: e.target.value } }))}
                                        onKeyDown={e => {
                                          if (e.key === 'Enter') saveEditSubject();
                                          if (e.key === 'Escape') cancelEditSubject();
                                        }} />
                                      <button type="button" className="mm-mini" onClick={saveEditSubject}>Save</button>
                                      <button type="button" className="mm-mini" onClick={cancelEditSubject}>Cancel</button>
                                    </div>
                                  ) : null}
                                </td>
                                <td data-label="Category"><span className="mm-tag">{s.category || 'General'}</span></td>
                                <td data-label="Type">
                                  <span className={'mm-tag ' + (s.mandatory ? 'mm-tag--ok' : 'mm-tag--muted')}>
                                    {s.mandatory ? 'Mandatory' : 'Optional'}
                                  </span>
                                </td>
                                <td data-label="Action">
                                  <div className="mm-allsub-actions">
                                    <button type="button" className="mm-mini"
                                      onClick={() => openCover({ id: s.classSubjectId, name: s.name, cover_image: s.coverImage })}>Cover</button>
                                    {!(allSubjects.editing && allSubjects.editing.classSubjectId === s.classSubjectId) ? (
                                      <button type="button" className="mm-mini" onClick={() => startEditSubject(s)}>Edit</button>
                                    ) : null}
                                    <button type="button" className="mm-mini danger" onClick={() => removeClassSubject(s)}>Remove</button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="mm-empty-state">No subjects match your search or filter.</p>
                    )
                  ) : (
                    <p className="mm-empty-state">No subjects in this class yet. Add the first one below.</p>
                  )}
                  <div className="mm-add-subject">
                    <label htmlFor="mm-add-subject">Add subject</label>
                    <div className="mm-inline">
                      <input id="mm-add-subject" list="mm-subject-suggestions" placeholder="Type a subject name" maxLength={80}
                        value={allSubjects.addName || ''}
                        onChange={e => setAllSubjects(a => a && ({ ...a, addName: e.target.value }))}
                        onKeyDown={e => { if (e.key === 'Enter') addSubjectToClass(); }} />
                      <datalist id="mm-subject-suggestions">
                        {(allSubjects.suggestions || []).filter(s => !s.alreadyInClass).map(s => <option key={s.id} value={s.name} />)}
                      </datalist>
                      <button type="button" className="btn" disabled={allSubjects.addBusy || !(allSubjects.addName || '').trim()} onClick={addSubjectToClass}>
                        {allSubjects.addBusy ? 'Adding…' : 'Add subject'}
                      </button>
                    </div>
                    <p className="mm-add-hint">New names are saved to the central subject directory automatically.</p>
                  </div>
                  <div className="mm-cover-actions">
                    <button type="button" className="btn ghost" onClick={() => setAllSubjects(null)}>Close</button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ---------- Cover modal ---------- */}
      {cover && (
        <div className="modal-wrap" onClick={e => e.target === e.currentTarget && setCover(null)}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mm-cover-title">
            <div className="band band--thin modal-band" aria-hidden="true" />
            <div className="mm-preview-head">
              <h3 id="mm-cover-title">Upload cover</h3>
              <button type="button" className="mm-x" aria-label="Close" onClick={() => setCover(null)}>×</button>
            </div>
            <div className="mm-preview-body">
              <p className="sub">{cover.s.name}</p>
              <div className="mm-cover-preview"><img src={cover.img} alt={cover.s.name + ' cover'} width="150" height="190" /></div>
              <label htmlFor="mm-cover-file">Choose an image</label>
              <input id="mm-cover-file" type="file" accept="image/jpeg,image/png,image/webp" onChange={onCoverFile} />
              <p className="sub" style={{ marginTop: 6 }}>JPG, PNG or WebP · saved as 600×750 WebP.</p>
              <p className="sub" role="status">{cover.status}</p>
              <p className="err" role="alert">{cover.err}</p>
              <div className="mm-cover-actions">
                <button type="button" className="btn ghost danger" onClick={resetCover}>Reset to sample</button>
                <button type="button" className="btn ghost" onClick={() => setCover(null)}>Cancel</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------- History modal ---------- */}
      {history && (
        <div className="modal-wrap" onClick={e => e.target === e.currentTarget && setHistory(null)}>
          <div className="modal mm-preview" role="dialog" aria-modal="true" aria-labelledby="mm-history-title">
            <div className="band band--thin modal-band" aria-hidden="true" />
            <div className="mm-preview-head">
              <h3 id="mm-history-title">History</h3>
              <button type="button" className="mm-x" aria-label="Close" onClick={() => setHistory(null)}>×</button>
            </div>
            <div className="mm-preview-body">
              <select aria-label="Filter history by class" style={{ maxWidth: 280 }} value={history.filter || ''}
                onChange={e => { setHistory(h => ({ ...h, filter: e.target.value })); loadHistory(e.target.value); }}>
                <option value="">All classes</option>
                {groups.map(g => <option key={g.id} value={g.name}>{g.name}</option>)}
              </select>
              <div style={{ marginTop: 12, maxHeight: '45vh', overflow: 'auto' }}>
                {history.rows === null ? <p className="sub">Loading…</p> : history.rows.length ? history.rows.map(r => (
                  <div className="mm-history-item" key={r.id}>
                    <b>{r.action} {r.entity_type}: {r.entity_name}</b>
                    <div className="sub">{r.user_name || 'Someone'} · {r.class_name || ''} · {new Date(r.created_at).toLocaleDateString()}</div>
                  </div>
                )) : <p className="sub">No history yet.</p>}
              </div>
              <div className="mm-preview-actions">
                <button type="button" className="btn ghost" onClick={() => setHistory(null)}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </Shell>
  );
}
