import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Shell from '../components/Shell.jsx';
import { ArtEmpty, Icon, PageHead, presenterName } from '../art.jsx';
import { api } from '../api.js';
import { useToast } from '../ui.jsx';

function QuizList() {
  const toast = useToast();
  const [meta, setMeta] = useState(null);
  const [items, setItems] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        setMeta(await api('/meta'));
        const list = await api('/classrooms');
        const seen = new Map();
        list.forEach(c => { if (c.module_id && !seen.has(c.module_id)) seen.set(c.module_id, c); });
        const entries = [...seen.values()];
        const counts = await Promise.all(entries.map(c => api(`/modules/${c.module_id}/quiz`).then(q => q.length).catch(() => 0)));
        setItems(entries.map((c, i) => ({ ...c, qs: counts[i] || 0 })));
      } catch (x) { toast(x.message); setItems([]); }
    })();
  }, [toast]);

  const lastScore = mid => {
    try { return JSON.parse(localStorage.getItem('tribal.quiz.score.' + mid) || 'null'); } catch { return null; }
  };

  return (
    <Shell active="quiz">
      <PageHead title="Quizzes" sub="Practice the chapters you have taught." />
      <div className="quiz-history">
        {items === null ? <p className="sub">Loading quizzes…</p> : !items.length ? (
          <div className="quiz-empty"><ArtEmpty text="No quizzes yet. Create a classroom first, then come back to practise its chapter." /></div>
        ) : items.map(c => {
          const st = c.status || 'draft', last = lastScore(c.module_id);
          return (
            <article className="quiz-card-item" key={c.module_id}>
              <div className="quiz-card-head">
                <div className="quiz-card-meta">
                  <span className={'badge badge--' + st}>{st.charAt(0).toUpperCase() + st.slice(1)}</span>
                  <span className="badge badge--score">{last ? last.pct + '%' : 'Not tried'}</span>
                </div>
                <h3>{c.module || 'Chapter'}</h3>
                <p className="sub">Class {c.class_no} · {c.subject}</p>
              </div>
              <dl className="quiz-card-body">
                <div><dt>Questions</dt><dd>{c.qs}</dd></div>
                <div><dt>Language</dt><dd>{c.language}</dd></div>
                <div><dt>Presenter</dt><dd>{presenterName(meta, c.presenter)}</dd></div>
                <div><dt>Schedule</dt><dd>{c.scheduled_for ? new Date(c.scheduled_for).toLocaleDateString() : 'Not scheduled'}</dd></div>
              </dl>
              <div className="quiz-card-foot">
                <a className="btn" href={`#/quiz/${c.module_id}/${c.id}`}>Start quiz</a>
                <a className="btn ghost" href={'#/live/' + c.id}>Open class</a>
              </div>
            </article>
          );
        })}
      </div>
    </Shell>
  );
}

function QuizTake({ mid, cid }) {
  const navigate = useNavigate();
  const [questions, setQuestions] = useState(null);
  const [answers, setAnswers] = useState({});
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState(null);
  const [feedback, setFeedback] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [attempts, setAttempts] = useState([]);
  const [elapsed, setElapsed] = useState(0);
  const startedAt = useRef(Date.now());

  useEffect(() => {
    api(`/modules/${mid}/quiz`).then(setQuestions).catch(() => setQuestions([]));
  }, [mid]);

  useEffect(() => {
    if (!result) return;
    try {
      localStorage.setItem('tribal.quiz.' + mid, JSON.stringify(result.correct || {}));
      localStorage.setItem('tribal.quiz.score.' + mid, JSON.stringify({ score: result.score, total: result.total, pct: result.total ? Math.round(100 * result.score / result.total) : 0 }));
    } catch { /* ignore */ }
    api('/attempts/mine').then(list => setAttempts(list.filter(a => a.module_id === mid).slice(0, 5))).catch(() => {});
  }, [result, mid]);

  const choose = (q, k) => {
    setAnswers(a => ({ ...a, [q.id]: k }));
    let known = null;
    try { known = JSON.parse(localStorage.getItem('tribal.quiz.' + mid) || 'null'); } catch { /* ignore */ }
    const correct = known ? known[q.id] === k : null;
    setFeedback(correct === true ? 'quiz-correct' : correct === false ? 'quiz-wrong' : '');
    setTimeout(() => setFeedback(''), 1100);
  };

  const next = async () => {
    if (index < questions.length - 1) { setIndex(i => i + 1); return; }
    setSubmitting(true);
    setElapsed(Math.round((Date.now() - startedAt.current) / 1000));
    try {
      setResult(await api(`/modules/${mid}/quiz`, { method: 'POST', body: { answers, classroomId: cid ? +cid : null } }));
    } catch { /* ignore */ }
    setSubmitting(false);
  };

  const retry = () => {
    setResult(null); setAnswers({}); setIndex(0); setAttempts([]); setElapsed(0);
    startedAt.current = Date.now();
  };

  if (questions === null) return <Shell active="quiz"><p className="sub">Loading quiz…</p></Shell>;

  if (result) {
    return (
      <Shell active="quiz">
        <PageHead title={`You scored ${result.score}/${result.total}`}
          sub={result.score === result.total ? 'Perfect score.' : 'Review the topics you missed and try again.'} />
        <div className="card card--accent quiz-card">
          <p className="sub">Your result for this chapter{elapsed ? ` · finished in ${elapsed}s` : ''}.</p>
          <div className="ctrls">
            <button className="btn" onClick={retry}>Try again</button>
            <button className="btn ghost" onClick={() => navigate('/quiz')}>All quizzes</button>
          </div>
        </div>

        <div className="card" style={{ marginTop: 16 }}>
          <b>Answer review</b>
          {questions.map((q, i) => {
            const mine = answers[q.id];
            const correct = result.correct?.[q.id];
            const ok = mine === correct;
            return (
              <div className="mm-history-item" key={q.id}>
                <b>{i + 1}. {q.prompt}</b>
                <div className="sub">Your answer: {mine === undefined ? 'Not answered' : q.options[mine]} {ok ? '✓' : '✗'}</div>
                {!ok && correct !== undefined ? <div className="sub">Correct answer: {q.options[correct]}</div> : null}
              </div>
            );
          })}
        </div>

        <div className="card" style={{ marginTop: 16 }}>
          <b>My recent attempts</b>
          {attempts.length ? attempts.map(a => (
            <div className="row" key={a.id}>
              <span>{new Date(a.created_at).toLocaleString()}</span>
              <b>{a.score}/{a.total} · {a.pct}%</b>
            </div>
          )) : <p className="sub">No earlier attempts for this chapter.</p>}
        </div>
      </Shell>
    );
  }

  if (!questions.length) {
    return <Shell active="quiz"><PageHead title="No questions yet" sub="Add questions for this chapter in the database." /></Shell>;
  }

  const q = questions[index];
  return (
    <Shell active="quiz">
      <p className="sub" style={{ marginBottom: 4 }}>Question {index + 1} of {questions.length}</p>
      <div className={'card card--accent quiz-card ' + feedback}>
        <h2>{q.prompt}</h2>
        <div className="band band--divider" aria-hidden="true" />
        <div className="quiz-options">
          {q.options.map((o, k) => {
            const sel = answers[q.id] === k;
            return (
              <button type="button" key={k} className={'quiz-option' + (sel ? ' sel' : '')} aria-pressed={sel} onClick={() => choose(q, k)}>
                <span className="q-letter">{String.fromCharCode(65 + k)}</span>
                <span>{o}</span>
                <span className="q-check" aria-hidden="true"><Icon id="check" /></span>
              </button>
            );
          })}
        </div>
        <div className="ctrls">
          {index > 0 ? <button className="btn ghost" onClick={() => setIndex(i => i - 1)}>Previous</button> : null}
          <button className="btn" disabled={answers[q.id] === undefined || submitting} onClick={next}>
            {submitting ? 'Submitting…' : index === questions.length - 1 ? 'Submit' : 'Next question'}
          </button>
        </div>
      </div>
    </Shell>
  );
}

export default function Quiz() {
  const { mid, cid } = useParams();
  return mid ? <QuizTake mid={+mid} cid={cid} /> : <QuizList />;
}
