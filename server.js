require('dotenv').config();
const express = require('express'), cors = require('cors'), bcrypt = require('bcryptjs'), jwt = require('jsonwebtoken');
const path = require('path'), pool = require('./db/pool'), ai = require('./ai/provider'), storage = require('./storage');
const app = express();
app.use(cors()); app.use(express.json({ limit: '5mb' })); app.use(express.static(path.join(__dirname, 'public')));
const q = (t, p) => pool.query(t, p).then(r => r.rows);
const h = fn => (req, res) => fn(req, res).catch(e => { console.error(e); res.status(500).json({ error: 'Something went wrong. Please try again.' }); });
const auth = (req, res, next) => {
  try { req.user = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), process.env.JWT_SECRET); next(); }
  catch { res.status(401).json({ error: 'Please sign in again.' }); }
};
const teacherOnly = (req, res, next) => req.user.role === 'student' ? res.status(403).json({ error: 'Teachers only.' }) : next();

app.get('/api/health', h(async (_, res) => { await pool.query('SELECT 1'); res.json({ ok: true }); }));

const LOGIN_MODE=process.env.LOGIN_MODE==='school_email'?'school_email':'school_only';
const LOGIN_MAX=5,LOGIN_WINDOW=15*60*1000,loginFails=new Map();
const loginKey=(req,id)=>(req.ip||req.socket.remoteAddress||'?')+'|'+String(id||'');
function loginAllowed(key){const now=Date.now(),r=loginFails.get(key);if(!r||r.until<now){loginFails.set(key,{count:0,until:now+LOGIN_WINDOW});return true}return r.count<LOGIN_MAX}
function loginFail(key){const r=loginFails.get(key)||{count:0,until:Date.now()+LOGIN_WINDOW};r.count++;loginFails.set(key,r)}
function loginClear(key){loginFails.delete(key)}
setInterval(()=>{const now=Date.now();for(const [k,v] of loginFails)if(v.until<now)loginFails.delete(k)},5*60*1000).unref();

app.post('/api/auth/login', h(async (req, res) => {
  const { schoolId, email, password } = req.body;
  const key=loginKey(req,schoolId||email);
  if(!loginAllowed(key))return res.status(429).json({error:'Too many attempts. Please try again later.'});
  let u;
  if(LOGIN_MODE==='school_only'){
    if(!schoolId||!password){loginFail(key);return res.status(401).json({error:'School ID or password is incorrect.'})}
    const [s]=await q(`SELECT id,password_hash FROM schools WHERE code=$1`,[schoolId]);
    if(!s||!s.password_hash||!(await bcrypt.compare(password,s.password_hash))){loginFail(key);return res.status(401).json({error:'School ID or password is incorrect.'})}
    [u]=await q(`SELECT id,name,role,school_id FROM users WHERE school_id=$1 AND role IN ('teacher','admin') ORDER BY (role='admin') DESC, id LIMIT 1`,[s.id]);
  }else{
    if(!schoolId||!email||!password){loginFail(key);return res.status(401).json({error:'School ID, email or password is incorrect.'})}
    [u]=await q(`SELECT u.*, s.code FROM users u JOIN schools s ON s.id=u.school_id WHERE u.email=$1 AND s.code=$2`, [email, schoolId]);
    if(!u||!(await bcrypt.compare(password, u.password_hash))){loginFail(key);return res.status(401).json({error:'School ID, email or password is incorrect.'})}
  }
  if(!u){loginFail(key);return res.status(401).json({error:'School ID or password is incorrect.'})}
  loginClear(key);
  const user = { id: u.id, name: u.name, role: u.role, schoolId: u.school_id };
  res.json({ token: jwt.sign(user, process.env.JWT_SECRET, { expiresIn: '12h' }), user });
}));

app.get('/api/meta', auth, h(async (req, res) => {
  const [s, subs] = await Promise.all([q(`SELECT languages FROM schools WHERE id=$1`, [req.user.schoolId]), q(`SELECT name FROM subjects WHERE school_id=$1`, [req.user.schoolId])]);
  res.json({ languages: s.languages, presenters: [{ id: 'female', name: 'Female Presenter' }, { id: 'male', name: 'Male Presenter' }], subjects: subs.map(r => r.name) });
}));

app.get('/api/dashboard', auth, h(async (req, res) => {
  const t = req.user.id, s = req.user.schoolId;
  const [c] = await q(`SELECT count(*) total, count(*) FILTER (WHERE status='ended') done, count(*) FILTER (WHERE status='scheduled' AND scheduled_for>now()) upcoming FROM classrooms WHERE teacher_id=$1`, [t]);
  const [st] = await q(`SELECT count(*) n FROM users WHERE school_id=$1 AND role='student'`, [s]);
  const [avg] = await q(`SELECT COALESCE(round(100*sum(score)::numeric/NULLIF(sum(total),0)),0) v FROM attempts a JOIN users u ON u.id=a.user_id WHERE u.school_id=$1`, [s]);
  const week = await q(`SELECT to_char(d,'Dy') AS "day", COALESCE(round(100*sum(a.score)::numeric/NULLIF(sum(a.total),0)),0) v FROM generate_series(current_date-6,current_date,'1 day') d
    LEFT JOIN attempts a ON a.created_at::date=d::date GROUP BY d ORDER BY d`);
  const today = await q(`SELECT id, class_no, subject, status, scheduled_for FROM classrooms WHERE teacher_id=$1 AND (status='live' OR scheduled_for::date=current_date) ORDER BY scheduled_for NULLS FIRST LIMIT 6`, [t]);
  res.json({ totalClasses: +c.total, completed: +c.done, upcoming: +c.upcoming, students: +st.n, avgScore: +avg.v, week, today });
}));

app.get('/api/modules', auth, h(async (req, res) =>
  res.json(await q(`SELECT id,title FROM modules WHERE class_no=$1 AND subject=$2 ORDER BY title`, [req.query.class, req.query.subject]))));

const clean = v => String(v ?? '').trim().replace(/\s+/g, ' ');
const classNoFromName = n => { const m = clean(n).match(/(\d+)/); return m ? +m[1] : null };
const owned = (table, id, school) => q(`SELECT * FROM ${table} WHERE id=$1 AND school_id=$2`, [id, school]).then(r => r[0]);
const logHistory = (user, action, entityType, entityName, className, details) =>
  q(`INSERT INTO master_history(school_id,user_id,action,entity_type,entity_name,class_name,details) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [user.schoolId, user.id, action, entityType, entityName, className || null, JSON.stringify(details || {})]);

app.get('/api/classes', auth, teacherOnly, h(async (req, res) => {
  const rows = await q(`SELECT c.id, c.name, c.last_used_at, c.use_count, count(cs.id)::int subject_count FROM classes c
    LEFT JOIN class_subjects cs ON cs.class_id=c.id WHERE c.school_id=$1 GROUP BY c.id ORDER BY c.id`, [req.user.schoolId]);
  res.json(rows.map(r => ({ ...r, no: classNoFromName(r.name) })));
}));

app.get('/api/subjects', auth, teacherOnly, h(async (req, res) => {
  if (req.query.classId || req.query.class) {
    let name;
    if (req.query.classId) {
      const c = await owned('classes', req.query.classId, req.user.schoolId);
      if (!c) return res.json([]);
      name = c.name;
    } else name = 'Class ' + Number(req.query.class);
    const rows = await q(`SELECT s.name FROM class_subjects cs JOIN subjects s ON s.id=cs.subject_id
      JOIN classes c ON c.id=cs.class_id WHERE c.school_id=$1 AND c.name=$2 ORDER BY s.name`, [req.user.schoolId, name]);
    return res.json(rows.map(r => r.name));
  }
  res.json(await q(`SELECT s.id, s.name, s.last_used_at, s.use_count, count(cs.id)::int class_count FROM subjects s
    LEFT JOIN class_subjects cs ON cs.subject_id=s.id WHERE s.school_id=$1 GROUP BY s.id ORDER BY s.id`, [req.user.schoolId]));
}));

app.get('/api/modules/:id/lessons', auth, h(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Choose a chapter.' });
  res.json(await q(`SELECT id, position, title FROM lessons WHERE module_id=$1 ORDER BY position, id`, [id]));
}));

app.get('/api/classrooms', auth, h(async (req, res) =>
  res.json(await q(`SELECT c.*, m.title module FROM classrooms c LEFT JOIN modules m ON m.id=c.module_id WHERE c.school_id=$1 ORDER BY c.created_at DESC, c.id DESC`, [req.user.schoolId]))));

app.post('/api/classrooms', auth, teacherOnly, h(async (req, res) => {
  const { classNo, subject, moduleId, language, presenter, scheduledFor, startNow, topicIds } = req.body;
  if (!classNo || !subject || !moduleId || !language) return res.status(400).json({ error: 'Choose class, subject, chapter and language.' });
  if (!Array.isArray(topicIds) || !topicIds.length) return res.status(400).json({ error: 'Choose at least one topic.' });
  const nums = topicIds.map(Number);
  if (!nums.every(n => Number.isInteger(n) && n > 0)) return res.status(400).json({ error: 'Choose valid topics from the chosen chapter.' });
  const ids = [...new Set(nums)];
  const [mod] = await q(`SELECT id FROM modules WHERE id=$1 AND class_no=$2 AND subject=$3`, [moduleId, classNo, subject]);
  if (!mod) return res.status(400).json({ error: 'Choose a valid chapter for this class and subject.' });
  const chosen = await q(`SELECT id FROM lessons WHERE module_id=$1 AND id = ANY($2::int[]) ORDER BY position, id`, [moduleId, ids]);
  if (chosen.length !== ids.length) return res.status(400).json({ error: 'Some selected topics do not belong to the chosen chapter.' });
  const orderedIds = chosen.map(r => r.id);
  const status = startNow ? 'live' : scheduledFor ? 'scheduled' : 'draft';
  const [c] = await q(`INSERT INTO classrooms(school_id,teacher_id,class_no,subject,module_id,topic_ids,language,presenter,status,scheduled_for) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [req.user.schoolId, req.user.id, classNo, subject, moduleId, orderedIds, language, presenter || 'female', status, scheduledFor || null]);
  if (startNow) await q(`INSERT INTO sessions(classroom_id) VALUES($1)`, [c.id]);
  res.json(c);
}));

async function loadLive(id) {
  const [c] = await q(`SELECT c.*, m.title module FROM classrooms c JOIN modules m ON m.id=c.module_id WHERE c.id=$1`, [id]);
  if (!c) return null;
  let [s] = await q(`SELECT * FROM sessions WHERE classroom_id=$1 AND ended_at IS NULL ORDER BY id DESC LIMIT 1`, [id]);
  const all = await q(`SELECT id,position,title,content FROM lessons WHERE module_id=$1 ORDER BY position, id`, [c.module_id]);
  const lessons = Array.isArray(c.topic_ids) && c.topic_ids.length ? all.filter(l => c.topic_ids.includes(l.id)) : all;
  const [n] = await q(`SELECT count(DISTINCT user_id) n FROM interactions WHERE session_id=$1`, [s?.id || 0]);
  return { classroom: c, session: s, lessons, participants: +n.n };
}
app.get('/api/classrooms/:id', auth, h(async (req, res) => { const d = await loadLive(req.params.id); d ? res.json(d) : res.status(404).json({ error: 'Class not found.' }); }));

app.post('/api/classrooms/:id/start', auth, teacherOnly, h(async (req, res) => {
  await q(`UPDATE classrooms SET status='live' WHERE id=$1`, [req.params.id]);
  const [s] = await q(`SELECT 1 FROM sessions WHERE classroom_id=$1 AND ended_at IS NULL`, [req.params.id]);
  if (!s) await q(`INSERT INTO sessions(classroom_id) VALUES($1)`, [req.params.id]);
  res.json(await loadLive(req.params.id));
}));

app.post('/api/classrooms/:id/end', auth, teacherOnly, h(async (req, res) => {
  await q(`UPDATE sessions SET ended_at=now() WHERE classroom_id=$1 AND ended_at IS NULL`, [req.params.id]);
  await q(`UPDATE classrooms SET status='ended' WHERE id=$1`, [req.params.id]);
  res.json({ ok: true });
}));

app.delete('/api/classrooms/:id', auth, teacherOnly, h(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid class.' });
  const [c] = await q(`SELECT id FROM classrooms WHERE id=$1 AND school_id=$2 AND ($3='admin' OR teacher_id=$4)`, [id, req.user.schoolId, req.user.role, req.user.id]);
  if (!c) return res.status(404).json({ error: 'Class not found.' });
  await q(`UPDATE attempts SET classroom_id=NULL WHERE classroom_id=$1`, [id]);
  await q(`DELETE FROM classrooms WHERE id=$1`, [id]);
  res.json({ ok: true });
}));

// Pause / resume / next / previous / repeat / change language / change presenter
app.post('/api/classrooms/:id/control', auth, teacherOnly, h(async (req, res) => {
  const { action, value } = req.body, d = await loadLive(req.params.id);
  if (!d?.session) return res.status(409).json({ error: 'Start the class first.' });
  const max = Math.max(1, d.lessons.length); let cur = Math.min(max, Math.max(1, d.session.current_lesson));
  if (action === 'next') cur = Math.min(max, cur + 1);
  if (action === 'previous') cur = Math.max(1, cur - 1);
  if (action === 'goto') cur = Math.min(max, Math.max(1, +value));
  if (action === 'pause' || action === 'resume') await q(`UPDATE sessions SET paused=$2 WHERE id=$1`, [d.session.id, action === 'pause']);
  if (action === 'language') await q(`UPDATE classrooms SET language=$2 WHERE id=$1`, [req.params.id, value]);
  if (action === 'presenter') await q(`UPDATE classrooms SET presenter=$2 WHERE id=$1`, [req.params.id, value]);
  await q(`UPDATE sessions SET current_lesson=$2 WHERE id=$1`, [d.session.id, cur]);
  const fresh = await loadLive(req.params.id), lesson = fresh.lessons[cur - 1];
  const narration = ['next', 'previous', 'goto', 'repeat', 'resume', 'language', 'presenter'].includes(action)
    ? await ai.narrate({ lesson, language: fresh.classroom.language, presenter: fresh.classroom.presenter }) : null;
  res.json({ ...fresh, narration });
}));

// Student/teacher asks a question (text, or text transcribed from voice) -> AI answers
app.post('/api/classrooms/:id/ask', auth, h(async (req, res) => {
  const { question } = req.body, d = await loadLive(req.params.id);
  if (!d?.session || !question) return res.status(400).json({ error: 'Ask a question during a live class.' });
  const out = await ai.answer({ question, lesson: d.lessons[d.session.current_lesson - 1], language: d.classroom.language });
  await q(`INSERT INTO interactions(session_id,user_id,kind,question,answer,language) VALUES($1,$2,'ask',$3,$4,$5)`, [d.session.id, req.user.id, question, out.text, d.classroom.language]);
  res.json(out);
}));

app.post('/api/ai/transcribe', auth, h(async (req, res) => res.json(await ai.transcribe(req.body))));

app.get('/api/modules/:id/quiz', auth, h(async (req, res) =>
  res.json(await q(`SELECT id,prompt,options FROM questions WHERE module_id=$1 ORDER BY id`, [req.params.id]))));

app.post('/api/modules/:id/quiz', auth, h(async (req, res) => {
  const qs = await q(`SELECT id,answer FROM questions WHERE module_id=$1`, [req.params.id]);
  const answers = req.body.answers || {};
  const score = qs.filter(x => answers[x.id] === x.answer).length;
  await q(`INSERT INTO attempts(user_id,module_id,classroom_id,score,total) VALUES($1,$2,$3,$4,$5)`, [req.user.id, req.params.id, req.body.classroomId || null, score, qs.length]);
  res.json({ score, total: qs.length, correct: Object.fromEntries(qs.map(x => [x.id, x.answer])) });
}));

app.get('/api/reports', auth, teacherOnly, h(async (req, res) => {
  const f = [req.user.schoolId, req.query.class || null, req.query.subject || null];
  const [sum] = await q(`SELECT COALESCE(round(100*sum(a.score)::numeric/NULLIF(sum(a.total),0)),0) avg, count(DISTINCT a.user_id) attempted,
      (SELECT count(*) FROM users WHERE school_id=$1 AND role='student') students FROM attempts a JOIN users u ON u.id=a.user_id JOIN modules m ON m.id=a.module_id
      WHERE u.school_id=$1 AND ($2::int IS NULL OR m.class_no=$2) AND ($3::text IS NULL OR m.subject=$3)`, f);
  const top = await q(`SELECT u.name, round(100*sum(a.score)::numeric/NULLIF(sum(a.total),0)) pct FROM attempts a JOIN users u ON u.id=a.user_id
      WHERE u.school_id=$1 GROUP BY u.name ORDER BY pct DESC LIMIT 5`, [req.user.schoolId]);
  const byModule = await q(`SELECT m.title, round(100*sum(a.score)::numeric/NULLIF(sum(a.total),0)) pct FROM attempts a JOIN modules m ON m.id=a.module_id GROUP BY m.title ORDER BY m.title`);
  res.json({ ...sum, top, byModule });
}));

app.get('/api/settings', auth, h(async (req, res) => res.json((await q(`SELECT code,name,languages,voice_enabled,subtitles FROM schools WHERE id=$1`, [req.user.schoolId]))[0])));
app.put('/api/settings', auth, teacherOnly, h(async (req, res) => {
  const { languages, voice_enabled, subtitles } = req.body;
  res.json((await q(`UPDATE schools SET languages=$2,voice_enabled=$3,subtitles=$4 WHERE id=$1 RETURNING code,name,languages,voice_enabled,subtitles`, [req.user.schoolId, languages, voice_enabled, subtitles]))[0]);
}));

/* ---------- Master management API (teacher/admin only) ---------- */
app.post('/api/classes', auth, teacherOnly, h(async (req, res) => {
  const name = clean(req.body.name);
  if (!name || name.length > 40) return res.status(400).json({ error: 'Enter a class name (max 40 characters).' });
  if (await q(`SELECT 1 FROM classes WHERE school_id=$1 AND lower(name)=lower($2)`, [req.user.schoolId, name]).then(r => r.length))
    return res.status(409).json({ error: 'That class already exists.' });
  const [row] = await q(`INSERT INTO classes(school_id,name) VALUES($1,$2) RETURNING *`, [req.user.schoolId, name]);
  await logHistory(req.user,'added','class',name,name,{});
  res.status(201).json({ ...row, no: classNoFromName(row.name), subject_count: 0 });
}));
app.put('/api/classes/:id', auth, teacherOnly, h(async (req, res) => {
  const id = Number(req.params.id), name = clean(req.body.name);
  if (!Number.isInteger(id) || !name || name.length > 40) return res.status(400).json({ error: 'Enter a valid class name (max 40 characters).' });
  const old = await owned('classes', id, req.user.schoolId);
  if (!old) return res.status(404).json({ error: 'Class not found.' });
  if (await q(`SELECT 1 FROM classes WHERE school_id=$1 AND lower(name)=lower($2) AND id<>$3`, [req.user.schoolId, name, id]).then(r => r.length))
    return res.status(409).json({ error: 'That class already exists.' });
  const [row] = await q(`UPDATE classes SET name=$2 WHERE id=$1 RETURNING *`, [id, name]);
  await logHistory(req.user,'renamed','class',name,name,{from:old.name});
  res.json({ ...row, no: classNoFromName(row.name) });
}));
/* Deleting a class removes the class, all of its subjects (everywhere in the school),
   their books and any chapters not in use by a classroom. Deleting a subject removes
   that subject from every class in the school. Previously this returned 409 with
   "Remove them first" instructions instead of actually deleting. */
async function deleteMasterEntities({ schoolId, user, classIds = [], subjectIds = [], csIds = [] }) {
  const ids = v => [...new Set((Array.isArray(v) ? v : []).map(Number).filter(Number.isInteger))];
  classIds = ids(classIds); subjectIds = ids(subjectIds); csIds = ids(csIds);
  const client = await pool.connect();
  let classes = [], subjects = [], csRows = [], bookIds = [], moduleIds = [], keptModules = 0;
  const fileKeys = [];
  try {
    await client.query('BEGIN');

    classes = classIds.length
      ? (await client.query(`SELECT * FROM classes WHERE school_id=$1 AND id=ANY($2::int[])`, [schoolId, classIds])).rows
      : [];
    classIds = classes.map(c => c.id);

    const firstPass = (await client.query(`SELECT cs.id, cs.class_id, cs.subject_id FROM class_subjects cs
      JOIN classes c ON c.id=cs.class_id WHERE c.school_id=$1
      AND (cs.class_id=ANY($2::int[]) OR cs.subject_id=ANY($3::int[]) OR cs.id=ANY($4::int[]))`,
      [schoolId, classIds, subjectIds, csIds])).rows;
    const allSubjectIds = ids([...subjectIds, ...firstPass.map(r => r.subject_id)]);

    csRows = (await client.query(`SELECT cs.id, cs.class_id, cs.subject_id, c.name class_name, s.name subject_name
      FROM class_subjects cs JOIN classes c ON c.id=cs.class_id JOIN subjects s ON s.id=cs.subject_id
      WHERE c.school_id=$1 AND (cs.class_id=ANY($2::int[]) OR cs.subject_id=ANY($3::int[]) OR cs.id=ANY($4::int[]))`,
      [schoolId, classIds, allSubjectIds, csIds])).rows;
    subjects = allSubjectIds.length
      ? (await client.query(`SELECT * FROM subjects WHERE school_id=$1 AND id=ANY($2::int[])`, [schoolId, allSubjectIds])).rows
      : [];

    // Books use a RESTRICT FK on class_subjects, so remove them (and their files) first.
    bookIds = csRows.length
      ? (await client.query(`SELECT id,file_key FROM books WHERE school_id=$1 AND class_subject_id=ANY($2::int[])`,
          [schoolId, csRows.map(r => r.id)])).rows
      : [];
    fileKeys.push(...bookIds.map(b => b.file_key));
    if (bookIds.length) await client.query(`DELETE FROM books WHERE id=ANY($1::int[])`, [bookIds.map(b => b.id)]);

    // Chapters (modules) matching the removed class/subject pairs. Keep ones used by a classroom/history.
    const pairs = new Set();
    for (const r of csRows) pairs.add(`${classNoFromName(r.class_name) || ''}|${r.subject_name}`);
    for (const c of classes) {
      const no = classNoFromName(c.name);
      if (no) for (const m of (await client.query(`SELECT DISTINCT subject FROM modules WHERE class_no=$1`, [no])).rows) pairs.add(`${no}|${m.subject}`);
    }
    for (const s of subjects) for (const m of (await client.query(`SELECT DISTINCT class_no FROM modules WHERE subject=$1`, [s.name])).rows) pairs.add(`${m.class_no}|${s.name}`);
    for (const pair of pairs) {
      const [no, subject] = pair.split('|');
      if (!no || !subject) continue;
      for (const m of (await client.query(`SELECT id FROM modules WHERE class_no=$1 AND subject=$2`, [+no, subject])).rows) {
        const used = (await client.query(`SELECT 1 FROM classrooms WHERE module_id=$1 UNION ALL SELECT 1 FROM attempts WHERE module_id=$1 LIMIT 1`, [m.id])).rowCount;
        if (used) keptModules++; else moduleIds.push(m.id);
      }
    }
    if (moduleIds.length) await client.query(`DELETE FROM modules WHERE id=ANY($1::int[])`, [moduleIds]);

    if (classIds.length) await client.query(`DELETE FROM classes WHERE school_id=$1 AND id=ANY($2::int[])`, [schoolId, classIds]);
    if (allSubjectIds.length) await client.query(`DELETE FROM subjects WHERE school_id=$1 AND id=ANY($2::int[])`, [schoolId, allSubjectIds]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  fileKeys.forEach(storage.remove);
  for (const c of classes) await logHistory(user, 'removed', 'class', c.name, c.name, { subjects: csRows.filter(r => r.class_id === c.id).map(r => r.subject_name) });
  for (const s of subjects) await logHistory(user, 'removed', 'subject', s.name, null, {});
  return { ok: true, classes: classes.length, subjects: subjects.length, books: bookIds.length, chapters: moduleIds.length, keptChapters: keptModules };
}

app.delete('/api/classes/:id', auth, teacherOnly, h(async (req, res) => {
  const id = Number(req.params.id), c = Number.isInteger(id) ? await owned('classes', id, req.user.schoolId) : null;
  if (!c) return res.status(404).json({ error: 'Class not found.' });
  res.json(await deleteMasterEntities({ schoolId: req.user.schoolId, user: req.user, classIds: [id] }));
}));

app.post('/api/subjects', auth, teacherOnly, h(async (req, res) => {
  const name = clean(req.body.name);
  if (!name || name.length > 40) return res.status(400).json({ error: 'Enter a subject name (max 40 characters).' });
  if (await q(`SELECT 1 FROM subjects WHERE school_id=$1 AND lower(name)=lower($2)`, [req.user.schoolId, name]).then(r => r.length))
    return res.status(409).json({ error: 'That subject already exists.' });
  const [row] = await q(`INSERT INTO subjects(school_id,name) VALUES($1,$2) RETURNING *`, [req.user.schoolId, name]);
  await logHistory(req.user,'added','subject',name,null,{});
  res.status(201).json(row);
}));
app.put('/api/subjects/:id', auth, teacherOnly, h(async (req, res) => {
  const id = Number(req.params.id), name = clean(req.body.name);
  if (!Number.isInteger(id) || !name || name.length > 40) return res.status(400).json({ error: 'Enter a valid subject name (max 40 characters).' });
  const old = await owned('subjects', id, req.user.schoolId);
  if (!old) return res.status(404).json({ error: 'Subject not found.' });
  if (await q(`SELECT 1 FROM subjects WHERE school_id=$1 AND lower(name)=lower($2) AND id<>$3`, [req.user.schoolId, name, id]).then(r => r.length))
    return res.status(409).json({ error: 'That subject already exists.' });
  const [row] = await q(`UPDATE subjects SET name=$2 WHERE id=$1 RETURNING *`, [id, name]);
  await logHistory(req.user,'renamed','subject',name,null,{from:old.name});
  res.json(row);
}));
app.delete('/api/subjects/:id', auth, teacherOnly, h(async (req, res) => {
  const id = Number(req.params.id), s = Number.isInteger(id) ? await owned('subjects', id, req.user.schoolId) : null;
  if (!s) return res.status(404).json({ error: 'Subject not found.' });
  const [bk]=await q(`SELECT count(*)::int n FROM books b JOIN class_subjects cs ON cs.id=b.class_subject_id WHERE cs.subject_id=$1 AND b.school_id=$2`, [id, req.user.schoolId]);
  if (bk.n) return res.status(409).json({ error: 'Delete or move its books first.' });
  res.json(await deleteMasterEntities({ schoolId: req.user.schoolId, user: req.user, subjectIds: [id] }));
}));

app.get('/api/class-subjects', auth, teacherOnly, h(async (req, res) => {
  res.json(await groupedMaster(req.user.schoolId));
}));
app.post('/api/class-subjects', auth, teacherOnly, h(async (req, res) => {
  const classId = Number(req.body.classId);
  if (!Number.isInteger(classId) || !await owned('classes', classId, req.user.schoolId))
    return res.status(404).json({ error: 'Class not found.' });
  const ids = [...new Set((Array.isArray(req.body.subjectIds) ? req.body.subjectIds : []).map(Number))];
  if (!ids.length || !ids.every(n => Number.isInteger(n) && n > 0)) return res.status(400).json({ error: 'Choose at least one subject.' });
  const found = await q(`SELECT id FROM subjects WHERE school_id=$1 AND id = ANY($2::int[])`, [req.user.schoolId, ids]);
  if (found.length !== ids.length) return res.status(400).json({ error: 'Some subjects do not belong to this school.' });
  for (const sid of ids) await q(`INSERT INTO class_subjects(class_id,subject_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, [classId, sid]);
  await q(`UPDATE subjects SET last_used_at=now(), use_count=use_count+1 WHERE id = ANY($1::int[])`, [ids]);
  await q(`UPDATE classes SET last_used_at=now(), use_count=use_count+1 WHERE id=$1`, [classId]);
  const c = await owned('classes', classId, req.user.schoolId);
  const names = (await q(`SELECT name FROM subjects WHERE id = ANY($1::int[])`, [ids])).map(r => r.name);
  await logHistory(req.user,'added','subject',names.join(', '),c.name,{subjects:names});
  res.json({ ok: true, added: ids.length });
}));
app.delete('/api/class-subjects/:id', auth, teacherOnly, h(async (req, res) => {
  const id = Number(req.params.id);
  const [row] = await q(`SELECT cs.id, c.name class_name, s.name subject_name FROM class_subjects cs
    JOIN classes c ON c.id=cs.class_id JOIN subjects s ON s.id=cs.subject_id
    WHERE cs.id=$1 AND c.school_id=$2`, [id, req.user.schoolId]);
  if (!row) return res.status(404).json({ error: 'Subject assignment not found.' });
  const [bk] = await q(`SELECT count(*)::int n FROM books WHERE class_subject_id=$1`, [id]);
  const [ls] = await q(`SELECT count(*)::int n FROM modules WHERE class_no=$1 AND subject=$2`, [classNoFromName(row.class_name) || -1, row.subject_name]);
  if (bk.n || ls.n) return res.status(409).json({ error: 'Delete or move its books first.' });
  await logHistory(req.user,'removed','subject',row.subject_name,row.class_name,{});
  await q(`DELETE FROM class_subjects WHERE id=$1`, [id]);
  res.json({ ok: true });
}));

async function groupedMaster(schoolId){
 const classes=await q(`SELECT id,name,last_used_at,use_count FROM classes WHERE school_id=$1 ORDER BY id`,[schoolId]);
 // One query with a LEFT JOIN + aggregation: no N+1 lookups for book buttons.
 const rows=await q(`SELECT cs.id, cs.class_id, cs.subject_id, s.name,
   count(b.id)::int book_count,
   COALESCE(jsonb_agg(jsonb_build_object('id',b.id,'title',b.title,'file_name',b.file_name,
     'file_size',b.file_size,'created_at',b.created_at) ORDER BY b.created_at DESC, b.id DESC)
     FILTER (WHERE b.id IS NOT NULL), '[]'::jsonb) books
   FROM class_subjects cs
   JOIN subjects s ON s.id=cs.subject_id JOIN classes c ON c.id=cs.class_id
   LEFT JOIN books b ON b.class_subject_id=cs.id AND b.school_id=c.school_id
   WHERE c.school_id=$1 GROUP BY cs.id, s.name ORDER BY c.id, lower(s.name), cs.id`,[schoolId]);
 return classes.map(c=>({...c,no:classNoFromName(c.name),
   subjects:rows.filter(r=>r.class_id===c.id).map(r=>({id:r.id,subjectId:r.subject_id,name:r.name,
     book_count:r.book_count,books:r.books||[]}))}));
}
app.get('/api/subjects/suggestions', auth, teacherOnly, h(async (req, res) => {
  const cls=req.query.classId?await owned('classes',req.query.classId,req.user.schoolId):null;
  if(req.query.classId&&!cls)return res.status(404).json({error:'Class not found.'});
  const rows=await q(`SELECT s.id,s.name,s.use_count,s.last_used_at,
    (SELECT EXISTS(SELECT 1 FROM class_subjects cs WHERE cs.subject_id=s.id AND cs.class_id=$2)) AS already_in_class
    FROM subjects s WHERE s.school_id=$1 ORDER BY s.last_used_at DESC NULLS LAST, s.use_count DESC, lower(s.name)`,
    [req.user.schoolId, cls?.id||0]);
  res.json(rows.map(r=>({id:r.id,name:r.name,use_count:r.use_count,last_used_at:r.last_used_at,
    recent:!!r.last_used_at,alreadyInClass:!!r.already_in_class})));
}));
app.post('/api/class-subjects/bulk', auth, teacherOnly, h(async (req, res) => {
  const client=await pool.connect();
  try{
   await client.query('BEGIN');
   const fail=(message,status=400)=>Object.assign(new Error(message),{status});
   let classId=Number(req.body.classId),className=clean(req.body.className),cls;
   if(Number.isInteger(classId)&&classId>0){
    const r=await client.query(`SELECT * FROM classes WHERE id=$1 AND school_id=$2`,[classId,req.user.schoolId]);cls=r.rows[0];
   }else if(className){
    if(className.length>40)throw fail('Class name must be 40 characters or fewer.');
    const r=await client.query(`SELECT * FROM classes WHERE school_id=$1 AND lower(name)=lower($2)`,[req.user.schoolId,className]);
    cls=r.rows[0];
    if(!cls){const n=await client.query(`INSERT INTO classes(school_id,name) VALUES($1,$2) RETURNING *`,[req.user.schoolId,className]);if(!n.rowCount)throw fail('Could not create the class.');cls=n.rows[0]}
   }else throw fail('Choose a class.');
   if(!cls)throw fail('Class not found.',404);
   const ids=[...new Set((Array.isArray(req.body.subjectIds)?req.body.subjectIds:[]).map(Number))];
   const newNames=[...new Set((Array.isArray(req.body.newSubjectNames)?req.body.newSubjectNames:[]).map(clean))];
   if(ids.some(n=>!Number.isInteger(n)||n<=0))throw fail('Choose valid subjects.');
   if(newNames.some(n=>!n||n.length>40))throw fail('Subject names must be between 1 and 40 characters.');
   // A class can be added on its own; subjects are optional.
   if(ids.length){const r=await client.query(`SELECT id FROM subjects WHERE school_id=$1 AND id=ANY($2::int[])`,[req.user.schoolId,ids]);if(r.rowCount!==ids.length)throw fail('Some subjects do not belong to this school.')}
   const allIds=[...ids],names=[];
   for(const id of ids){const r=await client.query(`SELECT name FROM subjects WHERE id=$1`,[id]);names.push(r.rows[0].name)}
   for(const nm of newNames){
    const r=await client.query(`SELECT id,name FROM subjects WHERE school_id=$1 AND lower(name)=lower($2)`,[req.user.schoolId,nm]);
    if(r.rows[0]){if(!allIds.includes(r.rows[0].id)){allIds.push(r.rows[0].id);names.push(r.rows[0].name)}continue}
    const n=await client.query(`INSERT INTO subjects(school_id,name) VALUES($1,$2) RETURNING id,name`,[req.user.schoolId,nm]);
    if(!n.rowCount)throw fail('Could not create the subject '+nm+'.');allIds.push(n.rows[0].id);names.push(n.rows[0].name);
   }
   const dup=await client.query(`SELECT s.name FROM class_subjects cs JOIN subjects s ON s.id=cs.subject_id WHERE cs.class_id=$1 AND s.id=ANY($2::int[])`,[cls.id,allIds]);
   if(dup.rowCount)throw fail(`${dup.rows[0].name} is already in ${cls.name}.`,409);
   for(const id of allIds){const a=await client.query(`INSERT INTO class_subjects(class_id,subject_id) VALUES($1,$2) ON CONFLICT DO NOTHING`,[cls.id,id]);if(!a.rowCount)throw fail('Could not assign the subject to '+cls.name+'.')}
   await client.query(`UPDATE subjects SET last_used_at=now(), use_count=use_count+1 WHERE id=ANY($1::int[])`,[allIds]);
   await client.query(`UPDATE classes SET last_used_at=now(), use_count=use_count+1 WHERE id=$1`,[cls.id]);
   if(names.length)await client.query(`INSERT INTO master_history(school_id,user_id,action,entity_type,entity_name,class_name,details) VALUES($1,$2,'added','subject',$3,$4,$5::jsonb)`,
     [req.user.schoolId,req.user.id,names.join(', '),cls.name,JSON.stringify({subjects:names,classId:cls.id})]);
   else await client.query(`INSERT INTO master_history(school_id,user_id,action,entity_type,entity_name,class_name,details) VALUES($1,$2,'added','class',$3,$3,$4::jsonb)`,
     [req.user.schoolId,req.user.id,cls.name,JSON.stringify({classId:cls.id})]);
   await client.query('COMMIT');
   res.json(await groupedMaster(req.user.schoolId));
  }catch(e){try{await client.query('ROLLBACK')}catch(_){};res.status(e.status||400).json({error:e.message||'Could not save subjects.'})}
  finally{client.release()}
 }));
app.get('/api/master-history', auth, teacherOnly, h(async (req, res) => {
  const values=[req.user.schoolId];let where='h.school_id=$1';
  if(req.query.className){values.push(req.query.className);where+=` AND lower(h.class_name)=lower($${values.length})`}
  res.json(await q(`SELECT h.id,h.action,h.entity_type,h.entity_name,h.class_name,h.details,h.created_at,u.name user_name
    FROM master_history h LEFT JOIN users u ON u.id=h.user_id WHERE ${where} ORDER BY h.created_at DESC,h.id DESC LIMIT 200`,values));
}));

app.get('/api/books', auth, teacherOnly, h(async (req, res) => {
  const values = [req.user.schoolId]; let where = 'b.school_id=$1';
  if (req.query.classId) { values.push(req.query.classId); where += ` AND c.id=$${values.length}`; }
  if (req.query.subjectId) { values.push(req.query.subjectId); where += ` AND s.id=$${values.length}`; }
  res.json(await q(`SELECT b.id,b.title,b.author,b.edition,b.year,b.file_name,b.file_size,b.page_count,b.created_at,
    c.id class_id,c.name class_name,s.id subject_id,s.name subject_name,cs.id class_subject_id
    FROM books b JOIN class_subjects cs ON cs.id=b.class_subject_id JOIN classes c ON c.id=cs.class_id
    JOIN subjects s ON s.id=cs.subject_id WHERE ${where} ORDER BY b.created_at DESC, b.id DESC`, values));
}));
app.post('/api/books', auth, teacherOnly, storage.upload.single('file'), h(async (req, res) => {
  const classId = Number(req.body.classId), subjectId = Number(req.body.subjectId), title = clean(req.body.title);
  if (!req.file) return res.status(400).json({ error: 'Choose a PDF file to upload.' });
  if (!storage.isPdf(req.file.filename)) { storage.remove(req.file.filename); return res.status(400).json({ error: 'That file is not a valid PDF.' }); }
  if (!title) { storage.remove(req.file.filename); return res.status(400).json({ error: 'Enter a book title.' }); }
  const [cs] = await q(`SELECT cs.id FROM class_subjects cs JOIN classes c ON c.id=cs.class_id
    WHERE cs.class_id=$1 AND cs.subject_id=$2 AND c.school_id=$3`, [classId, subjectId, req.user.schoolId]);
  if (!cs) { storage.remove(req.file.filename); return res.status(404).json({ error: 'Choose a class and subject from your school.' }); }
  const [book] = await q(`INSERT INTO books(school_id,class_subject_id,title,author,edition,year,file_key,file_name,file_size,page_count,uploaded_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [req.user.schoolId, cs.id, title, clean(req.body.author) || null,
      clean(req.body.edition) || null, clean(req.body.year) || null, storage.save(req.file), clean(req.file.originalname),
      req.file.size, req.body.pageCount ? Number(req.body.pageCount) : null, req.user.id]);
  Promise.resolve().then(() => ai.indexBook({ bookId: book.id, fileUrl: '/api/books/' + book.id + '/file', classId, subjectId })).catch(() => {});
  res.status(201).json(book);
}));
app.get('/api/books/:id/file', auth, teacherOnly, h(async (req, res) => {
  const [book] = await q(`SELECT * FROM books WHERE id=$1 AND school_id=$2`, [req.params.id, req.user.schoolId]);
  if (!book || !storage.exists(book.file_key)) return res.status(404).json({ error: 'Book file not found.' });
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', 'inline; filename="' + path.basename(book.file_name).replace(/"/g, '') + '"');
  storage.read(book.file_key).pipe(res);
}));
app.get('/api/books/:id', auth, teacherOnly, h(async (req, res) => {
  const [b] = await q(`SELECT b.*, u.name uploaded_by_name FROM books b LEFT JOIN users u ON u.id=b.uploaded_by
    WHERE b.id=$1 AND b.school_id=$2`, [req.params.id, req.user.schoolId]);
  if (!b) return res.status(404).json({ error: 'Book not found.' });
  res.json(b);
}));
app.put('/api/books/:id', auth, teacherOnly, storage.upload.single('file'), h(async (req, res) => {
  const id = Number(req.params.id);
  const [old] = await q(`SELECT * FROM books WHERE id=$1 AND school_id=$2`, [id, req.user.schoolId]);
  if (!old) { if (req.file) storage.remove(req.file.filename); return res.status(404).json({ error: 'Book not found.' }); }
  if (req.file && !storage.isPdf(req.file.filename)) { storage.remove(req.file.filename); return res.status(400).json({ error: 'That file is not a valid PDF.' }); }
  const [book] = await q(`UPDATE books SET title=$2,author=$3,edition=$4,year=$5,page_count=$6,
    file_key=COALESCE($7,file_key),file_name=COALESCE($8,file_name),file_size=COALESCE($9,file_size)
    WHERE id=$1 RETURNING *`, [id, clean(req.body.title) || old.title, clean(req.body.author) || null,
      clean(req.body.edition) || null, clean(req.body.year) || null, req.body.pageCount ? Number(req.body.pageCount) : old.page_count,
      req.file ? storage.save(req.file) : null, req.file ? clean(req.file.originalname) : null, req.file ? req.file.size : null]);
  if (req.file) storage.remove(old.file_key);
  res.json(book);
}));
app.delete('/api/books/:id', auth, teacherOnly, h(async (req, res) => {
  const [book] = await q(`SELECT * FROM books WHERE id=$1 AND school_id=$2`, [req.params.id, req.user.schoolId]);
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  await q(`DELETE FROM books WHERE id=$1`, [book.id]);
  storage.remove(book.file_key);
  res.json({ ok: true });
}));

app.use((err, req, res, next) => {
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'The PDF is larger than 25 MB.' });
  if (err.code === 'BAD_FILE_TYPE' || err.message === 'Only PDF files are allowed.') return res.status(400).json({ error: 'Only PDF files are allowed.' });
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(400).json({ error: err.message || 'Invalid request.' });
});

app.get('*', (_, res) => res.sendFile(path.join(__dirname, 'public/index.html')));
if (!process.env.JWT_SECRET || !process.env.DATABASE_URL) { console.error('Set DATABASE_URL and JWT_SECRET in .env'); process.exit(1); }
app.listen(process.env.PORT || 3000, () => console.log('Tribal AI Classroom on :' + (process.env.PORT || 3000)));
