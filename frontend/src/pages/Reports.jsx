import React, { useEffect, useState } from 'react';
import Shell from '../components/Shell.jsx';
import { ArtEmpty, PageHead } from '../art.jsx';
import { api } from '../api.js';
import { useToast } from '../ui.jsx';

export default function Reports() {
  const toast = useToast();
  const [r, setR] = useState(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');

  const load = (f = from, t = to) => {
    const params = new URLSearchParams();
    if (f) params.set('from', f);
    if (t) params.set('to', t);
    const qs = params.toString();
    setR(null);
    api('/reports' + (qs ? '?' + qs : '')).then(setR).catch(x => { setR({ avg:0, students:0, attempted:0, byModule:[], top:[] }); toast(x.message); });
  };

  useEffect(() => { load('', ''); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const exportCsv = () => {
    if (!r) return;
    const rows = [['Section', 'Name', 'Value'], ['Summary', 'Class average %', r.avg], ['Summary', 'Students', r.students], ['Summary', 'Attempted quizzes', r.attempted]];
    r.byModule.forEach(m => rows.push(['Chapter', m.title, m.pct]));
    r.top.forEach(t => rows.push(['Top performer', t.name, t.pct]));
    const csv = rows.map(row => row.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tribal-ai-classroom-report.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (!r) return <Shell active="reports"><p className="sub">Loading report...</p></Shell>;
  const term = q.toLowerCase().trim();
  const byModule = (r.byModule || []).filter(m => !term || String(m.title || '').toLowerCase().includes(term));
  const top = (r.top || []).filter(t => !term || String(t.name || '').toLowerCase().includes(term));

  const stats = [[r.avg + '%', 'Class average'], [r.students, 'Total students'], [r.attempted, 'Attempted quizzes']];

  return (
    <Shell active="reports">
      <PageHead title="Student performance report" />

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="mm-inline" style={{ flexWrap: 'wrap' }}>
          <label htmlFor="report-search" style={{ margin: 0 }}>Search</label>
          <input id="report-search" type="search" placeholder="Search chapter or performer" value={q} onChange={e => setQ(e.target.value)} style={{ maxWidth: 260 }} />
          <label htmlFor="from" style={{ margin: 0 }}>From</label>
          <input id="from" type="date" value={from} onChange={e => setFrom(e.target.value)} style={{ maxWidth: 180 }} />
          <label htmlFor="to" style={{ margin: 0 }}>To</label>
          <input id="to" type="date" value={to} onChange={e => setTo(e.target.value)} style={{ maxWidth: 180 }} />
          <button className="btn" onClick={() => load()}>Apply</button>
          <button className="btn ghost" onClick={() => { setFrom(''); setTo(''); setQ(''); load('', ''); }}>Clear</button>
          <button className="btn ghost" onClick={exportCsv}>Export CSV</button>
          {term ? <span className="sub">{byModule.length + top.length} matching result{(byModule.length + top.length) === 1 ? '' : 's'}</span> : null}
        </div>
      </div>
      <div className="stats">
        {stats.map(([n, l]) => <div className="card stat card--accent" key={l}><b>{n}</b><span>{l}</span></div>)}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <b>Chapter reports</b>
        <div className="link-grid" style={{ marginTop: 10 }}>
          {byModule.length ? byModule.map(m => (
            <article className="class-card" key={m.title}>
              <div className="band band--thin" aria-hidden="true" />
              <div className="class-card-head">
                <h3>{m.title}</h3>
                <p className="sub">Average score</p>
              </div>
              <dl className="class-details">
                <div className="class-detail"><dt>Average</dt><dd>{m.pct}%</dd></div>
                <div className="class-detail"><dt>Attempts</dt><dd>{r.attempted}</dd></div>
              </dl>
              <div className="class-details" style={{ paddingTop: 0 }}>
                <div style={{ gridColumn: '1/-1' }}>
                  <span className="badge badge--score">{m.pct}%</span>
                  <span style={{ display: 'block', height: 8, borderRadius: 99, background: 'var(--sand)', marginTop: 8 }}>
                    <i style={{ display: 'block', height: '100%', width: Math.min(100, m.pct) + '%', borderRadius: 99, background: 'var(--clay)' }} />
                  </span>
                </div>
              </div>
              <div className="class-card-foot">
                <button type="button" className="btn ghost" onClick={() => toast('Report for ' + m.title + ' is shown above.')}>View report</button>
              </div>
            </article>
          )) : <ArtEmpty text={term ? "No chapter reports found matching your search." : "No chapter reports yet."} />}
        </div>
      </div>

      <div className="two" style={{ marginTop: 16 }}>
        <div className="card card--accent">
          <b>Chapter performance</b>
          <div className="bars">
            {byModule.length ? byModule.map(m => (
              <div key={m.title}><i style={{ height: m.pct * 1.2 }} />{m.title}</div>
            )) : (term ? <p className="sub">No matching chapter performance.</p> : <p className="sub">No quiz attempts yet.</p>)}
          </div>
        </div>
        <div className="card card--accent">
          <b>Top performers</b>
          {top.length ? top.map((t, k) => (
            <div className="row" key={t.name + k}><span>{k + 1}. {t.name}</span><b>{t.pct}%</b></div>
          )) : (term ? <p className="sub">No matching performers found.</p> : <p className="sub">No data yet.</p>)}
        </div>
      </div>
    </Shell>
  );
}
