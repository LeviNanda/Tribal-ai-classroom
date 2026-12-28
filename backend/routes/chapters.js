const express = require('express');
const path = require('path');
const { auth, teacherOnly } = require('../middleware/auth');
const { h, clean, classNoFromName } = require('../lib/helpers');
const { Class, Subject, ClassSubject, Module, Lesson } = require('../models');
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
  return { lesson, mod };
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
  if (!scope.module) return res.json({ moduleId: null, topics: [] });
  const lessons = await Lesson.find({ module_id: scope.module.id }).sort({ position: 1, id: 1 }).lean();
  res.json({
    moduleId: scope.module.id,
    chapterTitle: scope.module.title || '',
    topics: lessons.map(l => ({
      id: l.id, title: l.title, position: l.position,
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

router.post('/chapters', auth, teacherOnly, h(async (req, res) => {
  const classSubjectId = Number(req.body?.classSubjectId);
  const chapterNo = Number(req.body?.chapterNo);
  const title = clean(req.body?.title);
  const content = String(req.body?.content ?? '');

  if (!Number.isInteger(classSubjectId) || classSubjectId <= 0) {
    return res.status(400).json({ error: 'Choose a class and subject.' });
  }
  if (!Number.isInteger(chapterNo) || chapterNo < 1 || chapterNo > 500) {
    return res.status(400).json({ error: 'Chapter number must be between 1 and 500.' });
  }
  if (!title) return res.status(400).json({ error: 'Chapter name is required.' });
  if (title.length > 200) return res.status(400).json({ error: 'Chapter name is too long.' });
  if (!content.trim()) return res.status(400).json({ error: 'Chapter text is required.' });
  if (content.length > 200000) {
    return res.status(400).json({ error: 'Chapter text is too long (max 200000 characters).' });
  }

  const cs = await ClassSubject.findOne({ id: classSubjectId }).lean();
  if (!cs) return res.status(404).json({ error: 'Class-subject not found.' });

  const cls = await Class.findOne({ id: cs.class_id, school_id: req.user.schoolId }).lean();
  if (!cls) return res.status(404).json({ error: 'Class not found.' });

  const subject = await Subject.findOne({ id: cs.subject_id, school_id: req.user.schoolId }).lean();
  if (!subject) return res.status(404).json({ error: 'Subject not found.' });

  const classNo = classNoFromName(cls.name);
  if (!Number.isInteger(classNo) || classNo <= 0) {
    return res.status(400).json({ error: 'Class number could not be determined.' });
  }

  const subjectName = clean(subject.name);
  let module = await Module.findOne({ class_no: classNo, subject: subjectName, chapter_no: chapterNo });
  if (!module) {
    module = await Module.create({
      class_no: classNo,
      subject: subjectName,
      title,
      chapter_no: chapterNo,
      sort_order: chapterNo
    });
  } else if (clean(module.title) !== title) {
    module.title = title;
    await module.save();
  }

  const existing = await Lesson.findOne({ module_id: module.id, title });
  if (existing) {
    existing.content = content;
    await existing.save();
    return res.json({ ok: true, updated: true, moduleId: module.id, lessonId: existing.id });
  }

  const last = await Lesson.findOne({ module_id: module.id }).sort({ position: -1, id: -1 }).lean();
  const lesson = await Lesson.create({
    module_id: module.id,
    position: (last?.position || 0) + 1,
    title,
    content
  });

  return res.json({ ok: true, updated: false, moduleId: module.id, lessonId: lesson.id });
}));

module.exports = router;
