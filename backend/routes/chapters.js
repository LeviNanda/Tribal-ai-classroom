const express = require('express');
const { auth, teacherOnly } = require('../middleware/auth');
const { h, clean, classNoFromName } = require('../lib/helpers');
const { Class, Subject, ClassSubject, Module, Lesson } = require('../models');

const router = express.Router();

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
