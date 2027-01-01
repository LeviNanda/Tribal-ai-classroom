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
      class_subject_id: b.class_subject_id,
      model2_status: b.model2_status || 'none',
      model2_outline_count: Array.isArray(b.model2_outline) ? b.model2_outline.length : 0,
      model2_prepared_count: Array.isArray(b.model2_prepared_chapters) ? b.model2_prepared_chapters.length : 0,
      model2_imported_count: b.model2_imported_modules ? Object.keys(b.model2_imported_modules).length : 0
    };
  });
}

async function validateScope(req, { classId, subjectId }) {
  const cls = await Class.findOne({ id: Number(classId), school_id: req.user.schoolId }).lean();
  const cs = cls && await ClassSubject.findOne({ class_id: Number(classId), subject_id: Number(subjectId) }).lean();
  return cs ? { cls, cs } : null;
}

function cleanMeta(body) {
  return {
    title: clean(body.title),
    author: clean(body.author) || null,
    edition: clean(body.edition) || null,
    year: clean(body.year) || null,
    pageCount: body.pageCount ? Number(body.pageCount) : null,
  };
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

// Presigned direct upload (R2). Frontend uploads file directly to R2, then calls /books/finalize.
router.post('/books/upload-url', auth, teacherOnly, h(async (req, res) => {
  if (!storage.isR2()) return res.status(400).json({ error: 'Direct upload is not configured. Use multipart upload.', code: 'DIRECT_UPLOAD_UNAVAILABLE' });
  const classId = Number(req.body.classId), subjectId = Number(req.body.subjectId);
  const filename = clean(req.body.filename) || 'book.pdf';
  const contentType = String(req.body.contentType || '').toLowerCase();
  const size = Number(req.body.size || 0);
  if (!/\.pdf$/i.test(filename) || contentType !== 'application/pdf') return res.status(400).json({ error: 'Only PDF files are allowed.' });
  if (!size || size < 1) return res.status(400).json({ error: 'Choose a PDF file to upload.' });
  if (Number.isFinite(storage.MAX_BYTES) && size > storage.MAX_BYTES) return res.status(400).json({ error: `The PDF is larger than ${Math.round(storage.MAX_BYTES / (1024 * 1024))} MB.` });
  const scope = await validateScope(req, { classId, subjectId });
  if (!scope) return res.status(404).json({ error: 'Choose a class and subject from your school.' });
  const signed = await storage.presignBookUpload({ filename, contentType, size, schoolId: req.user.schoolId });
  res.json(signed);
}));

router.post('/books/:id/replace-upload-url', auth, teacherOnly, h(async (req, res) => {
  if (!storage.isR2()) return res.status(400).json({ error: 'Direct upload is not configured. Use multipart upload.', code: 'DIRECT_UPLOAD_UNAVAILABLE' });
  const id = +req.params.id;
  const old = await Book.findOne({ id, school_id: req.user.schoolId }).lean();
  if (!old) return res.status(404).json({ error: 'Book not found.' });
  const filename = clean(req.body.filename) || 'book.pdf';
  const contentType = String(req.body.contentType || '').toLowerCase();
  const size = Number(req.body.size || 0);
  if (!/\.pdf$/i.test(filename) || contentType !== 'application/pdf') return res.status(400).json({ error: 'Only PDF files are allowed.' });
  if (!size || size < 1) return res.status(400).json({ error: 'Choose a PDF file to upload.' });
  if (Number.isFinite(storage.MAX_BYTES) && size > storage.MAX_BYTES) return res.status(400).json({ error: `The PDF is larger than ${Math.round(storage.MAX_BYTES / (1024 * 1024))} MB.` });
  const signed = await storage.presignBookUpload({ filename, contentType, size, schoolId: req.user.schoolId });
  res.json(signed);
}));

router.post('/books/finalize', auth, teacherOnly, h(async (req, res) => {
  if (!storage.isR2()) return res.status(400).json({ error: 'Direct upload is not configured.', code: 'DIRECT_UPLOAD_UNAVAILABLE' });
  const classId = Number(req.body.classId), subjectId = Number(req.body.subjectId);
  const key = String(req.body.key || '');
  const meta = cleanMeta(req.body);
  if (!meta.title) return res.status(400).json({ error: 'Enter a book title.' });
  if (!key.startsWith(`books/school-${req.user.schoolId}/`)) return res.status(400).json({ error: 'Invalid upload key.' });
  const scope = await validateScope(req, { classId, subjectId });
  if (!scope) return res.status(404).json({ error: 'Choose a class and subject from your school.' });
  const head = await storage.head(key);
  if (!head) return res.status(400).json({ error: 'Uploaded file was not found. Please upload again.' });
  const size = Number(head.ContentLength || head.contentLength || 0);
  if (Number.isFinite(storage.MAX_BYTES) && size > storage.MAX_BYTES) {
    await storage.remove(key);
    return res.status(400).json({ error: `The PDF is larger than ${Math.round(storage.MAX_BYTES / (1024 * 1024))} MB.` });
  }
  // Basic PDF signature check by reading first bytes.
  const okPdf = await storage.isPdf(key);
  if (!okPdf) { await storage.remove(key); return res.status(400).json({ error: 'That file is not a valid PDF.' }); }

  const book = await Book.create({
    school_id: req.user.schoolId, class_subject_id: scope.cs.id, title: meta.title,
    author: meta.author, edition: meta.edition, year: meta.year, file_key: key,
    file_name: clean(req.body.fileName) || path.basename(key), file_size: size || null,
    page_count: meta.pageCount, uploaded_by: req.user.id
  });
  Promise.resolve()
    .then(() => ai.indexBook({ bookId: book.id, fileUrl: '/api/books/' + book.id + '/file', classId, subjectId }))
    .catch(() => {});
  res.status(201).json(book.toJSON());
}));

// Legacy/local multipart upload (kept for local dev/tests and small-file fallback).
router.post('/books', auth, teacherOnly, storage.upload.single('file'), h(async (req, res) => {
  const classId = Number(req.body.classId), subjectId = Number(req.body.subjectId);
  const meta = cleanMeta(req.body);
  if (!req.file) return res.status(400).json({ error: 'Choose a PDF file to upload.' });
  const localKey = req.file.filename;
  const isPdf = await storage.isPdf(localKey);
  if (!isPdf) { await storage.remove(localKey); return res.status(400).json({ error: 'That file is not a valid PDF.' }); }
  if (!meta.title) { await storage.remove(localKey); return res.status(400).json({ error: 'Enter a book title.' }); }
  const scope = await validateScope(req, { classId, subjectId });
  if (!scope) { await storage.remove(localKey); return res.status(404).json({ error: 'Choose a class and subject from your school.' }); }
  const fileKey = await storage.save(req.file);
  const book = await Book.create({
    school_id: req.user.schoolId, class_subject_id: scope.cs.id, title: meta.title,
    author: meta.author, edition: meta.edition, year: meta.year, file_key: fileKey,
    file_name: clean(req.file.originalname), file_size: req.file.size,
    page_count: meta.pageCount, uploaded_by: req.user.id
  });
  Promise.resolve()
    .then(() => ai.indexBook({ bookId: book.id, fileUrl: '/api/books/' + book.id + '/file', classId, subjectId }))
    .catch(() => {});
  res.status(201).json(book.toJSON());
}));

router.get('/books/:id/file', auth, teacherOnly, h(async (req, res) => {
  const book = await Book.findOne({ id: +req.params.id, school_id: req.user.schoolId }).lean();
  if (!book) return res.status(404).json({ error: 'Book file not found.' });
  const exists = await storage.exists(book.file_key);
  if (!exists) return res.status(404).json({ error: 'Book file not found.' });
  const name = path.basename(String(book.file_name || 'book.pdf')).replace(/"/g, '');
  if (storage.isR2()) {
    const url = await storage.signedBookUrl(book.file_key, { filename: name, download: false });
    return res.redirect(302, url);
  }
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', 'inline; filename="' + name + '"');
  const stream = await storage.read(book.file_key);
  stream.pipe(res);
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
  if (!old) { if (req.file) await storage.remove(req.file.filename); return res.status(404).json({ error: 'Book not found.' }); }
  if (req.file) {
    const okPdf = await storage.isPdf(req.file.filename);
    if (!okPdf) { await storage.remove(req.file.filename); return res.status(400).json({ error: 'That file is not a valid PDF.' }); }
  }
  const meta = cleanMeta(req.body);
  const update = {
    title: meta.title || old.title,
    author: req.body.author !== undefined ? meta.author : old.author,
    edition: req.body.edition !== undefined ? meta.edition : old.edition,
    year: req.body.year !== undefined ? meta.year : old.year,
    page_count: req.body.pageCount ? meta.pageCount : old.page_count
  };
  if (req.file) {
    update.file_key = await storage.save(req.file);
    update.file_name = clean(req.file.originalname);
    update.file_size = req.file.size;
  }
  const book = await Book.findOneAndUpdate({ id }, update, { new: true }).lean();
  if (req.file) await storage.remove(old.file_key);
  res.json(book);
}));

// Presigned replace for R2: client uploads new PDF to R2, then calls this endpoint.
router.post('/books/:id/replace-finalize', auth, teacherOnly, h(async (req, res) => {
  if (!storage.isR2()) return res.status(400).json({ error: 'Direct upload is not configured.', code: 'DIRECT_UPLOAD_UNAVAILABLE' });
  const id = +req.params.id;
  const old = await Book.findOne({ id, school_id: req.user.schoolId }).lean();
  if (!old) return res.status(404).json({ error: 'Book not found.' });
  const key = String(req.body.key || '');
  if (!key.startsWith(`books/school-${req.user.schoolId}/`)) return res.status(400).json({ error: 'Invalid upload key.' });
  const head = await storage.head(key);
  if (!head) return res.status(400).json({ error: 'Uploaded file was not found. Please upload again.' });
  const okPdf = await storage.isPdf(key);
  if (!okPdf) { await storage.remove(key); return res.status(400).json({ error: 'That file is not a valid PDF.' }); }
  const meta = cleanMeta(req.body);
  const update = {
    file_key: key,
    file_name: clean(req.body.fileName) || path.basename(key),
    file_size: Number(head.ContentLength || head.contentLength || 0) || old.file_size,
  };
  if (req.body.title !== undefined) update.title = meta.title || old.title;
  if (req.body.author !== undefined) update.author = meta.author;
  if (req.body.edition !== undefined) update.edition = meta.edition;
  if (req.body.year !== undefined) update.year = meta.year;
  if (req.body.pageCount !== undefined) update.page_count = meta.pageCount;
  const book = await Book.findOneAndUpdate({ id }, update, { new: true }).lean();
  if (old.file_key && old.file_key !== key) await storage.remove(old.file_key);
  res.json(book);
}));

router.delete('/books/:id', auth, teacherOnly, h(async (req, res) => {
  const book = await Book.findOne({ id: +req.params.id, school_id: req.user.schoolId }).lean();
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  await Book.deleteOne({ id: book.id });
  await storage.remove(book.file_key);
  res.json({ ok: true });
}));

module.exports = router;
