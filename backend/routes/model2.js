const express = require('express');
const { Book, Class, Subject, ClassSubject, Module, Lesson, Model2Session } = require('../models');
const storage = require('../storage');
const m2 = require('../lib/model2-client');
const { auth, teacherOnly } = require('../middleware/auth');
const { h, clean, classNoFromName } = require('../lib/helpers');

const router = express.Router();

const SUPPORTED_OCR = new Set(['auto', 'ori', 'eng', 'hin', 'ben', 'tam', 'tel']);
const SUPPORTED_LANG = new Set(['or', 'en', 'hi', 'sat']);

function sendM2Error(res, e) {
  const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 502;
  return res.status(status).json({ error: e.message || 'Model 2 request failed.', code: e.code || 'MODEL2_ERROR' });
}

async function readStreamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function getBookScope(bookId, schoolId) {
  const id = Number(bookId);
  if (!Number.isInteger(id) || id <= 0) return { error: { status: 400, message: 'Invalid book.' } };
  const book = await Book.findOne({ id, school_id: schoolId }).lean();
  if (!book) return { error: { status: 404, message: 'Book not found.' } };
  const cs = await ClassSubject.findOne({ id: book.class_subject_id }).lean();
  const cls = cs ? await Class.findOne({ id: cs.class_id, school_id: schoolId }).lean() : null;
  const subj = cs ? await Subject.findOne({ id: cs.subject_id, school_id: schoolId }).lean() : null;
  return { book, cs, cls, subj, classNo: cls ? classNoFromName(cls.name) : null };
}

function summarizeBook(book, remote = null) {
  const chapters = remote?.chapters || [];
  const preparedNumbers = chapters.length
    ? chapters.map(c => Number(c.number)).filter(Number.isInteger).sort((a, b) => a - b)
    : (book.model2_prepared_chapters || []);
  return {
    bookId: book.id,
    title: book.title,
    model2BookId: book.model2_book_id || null,
    status: remote?.status || book.model2_status || 'none',
    ocrLang: remote?.language || book.model2_ocr_lang || 'auto',
    pages: remote?.pages || book.page_count || null,
    error: remote?.error || book.model2_error || null,
    lowTextPages: remote?.low_text_pages || [],
    unlocatedChapters: remote?.unlocated_chapters || [],
    outline: remote?.outline || book.model2_outline || [],
    preparedChapters: preparedNumbers,
    chapters,
    importedModules: book.model2_imported_modules || {},
    updatedAt: book.model2_updated_at || null
  };
}

/* ---------- Service health ---------- */
router.get('/status', auth, h(async (_req, res) => {
  res.json(await m2.health());
}));

/* ---------- Extract chapters (reads contents pages) ---------- */
router.post('/books/:id/extract', auth, teacherOnly, h(async (req, res) => {
  const scope = await getBookScope(req.params.id, req.user.schoolId);
  if (scope.error) return res.status(scope.error.status).json({ error: scope.error.message });
  const { book } = scope;
  const ocrLang = SUPPORTED_OCR.has(String(req.body?.ocrLang || 'auto')) ? String(req.body?.ocrLang || 'auto') : 'auto';

  const exists = await storage.exists(book.file_key);
  if (!exists) return res.status(404).json({ error: 'Book PDF file not found in storage.' });

  let started;
  try {
    const stream = await storage.read(book.file_key);
    const buffer = await readStreamToBuffer(stream);
    started = await m2.uploadBookChaptersFirst({
      buffer,
      filename: book.file_name || 'book.pdf',
      ocrLang
    });
  } catch (e) {
    return sendM2Error(res, e);
  }

  const update = {
    model2_book_id: started.book_id,
    model2_status: started.status || 'processing',
    model2_ocr_lang: ocrLang,
    model2_error: null,
    model2_outline: [],
    model2_prepared_chapters: [],
    model2_updated_at: new Date()
  };
  await Book.updateOne({ id: book.id }, { $set: update });
  res.status(202).json(summarizeBook({ ...book, ...update }));
}));

/* ---------- Get / refresh outline and prepared chapters ---------- */
router.get('/books/:id/outline', auth, teacherOnly, h(async (req, res) => {
  const scope = await getBookScope(req.params.id, req.user.schoolId);
  if (scope.error) return res.status(scope.error.status).json({ error: scope.error.message });
  const { book } = scope;
  if (!book.model2_book_id) return res.json(summarizeBook(book));

  const includeText = req.query.includeText !== 'false';
  try {
    const remote = await m2.getBook(book.model2_book_id, { includeText });
    const prepared = (remote.chapters || []).map(c => Number(c.number)).filter(Number.isInteger).sort((a, b) => a - b);
    await Book.updateOne(
      { id: book.id },
      {
        $set: {
          model2_status: remote.status || book.model2_status,
          model2_ocr_lang: remote.language || book.model2_ocr_lang,
          model2_error: remote.error || null,
          model2_outline: remote.outline || [],
          model2_prepared_chapters: prepared,
          model2_updated_at: new Date()
        }
      }
    );
    return res.json(summarizeBook(book, remote));
  } catch (e) {
    if (e.status === 404) {
      // Model 2 data volume was cleared or book was removed remotely; let the teacher re-extract.
      await Book.updateOne(
        { id: book.id },
        { $set: { model2_status: 'none', model2_error: 'Book is no longer cached in Model 2. Click Extract Chapters again.', model2_updated_at: new Date() } }
      );
      return res.json(summarizeBook({ ...book, model2_status: 'none', model2_error: 'Book is no longer cached in Model 2. Click Extract Chapters again.' }));
    }
    return sendM2Error(res, e);
  }
}));

/* ---------- Prepare (OCR + split) a single selected chapter ---------- */
router.post('/books/:id/chapters/:number/prepare', auth, teacherOnly, h(async (req, res) => {
  const scope = await getBookScope(req.params.id, req.user.schoolId);
  if (scope.error) return res.status(scope.error.status).json({ error: scope.error.message });
  const { book } = scope;
  const number = Number(req.params.number);
  if (!Number.isInteger(number) || number < 1) return res.status(400).json({ error: 'Invalid chapter number.' });
  if (!book.model2_book_id) return res.status(400).json({ error: 'Extract chapters from this book first.' });

  const fp = req.body?.firstPage ? Number(req.body.firstPage) : null;
  const lp = req.body?.lastPage ? Number(req.body.lastPage) : null;
  if ((fp != null) !== (lp != null) || (fp != null && (!Number.isInteger(fp) || !Number.isInteger(lp) || fp < 1 || lp < fp))) {
    return res.status(400).json({ error: 'Provide both firstPage and lastPage, with 1 <= firstPage <= lastPage.' });
  }

  let chapter;
  try {
    chapter = await m2.prepareChapter(book.model2_book_id, number, { firstPage: fp, lastPage: lp });
  } catch (e) {
    return sendM2Error(res, e);
  }

  const nextPrepared = [...new Set([...(book.model2_prepared_chapters || []), number])].sort((a, b) => a - b);
  await Book.updateOne(
    { id: book.id },
    { $set: { model2_status: 'ready', model2_error: null, model2_prepared_chapters: nextPrepared, model2_updated_at: new Date() } }
  );
  res.json({ chapter, preparedChapters: nextPrepared });
}));

/* ---------- Teacher OCR corrections ---------- */
router.patch('/books/:id/titles', auth, teacherOnly, h(async (req, res) => {
  const scope = await getBookScope(req.params.id, req.user.schoolId);
  if (scope.error) return res.status(scope.error.status).json({ error: scope.error.message });
  const { book } = scope;
  if (!book.model2_book_id) return res.status(400).json({ error: 'Extract chapters from this book first.' });
  const titles = req.body?.titles;
  if (!titles || typeof titles !== 'object' || Array.isArray(titles)) {
    return res.status(400).json({ error: 'Provide a titles object.' });
  }
  try {
    await m2.patchTitles(book.model2_book_id, titles);
    const remote = await m2.getBook(book.model2_book_id, { includeText: true });
    await Book.updateOne({ id: book.id }, { $set: { model2_outline: remote.outline || [], model2_updated_at: new Date() } });
    return res.json(summarizeBook(book, remote));
  } catch (e) {
    return sendM2Error(res, e);
  }
}));

router.put('/books/:id/sections/:sectionId/text', auth, teacherOnly, h(async (req, res) => {
  const scope = await getBookScope(req.params.id, req.user.schoolId);
  if (scope.error) return res.status(scope.error.status).json({ error: scope.error.message });
  const { book } = scope;
  if (!book.model2_book_id) return res.status(400).json({ error: 'Extract chapters from this book first.' });
  const text = String(req.body?.text || '').trim();
  if (text.length < 40) return res.status(400).json({ error: 'Section text must be at least 40 characters.' });
  try {
    await m2.putSectionText(book.model2_book_id, req.params.sectionId, text);
    return res.json({ ok: true });
  } catch (e) {
    return sendM2Error(res, e);
  }
}));

/* ---------- Helper: save prepared chapter sections into MongoDB (with optional auto Odia -> Ol Chiki) ---------- */
async function importPreparedChapter({ book, subj, classNo, number, chapter, requestedIds, includeActivities, titleOverride, autoTranslateToOlChiki }) {
  const sections = (chapter.sections || []).filter(s => {
    if (requestedIds && requestedIds.size) return requestedIds.has(String(s.id));
    if (s.kind === 'teacher_note') return false;
    return includeActivities || s.kind === 'content';
  }).filter(s => clean(s.text).length > 0);

  if (!sections.length) {
    throw Object.assign(new Error('Select at least one section with readable text to save.'), { status: 400 });
  }

  let translatedTexts = null;
  let translationProvider = '';
  let translationError = null;
  if (autoTranslateToOlChiki) {
    try {
      const tr = await m2.translateTexts({
        texts: sections.map(s => String(s.text || '').trim()),
        sourceLang: 'ory_Orya',
        targetLang: 'sat_Olck',
        bookId: book.model2_book_id,
        sectionIds: sections.map(s => String(s.id || ''))
      });
      if (tr?.translated && Array.isArray(tr.texts) && tr.texts.length === sections.length) {
        translatedTexts = tr.texts;
        translationProvider = tr.provider || '';
      } else {
        translationError = tr?.error || 'Auto-translation is not available right now.';
      }
    } catch (e) {
      translationError = e.message || 'Auto-translation failed.';
    }
  }

  const subjectName = clean(subj.name);
  const chapterTitle = clean(titleOverride || chapter.title) || `Chapter ${number}`;

  let mod = await Module.findOne({ class_no: classNo, subject: subjectName, chapter_no: number });
  if (!mod) {
    mod = await Module.create({
      class_no: classNo,
      subject: subjectName,
      title: chapterTitle,
      chapter_no: number,
      sort_order: number
    });
  } else {
    mod.title = chapterTitle;
    await mod.save();
  }

  // Upsert topics by title (preserving Santali audio on existing lessons when titles match).
  const existing = await Lesson.find({ module_id: mod.id }).sort({ position: 1, id: 1 }).lean();
  const byTitle = new Map(existing.map(l => [clean(l.title).toLowerCase(), l]));
  let maxPos = existing.reduce((m, l) => Math.max(m, Number(l.position || 0)), 0);
  const saved = [];

  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    const title = clean(s.title) || `Topic ${i + 1}`;
    const originalText = String(s.text || '').trim();
    const olChikiText = translatedTexts ? String(translatedTexts[i] || '').trim() : '';
    const content = olChikiText || originalText;
    const hit = byTitle.get(title.toLowerCase());
    const fields = {
      title,
      content,
      odia_content: originalText,
      ...(olChikiText ? { ol_chiki_content: olChikiText, translation_provider: translationProvider } : {})
    };
    if (hit) {
      await Lesson.updateOne({ id: hit.id }, { $set: fields });
      saved.push({ id: hit.id, title, position: hit.position, updated: true, hasOlChiki: !!olChikiText, olChikiText, originalText });
    } else {
      maxPos += 1;
      const created = await Lesson.create({ module_id: mod.id, position: maxPos, ...fields });
      saved.push({ id: created.id, title: created.title, position: created.position, updated: false, hasOlChiki: !!olChikiText, olChikiText, originalText });
    }
  }

  const importedModules = { ...(book.model2_imported_modules || {}), [String(number)]: mod.id };
  await Book.updateOne({ id: book.id }, { $set: { model2_imported_modules: importedModules, model2_updated_at: new Date() } });

  return {
    ok: true,
    moduleId: mod.id,
    classNo,
    subject: subjectName,
    chapterNo: number,
    title: mod.title,
    lessonsCount: saved.length,
    translated: !!translatedTexts,
    translationProvider: translationProvider || null,
    translationError,
    lessons: saved
  };
}

/* ---------- Save extracted chapter/sections into MongoDB (Module + Lesson) ---------- */
router.post('/books/:id/chapters/:number/import-lesson', auth, teacherOnly, h(async (req, res) => {
  const scope = await getBookScope(req.params.id, req.user.schoolId);
  if (scope.error) return res.status(scope.error.status).json({ error: scope.error.message });
  const { book, subj, classNo } = scope;
  const number = Number(req.params.number);
  if (!Number.isInteger(number) || number < 1) return res.status(400).json({ error: 'Invalid chapter number.' });
  if (!book.model2_book_id) return res.status(400).json({ error: 'Extract chapters from this book first.' });
  if (!subj || !Number.isInteger(classNo) || classNo <= 0) {
    return res.status(400).json({ error: 'This book needs a numbered class and subject before saving lessons.' });
  }

  let remote;
  try {
    remote = await m2.getBook(book.model2_book_id, { includeText: true });
  } catch (e) {
    return sendM2Error(res, e);
  }

  const chapter = (remote.chapters || []).find(c => Number(c.number) === number);
  if (!chapter) return res.status(404).json({ error: 'Prepare this chapter first before saving it as a lesson.' });

  const requestedIds = Array.isArray(req.body?.sectionIds) ? new Set(req.body.sectionIds.map(String)) : null;
  const includeActivities = !!req.body?.includeActivities;
  const autoTranslateToOlChiki = req.body?.toOlChiki === true || (req.body?.language === 'sat');

  try {
    const out = await importPreparedChapter({
      book, subj, classNo, number, chapter, requestedIds, includeActivities,
      titleOverride: req.body?.title, autoTranslateToOlChiki
    });
    res.json(out);
  } catch (e) {
    return sendM2Error(res, e);
  }
}));

/* ---------- One-click automatic pipeline: prepare -> translate to Ol Chiki -> save -> start teaching ---------- */
router.post('/books/:id/chapters/:number/auto-teach', auth, teacherOnly, h(async (req, res) => {
  const scope = await getBookScope(req.params.id, req.user.schoolId);
  if (scope.error) return res.status(scope.error.status).json({ error: scope.error.message });
  const { book, subj, classNo } = scope;
  const number = Number(req.params.number);
  if (!Number.isInteger(number) || number < 1) return res.status(400).json({ error: 'Invalid chapter number.' });
  if (!book.model2_book_id) return res.status(400).json({ error: 'Extract chapters from this book first.' });

  const language = String(req.body?.language || 'sat');
  if (!SUPPORTED_LANG.has(language)) return res.status(400).json({ error: 'Unsupported teaching language.' });
  const includeActivities = !!req.body?.includeActivities;
  const requestedSectionIds = Array.isArray(req.body?.sectionIds) ? req.body.sectionIds.map(String).filter(Boolean) : [];
  const fp = req.body?.firstPage ? Number(req.body.firstPage) : null;
  const lp = req.body?.lastPage ? Number(req.body.lastPage) : null;

  let chapter;
  try {
    const remote = await m2.getBook(book.model2_book_id, { includeText: true });
    chapter = (remote.chapters || []).find(c => Number(c.number) === number);
    if (!chapter || (fp && lp)) {
      chapter = await m2.prepareChapter(book.model2_book_id, number, { firstPage: fp, lastPage: lp });
      const nextPrepared = [...new Set([...(book.model2_prepared_chapters || []), number])].sort((a, b) => a - b);
      await Book.updateOne(
        { id: book.id },
        { $set: { model2_status: 'ready', model2_error: null, model2_prepared_chapters: nextPrepared, model2_updated_at: new Date() } }
      );
      book.model2_prepared_chapters = nextPrepared;
    }
  } catch (e) {
    return sendM2Error(res, e);
  }

  // Automatically save extracted chapter (+ auto Ol Chiki translation when teaching in Santali) into MongoDB.
  let importInfo = null;
  if (subj && Number.isInteger(classNo) && classNo > 0) {
    try {
      importInfo = await importPreparedChapter({
        book, subj, classNo, number, chapter,
        requestedIds: requestedSectionIds.length ? new Set(requestedSectionIds) : null,
        includeActivities,
        titleOverride: req.body?.title,
        autoTranslateToOlChiki: language === 'sat'
      });
    } catch (e) {
      // Non-fatal: still let the live AI session run if Mongo lesson import failed on empty filter.
      importInfo = { ok: false, error: e.message, translated: false, translationProvider: null };
    }
  }

  let started;
  try {
    started = await m2.startSession({
      model2BookId: book.model2_book_id,
      chapterIds: requestedSectionIds.length ? [] : [`ch${number}`],
      sectionIds: requestedSectionIds,
      language,
      includeActivities
    });
  } catch (e) {
    return sendM2Error(res, e);
  }

  const rec = await Model2Session.create({
    school_id: req.user.schoolId,
    user_id: req.user.id,
    book_id: book.id,
    model2_book_id: book.model2_book_id,
    model2_session_id: started.session_id,
    chapter_number: number,
    chapter_title: started.plan?.title || chapter.title || `Chapter ${number}`,
    language: started.plan?.language || language,
    module_id: importInfo?.moduleId || book.model2_imported_modules?.[String(number)] || null,
    status: 'active'
  });

  res.status(201).json({
    sessionId: rec.id,
    model2SessionId: rec.model2_session_id,
    bookId: book.id,
    bookTitle: book.title,
    chapterNumber: number,
    chapterTitle: rec.chapter_title,
    language: rec.language,
    plan: started.plan,
    moduleId: importInfo?.moduleId || null,
    lessonsCount: importInfo?.lessonsCount || 0,
    translated: !!importInfo?.translated,
    translationProvider: importInfo?.translationProvider || null,
    translationError: importInfo?.translationError || null
  });
}));

/* ---------- HDF5 (.h5) knowledge file inspection & download ---------- */
router.get('/books/:id/h5', auth, teacherOnly, h(async (req, res) => {
  const scope = await getBookScope(req.params.id, req.user.schoolId);
  if (scope.error) return res.status(scope.error.status).json({ error: scope.error.message });
  if (!scope.book.model2_book_id) return res.json({ exists: false, size_bytes: 0, chapters: 0, sections: 0, ol_chiki_sections: 0 });
  try {
    return res.json(await m2.getH5Info(scope.book.model2_book_id));
  } catch (e) {
    return sendM2Error(res, e);
  }
}));

router.get('/books/:id/export-h5', auth, teacherOnly, h(async (req, res) => {
  const scope = await getBookScope(req.params.id, req.user.schoolId);
  if (scope.error) return res.status(scope.error.status).json({ error: scope.error.message });
  if (!scope.book.model2_book_id) return res.status(400).json({ error: 'Extract chapters from this book first.' });
  try {
    const buf = await m2.exportH5(scope.book.model2_book_id);
    const safeName = String(scope.book.title || `book-${scope.book.id}`).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80);
    res.setHeader('Content-Type', 'application/x-hdf5');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.h5"`);
    res.setHeader('Content-Length', buf.length);
    return res.send(buf);
  } catch (e) {
    return sendM2Error(res, e);
  }
}));

/* ---------- Start interactive Model 2 AI teaching session ---------- */
router.post('/books/:id/chapters/:number/start-session', auth, teacherOnly, h(async (req, res) => {
  const scope = await getBookScope(req.params.id, req.user.schoolId);
  if (scope.error) return res.status(scope.error.status).json({ error: scope.error.message });
  const { book } = scope;
  const number = Number(req.params.number);
  if (!Number.isInteger(number) || number < 1) return res.status(400).json({ error: 'Invalid chapter number.' });
  if (!book.model2_book_id) return res.status(400).json({ error: 'Extract chapters from this book first.' });

  const language = req.body?.language ? String(req.body.language) : undefined;
  if (language && !SUPPORTED_LANG.has(language)) {
    return res.status(400).json({ error: 'Unsupported teaching language.' });
  }
  const sectionIds = Array.isArray(req.body?.sectionIds) ? req.body.sectionIds.map(String).filter(Boolean) : [];
  const includeActivities = !!req.body?.includeActivities;

  let started;
  try {
    started = await m2.startSession({
      model2BookId: book.model2_book_id,
      chapterIds: sectionIds.length ? [] : [`ch${number}`],
      sectionIds,
      language,
      includeActivities
    });
  } catch (e) {
    return sendM2Error(res, e);
  }

  const importedId = book.model2_imported_modules?.[String(number)] || null;
  const rec = await Model2Session.create({
    school_id: req.user.schoolId,
    user_id: req.user.id,
    book_id: book.id,
    model2_book_id: book.model2_book_id,
    model2_session_id: started.session_id,
    chapter_number: number,
    chapter_title: started.plan?.title || `Chapter ${number}`,
    language: started.plan?.language || language || 'en',
    module_id: importedId,
    status: 'active'
  });

  res.status(201).json({
    sessionId: rec.id,
    model2SessionId: rec.model2_session_id,
    bookId: book.id,
    bookTitle: book.title,
    chapterNumber: number,
    chapterTitle: rec.chapter_title,
    language: rec.language,
    plan: started.plan
  });
}));

/* ---------- Interactive session management (school-scoped) ---------- */
async function loadOwnedSession(sid, user) {
  const id = Number(sid);
  if (!Number.isInteger(id) || id <= 0) return { error: { status: 400, message: 'Invalid session.' } };
  const rec = await Model2Session.findOne({ id, school_id: user.schoolId }).lean();
  if (!rec) return { error: { status: 404, message: 'Teaching session not found.' } };
  if (user.role !== 'admin' && rec.user_id !== user.id && user.role !== 'teacher') {
    return { error: { status: 403, message: 'You cannot access this session.' } };
  }
  return { rec };
}

router.get('/sessions', auth, h(async (req, res) => {
  const filter = { school_id: req.user.schoolId };
  if (req.query.bookId) filter.book_id = Number(req.query.bookId);
  if (req.user.role === 'student') filter.user_id = req.user.id;
  const rows = await Model2Session.find(filter).sort({ updated_at: -1, id: -1 }).limit(30).lean();
  res.json(rows);
}));

router.get('/sessions/:sid', auth, h(async (req, res) => {
  const owned = await loadOwnedSession(req.params.sid, req.user);
  if (owned.error) return res.status(owned.error.status).json({ error: owned.error.message });
  const book = await Book.findOne({ id: owned.rec.book_id, school_id: req.user.schoolId }).select('id title file_name -_id').lean();
  try {
    const remote = await m2.getSession(owned.rec.model2_session_id);
    if (remote.state === 'finished' && owned.rec.status !== 'finished') {
      await Model2Session.updateOne({ id: owned.rec.id }, { $set: { status: 'finished', updated_at: new Date() } });
      owned.rec.status = 'finished';
    }
    return res.json({ session: owned.rec, book: book || null, remote });
  } catch (e) {
    return sendM2Error(res, e);
  }
}));

router.post('/sessions/:sid/next', auth, h(async (req, res) => {
  const owned = await loadOwnedSession(req.params.sid, req.user);
  if (owned.error) return res.status(owned.error.status).json({ error: owned.error.message });
  try {
    const ev = await m2.nextStep(owned.rec.model2_session_id);
    const status = ev?.type === 'recap' ? 'finished' : 'active';
    await Model2Session.updateOne({ id: owned.rec.id }, { $set: { status, updated_at: new Date() } });
    return res.json(ev);
  } catch (e) {
    return sendM2Error(res, e);
  }
}));

router.post('/sessions/:sid/answer', auth, h(async (req, res) => {
  const owned = await loadOwnedSession(req.params.sid, req.user);
  if (owned.error) return res.status(owned.error.status).json({ error: owned.error.message });
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Enter your answer.' });
  try {
    const ev = await m2.submitAnswer(owned.rec.model2_session_id, text);
    await Model2Session.updateOne({ id: owned.rec.id }, { $set: { updated_at: new Date() } });
    return res.json(ev);
  } catch (e) {
    return sendM2Error(res, e);
  }
}));

router.post('/sessions/:sid/doubt', auth, h(async (req, res) => {
  const owned = await loadOwnedSession(req.params.sid, req.user);
  if (owned.error) return res.status(owned.error.status).json({ error: owned.error.message });
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Enter your question.' });
  try {
    const ev = await m2.askDoubt(owned.rec.model2_session_id, text);
    await Model2Session.updateOne({ id: owned.rec.id }, { $set: { updated_at: new Date() } });
    return res.json(ev);
  } catch (e) {
    return sendM2Error(res, e);
  }
}));

router.post('/sessions/:sid/recap', auth, h(async (req, res) => {
  const owned = await loadOwnedSession(req.params.sid, req.user);
  if (owned.error) return res.status(owned.error.status).json({ error: owned.error.message });
  try {
    const ev = await m2.getRecap(owned.rec.model2_session_id);
    await Model2Session.updateOne({ id: owned.rec.id }, { $set: { status: 'finished', updated_at: new Date() } });
    return res.json(ev);
  } catch (e) {
    return sendM2Error(res, e);
  }
}));

module.exports = router;
