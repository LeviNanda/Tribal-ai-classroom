const express = require('express');
const rateLimit = require('express-rate-limit').rateLimit;
const { auth } = require('../middleware/auth');
const { h } = require('../lib/helpers');
const {
  Class, Subject, ClassSubject, Module, Lesson,
  AiLessonContent, AiLessonSession, AiLessonMessage
} = require('../models');
const { generateTeachingResponse } = require('../lib/ai-teacher-provider');

const router = express.Router();

const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many AI requests. Please slow down.' }
});
router.use(aiLimiter);

const STAGES = ['introduction', 'explanation', 'check', 'correction', 'practice', 'assessment', 'completed'];

function norm(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}
function matchesExpected(answer, expected = []) {
  const a = norm(answer);
  if (!a) return false;
  return (expected || []).map(norm).filter(Boolean).some(e => a === e || a.includes(e) || e.includes(a));
}

async function loadScoped(req, { classSubjectId, moduleId, lessonId }) {
  const csId = Number(classSubjectId);
  const mId = Number(moduleId);
  const lId = Number(lessonId);
  if (![csId, mId, lId].every(Number.isInteger)) return { error: 'Invalid lesson selection.' };
  const cs = await ClassSubject.findOne({ id: csId }).lean();
  if (!cs) return { error: 'Class-subject not found.' };
  const cls = await Class.findOne({ id: cs.class_id, school_id: req.user.schoolId }).lean();
  if (!cls) return { error: 'Class not found.' };
  const subj = await Subject.findOne({ id: cs.subject_id, school_id: req.user.schoolId }).lean();
  if (!subj) return { error: 'Subject not found.' };
  const mod = await Module.findOne({ id: mId }).lean();
  if (!mod) return { error: 'Chapter not found.' };
  // tenancy guard: module must match the selected school class+subject
  const clsNo = Number(String(cls.name).match(/\d+/)?.[0] || 0);
  if (mod.class_no !== clsNo || norm(mod.subject) !== norm(subj.name)) {
    return { error: 'Chapter does not belong to the selected class/subject.' };
  }
  const lesson = await Lesson.findOne({ id: lId, module_id: mId }).lean();
  if (!lesson) return { error: 'Topic not found.' };
  const content = await AiLessonContent.findOne({
    school_id: req.user.schoolId, class_subject_id: csId, module_id: mId, lesson_id: lId, approved: true
  }).lean();
  return { cls, subj, cs, mod, lesson, content };
}

function teacherMsg(sessionId, schoolId, userId, stage, text, meta = {}) {
  return { school_id: schoolId, session_id: sessionId, user_id: userId, role: 'teacher', stage, text, meta };
}
function studentMsg(sessionId, schoolId, userId, stage, text, meta = {}) {
  return { school_id: schoolId, session_id: sessionId, user_id: userId, role: 'student', stage, text, meta };
}

function firstQuestion(content) {
  const q = (content.practice_questions || [])[0];
  return q || null;
}
function assessmentQuestion(content, idx) {
  return (content.final_assessment || [])[idx] || null;
}

async function advance(session, content, answerText) {
  const state = { ...(session.state || {}) };
  let stage = session.stage || 'introduction';
  const out = [];
  const answer = String(answerText || '').trim();

  const pushTeacher = (text, meta) => out.push({ role: 'teacher', stage, text, meta });

  if (stage === 'introduction') {
    pushTeacher(content.introduction_ol_chiki || '', { kind: 'introduction' });
    stage = 'explanation';
  }

  if (stage === 'explanation') {
    const parts = [content.explanation_ol_chiki || ''];
    (content.examples || []).filter(Boolean).forEach((ex, i) => parts.push(`Example ${i + 1}: ${ex}`));
    pushTeacher(parts.filter(Boolean).join('\n\n'), { kind: 'explanation' });
    const q = firstQuestion(content) || assessmentQuestion(content, 0);
    if (q) {
      stage = (content.practice_questions || []).length ? 'check' : 'assessment';
      state.qIndex = 0;
      pushTeacher(q.prompt_ol_chiki || '', { kind: 'question', qIndex: 0 });
    } else {
      stage = 'completed';
      pushTeacher('Lesson completed.', { kind: 'completed' });
    }
    return { stage, state, out, completed: stage === 'completed' };
  }

  if (stage === 'check' || stage === 'correction' || stage === 'practice') {
    const q = (content.practice_questions || [])[state.qIndex || 0];
    if (!q) { stage = 'assessment'; state.qIndex = 0; }
    else {
      const ok = matchesExpected(answer, q.expected_answers || []);
      if (ok) {
        pushTeacher('Correct. Good work.', { kind: 'feedback', correct: true });
        const next = (state.qIndex || 0) + 1;
        if (next < (content.practice_questions || []).length) {
          state.qIndex = next;
          stage = 'practice';
          pushTeacher((content.practice_questions[next] || {}).prompt_ol_chiki || '', { kind: 'question', qIndex: next });
        } else if ((content.final_assessment || []).length) {
          stage = 'assessment'; state.qIndex = 0;
          pushTeacher((content.final_assessment[0] || {}).prompt_ol_chiki || '', { kind: 'assessment', qIndex: 0 });
        } else {
          stage = 'completed';
          pushTeacher('Lesson completed.', { kind: 'completed' });
        }
      } else {
        stage = 'correction';
        const hint = q.hint_ol_chiki || content.explanation_ol_chiki || '';
        pushTeacher(hint ? `Not quite. ${hint}` : 'Not quite. Please try again.', { kind: 'feedback', correct: false });
        pushTeacher(q.prompt_ol_chiki || '', { kind: 'question', qIndex: state.qIndex || 0 });
      }
      return { stage, state, out, completed: stage === 'completed' };
    }
  }

  if (stage === 'assessment') {
    const q = assessmentQuestion(content, state.qIndex || 0);
    if (!q) { stage = 'completed'; pushTeacher('Lesson completed.', { kind: 'completed' }); return { stage, state, out, completed: true }; }
    const ok = matchesExpected(answer, q.expected_answers || []);
    pushTeacher(ok ? 'Correct.' : (q.hint_ol_chiki || 'Not quite.'), { kind: 'assessment-feedback', correct: ok });
    const next = (state.qIndex || 0) + 1;
    if (next < (content.final_assessment || []).length) {
      state.qIndex = next;
      pushTeacher((content.final_assessment[next] || {}).prompt_ol_chiki || '', { kind: 'assessment', qIndex: next });
    } else {
      stage = 'completed';
      pushTeacher('Lesson completed.', { kind: 'completed' });
    }
    return { stage, state, out, completed: stage === 'completed' };
  }

  stage = 'completed';
  pushTeacher('Lesson completed.', { kind: 'completed' });
  return { stage, state, out, completed: true };
}

router.get('/approved-lessons', auth, h(async (req, res) => {
  const classSubjectId = Number(req.query.classSubjectId);
  const moduleId = Number(req.query.moduleId);
  if (!Number.isInteger(classSubjectId) || !Number.isInteger(moduleId)) return res.json([]);
  const cs = await ClassSubject.findOne({ id: classSubjectId }).lean();
  if (!cs) return res.json([]);
  const cls = await Class.findOne({ id: cs.class_id, school_id: req.user.schoolId }).lean();
  if (!cls) return res.json([]);
  const subj = await Subject.findOne({ id: cs.subject_id, school_id: req.user.schoolId }).lean();
  if (!subj) return res.json([]);
  const mod = await Module.findOne({ id: moduleId }).lean();
  if (!mod) return res.json([]);
  const clsNo = Number(String(cls.name).match(/\d+/)?.[0] || 0);
  if (mod.class_no !== clsNo || norm(mod.subject) !== norm(subj.name)) return res.json([]);
  const rows = await AiLessonContent.find({ school_id: req.user.schoolId, class_subject_id: classSubjectId, module_id: moduleId, approved: true })
    .sort({ lesson_id: 1, id: 1 }).lean();
  const lessons = await Lesson.find({ id: { $in: rows.map(r => r.lesson_id) } }).lean();
  const byId = Object.fromEntries(lessons.map(l => [l.id, l]));
  res.json(rows.map(r => ({ id: r.id, lesson_id: r.lesson_id, title: r.title, lesson_title: byId[r.lesson_id]?.title || null, difficulty: r.difficulty, language: r.language, script: r.script })));
}));

router.post('/sessions', auth, h(async (req, res) => {
  const { classSubjectId, moduleId, lessonId } = req.body || {};
  const scoped = await loadScoped(req, { classSubjectId, moduleId, lessonId });
  if (scoped.error) return res.status(400).json({ error: scoped.error });
  if (!scoped.content) return res.status(404).json({ error: 'No approved Santali lesson content found for this topic yet.' });

  const session = await AiLessonSession.create({
    school_id: req.user.schoolId, user_id: req.user.id, content_id: scoped.content.id,
    class_id: scoped.cls.id, class_subject_id: scoped.cs.id, module_id: scoped.mod.id, lesson_id: scoped.lesson.id,
    status: 'active', stage: 'introduction', state: { qIndex: 0 }
  });

  // provider hook (no production model selected yet)
  await generateTeachingResponse({ system: null, messages: [], context: scoped });

  const first = await advance(session.toJSON(), scoped.content, '');
  const msgs = [];
  for (const m of first.out) msgs.push(await AiLessonMessage.create(teacherMsg(session.id, req.user.schoolId, req.user.id, m.stage, m.text, m.meta)));
  session.stage = first.stage;
  session.state = first.state;
  session.status = first.completed ? 'completed' : 'active';
  if (first.completed) session.completed_at = new Date();
  session.updated_at = new Date();
  await session.save();

  res.json({
    session: session.toJSON(),
    context: {
      className: scoped.cls.name, subjectName: scoped.subj.name, chapterTitle: scoped.mod.title, topicTitle: scoped.lesson.title,
      lessonTitle: scoped.content.title, language: scoped.content.language, script: scoped.content.script
    },
    messages: msgs.map(m => m.toJSON())
  });
}));

router.get('/sessions/:id', auth, h(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid session.' });
  const session = await AiLessonSession.findOne({ id, school_id: req.user.schoolId, user_id: req.user.id }).lean();
  if (!session) return res.status(404).json({ error: 'Session not found.' });
  const messages = await AiLessonMessage.find({ session_id: id, school_id: req.user.schoolId }).sort({ id: 1 }).lean();
  const content = await AiLessonContent.findOne({ id: session.content_id, school_id: req.user.schoolId }).lean();
  const [cls, mod, lesson, cs] = await Promise.all([
    Class.findOne({ id: session.class_id }).lean(),
    Module.findOne({ id: session.module_id }).lean(),
    Lesson.findOne({ id: session.lesson_id }).lean(),
    ClassSubject.findOne({ id: session.class_subject_id }).lean()
  ]);
  const subj = cs ? await Subject.findOne({ id: cs.subject_id }).lean() : null;
  res.json({
    session,
    context: {
      className: cls?.name || null, subjectName: subj?.name || null, chapterTitle: mod?.title || null, topicTitle: lesson?.title || null,
      lessonTitle: content?.title || null, language: content?.language || 'Santali', script: content?.script || 'Ol Chiki'
    },
    messages
  });
}));

router.post('/sessions/:id/respond', auth, h(async (req, res) => {
  const id = Number(req.params.id);
  const answer = String((req.body || {}).answer || '').trim();
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid session.' });
  if (!answer) return res.status(400).json({ error: 'Please enter your answer.' });
  if (answer.length > 1000) return res.status(400).json({ error: 'Answer is too long.' });
  const session = await AiLessonSession.findOne({ id, school_id: req.user.schoolId, user_id: req.user.id });
  if (!session) return res.status(404).json({ error: 'Session not found.' });
  if (session.status === 'completed') return res.status(400).json({ error: 'This lesson is already completed.' });
  const content = await AiLessonContent.findOne({ id: session.content_id, school_id: req.user.schoolId, approved: true }).lean();
  if (!content) return res.status(404).json({ error: 'Lesson content not found.' });

  await AiLessonMessage.create(studentMsg(session.id, req.user.schoolId, req.user.id, session.stage, answer, { kind: 'answer' }));

  // Provider hook (returns null until a Santali-evaluated model is configured)
  await generateTeachingResponse({ system: null, messages: [{ role: 'student', content: answer }], context: { contentId: content.id, stage: session.stage } });

  const next = await advance(session.toJSON(), content, answer);
  const msgs = [];
  for (const m of next.out) msgs.push(await AiLessonMessage.create(teacherMsg(session.id, req.user.schoolId, req.user.id, m.stage, m.text, m.meta)));
  session.stage = next.stage;
  session.state = next.state;
  session.status = next.completed ? 'completed' : 'active';
  session.updated_at = new Date();
  if (next.completed) session.completed_at = new Date();
  await session.save();

  res.json({ session: session.toJSON(), messages: msgs.map(m => m.toJSON()) });
}));

module.exports = router;
