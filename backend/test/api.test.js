// Integration tests. Run with `npm test` from backend/.
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-tests-1234';
process.env.LOGIN_MODE = 'school_only';
process.env.AI_PROVIDER = 'stub';
process.env.LOG_LEVEL = 'error';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

let mongod, server, base, models;
let schoolA, schoolB, teacherA, teacherA2, studentA, teacherB;
let moduleA, lessonIds, questionId, classA, subjectA;
let tokenA, tokenA2, tokenStudent, tokenB;

const authed = (token, p, opts = {}) => fetch(base + p, {
  ...opts,
  headers: {
    ...(opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
    Authorization: 'Bearer ' + token,
    ...(opts.headers || {})
  }
});
const post = (token, p, body) => authed(token, p, { method: 'POST', body: JSON.stringify(body) });
const login = async (schoolId, password) => {
  const r = await fetch(base + '/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ schoolId, password })
  });
  return { status: r.status, body: await r.json() };
};

before(async () => {
  const dbPath = path.join(os.tmpdir(), 'tribal-test-' + Date.now());
  fs.mkdirSync(dbPath, { recursive: true });
  mongod = await MongoMemoryServer.create({ instance: { dbPath, storageEngine: 'wiredTiger' } });
  await mongoose.connect(mongod.getUri('tribal_test'));
  models = require('../models');
  const app = require('../app');
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = 'http://127.0.0.1:' + server.address().port + '/api';

  const hash = await bcrypt.hash('teacher123', 4);
  schoolA = await models.School.create({ code: 'GOV-TW-0142', name: 'School A', password_hash: hash, languages: ['Santali', 'English'] });
  schoolB = await models.School.create({ code: 'OTHER-0001', name: 'School B', password_hash: hash, languages: ['English'] });
  teacherA = await models.User.create({ school_id: schoolA.id, name: 'Teacher A', email: 'ta@a.edu', password_hash: hash, role: 'teacher' });
  teacherA2 = await models.User.create({ school_id: schoolA.id, name: 'Teacher A2', email: 'ta2@a.edu', password_hash: hash, role: 'teacher' });
  studentA = await models.User.create({ school_id: schoolA.id, name: 'Student A', email: 'sa@a.edu', password_hash: hash, role: 'student', class_no: 5 });
  teacherB = await models.User.create({ school_id: schoolB.id, name: 'Teacher B', email: 'tb@b.edu', password_hash: hash, role: 'teacher' });

  classA = await models.Class.create({ school_id: schoolA.id, name: 'Class 5' });
  subjectA = await models.Subject.create({ school_id: schoolA.id, name: 'Science', code: 'science' });
  await models.ClassSubject.create({ class_id: classA.id, subject_id: subjectA.id });
  moduleA = await models.Module.create({ class_no: 5, subject: 'Science', title: 'Water Cycle', chapter_no: 1 });
  const l1 = await models.Lesson.create({ module_id: moduleA.id, position: 1, title: 'Intro', content: 'Water moves.' });
  const l2 = await models.Lesson.create({ module_id: moduleA.id, position: 2, title: 'Evaporation', content: 'The sun heats water.' });
  lessonIds = [l1.id, l2.id];
  questionId = (await models.Question.create({ module_id: moduleA.id, prompt: 'Main source?', options: ['Rain', 'Sun'], answer: 0 })).id;

  tokenA = (await login('GOV-TW-0142', 'teacher123')).body.token;
  tokenB = jwt.sign({ id: teacherB.id, name: teacherB.name, role: 'teacher', schoolId: schoolB.id }, process.env.JWT_SECRET);
  tokenA2 = jwt.sign({ id: teacherA2.id, name: teacherA2.name, role: 'teacher', schoolId: schoolA.id }, process.env.JWT_SECRET);
  tokenStudent = jwt.sign({ id: studentA.id, name: studentA.name, role: 'student', schoolId: schoolA.id }, process.env.JWT_SECRET);
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
  await mongoose.disconnect();
  if (mongod) await mongod.stop({ doCleanup: true });
});

test('health endpoint reports the database connection', async () => {
  const r = await fetch(base + '/health');
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.ok, true);
});

test('login succeeds with valid credentials and fails with a wrong password', async () => {
  const ok = await login('GOV-TW-0142', 'teacher123');
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  assert.equal(ok.body.user.role, 'teacher');
  assert.equal(ok.body.user.schoolId, schoolA.id);

  const bad = await login('GOV-TW-0142', 'wrong-password');
  assert.equal(bad.status, 401);
  assert.equal(bad.body.error, 'School ID or password is incorrect.');
});

test('classrooms are isolated between schools', async () => {
  const foreign = await models.Classroom.create({
    school_id: schoolB.id, teacher_id: teacherB.id, class_no: 5, subject: 'Science',
    module_id: moduleA.id, language: 'English', status: 'live'
  });
  const r = await authed(tokenA, '/classrooms/' + foreign.id);
  assert.equal(r.status, 404);
  const r2 = await authed(tokenA, '/classrooms/' + foreign.id + '/start', { method: 'POST' });
  assert.equal(r2.status, 404);
});

test('a teacher cannot manage another teacher\'s classroom in the same school', async () => {
  const c = await models.Classroom.create({
    school_id: schoolA.id, teacher_id: teacherA.id, class_no: 5, subject: 'Science',
    module_id: moduleA.id, language: 'Santali', status: 'draft'
  });
  const view = await authed(tokenA2, '/classrooms/' + c.id);
  assert.equal(view.status, 200); // same school: may view
  const start = await authed(tokenA2, '/classrooms/' + c.id + '/start', { method: 'POST' });
  assert.equal(start.status, 403); // but not manage
  await models.Classroom.deleteOne({ id: c.id });
});

test('full classroom lifecycle: create, start, control, ask, history, end, delete', async () => {
  const created = await post(tokenA, '/classrooms', {
    classNo: 5, subject: 'Science', moduleId: moduleA.id, topicIds: lessonIds,
    language: 'Santali', presenter: 'female', startNow: true
  });
  assert.equal(created.status, 200);
  const c = await created.json();
  assert.equal(c.status, 'live');

  const live = await (await authed(tokenA, '/classrooms/' + c.id)).json();
  assert.ok(live.session);
  assert.equal(live.lessons.length, 2);

  const ctl = await (await post(tokenA, '/classrooms/' + c.id + '/control', { action: 'next' })).json();
  assert.equal(ctl.session.current_lesson, 2);

  const ask = await post(tokenA, '/classrooms/' + c.id + '/ask', { question: 'What is rain?' });
  assert.equal(ask.status, 200);

  const qs = await (await authed(tokenA, '/classrooms/' + c.id + '/questions')).json();
  assert.equal(qs.length, 1);
  assert.equal(qs[0].question, 'What is rain?');

  const end = await authed(tokenA, '/classrooms/' + c.id + '/end', { method: 'POST' });
  assert.equal(end.status, 200);
  const del = await authed(tokenA, '/classrooms/' + c.id, { method: 'DELETE' });
  assert.equal(del.status, 200);
});

test('quiz scoring records an attempt visible in my history', async () => {
  const r = await post(tokenStudent, '/modules/' + moduleA.id + '/quiz', { answers: { [questionId]: 0 } });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.score, 1);
  assert.equal(d.total, 1);

  const mine = await (await authed(tokenStudent, '/attempts/mine')).json();
  assert.ok(mine.some(a => a.module_id === moduleA.id && a.score === 1));
});

test('master sync adds and removes a subject for a class', async () => {
  const sync = await post(tokenA, '/class-subjects/sync', { classId: classA.id, addNames: ['History'], removeClassSubjectIds: [] });
  assert.equal(sync.status, 200);
  const groups = await sync.json();
  const g = groups.find(x => x.id === classA.id);
  const added = g.subjects.find(s => s.name === 'History');
  assert.ok(added);

  const rem = await post(tokenA, '/class-subjects/sync', { classId: classA.id, addNames: [], removeClassSubjectIds: [added.id] });
  assert.equal(rem.status, 200);
  const groups2 = await rem.json();
  assert.ok(!groups2.find(x => x.id === classA.id).subjects.find(s => s.name === 'History'));
});

test('students cannot use teacher-only APIs but can read quizzes', async () => {
  assert.equal((await authed(tokenStudent, '/classes')).status, 403);
  assert.equal((await authed(tokenStudent, '/books')).status, 403);
  assert.equal((await authed(tokenStudent, '/reports')).status, 403);
  assert.equal((await authed(tokenStudent, '/modules/' + moduleA.id + '/quiz')).status, 200);
});

test('book upload, listing, file access and cross-school isolation', async () => {
  const fd = new FormData();
  fd.append('classId', String(classA.id));
  fd.append('subjectId', String(subjectA.id));
  fd.append('title', 'Science Book');
  fd.append('file', new Blob([Buffer.from('%PDF-1.4\n% test pdf\n')], { type: 'application/pdf' }), 'book.pdf');
  const up = await authed(tokenA, '/books', { method: 'POST', body: fd });
  assert.equal(up.status, 201);
  const book = await up.json();

  const list = await (await authed(tokenA, '/books')).json();
  assert.ok(list.some(b => b.id === book.id));

  const file = await authed(tokenA, '/books/' + book.id + '/file');
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'application/pdf');

  // Another school must never see the file or the record.
  const foreignFile = await authed(tokenB, '/books/' + book.id + '/file');
  assert.equal(foreignFile.status, 404);
  const foreignList = await (await authed(tokenB, '/books')).json();
  assert.ok(!foreignList.some(b => b.id === book.id));

  const del = await authed(tokenA, '/books/' + book.id, { method: 'DELETE' });
  assert.equal(del.status, 200);
});

test('reports respect date filters', async () => {
  const all = await (await authed(tokenA, '/reports')).json();
  assert.ok(all.attempted >= 1);
  const past = await (await authed(tokenA, '/reports?from=2000-01-01&to=2000-01-02')).json();
  assert.equal(past.attempted, 0);
});

test('default curriculum: Classes 3-8 seeded once, idempotent', async () => {
  const { seedCurriculum } = require('../seed/curriculum');
  await seedCurriculum(schoolA.id, { year: '2025-26' });
  const classes = await models.Class.find({ school_id: schoolA.id }).lean();
  const names = classes.map(c => c.name);
  for (const n of [3, 4, 5, 6, 7, 8]) assert.ok(names.includes('Class ' + n), 'missing Class ' + n);
  assert.ok(!names.includes('Class 1') && !names.includes('Class 9'));

  const subjectCount = await models.Subject.countDocuments({ school_id: schoolA.id });
  assert.ok(subjectCount >= 12);

  const again = await seedCurriculum(schoolA.id);
  assert.equal(again.classesCreated, 0);
  assert.equal(again.subjectsCreated, 0);
  assert.equal(again.assignmentsCreated, 0);
  assert.equal(await models.Class.countDocuments({ school_id: schoolA.id }), classes.length);

  const hindi = await models.Subject.findOne({ school_id: schoolA.id, name: 'Hindi' }).lean();
  const link = await models.ClassSubject.findOne({ subject_id: hindi.id }).lean();
  assert.equal(link.is_language_option, true);
  assert.equal(link.is_mandatory, false);
});

test('default classes helper: creates the six classes once and never duplicates', async () => {
  const { ensureDefaultClasses } = require('../lib/default-classes');
  const school = await models.School.create({ code: 'ZZ-DEFAULTS', name: 'Defaults Test School' });
  assert.equal(await ensureDefaultClasses(school.id), 6);
  const names = (await models.Class.find({ school_id: school.id }).lean()).map(c => c.name).sort();
  assert.deepEqual(names, ['Class 3', 'Class 4', 'Class 5', 'Class 6', 'Class 7', 'Class 8']);
  assert.equal(await ensureDefaultClasses(school.id), 0);
  assert.equal(await models.Class.countDocuments({ school_id: school.id }), 6);
});

test('dynamic subjects: create, assign, wizard visibility, deactivate, remove', async () => {
  const created = await post(tokenA, '/subjects', { name: 'Computer Education', category: 'Vocational', code: 'computer-education' });
  assert.equal(created.status, 201);
  const subj = await created.json();

  const class6 = await models.Class.findOne({ school_id: schoolA.id, name: 'Class 6' }).lean();
  const assign = await post(tokenA, '/class-subjects', { classId: class6.id, subjectIds: [subj.id] });
  assert.equal(assign.status, 200);

  const list = await (await authed(tokenA, '/classes/' + class6.id + '/subjects')).json();
  assert.ok(list.some(s => s.name === 'Computer Education' && s.subjectId === subj.id));

  const dup = await post(tokenA, '/class-subjects', { classId: class6.id, subjectIds: [subj.id] });
  assert.equal(dup.status, 409);
  assert.equal(await models.Subject.countDocuments({ school_id: schoolA.id, name: 'Computer Education' }), 1);

  const class7 = await models.Class.findOne({ school_id: schoolA.id, name: 'Class 7' }).lean();
  assert.equal((await post(tokenA, '/class-subjects', { classId: class7.id, subjectIds: [subj.id] })).status, 200);
  const assigned = await (await authed(tokenA, '/subjects/' + subj.id + '/classes')).json();
  assert.deepEqual(assigned.map(c => c.name).sort(), ['Class 6', 'Class 7']);
  assert.equal(await models.Subject.countDocuments({ school_id: schoolA.id, name: 'Computer Education' }), 1);

  const otherSchool = await (await authed(tokenB, '/subjects')).json();
  assert.ok(!otherSchool.some(s => s.name === 'Computer Education'));

  const deact = await authed(tokenA, '/subjects/' + subj.id, { method: 'PATCH', body: JSON.stringify({ active: false }) });
  assert.equal(deact.status, 200);
  const visible = await (await authed(tokenA, '/subjects?search=Computer')).json();
  assert.ok(!visible.some(s => s.id === subj.id));
  const all = await (await authed(tokenA, '/subjects?search=Computer&includeInactive=1')).json();
  assert.ok(all.some(s => s.id === subj.id));

  const list2 = await (await authed(tokenA, '/classes/' + class6.id + '/subjects')).json();
  assert.ok(!list2.some(s => s.subjectId === subj.id));

  const link6 = await models.ClassSubject.findOne({ class_id: class6.id, subject_id: subj.id }).lean();
  assert.equal((await authed(tokenA, '/class-subjects/' + link6.id, { method: 'DELETE' })).status, 200);
  assert.ok(await models.Subject.findOne({ id: subj.id }));
});

test('students cannot modify subjects', async () => {
  assert.equal((await post(tokenStudent, '/subjects', { name: 'Hacked' })).status, 403);
  assert.equal((await authed(tokenStudent, '/class-subjects/1', { method: 'DELETE' })).status, 403);
  assert.equal((await authed(tokenStudent, '/subjects/1', { method: 'PATCH', body: JSON.stringify({ active: false }) })).status, 403);
});


test('Santali AI teacher foundation: approved lesson session flow is school-scoped', async () => {
  // use existing classA/subjectA/moduleA/lessonIds; create approved content (test fixture)
  const cs = await models.ClassSubject.findOne({ class_id: classA.id, subject_id: subjectA.id }).lean();
  const content = await models.AiLessonContent.create({
    school_id: schoolA.id, class_id: classA.id, class_subject_id: cs.id, module_id: moduleA.id, lesson_id: lessonIds[0],
    title: 'Water Cycle Intro', language: 'Santali', script: 'Ol Chiki', difficulty: 'easy', approved: true,
    introduction_ol_chiki: 'ᱱᱚᱣᱟ ᱫᱚ ᱫᱟᱜ ᱪᱟᱠᱨᱟ ᱨᱮᱭᱟᱜ ᱯᱟᱲᱦᱟᱣ ᱠᱟᱱᱟ ᱾',
    explanation_ol_chiki: 'ᱫᱟᱜ ᱫᱚ ᱵᱷᱟᱯ ᱚᱜ ᱠᱟᱱᱟ, ᱨᱤᱢᱤᱞ ᱚᱜ ᱠᱟᱱᱟ, ᱟᱨ ᱡᱷᱤᱡ ᱚᱜ ᱠᱟᱱᱟ ᱾',
    examples: ['ᱥᱩᱨᱡ ᱫᱟᱜ ᱵᱷᱟᱯ ᱚᱜ ᱚᱪᱚ ᱟᱭ ᱾'],
    practice_questions: [{ prompt_ol_chiki: 'ᱫᱟᱜ ᱪᱮᱫ ᱛᱮ ᱵᱷᱟᱯ ᱚᱜ ᱟ? ᱡᱚᱵᱟᱵ: ᱥᱩᱨᱡ', expected_answers: ['sun', 'suraj', 'ᱥᱩᱨᱡ'], hint_ol_chiki: 'ᱥᱩᱨᱡ ᱞᱚᱞᱚ ᱮᱢᱚᱜ ᱠᱟᱱᱟ ᱾' }],
    final_assessment: [{ prompt_ol_chiki: 'ᱫᱟᱜ ᱪᱟᱠᱨᱟ ᱨᱮ ᱢᱤᱫ ᱫᱷᱟᱯ ᱢᱮᱱᱟᱜᱼᱟ: ᱵᱷᱟᱯ ᱚᱜ. ᱥᱟᱹᱨᱤ/ᱵᱷᱩᱞ?', expected_answers: ['true', 'sahi', 'ᱥᱟᱹᱨᱤ'], hint_ol_chiki: 'ᱦᱚᱭ, ᱵᱷᱟᱯ ᱚᱜ ᱫᱚ ᱢᱤᱫ ᱫᱷᱟᱯ ᱠᱟᱱᱟ ᱾' }]
  });

  // list approved lessons for this chapter
  const listR = await authed(tokenA, '/ai/approved-lessons?classSubjectId=' + cs.id + '&moduleId=' + moduleA.id);
  assert.equal(listR.status, 200);
  const list = await listR.json();
  assert.ok(list.some(x => x.lesson_id === lessonIds[0]));

  // other school cannot see it
  const listB = await authed(tokenB, '/ai/approved-lessons?classSubjectId=' + cs.id + '&moduleId=' + moduleA.id);
  assert.equal((await listB.json()).length, 0);

  // start session
  const startR = await post(tokenA, '/ai/sessions', { classSubjectId: cs.id, moduleId: moduleA.id, lessonId: lessonIds[0] });
  assert.equal(startR.status, 200);
  const started = await startR.json();
  assert.equal(started.session.status, 'active');
  assert.equal(started.context.language, 'Santali');
  assert.ok(started.messages.length >= 1);

  // respond (wrong then correct/assessment)
  const wrongR = await post(tokenA, '/ai/sessions/' + started.session.id + '/respond', { answer: 'wrong' });
  assert.equal(wrongR.status, 200);
  const wrong = await wrongR.json();
  assert.equal(wrong.session.status, 'active');

  const okR = await post(tokenA, '/ai/sessions/' + started.session.id + '/respond', { answer: 'sun' });
  assert.equal(okR.status, 200);
  const ok = await okR.json();
  assert.ok(['active','completed'].includes(ok.session.status));

  // finish assessment if still active
  let sid = started.session.id;
  let final = ok;
  if (final.session.status !== 'completed') {
    const finR = await post(tokenA, '/ai/sessions/' + sid + '/respond', { answer: 'true' });
    assert.equal(finR.status, 200);
    final = await finR.json();
  }
  assert.equal(final.session.status, 'completed');

  // other school cannot read session
  const getB = await authed(tokenB, '/ai/sessions/' + sid);
  assert.equal(getB.status, 404);

  // unapproved lesson cannot start
  const unapproved = await post(tokenA, '/ai/sessions', { classSubjectId: cs.id, moduleId: moduleA.id, lessonId: lessonIds[1] });
  assert.equal(unapproved.status, 404);
});

test('Model 2 textbook extraction, import to Module/Lesson, and interactive session flow', async () => {
  const http = require('node:http');
  const storage = require('../storage');
  const m2State = {
    bookId: 'abcdef012345',
    chapters: [],
    sessions: {}
  };
  const sampleChapter = {
    number: 2,
    id: 'ch2',
    title: 'Clean Water',
    start: 12,
    end: 16,
    sections: [
      { id: 'ch2.s1', level: 1, kind: 'content', title: 'Why Water Matters', pages: [12, 13], text: 'Water keeps every living thing healthy. Clean drinking water prevents illness and helps children grow strong.' },
      { id: 'ch2.s2', level: 1, kind: 'teacher_note', title: 'Note for Teachers', pages: [16], text: 'Ask students where they get water at home.' }
    ]
  };

  const mockM2 = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      const url = new URL(req.url, 'http://127.0.0.1');
      const json = (code, obj) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      if (url.pathname === '/health') return json(200, { ok: true, llm: { enabled: true, provider: 'gemini', model: 'gemini-2.5-flash' } });
      if (req.method === 'POST' && url.pathname === '/books') return json(202, { book_id: m2State.bookId, status: 'processing' });
      if (req.method === 'GET' && url.pathname === `/books/${m2State.bookId}`) {
        return json(200, {
          id: m2State.bookId,
          status: m2State.chapters.length ? 'ready' : 'outline',
          language: 'eng',
          pages: 40,
          outline: [{ number: 2, title: 'Clean Water', printed: 9 }],
          chapters: m2State.chapters,
          low_text_pages: [],
          unlocated_chapters: []
        });
      }
      if (req.method === 'POST' && url.pathname === `/books/${m2State.bookId}/chapters/2/prepare`) {
        m2State.chapters = [sampleChapter];
        return json(200, sampleChapter);
      }
      if (req.method === 'POST' && url.pathname === '/sessions') {
        const sid = 'sess12345678';
        m2State.sessions[sid] = {
          id: sid,
          book_id: m2State.bookId,
          state: 'teaching',
          step: 0,
          sentence: -1,
          plan: { title: 'Clean Water', language: 'en', steps: [{ section_id: 'ch2.s1', title: 'Why Water Matters', pages: [12], sentences: ['Water keeps every living thing healthy.'], questions: [], llm_generated: true }] },
          history: []
        };
        return json(200, { session_id: sid, plan: m2State.sessions[sid].plan });
      }
      const sm = url.pathname.match(/^\/sessions\/([^/]+)(?:\/(next|answer|doubt|recap))?$/);
      if (sm) {
        const s = m2State.sessions[sm[1]];
        if (!s) return json(404, { detail: 'Unknown session' });
        if (!sm[2]) return json(200, s);
        if (sm[2] === 'next') {
          const ev = { type: 'dialogue', text: 'Water keeps every living thing healthy.', language: 'en', expects_response: false, pages: [12] };
          s.history.push(ev);
          return json(200, ev);
        }
        if (sm[2] === 'doubt') {
          const ev = { type: 'doubt_answer', text: 'Clean water prevents illness.', language: 'en', expects_response: false, grounded: true, sources: [{ page: 12, section_id: 'ch2.s1' }] };
          s.history.push(ev);
          return json(200, ev);
        }
        if (sm[2] === 'answer') {
          const ev = { type: 'feedback', text: 'Well done!', evaluation: { verdict: 'correct', method: 'llm', needs_review: false } };
          s.history.push(ev);
          return json(200, ev);
        }
        if (sm[2] === 'recap') {
          s.state = 'finished';
          const ev = { type: 'recap', text: 'Today we learned about clean water.', topics: ['Why Water Matters'], score: { asked: 0, correct: 0 }, doubts: [], revise: [] };
          s.history.push(ev);
          return json(200, ev);
        }
      }
      if (req.method === 'PATCH' && bodyStr) return json(200, { ok: true });
      return json(404, { detail: 'Not found' });
    });
  });

  await new Promise(resolve => mockM2.listen(0, '127.0.0.1', resolve));
  const prevUrl = process.env.MODEL2_BASE_URL;
  process.env.MODEL2_BASE_URL = 'http://127.0.0.1:' + mockM2.address().port;

  try {
    const cs = await models.ClassSubject.findOne({ class_id: classA.id, subject_id: subjectA.id }).lean();
    const pdfKey = 'm2-test-book.pdf';
    const pdfPath = path.join(__dirname, '..', 'uploads', 'books', pdfKey);
    fs.mkdirSync(path.dirname(pdfPath), { recursive: true });
    fs.writeFileSync(pdfPath, '%PDF-1.4\n%test\n');
    const book = await models.Book.create({
      school_id: schoolA.id, class_subject_id: cs.id, title: 'Class 5 Science Book',
      file_key: pdfKey, file_name: 'science5.pdf', file_size: 16, uploaded_by: teacherA.id
    });

    const st = await (await authed(tokenA, '/model2/status')).json();
    assert.equal(st.reachable, true);
    assert.equal(st.llm.provider, 'gemini');

    const extR = await post(tokenA, `/model2/books/${book.id}/extract`, { ocrLang: 'eng' });
    assert.equal(extR.status, 202);
    const ext = await extR.json();
    assert.equal(ext.model2BookId, m2State.bookId);

    const outR = await authed(tokenA, `/model2/books/${book.id}/outline`);
    assert.equal(outR.status, 200);
    const out = await outR.json();
    assert.equal(out.outline.length, 1);

    const prepR = await post(tokenA, `/model2/books/${book.id}/chapters/2/prepare`, {});
    assert.equal(prepR.status, 200);
    assert.equal((await prepR.json()).chapter.title, 'Clean Water');

    // Cross-school access is blocked
    const foreignOut = await authed(tokenB, `/model2/books/${book.id}/outline`);
    assert.equal(foreignOut.status, 404);

    // Import into MongoDB Module + Lesson (teacher_note excluded)
    const impR = await post(tokenA, `/model2/books/${book.id}/chapters/2/import-lesson`, { includeActivities: false });
    assert.equal(impR.status, 200);
    const imp = await impR.json();
    assert.equal(imp.lessonsCount, 1);
    assert.equal(imp.lessons[0].title, 'Why Water Matters');
    const dbMod = await models.Module.findOne({ id: imp.moduleId }).lean();
    assert.equal(dbMod.title, 'Clean Water');

    // Start interactive Model 2 session
    const sessR = await post(tokenA, `/model2/books/${book.id}/chapters/2/start-session`, { language: 'en' });
    assert.equal(sessR.status, 201);
    const sess = await sessR.json();

    const nxt = await (await post(tokenA, `/model2/sessions/${sess.sessionId}/next`, {})).json();
    assert.equal(nxt.type, 'dialogue');
    const dbt = await (await post(tokenA, `/model2/sessions/${sess.sessionId}/doubt`, { text: 'Why clean water?' })).json();
    assert.equal(dbt.type, 'doubt_answer');
    const rec = await (await post(tokenA, `/model2/sessions/${sess.sessionId}/recap`, {})).json();
    assert.equal(rec.type, 'recap');

    // Other school cannot read the session
    const foreignSess = await authed(tokenB, `/model2/sessions/${sess.sessionId}`);
    assert.equal(foreignSess.status, 404);

    await storage.remove(pdfKey);
  } finally {
    if (prevUrl === undefined) delete process.env.MODEL2_BASE_URL;
    else process.env.MODEL2_BASE_URL = prevUrl;
    await new Promise(r => mockM2.close(r));
  }
});
