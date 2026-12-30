const express = require('express');
const crypto = require('crypto');
const {
  School, User, Module, Lesson, Question, Classroom, Session, Interaction, Attempt, Subject, Class, ClassSubject
} = require('../models');
const ai = require('../ai/provider');
const storage = require('../storage');
const { auth, teacherOnly } = require('../middleware/auth');
const { h, classNoFromName } = require('../lib/helpers');

const router = express.Router();
const roundPct = (score, total) => (total ? Math.round((100 * score) / total) : 0);
const pctAgg = (match) => Attempt.aggregate([
  { $match: match },
  { $group: { _id: null, score: { $sum: '$score' }, total: { $sum: '$total' }, users: { $addToSet: '$user_id' } } }
]);

/**
 * Load a classroom only if it belongs to the caller's school.
 * With manage=true, teachers may only manage their own classes (admins any).
 */
async function ownedClassroom(id, user, { manage = false } = {}) {
  if (!Number.isInteger(id) || id <= 0) return { error: 400 };
  const c = await Classroom.findOne({ id, school_id: user.schoolId }).lean();
  if (!c) return { error: 404 };
  if (manage && user.role !== 'admin' && c.teacher_id !== user.id) return { error: 403 };
  return { c };
}

/* ---------- Meta ---------- */
router.get('/meta', auth, h(async (req, res) => {
  const s = await School.findOne({ id: req.user.schoolId }).lean();
  const subjects = await Subject.find({ school_id: req.user.schoolId })
    .sort({ last_used_at: -1, use_count: -1 })
    .collation({ locale: 'en', strength: 2 })
    .lean();
  res.json({
    languages: s?.languages || [],
    presenters: [{ id: 'female', name: 'Female Presenter' }, { id: 'male', name: 'Male Presenter' }],
    subjects: subjects.map(x => x.name)
  });
}));

/* ---------- Speech (Gemini TTS, cached) ---------- */
router.post('/speech', auth, h(async (req, res) => {
  const text = String(req.body?.text || '').replace(/\s+/g, ' ').trim();
  const language = String(req.body?.language || 'English').trim() || 'English';
  const presenter = String(req.body?.presenter || 'female').toLowerCase() === 'male' ? 'male' : 'female';
  if (!text) return res.status(400).json({ error: 'Text is required.' });
  if (text.length > 4000) return res.status(400).json({ error: 'Text is too long for speech (max 4000 characters).' });
  if (/santali/i.test(language)) return res.status(400).json({ error: 'Santali voice is not available yet.' });

  const voiceName = presenter === 'male' ? 'Puck' : 'Kore';
  const model = process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts';
  const hash = crypto.createHash('sha256').update(JSON.stringify({ v: 1, model, text, language, voiceName })).digest('hex').slice(0, 48);
  const key = storage.audioKey(hash);

  const exists = await storage.audioExists(key);
  if (!exists) {
    const out = await ai.generateSpeech({ text, language, presenter });
    if (!out || !out.audio) throw Object.assign(new Error('Speech service is unavailable right now.'), { status: 503 });
    await storage.saveAudio(key, Buffer.isBuffer(out.audio) ? out.audio : Buffer.from(out.audio));
  }

  if (storage.isR2()) {
    const url = await storage.signedAudioUrl(key);
    if (url) return res.json({ ok: true, audioUrl: url, cached: exists });
  }

  const head = await storage.audioHead(key);
  const stream = await storage.readAudio(key);
  res.setHeader('Content-Type', 'audio/wav');
  if (head?.ContentLength) res.setHeader('Content-Length', head.ContentLength);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  return stream.pipe(res);
}));

/* ---------- Dashboard (teacher and student variants) ---------- */
router.get('/dashboard', auth, h(async (req, res) => {
  const t = req.user.id, s = req.user.schoolId, now = new Date();
  const dayLabel = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const weekFor = async (match) => {
    const week = [];
    for (let i = 6; i >= 0; i--) {
      const start = new Date(now); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - i);
      const end = new Date(start); end.setDate(end.getDate() + 1);
      const [d] = await pctAgg({ ...match, created_at: { $gte: start, $lt: end } });
      week.push({ day: dayLabel[start.getDay()], v: d ? roundPct(d.score, d.total) : 0 });
    }
    return week;
  };
  const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(startOfDay); endOfDay.setDate(endOfDay.getDate() + 1);

  if (req.user.role === 'student') {
    const me = await User.findOne({ id: t }).lean();
    const mine = await Classroom.find({ school_id: s, class_no: me?.class_no ?? -1 }).lean();
    const attempts = await Attempt.find({ user_id: t }).sort({ created_at: -1, id: -1 }).limit(5).lean();
    const mods = await Module.find({ id: { $in: attempts.map(a => a.module_id) } }).select('id title -_id').lean();
    const byId = Object.fromEntries(mods.map(m => [m.id, m.title]));
    const [agg] = await pctAgg({ user_id: t });
    const classmates = await User.countDocuments({ school_id: s, role: 'student', class_no: me?.class_no ?? -1 });
    const today = await Classroom.find({
      school_id: s, class_no: me?.class_no ?? -1,
      $or: [{ status: 'live' }, { scheduled_for: { $gte: startOfDay, $lt: endOfDay } }]
    }).sort({ scheduled_for: 1 }).limit(6).lean();
    return res.json({
      role: 'student',
      totalClasses: mine.length,
      completed: (await Attempt.distinct('module_id', { user_id: t })).length,
      upcoming: mine.filter(c => c.status === 'scheduled' && c.scheduled_for > now).length,
      students: classmates,
      avgScore: agg ? roundPct(agg.score, agg.total) : 0,
      week: await weekFor({ user_id: t }),
      today: today.map(c => ({ id: c.id, class_no: c.class_no, subject: c.subject, status: c.status, scheduled_for: c.scheduled_for })),
      recent: attempts.map(a => ({ module: byId[a.module_id] || 'Chapter', score: a.score, total: a.total, pct: roundPct(a.score, a.total), created_at: a.created_at }))
    });
  }

  const mine = await Classroom.find({ teacher_id: t }).lean();
  const students = await User.countDocuments({ school_id: s, role: 'student' });
  const userIds = (await User.find({ school_id: s }).select('id -_id').lean()).map(u => u.id);
  const [agg] = await pctAgg({ user_id: { $in: userIds } });
  const today = await Classroom.find({
    teacher_id: t,
    $or: [{ status: 'live' }, { scheduled_for: { $gte: startOfDay, $lt: endOfDay } }]
  }).sort({ scheduled_for: 1 }).limit(6).lean();

  res.json({
    role: req.user.role,
    totalClasses: mine.length,
    completed: mine.filter(c => c.status === 'ended').length,
    upcoming: mine.filter(c => c.status === 'scheduled' && c.scheduled_for && c.scheduled_for > now).length,
    students,
    avgScore: agg ? roundPct(agg.score, agg.total) : 0,
    week: await weekFor({ user_id: { $in: userIds } }),
    today: today.map(c => ({ id: c.id, class_no: c.class_no, subject: c.subject, status: c.status, scheduled_for: c.scheduled_for }))
  });
}));

/* ---------- Modules / chapters ---------- */
router.get('/modules', auth, h(async (req, res) => {
  const classNo = Number(req.query.class), subject = String(req.query.subject || '').trim();
  if (!Number.isInteger(classNo) || !subject) return res.json([]);
  const classes = await Class.find({ school_id: req.user.schoolId }).lean();
  const cls = classes.find(c => classNoFromName(c.name) === classNo);
  if (!cls) return res.json([]);
  const subj = await Subject.findOne({ school_id: req.user.schoolId, name: new RegExp('^' + subject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') }).lean();
  const cs = subj && await ClassSubject.findOne({ class_id: cls.id, subject_id: subj.id }).lean();
  if (!cs) return res.json([]);
  const rows = await Module.find({ class_no: classNo, subject })
    .sort({ chapter_no: 1, sort_order: 1, title: 1, id: 1 }).lean();
  res.json(rows.map(m => ({ id: m.id, title: m.title, chapter_no: m.chapter_no, sort_order: m.sort_order })));
}));

/* ---------- Classrooms ---------- */
router.get('/modules/:id/lessons', auth, h(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Choose a chapter.' });
  res.json(await Lesson.find({ module_id: id }).sort({ position: 1, id: 1 }).lean());
}));

router.get('/classrooms', auth, h(async (req, res) => {
  const list = await Classroom.find({ school_id: req.user.schoolId }).sort({ created_at: -1, id: -1 }).lean();
  const mods = await Module.find({ id: { $in: list.map(c => c.module_id).filter(Boolean) } }).select('id title -_id').lean();
  const byId = Object.fromEntries(mods.map(m => [m.id, m.title]));
  res.json(list.map(c => ({ ...c, module: byId[c.module_id] || null })));
}));

router.post('/classrooms', auth, teacherOnly, h(async (req, res) => {
  const { classNo, subject, moduleId, language, presenter, scheduledFor, startNow, topicIds } = req.body;
  if (!classNo || !subject || !moduleId || !language) return res.status(400).json({ error: 'Choose class, subject, chapter and language.' });
  if (!Array.isArray(topicIds) || !topicIds.length) return res.status(400).json({ error: 'Choose at least one topic.' });
  const nums = topicIds.map(Number);
  if (!nums.every(n => Number.isInteger(n) && n > 0)) return res.status(400).json({ error: 'Choose valid topics from the chosen chapter.' });
  const ids = [...new Set(nums)];
  const mod = await Module.findOne({ id: moduleId, class_no: classNo, subject }).lean();
  if (!mod) return res.status(400).json({ error: 'Choose a valid chapter for this class and subject.' });
  const chosen = await Lesson.find({ module_id: moduleId, id: { $in: ids } }).sort({ position: 1, id: 1 }).lean();
  if (chosen.length !== ids.length) return res.status(400).json({ error: 'Some selected topics do not belong to the chosen chapter.' });
  const status = startNow ? 'live' : scheduledFor ? 'scheduled' : 'draft';
  const c = await Classroom.create({
    school_id: req.user.schoolId, teacher_id: req.user.id, class_no: classNo, subject,
    module_id: moduleId, topic_ids: chosen.map(l => l.id), language,
    presenter: presenter || 'female', status, scheduled_for: scheduledFor || null
  });
  if (startNow) await Session.create({ classroom_id: c.id });
  res.json(c.toJSON());
}));

async function loadLive(id) {
  const c = await Classroom.findOne({ id }).lean();
  if (!c) return null;
  const mod = await Module.findOne({ id: c.module_id }).lean();
  const s = await Session.findOne({ classroom_id: id, ended_at: null }).sort({ id: -1 }).lean();
  const all = await Lesson.find({ module_id: c.module_id }).sort({ position: 1, id: 1 }).lean();
  const picked = Array.isArray(c.topic_ids) && c.topic_ids.length ? all.filter(l => c.topic_ids.includes(l.id)) : all;
  const lessons = picked.map(l => ({ ...l, hasSantaliAudio: !!l.santali_audio_key, santaliAudioName: l.santali_audio_name || '' }));
  const participants = s ? (await Interaction.distinct('user_id', { session_id: s.id })).length : 0;
  return { classroom: { ...c, module: mod?.title || null }, session: s || null, lessons, participants };
}

router.get('/classrooms/:id', auth, h(async (req, res) => {
  const { error } = await ownedClassroom(+req.params.id, req.user);
  if (error === 400) return res.status(400).json({ error: 'Invalid class.' });
  if (error) return res.status(404).json({ error: 'Class not found.' });
  res.json(await loadLive(+req.params.id));
}));

router.post('/classrooms/:id/start', auth, teacherOnly, h(async (req, res) => {
  const id = +req.params.id;
  const { error } = await ownedClassroom(id, req.user, { manage: true });
  if (error === 400) return res.status(400).json({ error: 'Invalid class.' });
  if (error === 403) return res.status(403).json({ error: 'You can only manage your own classes.' });
  if (error) return res.status(404).json({ error: 'Class not found.' });
  await Classroom.updateOne({ id }, { status: 'live' });
  const s = await Session.findOne({ classroom_id: id, ended_at: null }).lean();
  if (!s) await Session.create({ classroom_id: id });
  res.json(await loadLive(id));
}));

router.post('/classrooms/:id/end', auth, teacherOnly, h(async (req, res) => {
  const id = +req.params.id;
  const { error } = await ownedClassroom(id, req.user, { manage: true });
  if (error === 400) return res.status(400).json({ error: 'Invalid class.' });
  if (error === 403) return res.status(403).json({ error: 'You can only manage your own classes.' });
  if (error) return res.status(404).json({ error: 'Class not found.' });
  await Session.updateMany({ classroom_id: id, ended_at: null }, { ended_at: new Date() });
  await Classroom.updateOne({ id }, { status: 'ended' });
  res.json({ ok: true });
}));

router.delete('/classrooms/:id', auth, teacherOnly, h(async (req, res) => {
  const id = +req.params.id;
  const { error } = await ownedClassroom(id, req.user, { manage: true });
  if (error === 400) return res.status(400).json({ error: 'Invalid class.' });
  if (error === 403) return res.status(403).json({ error: 'You can only manage your own classes.' });
  if (error) return res.status(404).json({ error: 'Class not found.' });
  await Attempt.updateMany({ classroom_id: id }, { classroom_id: null });
  const sessions = await Session.find({ classroom_id: id }).select('id -_id').lean();
  const sessionIds = sessions.map(s => s.id);
  await Interaction.deleteMany({ session_id: { $in: sessionIds } });
  await Session.deleteMany({ classroom_id: id });
  await Classroom.deleteOne({ id });
  res.json({ ok: true });
}));

// Pause / resume / next / previous / repeat / change language / change presenter
router.post('/classrooms/:id/control', auth, teacherOnly, h(async (req, res) => {
  const { action, value } = req.body, id = +req.params.id;
  const { error } = await ownedClassroom(id, req.user, { manage: true });
  if (error === 400) return res.status(400).json({ error: 'Invalid class.' });
  if (error === 403) return res.status(403).json({ error: 'You can only manage your own classes.' });
  if (error) return res.status(404).json({ error: 'Class not found.' });
  const d = await loadLive(id);
  if (!d?.session) return res.status(409).json({ error: 'Start the class first.' });
  const max = Math.max(1, d.lessons.length);
  let cur = Math.min(max, Math.max(1, d.session.current_lesson || 1));
  if (action === 'next') cur = Math.min(max, cur + 1);
  if (action === 'previous') cur = Math.max(1, cur - 1);
  if (action === 'goto') cur = Math.min(max, Math.max(1, +value));
  if (action === 'pause' || action === 'resume') await Session.updateOne({ id: d.session.id }, { paused: action === 'pause' });
  if (action === 'language') await Classroom.updateOne({ id }, { language: value });
  if (action === 'presenter') await Classroom.updateOne({ id }, { presenter: value });
  await Session.updateOne({ id: d.session.id }, { current_lesson: cur });
  const fresh = await loadLive(id), lesson = fresh.lessons[cur - 1];
  let narration = null;
  if (['next', 'previous', 'goto', 'repeat', 'resume', 'language', 'presenter'].includes(action)) {
    try { narration = await ai.narrate({ lesson, language: fresh.classroom.language, presenter: fresh.classroom.presenter }); }
    catch (e) { narration = { text: 'Narration is unavailable right now.', audioUrl: null, unavailable: true }; }
  }
  res.json({ ...fresh, narration });
}));

// Student/teacher asks a question (text, or text transcribed from voice) -> AI answers
router.post('/classrooms/:id/ask', auth, h(async (req, res) => {
  const id = +req.params.id, { question } = req.body;
  const { error } = await ownedClassroom(id, req.user);
  if (error === 400) return res.status(400).json({ error: 'Invalid class.' });
  if (error) return res.status(404).json({ error: 'Class not found.' });
  const d = await loadLive(id);
  if (!d?.session || !question) return res.status(400).json({ error: 'Ask a question during a live class.' });
  let out;
  try { out = await ai.answer({ question, lesson: d.lessons[d.session.current_lesson - 1], language: d.classroom.language }); }
  catch (e) { return res.status(503).json({ error: e.message }); }
  await Interaction.create({
    session_id: d.session.id, user_id: req.user.id, kind: 'ask',
    question, answer: out.text, language: d.classroom.language
  });
  res.json(out);
}));

// Q&A history for the active session (any member of the school).
router.get('/classrooms/:id/questions', auth, h(async (req, res) => {
  const id = +req.params.id;
  const { error } = await ownedClassroom(id, req.user);
  if (error === 400) return res.status(400).json({ error: 'Invalid class.' });
  if (error) return res.status(404).json({ error: 'Class not found.' });
  const s = await Session.findOne({ classroom_id: id, ended_at: null }).sort({ id: -1 }).lean();
  if (!s) return res.json([]);
  const rows = await Interaction.find({ session_id: s.id }).sort({ id: 1 }).limit(200).lean();
  const users = await User.find({ id: { $in: rows.map(r => r.user_id) } }).select('id name -_id').lean();
  const byId = Object.fromEntries(users.map(u => [u.id, u.name]));
  res.json(rows.map(r => ({
    id: r.id, kind: r.kind, question: r.question, answer: r.answer,
    language: r.language, created_at: r.created_at, user_name: byId[r.user_id] || null
  })));
}));

router.post('/ai/transcribe', auth, h(async (req, res) => res.json(await ai.transcribe(req.body))));
router.get('/ai/status', auth, (_req, res) => res.json(ai.status()));

/* ---------- Quiz ---------- */
router.get('/modules/:id/quiz', auth, h(async (req, res) => {
  const rows = await Question.find({ module_id: +req.params.id }).sort({ id: 1 }).select('id prompt options -_id').lean();
  res.json(rows);
}));

router.post('/modules/:id/quiz', auth, h(async (req, res) => {
  const moduleId = +req.params.id;
  let classroomId = req.body.classroomId ? +req.body.classroomId : null;
  if (classroomId) {
    const c = await Classroom.findOne({ id: classroomId, school_id: req.user.schoolId }).lean();
    if (!c) classroomId = null; // never record a cross-school reference
  }
  const qs = await Question.find({ module_id: moduleId }).lean();
  const answers = req.body.answers || {};
  const score = qs.filter(x => answers[x.id] === x.answer).length;
  await Attempt.create({ user_id: req.user.id, module_id: moduleId, classroom_id: classroomId, score, total: qs.length });
  res.json({ score, total: qs.length, correct: Object.fromEntries(qs.map(x => [x.id, x.answer])) });
}));

// The signed-in user's own attempt history.
router.get('/attempts/mine', auth, h(async (req, res) => {
  const rows = await Attempt.find({ user_id: req.user.id }).sort({ created_at: -1, id: -1 }).limit(50).lean();
  const mods = await Module.find({ id: { $in: rows.map(r => r.module_id) } }).select('id title subject class_no -_id').lean();
  const byId = Object.fromEntries(mods.map(m => [m.id, m]));
  res.json(rows.map(r => ({
    id: r.id, module_id: r.module_id, module: byId[r.module_id]?.title || 'Chapter',
    subject: byId[r.module_id]?.subject || null, class_no: byId[r.module_id]?.class_no || null,
    score: r.score, total: r.total, pct: roundPct(r.score, r.total), created_at: r.created_at
  })));
}));

/* ---------- Reports ---------- */
router.get('/reports', auth, teacherOnly, h(async (req, res) => {
  const classNo = req.query.class ? +req.query.class : null;
  const subject = req.query.subject || null;
  const from = req.query.from ? new Date(req.query.from) : null;
  const to = req.query.to ? new Date(req.query.to) : null;
  if (to && !isNaN(to.getTime())) to.setDate(to.getDate() + 1); // inclusive end date

  const users = await User.find({ school_id: req.user.schoolId }).select('id name -_id').lean();
  const userIds = users.map(u => u.id), names = Object.fromEntries(users.map(u => [u.id, u.name]));
  const students = await User.countDocuments({ school_id: req.user.schoolId, role: 'student' });

  const modFilter = {};
  if (classNo) modFilter.class_no = classNo;
  if (subject) modFilter.subject = subject;
  const mods = await Module.find(modFilter).select('id title -_id').lean();
  const modIds = mods.map(m => m.id);

  const match = { user_id: { $in: userIds } };
  if (classNo || subject) match.module_id = { $in: modIds };
  if (from && !isNaN(from.getTime()) || to && !isNaN(to.getTime())) {
    match.created_at = {};
    if (from && !isNaN(from.getTime())) match.created_at.$gte = from;
    if (to && !isNaN(to.getTime())) match.created_at.$lt = to;
  }

  const [sum] = await pctAgg(match);
  const avg = sum ? roundPct(sum.score, sum.total) : 0;
  const attempted = sum ? sum.users.length : 0;

  const byUser = await Attempt.aggregate([
    { $match: match },
    { $group: { _id: '$user_id', score: { $sum: '$score' }, total: { $sum: '$total' } } },
    { $project: { pct: { $round: [{ $multiply: [{ $divide: ['$score', { $max: ['$total', 1] }] }, 100] }, 0] } } },
    { $sort: { pct: -1 } }, { $limit: 5 }
  ]);
  const top = byUser.map(r => ({ name: names[r._id] || 'Student', pct: r.pct }));

  const byModuleAgg = await Attempt.aggregate([
    { $match: match },
    { $group: { _id: '$module_id', score: { $sum: '$score' }, total: { $sum: '$total' } } },
    { $project: { pct: { $round: [{ $multiply: [{ $divide: ['$score', { $max: ['$total', 1] }] }, 100] }, 0] } } }
  ]);
  const allTitles = Object.fromEntries((await Module.find({ id: { $in: byModuleAgg.map(r => r._id) } }).select('id title -_id').lean()).map(m => [m.id, m.title]));
  const byModule = byModuleAgg
    .map(r => ({ title: allTitles[r._id] || 'Chapter', pct: r.pct }))
    .sort((a, b) => a.title.localeCompare(b.title));

  res.json({ avg, attempted, students, top, byModule });
}));

/* ---------- Settings ---------- */
router.get('/settings', auth, h(async (req, res) => {
  const s = await School.findOne({ id: req.user.schoolId }).select('code name languages voice_enabled subtitles -_id').lean();
  res.json(s);
}));

router.put('/settings', auth, teacherOnly, h(async (req, res) => {
  const { languages, voice_enabled, subtitles } = req.body;
  const s = await School.findOneAndUpdate(
    { id: req.user.schoolId },
    { languages, voice_enabled, subtitles },
    { new: true, select: 'code name languages voice_enabled subtitles -_id' }
  ).lean();
  res.json(s);
}));

module.exports = router;
