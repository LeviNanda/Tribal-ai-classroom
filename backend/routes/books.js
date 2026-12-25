const express = require('express');
const path = require('path');
const { Book, Class, Subject, ClassSubject, User } = require('../models');
const storage = require('../storage');
const ai = require('../ai/provider');
const { auth, teacherOnly } = require('../middleware/auth');
const { h, clean } = require('../lib/helpers');

const router = express.Router();

async function decorate(books) {
  const csl = await ClassSubject.find({ id: { $in: books.map(b => b.class_subject_id) } }).lean();
  const classes = await Class.find({ id: { $in: csl.map(x => x.class_id) } }).lean();
  const subjects = await Subject.find({ id: { $in: csl.map(x => x.subject_id) } }).lean();
  const cById = Object.fromEntries(classes.map(c => [c.id, c]));
  const sById = Object.fromEntries(subjects.map(s => [s.id, s]));
  const csById = Object.fromEntries(csl.map(x => [x.id, x]));
  return books.map(b => {
    const cs = csById[b.class_subject_id] || {};
    return {
      id: b.id, title: b.title, author: b.author, edition: b.edition, year: b.year,
      file_name: b.file_name, file_size: b.file_size, page_count: b.page_count, created_at: b.created_at,
      class_id: cs.class_id ?? null, class_name: cById[cs.class_id]?.name ?? null,
      subject_id: cs.subject_id ?? null, subject_name: sById[cs.subject_id]?.name ?? null,
      class_subject_id: b.class_subject_id
    };
  });
}

router.get('/books', auth, teacherOnly, h(async (req, res) => {
  const filter = { school_id: req.user.schoolId };
  if (req.query.classId || req.query.subjectId) {
    const csFilter = {};
    if (req.query.classId) csFilter.class_id = +req.query.classId;
    if (req.query.subjectId) csFilter.subject_id = +req.query.subjectId;
    const csIds = (await ClassSubject.find(csFilter).select('id -_id').lean()).map(r => r.id);
    filter.class_subject_id = { $in: csIds };
  }
  const books = await Book.find(filter).sort({ created_at: -1, id: -1 }).lean();
  res.json(await decorate(books));
}));

router.post('/books', auth, teacherOnly, storage.upload.single('file'), h(async (req, res) => {
  const classId = Number(req.body.classId), subjectId = Number(req.body.subjectId), title = clean(req.body.title);
  if (!req.file) return res.status(400).json({ error: 'Choose a PDF file to upload.' });
  if (!storage.isPdf(req.file.filename)) { storage.remove(req.file.filename); return res.status(400).json({ error: 'That file is not a valid PDF.' }); }
  if (!title) { storage.remove(req.file.filename); return res.status(400).json({ error: 'Enter a book title.' }); }
  const cls = await Class.findOne({ id: classId, school_id: req.user.schoolId }).lean();
  const cs = cls && await ClassSubject.findOne({ class_id: classId, subject_id: subjectId }).lean();
  if (!cs) { storage.remove(req.file.filename); return res.status(404).json({ error: 'Choose a class and subject from your school.' }); }
  const book = await Book.create({
    school_id: req.user.schoolId, class_subject_id: cs.id, title,
    author: clean(req.body.author) || null, edition: clean(req.body.edition) || null,
    year: clean(req.body.year) || null, file_key: storage.save(req.file),
    file_name: clean(req.file.originalname), file_size: req.file.size,
    page_count: req.body.pageCount ? Number(req.body.pageCount) : null, uploaded_by: req.user.id
  });
  Promise.resolve()
    .then(() => ai.indexBook({ bookId: book.id, fileUrl: '/api/books/' + book.id + '/file', classId, subjectId }))
    .catch(() => {});
  res.status(201).json(book.toJSON());
}));

router.get('/books/:id/file', auth, teacherOnly, h(async (req, res) => {
  const book = await Book.findOne({ id: +req.params.id, school_id: req.user.schoolId }).lean();
  if (!book || !storage.exists(book.file_key)) return res.status(404).json({ error: 'Book file not found.' });
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', 'inline; filename="' + path.basename(book.file_name).replace(/"/g, '') + '"');
  storage.read(book.file_key).pipe(res);
}));

router.get('/books/:id', auth, teacherOnly, h(async (req, res) => {
  const b = await Book.findOne({ id: +req.params.id, school_id: req.user.schoolId }).lean();
  if (!b) return res.status(404).json({ error: 'Book not found.' });
  const u = b.uploaded_by ? await User.findOne({ id: b.uploaded_by }).select('name -_id').lean() : null;
  res.json({ ...b, uploaded_by_name: u?.name || null });
}));

router.put('/books/:id', auth, teacherOnly, storage.upload.single('file'), h(async (req, res) => {
  const id = +req.params.id;
  const old = await Book.findOne({ id, school_id: req.user.schoolId }).lean();
  if (!old) { if (req.file) storage.remove(req.file.filename); return res.status(404).json({ error: 'Book not found.' }); }
  if (req.file && !storage.isPdf(req.file.filename)) { storage.remove(req.file.filename); return res.status(400).json({ error: 'That file is not a valid PDF.' }); }
  const update = {
    title: clean(req.body.title) || old.title,
    author: clean(req.body.author) || null,
    edition: clean(req.body.edition) || null,
    year: clean(req.body.year) || null,
    page_count: req.body.pageCount ? Number(req.body.pageCount) : old.page_count
  };
  if (req.file) {
    update.file_key = storage.save(req.file);
    update.file_name = clean(req.file.originalname);
    update.file_size = req.file.size;
  }
  const book = await Book.findOneAndUpdate({ id }, update, { new: true }).lean();
  if (req.file) storage.remove(old.file_key);
  res.json(book);
}));

router.delete('/books/:id', auth, teacherOnly, h(async (req, res) => {
  const book = await Book.findOne({ id: +req.params.id, school_id: req.user.schoolId }).lean();
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  await Book.deleteOne({ id: book.id });
  storage.remove(book.file_key);
  res.json({ ok: true });
}));

module.exports = router;
