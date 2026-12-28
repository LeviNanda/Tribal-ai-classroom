import React, { useEffect, useState } from 'react';
import Shell from '../components/Shell.jsx';
import { ArtEmpty, Icon, SceneSmall } from '../art.jsx';
import { api, getUser } from '../api.js';
import { useToast } from '../ui.jsx';

const STATUS_ACCENT = { live: '#4f8a3c', scheduled: '#9a6417', ended: '#7a3b1a', draft: '#8a6f5c' };

export default function Home() {
  const toast = useToast();
  const user = getUser();
  const [data, setData] = useState(null);
  const [classes, setClasses] = useState([]);

  useEffect(() => {
    Promise.all([api('/dashboard'), api('/classrooms')])
      .then(([d, c]) => { setData(d); setClasses(c); })
      .catch(x => toast(x.message));
  }, [toast]);

  if (!data) return <Shell active="home"><p className="sub">Loading your day…</p></Shell>;

  const byId = Object.fromEntries(classes.map(x => [x.id, x]));
  const isStudent = data.role === 'student';
  const stats = isStudent
    ? [
        [data.totalClasses, 'My classes'],
        [data.completed, 'Chapters tried'],
        [data.upcoming, 'Upcoming'],
        [data.avgScore + '%', 'My average']
      ]
    : [
        [data.totalClasses, 'Total classes'],
        [data.completed, 'Completed lessons'],
        [data.upcoming, 'Upcoming sessions']
      ];

  return (
    <Shell active="home">
      <div className="hero">
        <div>
          <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 700, color: 'var(--bark)', letterSpacing: '.8px', textTransform: 'uppercase' }}>Tribal AI Classroom</p>
          <h2>Welcome to your learning space</h2>
          <p className="sub">{isStudent ? 'Pick up where you left off and keep learning at your own pace.' : "Plan lessons, manage classes, and make learning more interactive today."}</p>
          {isStudent
            ? <a className="btn btn--on-dark" href="#/quiz">Continue learning</a>
            : <a className="btn btn--on-dark" href="#/classes/new/1">Start new classroom</a>}
        </div>
        <SceneSmall lively={data.avgScore >= 60} />
      </div>
      <div className="band band--divider hero-divider" aria-hidden="true" />

      <div className="stats">
        {stats.map(([n, l]) => (
          <div className="card stat card--accent" key={l}><b>{n}</b><span>{l}</span></div>
        ))}
      </div>

      <div className="two">
        <div className="card">
          <b>Learning performance</b> <span className="sub">avg score {data.avgScore}%</span>
          <div className="bars">
            {data.week.map(w => (
              <div key={w.day}><i style={{ height: w.v * 1.2 }} />{w.day}</div>
            ))}
          </div>
        </div>
        <div className="card">
          <b>Today's classes</b>
          <div className="link-grid" style={{ marginTop: 10 }}>
            {data.today.length ? data.today.map(c => {
              const full = byId[c.id] || {};
              const st = c.status || 'draft';
              const accent = STATUS_ACCENT[st] || '#8a6f5c';
              return (
                <a className="card-link" href={'#/live/' + c.id} key={c.id} style={{ '--accent': accent }}
                  aria-label={`Open Class ${c.class_no} ${c.subject}`}>
                  <span className="card-link__icon">
                    <svg viewBox="0 0 80 64" aria-hidden="true"><use href="#w-hut" /></svg>
                  </span>
                  <span className="card-link__body">
                    <span className="card-link__title">Class {c.class_no} · {c.subject}</span>
                    <span className="card-link__meta">
                      <span>{full.module || 'Chapter'}</span>
                      <span className={'badge badge--' + st}>{st}</span>
                      <span className="chip">{full.language || 'Santali'}</span>
                      <span>{c.scheduled_for ? new Date(c.scheduled_for).toLocaleString() : 'Ready now'}</span>
                    </span>
                  </span>
                  <span className="card-link__arrow"><Icon id="chev" /></span>
                </a>
              );
            }) : <ArtEmpty text="Nothing scheduled. Start a classroom to begin." />}
          </div>
        </div>
      </div>

      {isStudent ? (
        <div className="card" style={{ marginTop: 16 }}>
          <b>My recent results</b>
          {data.recent?.length ? data.recent.map((r, i) => (
            <div className="row" key={i}>
              <span>{r.module}</span>
              <b>{r.pct}% ({r.score}/{r.total})</b>
            </div>
          )) : <p className="sub">No quiz attempts yet. Open Quizzes to practise a chapter.</p>}
        </div>
      ) : null}
    </Shell>
  );
}
