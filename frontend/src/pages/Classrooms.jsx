import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Shell from '../components/Shell.jsx';
import { ArtEmpty, Icon, PageHead, presenterName } from '../art.jsx';
import { api } from '../api.js';
import { useConfirm, useToast } from '../ui.jsx';
import { clearWiz, firstMissingStep, loadWiz, saveWiz } from '../wizardStore.js';

const fmt = s => {
  if (!s) return '—';
  const d = new Date(s);
  if (isNaN(d.getTime())) return String(s).slice(0, 10);
  return d.toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
};
const statusLabel = s => ({ draft: 'Draft', scheduled: 'Scheduled', live: 'Live', ended: 'Ended' }[s] || s || 'Draft');

export default function Classrooms() {
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [list, setList] = useState(null);
  const [meta, setMeta] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    api('/classrooms').then(setList).catch(x => toast(x.message));
    api('/meta').then(setMeta).catch(() => {});
  }, [toast]);

  const refresh = () => api('/classrooms').then(setList).catch(x => toast(x.message));

  const start = async (c) => {
    setBusyId(c.id);
    try {
      await api('/classrooms/' + c.id + '/start', { method: 'POST' });
      navigate('/live/' + c.id);
    } catch (x) {
      toast(x.message || 'Could not start class.');
      setBusyId(null);
    }
  };

  const duplicate = (c) => {
    clearWiz();
    const w = loadWiz();
    Object.assign(w, {
      classNo: c.class_no, classId: null, subject: c.subject, chapterId: c.module_id,
      topicIds: Array.isArray(c.topic_ids) ? [...c.topic_ids] : [],
      language: c.language, presenter: c.presenter, scheduledFor: ''
    });
    saveWiz(w);
    navigate('/classes/new/' + firstMissingStep(w));
  };

  const remove = async (c) => {
    if (!await confirm({
      title: 'Delete this class?',
      text: `Class ${c.class_no} · ${c.subject} · ${c.module || 'Chapter'} will be permanently removed.`,
      confirmLabel: 'Delete class', cancelLabel: 'Keep class'
    })) return;
    try {
      await api('/classrooms/' + c.id, { method: 'DELETE' });
      toast('Class deleted');
      refresh();
    } catch (x) {
      toast(x.message || 'Could not delete class.');
    }
  };

  const q = search.toLowerCase().trim();
  const filtered = (list || []).filter(c => {
    if (!q) return true;
    const hay = [c.class_no, c.subject, c.module, c.language, c.presenter, c.status, statusLabel(c.status), presenterName(meta, c.presenter)]
      .map(v => String(v || '').toLowerCase());
    return hay.some(v => v.includes(q));
  });

  return (
    <Shell active="classes">
      <PageHead title="Recent Classes" sub="Real classrooms saved for this school — replay, duplicate or delete them." />
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', margin: '0 0 16px' }}>
        <a className="btn" href="#/classes/new/1">Create new classroom</a>
        <input type="search" placeholder="Search class, subject, chapter, status" aria-label="Search classes" value={search} onChange={e => setSearch(e.target.value)} style={{ maxWidth: 320 }} />
        {search ? <button type="button" className="btn ghost" onClick={() => setSearch('')}>Clear</button> : null}
        {Array.isArray(list) ? <span className="sub">{filtered.length} result{filtered.length === 1 ? '' : 's'}</span> : null}
      </div>
      <div className="class-history">
        {list === null ? <p className="sub">Loading classes…</p> : !list.length ? (
          <div className="class-empty">
            <svg className="art" viewBox="0 0 80 64" aria-hidden="true"><use href="#w-hut" /></svg>
            <p>No classrooms yet. Create your first class to see it here with real details.</p>
          </div>
        ) : !filtered.length ? (
          <div className="class-empty"><p>No classes found matching your search.</p></div>
        ) : filtered.map(c => {
          const tc = Array.isArray(c.topic_ids) ? c.topic_ids.length : null;
          const details = [
            ['Chapter', c.module || '—'],
            ['Topics', tc === null ? 'All topics' : `${tc} selected`],
            ['Language', c.language],
            ['Presenter', presenterName(meta, c.presenter)],
            ['Schedule', c.scheduled_for ? fmt(c.scheduled_for) : 'Not scheduled'],
            ['Created', fmt(c.created_at)]
          ];
          return (
            <article className="class-card" key={c.id}>
              <a className="card-link card-link--flush" href={'#/live/' + c.id} aria-label={`Open Class ${c.class_no} ${c.subject}`}>
                <div className="class-card-head">
                  <div className="class-card-meta">
                    <span className={'badge badge--' + (c.status || 'draft')}>{statusLabel(c.status)}</span>
                    <span className="class-date">{fmt(c.created_at)}</span>
                  </div>
                  <h3>Class {c.class_no} · {c.subject}</h3>
                  <p className="sub">{c.module || 'Chapter'} · {tc === null ? 'All topics' : tc + ' topic' + (tc === 1 ? '' : 's')} selected</p>
                  <span className="card-link__arrow"><Icon id="chev" /></span>
                </div>
                <dl className="class-details">
                  {details.map(([k, v]) => (
                    <div className="class-detail" key={k}><dt>{k}</dt><dd>{v}</dd></div>
                  ))}
                </dl>
              </a>
              <div className="class-card-foot">
                {c.status === 'live'
                  ? <button type="button" className="btn" onClick={() => navigate('/live/' + c.id)}>Open live class</button>
                  : <button type="button" className="btn" disabled={busyId === c.id} onClick={() => start(c)}>
                      {busyId === c.id ? 'Starting…' : c.status === 'ended' ? 'Replay' : 'Start class'}
                    </button>}
                <button type="button" className="btn ghost" onClick={() => navigate(`/quiz/${c.module_id}/${c.id}`)}>Quiz</button>
                <button type="button" className="btn ghost" onClick={() => duplicate(c)}>Duplicate</button>
                <button type="button" className="btn ghost danger" onClick={() => remove(c)}>Delete</button>
              </div>
            </article>
          );
        })}
      </div>
    </Shell>
  );
}
