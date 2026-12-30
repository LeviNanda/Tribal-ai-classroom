const express = require('express');
const path = require('path');
const { auth, teacherOnly } = require('../middleware/auth');
const { h, clean, classNoFromName } = require('../lib/helpers');
const { Class, Subject, ClassSubject, Module, Lesson, Classroom, Session, AiLessonContent, AiLessonSession, AiLessonMessage } = require('../models');
const storage = require('../storage');

const router = express.Router();

async function resolveChapterScope(req, classSubjectId, chapterNo) {
  const cs = await ClassSubject.findOne({ id: Number(classSubjectId) }).lean();
  if (!cs) return { error: { status: 404, message: 'Class-subject not found.' } };
  const cls = await Class.findOne({ id: cs.class_id, school_id: req.user.schoolId }).lean();
  if (!cls) return { error: { status: 404, message: 'Class not found.' } };
  const subject = await Subject.findOne({ id: cs.subject_id, school_id: req.user.schoolId }).lean();
  if (!subject) return { error: { status: 404, message: 'Subject not found.' } };
  const classNo = classNoFromName(cls.name);
  if (!Number.isInteger(classNo) || classNo <= 0) return { error: { status: 400, message: 'Class number could not be determined.' } };
  const module = await Module.findOne({ class_no: classNo, subject: clean(subject.name), chapter_no: Number(chapterNo) }).lean();
  return { cs, cls, subject, classNo, module };
}

async function assertLessonOwnedBySchool(lessonId, schoolId) {
  const lesson = await Lesson.findOne({ id: Number(lessonId) }).lean();
  if (!lesson) return { error: { status: 404, message: 'Lesson not found.' } };
  const mod = await Module.findOne({ id: lesson.module_id }).lean();
  if (!mod) return { error: { status: 404, message: 'Chapter not found.' } };
  // school scope: find a class-subject in this school matching class_no+subject
  const classes = await Class.find({ school_id: schoolId }).select('id name -_id').lean();
  const clsIds = classes.filter(c => classNoFromName(c.name) === mod.class_no).map(c => c.id);
  if (!clsIds.length) return { error: { status: 404, message: 'Lesson not found.' } };
  const subjects = await Subject.find({ school_id: schoolId }).select('id name -_id').lean();
  const sub = subjects.find(x => clean(x.name).toLowerCase() === clean(mod.subject).toLowerCase());
  if (!sub) return { error: { status: 404, message: 'Lesson not found.' } };
  const link = await ClassSubject.findOne({ class_id: { $in: clsIds }, subject_id: sub.id }).lean();
  if (!link) return { error: { status: 404, message: 'Lesson not found.' } };
  return { lesson, mod, schoolId };
}

const multer = require('multer');
const os = require('os');
const audioUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, process.env.VERCEL ? os.tmpdir() : path.join(__dirname, '..', 'uploads')),
    filename: (_req, file, cb) => cb(null, Date.now() + '-' + Math.random().toString(16).slice(2) + path.extname(file.originalname || ''))
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = /\.(wav|mp3)$/i.test(file.originalname || '') || ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave'].includes(String(file.mimetype||'').toLowerCase());
    cb(ok ? null : Object.assign(new Error('Only WAV or MP3 files are allowed.'), { status: 400 }), ok);
  }
});

router.get('/chapters/topics', auth, teacherOnly, h(async (req, res) => {
  const classSubjectId = Number(req.query.classSubjectId);
  const chapterNo = Number(req.query.chapterNo);
  if (!Number.isInteger(classSubjectId) || classSubjectId <= 0) return res.status(400).json({ error: 'Choose a class and subject.' });
  if (!Number.isInteger(chapterNo) || chapterNo < 1 || chapterNo > 500) return res.status(400).json({ error: 'Chapter number must be between 1 and 500.' });
  const scope = await resolveChapterScope(req, classSubjectId, chapterNo);
  if (scope.error) return res.status(scope.error.status).json({ error: scope.error.message });
  if (!scope.module) return res.json({ moduleId: null, chapterTitle: '', topics: [] });
  const lessons = await Lesson.find({ module_id: scope.module.id }).sort({ position: 1, id: 1 }).lean();
  res.json({
    moduleId: scope.module.id,
    chapterTitle: scope.module.title || '',
    topics: lessons.map(l => ({
      id: l.id, title: l.title, position: l.position, content: l.content || '',
      hasSantaliAudio: !!l.santali_audio_key,
      santaliAudioName: l.santali_audio_name || ''
    }))
  });
}));

router.post('/chapters/audio/upload-url', auth, teacherOnly, h(async (req, res) => {
  if (!storage.isR2()) return res.status(400).json({ error: 'Direct upload is not configured. Use file upload.', code: 'DIRECT_UPLOAD_UNAVAILABLE' });
  const lessonId = Number(req.body.lessonId);
  const filename = clean(req.body.filename) || 'audio.wav';
  const contentType = String(req.body.contentType || '').toLowerCase();
  const size = Number(req.body.size || 0);
  if (!Number.isInteger(lessonId) || lessonId <= 0) return res.status(400).json({ error: 'Invalid lesson.' });
  if (!size || size < 1) return res.status(400).json({ error: 'Choose an audio file to upload.' });
  const owned = await assertLessonOwnedBySchool(lessonId, req.user.schoolId);
  if (owned.error) return res.status(owned.error.status).json({ error: owned.error.message });
  const signed = await storage.presignLessonAudioUpload({ filename, contentType, size, schoolId: req.user.schoolId, lessonId });
  res.json(signed);
}));

router.post('/chapters/audio/finalize', auth, teacherOnly, h(async (req, res) => {
  if (!storage.isR2()) return res.status(400).json({ error: 'Direct upload is not configured.', code: 'DIRECT_UPLOAD_UNAVAILABLE' });
  const lessonId = Number(req.body.lessonId);
  const key = String(req.body.key || '');
  const fileName = clean(req.body.fileName) || path.basename(key);
  if (!Number.isInteger(lessonId) || lessonId <= 0) return res.status(400).json({ error: 'Invalid lesson.' });
  if (!key.startsWith(`lesson-audio/school-${req.user.schoolId}/lesson-${lessonId}/`)) return res.status(400).json({ error: 'Invalid upload key.' });
  const owned = await assertLessonOwnedBySchool(lessonId, req.user.schoolId);
  if (owned.error) return res.status(owned.error.status).json({ error: owned.error.message });
  const head = await storage.lessonAudioHead(key);
  if (!head) return res.status(400).json({ error: 'Uploaded file was not found. Please upload again.' });
  const size = Number(head.ContentLength || head.contentLength || 0);
  if (size > 25 * 1024 * 1024) { await storage.removeLessonAudio(key); return res.status(400).json({ error: 'Audio file is too large (max 25 MB).' }); }
  const ext = /.mp3$/i.test(fileName) ? 'mp3' : 'wav';
  const mime = ext === 'mp3' ? 'audio/mpeg' : 'audio/wav';
  const oldKey = owned.lesson.santali_audio_key;
  await Lesson.updateOne({ id: lessonId }, { $set: { santali_audio_key: key, santali_audio_name: fileName, santali_audio_mime: mime } });
  if (oldKey && oldKey !== key) await storage.removeLessonAudio(oldKey).catch(() => {});
  res.json({ ok: true, lessonId, hasSantaliAudio: true, santaliAudioName: fileName });
}));

// Multipart fallback (local dev / when direct upload unavailable)
router.post('/chapters/audio', auth, teacherOnly, audioUpload.single('file'), h(async (req, res) => {
  const lessonId = Number(req.body.lessonId);
  if (!req.file) return res.status(400).json({ error: 'Choose a WAV or MP3 file to upload.' });
  if (!Number.isInteger(lessonId) || lessonId <= 0) { try { require('fs').unlinkSync(req.file.path); } catch {} return res.status(400).json({ error: 'Invalid lesson.' }); }
  const owned = await assertLessonOwnedBySchool(lessonId, req.user.schoolId);
  if (owned.error) { try { require('fs').unlinkSync(req.file.path); } catch {} return res.status(owned.error.status).json({ error: owned.error.message }); }
  const ext = /\.mp3$/i.test(req.file.originalname || '') ? 'mp3' : 'wav';
  const mime = ext === 'mp3' ? 'audio/mpeg' : 'audio/wav';
  const key = await storage.saveLessonAudio(req.file, { schoolId: req.user.schoolId, lessonId });
  const oldKey = owned.lesson.santali_audio_key;
  await Lesson.updateOne({ id: lessonId }, { $set: { santali_audio_key: key, santali_audio_name: clean(req.file.originalname) || path.basename(key), santali_audio_mime: mime } });
  if (oldKey && oldKey !== key) await storage.removeLessonAudio(oldKey).catch(() => {});
  res.json({ ok: true, lessonId, hasSantaliAudio: true, santaliAudioName: clean(req.file.originalname) || path.basename(key) });
}));

router.get('/lessons/:id/audio', auth, h(async (req, res) => {
  const lessonId = Number(req.params.id);
  if (!Number.isInteger(lessonId) || lessonId <= 0) return res.status(400).json({ error: 'Invalid lesson.' });
  const owned = await assertLessonOwnedBySchool(lessonId, req.user.schoolId);
  if (owned.error) return res.status(owned.error.status).json({ error: owned.error.message });
  const key = owned.lesson.santali_audio_key;
  if (!key) return res.status(404).json({ error: 'No Santali audio found for this topic.' });
  const mime = owned.lesson.santali_audio_mime || (/\.mp3$/i.test(key) ? 'audio/mpeg' : 'audio/wav');
  const name = path.basename(String(owned.lesson.santali_audio_name || 'lesson-audio')).replace(/"/g, '');
  if (storage.isR2()) {
    const url = await storage.signedLessonAudioUrl(key, mime);
    if (url) return res.json({ ok: true, audioUrl: url, mimeType: mime });
  }
  const head = await storage.lessonAudioHead(key);
  if (!head) return res.status(404).json({ error: 'Audio file not found.' });
  res.setHeader('Content-Type', mime);
  if (head.ContentLength) res.setHeader('Content-Length', head.ContentLength);
  res.setHeader('Content-Disposition', 'inline; filename="' + name + '"');
  const stream = await storage.readLessonAudio(key);
  return stream.pipe(res);
}));

// Create/rename chapter (module) and create/update a topic (lesson)
router.post('/chapters', auth, teacherOnly, h(async (req, res) => {
  const classSubjectId = Number(req.body?.classSubjectId);
  const chapterNo = Number(req.body?.chapterNo);
  const chapterName = clean(req.body?.chapterName ?? req.body?.title); // back-compat: title
  const topicName = clean(req.body?.topicName ?? req.body?.title);
  const content = String(req.body?.content ?? '');

  if (!Number.isInteger(classSubjectId) || classSubjectId <= 0) return res.status(400).json({ error: 'Choose a class and subject.' });
  if (!Number.isInteger(chapterNo) || chapterNo < 1 || chapterNo > 500) return res.status(400).json({ error: 'Chapter number must be between 1 and 500.' });
  if (!chapterName) return res.status(400).json({ error: 'Chapter name is required.' });
  if (chapterName.length > 200) return res.status(400).json({ error: 'Chapter name is too long.' });
  if (!topicName) return res.status(400).json({ error: 'Topic name is required.' });
  if (topicName.length > 200) return res.status(400).json({ error: 'Topic name is too long.' });
  if (!content.trim()) return res.status(400).json({ error: 'Topic text is required.' });
  if (content.length > 200000) return res.status(400).json({ error: 'Topic text is too long (max 200000 characters).' });

  const scope = await resolveChapterScope(req, classSubjectId, chapterNo);
  if (scope.error) return res.status(scope.error.status).json({ error: scope.error.message });
  const { subject, classNo } = scope;
  const subjectName = clean(subject.name);

  let module = await Module.findOne({ class_no: classNo, subject: subjectName, chapter_no: chapterNo });
  if (!module) {
    module = await Module.create({ class_no: classNo, subject: subjectName, title: chapterName, chapter_no: chapterNo, sort_order: chapterNo });
  } else if (clean(module.title) !== chapterName) {
    module.title = chapterName;
    await module.save();
  }

  // If topicName matches an existing topic (case-insensitive), update it; else create.
  const lessons = await Lesson.find({ module_id: module.id }).sort({ position: 1, id: 1 }).lean();
  const existing = lessons.find(l => clean(l.title).toLowerCase() === topicName.toLowerCase());
  if (existing) {
    await Lesson.updateOne({ id: existing.id }, { $set: { title: topicName, content } });
    return res.json({ ok: true, updated: true, moduleId: module.id, lessonId: existing.id, chapterName: module.title });
  }

  const last = lessons[lessons.length - 1];
  const lesson = await Lesson.create({
    module_id: module.id,
    position: (last?.position || 0) + 1,
    title: topicName,
    content
  });

  return res.json({ ok: true, updated: false, moduleId: module.id, lessonId: lesson.id, chapterName: module.title });
}));

async function renumberLessons(moduleId) {
  const lessons = await Lesson.find({ module_id: moduleId }).sort({ position: 1, id: 1 }).lean();
  for (let i = 0; i < lessons.length; i++) {
    const pos = i + 1;
    if (lessons[i].position !== pos) await Lesson.updateOne({ id: lessons[i].id }, { $set: { position: pos } });
  }
  return lessons.map((l, i) => ({ ...l, position: i + 1 }));
}

// Delete a topic (lesson). Scoped to school via lesson ownership.
router.delete('/chapters/topics/:id', auth, teacherOnly, h(async (req, res) => {
  const lessonId = Number(req.params.id);
  if (!Number.isInteger(lessonId) || lessonId <= 0) return res.status(400).json({ error: 'Invalid topic.' });

  const owned = await assertLessonOwnedBySchool(lessonId, req.user.schoolId);
  if (owned.error) return res.status(owned.error.status).json({ error: owned.error.message });
  const { lesson, mod } = owned;

  // Check classroom references. Refuse if any live class uses this topic.
  const allModuleLessons = await Lesson.find({ module_id: mod.id }).sort({ position: 1, id: 1 }).lean();
  const classrooms = await Classroom.find({ school_id: req.user.schoolId, module_id: mod.id }).lean();
  for (const c of classrooms) {
    const hasExplicit = Array.isArray(c.topic_ids) && c.topic_ids.length > 0;
    const uses = hasExplicit ? c.topic_ids.includes(lessonId) : allModuleLessons.some(l => l.id === lessonId);
    if (uses && c.status === 'live') {
      return res.status(409).json({ error: 'This topic is used by a live class. End the class before deleting the topic.' });
    }
  }

  // Handle AI lesson references for this lesson (remove broken references).
  const aiContents = await AiLessonContent.find({ lesson_id: lessonId }).select('id -_id').lean();
  const aiContentIds = aiContents.map(x => x.id);
  const aiSessions = aiContentIds.length
    ? await AiLessonSession.find({ content_id: { $in: aiContentIds } }).select('id -_id').lean()
    : [];
  const aiSessionIds = aiSessions.map(x => x.id);
  if (aiSessionIds.length) await AiLessonMessage.deleteMany({ session_id: { $in: aiSessionIds } });
  if (aiContentIds.length) await AiLessonSession.deleteMany({ content_id: { $in: aiContentIds } });
  await AiLessonSession.deleteMany({ lesson_id: lessonId });
  await AiLessonContent.deleteMany({ lesson_id: lessonId });

  // Remove lesson from classroom topic lists and fix session current_lesson positions.
  for (const c of classrooms) {
    const hasExplicit = Array.isArray(c.topic_ids) && c.topic_ids.length > 0;
    const effectiveIds = hasExplicit ? c.topic_ids : allModuleLessons.map(l => l.id);
    const idx = effectiveIds.indexOf(lessonId);
    if (idx === -1) continue;

    let newTopicIds = hasExplicit ? c.topic_ids.filter(id => id !== lessonId) : null;
    // Update classroom topic_ids when explicitly set.
    if (hasExplicit) {
      // If empty, keep explicit empty-none state by using remaining module lesson ids except deleted one
      // to avoid empty array being interpreted as "all topics".
      if (newTopicIds.length === 0) {
        newTopicIds = allModuleLessons.filter(l => l.id !== lessonId).map(l => l.id);
      }
      await Classroom.updateOne({ id: c.id }, { $set: { topic_ids: newTopicIds } });
    }

    // Fix session current_lesson (1-based index in effective list).
    const sessions = await Session.find({ classroom_id: c.id }).lean();
    for (const s of sessions) {
      const cur = Math.min(Math.max(1, Number(s.current_lesson || 1)), Math.max(1, effectiveIds.length));
      let next = cur;
      const deletedPos = idx + 1; // 1-based
      if (deletedPos < cur) next = cur - 1;
      else if (deletedPos === cur) next = cur; // keep index; clamp below
      const newLen = Math.max(1, effectiveIds.length - 1);
      next = Math.min(Math.max(1, next), newLen);
      if (next !== s.current_lesson) await Session.updateOne({ id: s.id }, { $set: { current_lesson: next } });
    }
  }

  // Delete audio file from storage (only lesson audio key).
  if (lesson.santali_audio_key) {
    try { await storage.removeLessonAudio(lesson.santali_audio_key); } catch (e) { console.error('Failed to remove lesson audio', e); }
  }

  // Delete the lesson itself.
  await Lesson.deleteOne({ id: lessonId });

  // Renumber remaining topics. Keep chapter/module even if last topic was deleted.
  await renumberLessons(mod.id);

  res.json({ ok: true, deletedLessonId: lessonId, moduleId: mod.id });
}));

module.exports = router;
