const express = require('express');
const path = require('path');
const {
  Class, Subject, ClassSubject, Book, Module, Classroom, Attempt, MasterHistory, User
} = require('../models');
const storage = require('../storage');
const covers = require('../covers');
const { auth, teacherOnly } = require('../middleware/auth');
const { h, clean, classDisplayName, classNoFromName, ciEqual, escapeRegex, effectiveCover, logHistory } = require('../lib/helpers');

const router = express.Router();
const owned = (Model, id, school) => Model.findOne({ id, school_id: school }).lean();
const slugCode = name => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || null;

/* ---------- Grouped master data (classes -> subjects -> books) ---------- */
async function groupedMaster(schoolId) {
  const classes = await Class.find({ school_id: schoolId }).sort({ id: 1 }).lean();
  const csRows = await ClassSubject.find({ class_id: { $in: classes.map(c => c.id) } }).lean();
  const subjects = await Subject.find({ id: { $in: csRows.map(r => r.subject_id) } }).lean();
  const bySubject = Object.fromEntries(subjects.map(s => [s.id, s]));
  const books = await Book.find({ school_id: schoolId, class_subject_id: { $in: csRows.map(r => r.id) } })
    .sort({ created_at: -1, id: -1 }).lean();
  const booksByCs = {};
  for (const b of books) (booksByCs[b.class_subject_id] ||= []).push({
    id: b.id, title: b.title, file_name: b.file_name, file_size: b.file_size, created_at: b.created_at
  });

  return classes.map(c => {
    const no = classNoFromName(c.name);
    const rows = csRows.filter(r => r.class_id === c.id)
      .sort((a, b) => (a.sort_order - b.sort_order) || a.id - b.id);
    return {
      id: c.id, name: c.name, no, last_used_at: c.last_used_at, use_count: c.use_count,
      subjects: rows.map(r => {
        const s = bySubject[r.subject_id] || {};
        const list = booksByCs[r.id] || [];
        return {
          id: r.id, subjectId: r.subject_id, name: s.name, code: s.code,
          category: s.category || null, odia_name: s.odia_name || null, description: s.description || null,
          subject_textbook: s.textbook || null, subject_active: s.active !== false,
          cover_image: effectiveCover(no, s.code, r.cover_image),
          book_count: list.length, books: list,
          academic_year: r.academic_year || null, is_mandatory: r.is_mandatory !== false,
          is_language_option: !!r.is_language_option, active: r.active !== false,
          textbook: r.textbook || s.textbook || null
        };
      })
    };
  });
}

/* ---------- Subject cards for one class ---------- */
// Every subject of one class with its effective cover and book/chapter counts.
router.get('/classes/:classId/subjects', auth, h(async (req, res) => {
  const classId = Number(req.params.classId);
  if (!Number.isInteger(classId) || classId <= 0) return res.status(400).json({ error: 'Choose a class.' });
  const cls = await Class.findOne({ id: classId, school_id: req.user.schoolId }).lean();
  if (!cls) return res.status(404).json({ error: 'Class not found.' });
  const no = classNoFromName(cls.name);
  const rows = await ClassSubject.find({ class_id: classId }).sort({ sort_order: 1, id: 1 }).lean();
  const subjects = await Subject.find({ id: { $in: rows.map(r => r.subject_id) } }).lean();
  const byId = Object.fromEntries(subjects.map(s => [s.id, s]));
  const bookCounts = await Book.aggregate([
    { $match: { class_subject_id: { $in: rows.map(r => r.id) } } },
    { $group: { _id: '$class_subject_id', n: { $sum: 1 } } }
  ]);
  const booksByCs = Object.fromEntries(bookCounts.map(b => [b._id, b.n]));
  const chapterBySubject = {};
  for (const s of subjects) {
    chapterBySubject[s.id] = await Module.countDocuments({
      class_no: no || 0, subject: new RegExp('^' + String(s.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i')
    });
  }
  const out = rows.map(r => {
    const s = byId[r.subject_id] || {};
    return {
      classSubjectId: r.id, subjectId: r.subject_id, name: s.name, code: s.code,
      category: s.category || null, odia_name: s.odia_name || null, description: s.description || null,
      subjectTextbook: s.textbook || null, subjectActive: s.active !== false,
      active: r.active !== false,
      coverImage: effectiveCover(no, s.code, r.cover_image),
      hasBook: (booksByCs[r.id] || 0) > 0, bookCount: booksByCs[r.id] || 0,
      chapterCount: chapterBySubject[r.subject_id] || 0,
      sortOrder: r.sort_order,
      academicYear: r.academic_year || null, mandatory: r.is_mandatory !== false,
      languageOption: !!r.is_language_option, textbook: r.textbook || s.textbook || null
    };
  }).sort((a, b) => (a.sortOrder - b.sortOrder) || String(a.name).localeCompare(String(b.name)) || a.classSubjectId - b.classSubjectId);
  const includeInactive = String(req.query.includeInactive || '') === '1';
  res.json(includeInactive ? out : out.filter(x => x.active && x.subjectActive));
}));

/* ---------- Classes ---------- */
router.get('/classes', auth, teacherOnly, h(async (req, res) => {
  const rows = await Class.find({ school_id: req.user.schoolId }).sort({ id: 1 }).lean();
  const counts = await ClassSubject.aggregate([
    { $match: { class_id: { $in: rows.map(r => r.id) } } },
    { $group: { _id: '$class_id', n: { $sum: 1 } } }
  ]);
  const byId = Object.fromEntries(counts.map(c => [c._id, c.n]));
  res.json(rows.map(r => ({ ...r, no: classNoFromName(r.name), subject_count: byId[r.id] || 0 })));
}));

router.post('/classes', auth, teacherOnly, h(async (req, res) => {
  const name = classDisplayName(req.body.name);
  if (!name || name.length > 40) return res.status(400).json({ error: 'Enter a class name (max 40 characters).' });
  if (await Class.findOne({ school_id: req.user.schoolId, ...ciEqual('name', name) }).lean())
    return res.status(409).json({ error: 'That class already exists.' });
  const row = await Class.create({ school_id: req.user.schoolId, name });
  await logHistory(req.user, 'added', 'class', name, name, {});
  res.status(201).json({ ...row.toJSON(), no: classNoFromName(name), subject_count: 0 });
}));

router.put('/classes/:id', auth, teacherOnly, h(async (req, res) => {
  const id = +req.params.id, name = classDisplayName(req.body.name);
  if (!Number.isInteger(id) || !name || name.length > 40) return res.status(400).json({ error: 'Enter a valid class name (max 40 characters).' });
  const old = await owned(Class, id, req.user.schoolId);
  if (!old) return res.status(404).json({ error: 'Class not found.' });
  if (await Class.findOne({ school_id: req.user.schoolId, id: { $ne: id }, ...ciEqual('name', name) }).lean())
    return res.status(409).json({ error: 'That class already exists.' });
  const row = await Class.findOneAndUpdate({ id }, { name }, { new: true }).lean();
  await logHistory(req.user, 'renamed', 'class', name, name, { from: old.name });
  res.json({ ...row, no: classNoFromName(row.name) });
}));

/* Deleting a class removes the class, all of its subjects (everywhere in the school),
   their books and any chapters not in use by a classroom. */
async function deleteMasterEntities({ schoolId, user, classIds = [], subjectIds = [], csIds = [] }) {
  const uniq = v => [...new Set((Array.isArray(v) ? v : []).map(Number).filter(Number.isInteger))];
  classIds = uniq(classIds); subjectIds = uniq(subjectIds); csIds = uniq(csIds);

  const classes = classIds.length ? await Class.find({ school_id: schoolId, id: { $in: classIds } }).lean() : [];
  classIds = classes.map(c => c.id);
  const schoolClassIds = (await Class.find({ school_id: schoolId }).select('id -_id').lean()).map(c => c.id);

  const csRows = await ClassSubject.find({
    class_id: { $in: schoolClassIds },
    $or: [{ class_id: { $in: classIds } }, { subject_id: { $in: subjectIds } }, { id: { $in: csIds } }]
  }).lean();
  const allSubjectIds = uniq([...subjectIds, ...csRows.map(r => r.subject_id)]);
  const subjects = allSubjectIds.length
    ? await Subject.find({ school_id: schoolId, id: { $in: allSubjectIds } }).lean() : [];
  const allClasses = await Class.find({ school_id: schoolId }).lean();
  const className = Object.fromEntries(allClasses.map(c => [c.id, c.name]));
  const subjectName = Object.fromEntries(subjects.map(s => [s.id, s.name]));

  const books = csRows.length
    ? await Book.find({ school_id: schoolId, class_subject_id: { $in: csRows.map(r => r.id) } }).lean() : [];
  if (books.length) await Book.deleteMany({ id: { $in: books.map(b => b.id) } });

  // Chapters (modules) matching the removed class/subject pairs. Keep ones used by a classroom/history.
  const pairs = new Set();
  for (const r of csRows) pairs.add(`${classNoFromName(className[r.class_id]) || ''}|${subjectName[r.subject_id]}`);
  for (const c of classes) {
    const no = classNoFromName(c.name);
    if (!no) continue;
    for (const m of await Module.find({ class_no: no }).distinct('subject')) pairs.add(`${no}|${m}`);
  }
  for (const s of subjects) {
    for (const m of await Module.find({ subject: s.name }).distinct('class_no')) pairs.add(`${m}|${s.name}`);
  }
  const moduleIds = [];
  let keptModules = 0;
  for (const pair of pairs) {
    const [no, subject] = pair.split('|');
    if (!no || !subject) continue;
    for (const m of await Module.find({ class_no: +no, subject }).lean()) {
      const used = await Classroom.findOne({ module_id: m.id }).lean() || await Attempt.findOne({ module_id: m.id }).lean();
      if (used) keptModules++; else moduleIds.push(m.id);
    }
  }
  if (moduleIds.length) await Module.deleteMany({ id: { $in: moduleIds } });

  if (classIds.length) await Class.deleteMany({ school_id: schoolId, id: { $in: classIds } });
  if (allSubjectIds.length) await Subject.deleteMany({ school_id: schoolId, id: { $in: allSubjectIds } });

  await Promise.all(books.map(b => storage.remove(b.file_key).catch(() => {})));
  for (const c of classes) {
    await logHistory(user, 'removed', 'class', c.name, c.name, {
      subjects: csRows.filter(r => r.class_id === c.id).map(r => subjectName[r.subject_id])
    });
  }
  for (const s of subjects) await logHistory(user, 'removed', 'subject', s.name, null, {});
  return { ok: true, classes: classes.length, subjects: subjects.length, books: books.length, chapters: moduleIds.length, keptChapters: keptModules };
}

router.delete('/classes/:id', auth, teacherOnly, h(async (req, res) => {
  const id = +req.params.id;
  const c = Number.isInteger(id) ? await owned(Class, id, req.user.schoolId) : null;
  if (!c) return res.status(404).json({ error: 'Class not found.' });
  const force = String(req.query.force || '') === '1';
  const csRows = await ClassSubject.find({ class_id: id }).lean();
  const bookCount = csRows.length ? await Book.countDocuments({ class_subject_id: { $in: csRows.map(r => r.id) } }) : 0;
  const subjects = csRows.length, books = bookCount;
  if (!force && (subjects || books)) {
    return res.status(409).json({
      error: `${c.name} still has ${subjects} subject link${subjects === 1 ? '' : 's'} and ${books} book${books === 1 ? '' : 's'} attached. Deleting it will remove them too.`,
      subjects, books
    });
  }
  if (!force) {
    await Class.deleteOne({ id });
    await logHistory(req.user, 'removed', 'class', c.name, c.name, { subjects: 0, books: 0 });
    return res.json({ ok: true, subjects: 0, books: 0 });
  }
  const bookRows = csRows.length ? await Book.find({ class_subject_id: { $in: csRows.map(r => r.id) } }).lean() : [];
  if (bookRows.length) await Book.deleteMany({ id: { $in: bookRows.map(b => b.id) } });
  await ClassSubject.deleteMany({ class_id: id });
  await Class.deleteOne({ id });
  await Promise.all(bookRows.map(b => storage.remove(b.file_key).catch(() => {})));
  await logHistory(req.user, 'removed', 'class', c.name, c.name, { subjects, books, forced: true });
  res.json({ ok: true, subjects, books });
}));

/* ---------- Subjects (central directory) ---------- */
// Filters: search (name/code/Odia name), category, assignedClassId, includeInactive=1.
// `?classId` / `?class` keeps the legacy behavior of returning subject names for a class.
router.get('/subjects', auth, teacherOnly, h(async (req, res) => {
  if (req.query.classId || req.query.class) {
    let cls;
    if (req.query.classId) cls = await owned(Class, +req.query.classId, req.user.schoolId);
    else cls = await Class.findOne({ school_id: req.user.schoolId, ...ciEqual('name', 'Class ' + Number(req.query.class)) }).lean();
    if (!cls) return res.json([]);
    const csRows = await ClassSubject.find({ class_id: cls.id }).lean();
    const rows = await Subject.find({ id: { $in: csRows.map(r => r.subject_id) }, active: { $ne: false } })
      .sort({ name: 1 }).collation({ locale: 'en', strength: 2 }).lean();
    return res.json(rows.map(r => r.name));
  }

  const filter = { school_id: req.user.schoolId };
  if (String(req.query.includeInactive || '') !== '1') filter.active = { $ne: false };
  if (req.query.category) filter.category = req.query.category;
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(String(req.query.search)), 'i');
    filter.$or = [{ name: rx }, { code: rx }, { odia_name: rx }];
  }
  if (req.query.assignedClassId) {
    const cs = await ClassSubject.find({ class_id: +req.query.assignedClassId }).lean();
    filter.id = { $in: cs.map(r => r.subject_id) };
  }
  const rows = await Subject.find(filter)
    .sort({ last_used_at: -1, use_count: -1, name: 1 })
    .collation({ locale: 'en', strength: 2 }).lean();
  const counts = await ClassSubject.aggregate([
    { $match: { subject_id: { $in: rows.map(r => r.id) } } },
    { $group: { _id: '$subject_id', n: { $sum: 1 } } }
  ]);
  const byId = Object.fromEntries(counts.map(c => [c._id, c.n]));
  res.json(rows.map(s => ({ ...s, class_count: byId[s.id] || 0 })));
}));

// Classes a subject is assigned to.
router.get('/subjects/:id/classes', auth, teacherOnly, h(async (req, res) => {
  const id = +req.params.id;
  const subj = Number.isInteger(id) ? await owned(Subject, id, req.user.schoolId) : null;
  if (!subj) return res.status(404).json({ error: 'Subject not found.' });
  const links = await ClassSubject.find({ subject_id: id }).lean();
  const classes = await Class.find({ id: { $in: links.map(l => l.class_id) }, school_id: req.user.schoolId }).sort({ id: 1 }).lean();
  res.json(classes.map(c => {
    const link = links.find(l => l.class_id === c.id) || {};
    return {
      id: c.id, name: c.name, no: classNoFromName(c.name), classSubjectId: link.id || null,
      academic_year: link.academic_year || null, is_mandatory: link.is_mandatory !== false, active: link.active !== false
    };
  }));
}));

router.post('/subjects', auth, teacherOnly, h(async (req, res) => {
  const name = clean(req.body.name);
  if (!name || name.length > 40) return res.status(400).json({ error: 'Enter a subject name (max 40 characters).' });
  if (await Subject.findOne({ school_id: req.user.schoolId, ...ciEqual('name', name) }).lean())
    return res.status(409).json({ error: 'That subject already exists.' });
  const row = await Subject.create({
    school_id: req.user.schoolId,
    name,
    code: clean(req.body.code) || slugCode(name),
    odia_name: clean(req.body.odia_name) || null,
    category: clean(req.body.category) || 'Other',
    description: clean(req.body.description) || null,
    textbook: clean(req.body.textbook) || null,
    active: req.body.active !== false
  });
  await logHistory(req.user, 'added', 'subject', name, null, {});
  res.status(201).json(row.toJSON());
}));

router.put('/subjects/:id', auth, teacherOnly, h(async (req, res) => {
  const id = +req.params.id, name = clean(req.body.name);
  if (!Number.isInteger(id) || !name || name.length > 40) return res.status(400).json({ error: 'Enter a valid subject name (max 40 characters).' });
  const old = await owned(Subject, id, req.user.schoolId);
  if (!old) return res.status(404).json({ error: 'Subject not found.' });
  if (await Subject.findOne({ school_id: req.user.schoolId, id: { $ne: id }, ...ciEqual('name', name) }).lean())
    return res.status(409).json({ error: 'That subject already exists.' });
  const update = { name };
  for (const key of ['odia_name', 'code', 'category', 'description', 'textbook']) {
    if (req.body[key] !== undefined) update[key] = clean(req.body[key]) || null;
  }
  if (req.body.active !== undefined) update.active = !!req.body.active;
  const row = await Subject.findOneAndUpdate({ id }, update, { new: true }).lean();
  if (old.name !== name) await logHistory(req.user, 'renamed', 'subject', name, null, { from: old.name });
  res.json(row);
}));

// Activate / deactivate without deleting anything.
router.patch('/subjects/:id', auth, teacherOnly, h(async (req, res) => {
  const id = +req.params.id;
  const subj = Number.isInteger(id) ? await owned(Subject, id, req.user.schoolId) : null;
  if (!subj) return res.status(404).json({ error: 'Subject not found.' });
  const active = req.body.active !== undefined ? !!req.body.active : !subj.active;
  const row = await Subject.findOneAndUpdate({ id }, { active }, { new: true }).lean();
  await logHistory(req.user, active ? 'activated' : 'deactivated', 'subject', row.name, null, {});
  res.json(row);
}));

router.delete('/subjects/:id', auth, teacherOnly, h(async (req, res) => {
  const id = +req.params.id, s = Number.isInteger(id) ? await owned(Subject, id, req.user.schoolId) : null;
  if (!s) return res.status(404).json({ error: 'Subject not found.' });

  const links = await ClassSubject.find({ subject_id: id }).lean();
  const csIds = links.map(r => r.id);
  const bk = csIds.length ? await Book.countDocuments({ class_subject_id: { $in: csIds }, school_id: req.user.schoolId }) : 0;
  if (bk) return res.status(409).json({ error: 'Delete or move its books first.', code: 'HAS_BOOKS' });

  // If any chapter of this subject is used by a classroom or an assessment,
  // deleting would orphan history: offer deactivation instead.
  const schoolClasses = await Class.find({ school_id: req.user.schoolId }).lean();
  const className = Object.fromEntries(schoolClasses.map(c => [c.id, c.name]));
  for (const link of links) {
    const no = classNoFromName(className[link.class_id]);
    if (!no) continue;
    const mods = await Module.find({ class_no: no, subject: new RegExp('^' + escapeRegex(s.name) + '$', 'i') }).lean();
    if (!mods.length) continue;
    const modIds = mods.map(m => m.id);
    const used = await Classroom.findOne({ module_id: { $in: modIds } }).lean() || await Attempt.findOne({ module_id: { $in: modIds } }).lean();
    if (used) {
      return res.status(409).json({
        error: `${s.name} is used by lessons or assessments. Deactivate it instead of deleting.`,
        code: 'IN_USE'
      });
    }
  }
  res.json(await deleteMasterEntities({ schoolId: req.user.schoolId, user: req.user, subjectIds: [id] }));
}));

/* ---------- Class-subject links ---------- */
router.get('/class-subjects', auth, teacherOnly, h(async (req, res) => {
  res.json(await groupedMaster(req.user.schoolId));
}));

router.post('/class-subjects', auth, teacherOnly, h(async (req, res) => {
  const classId = Number(req.body.classId);
  if (!Number.isInteger(classId) || !await owned(Class, classId, req.user.schoolId))
    return res.status(404).json({ error: 'Class not found.' });
  const ids = [...new Set((Array.isArray(req.body.subjectIds) ? req.body.subjectIds : []).map(Number))];
  if (!ids.length || !ids.every(n => Number.isInteger(n) && n > 0)) return res.status(400).json({ error: 'Choose at least one subject.' });
  const found = await Subject.find({ school_id: req.user.schoolId, id: { $in: ids } }).lean();
  if (found.length !== ids.length) return res.status(400).json({ error: 'Some subjects do not belong to this school.' });

  const year = clean(req.body.academicYear) || null;
  const isMandatory = req.body.isMandatory !== undefined ? !!req.body.isMandatory : true;
  const isLanguageOption = !!req.body.isLanguageOption;
  const textbook = clean(req.body.textbook) || null;

  const created = [], skipped = [];
  for (const sid of ids) {
    if (await ClassSubject.findOne({ class_id: classId, subject_id: sid }).lean()) { skipped.push(sid); continue; }
    const [mx] = await ClassSubject.find({ class_id: classId }).sort({ sort_order: -1 }).limit(1).lean();
    created.push(await ClassSubject.create({
      class_id: classId, subject_id: sid, sort_order: (mx?.sort_order || 0) + 1,
      academic_year: year, is_mandatory: isMandatory, is_language_option: isLanguageOption, textbook
    }));
  }
  if (!created.length) return res.status(409).json({ error: 'Already assigned to this class.', code: 'ALREADY_ASSIGNED' });

  await Subject.updateMany({ id: { $in: created.map(l => l.subject_id) } }, { last_used_at: new Date(), $inc: { use_count: 1 } });
  await Class.updateOne({ id: classId }, { last_used_at: new Date(), $inc: { use_count: 1 } });
  const c = await owned(Class, classId, req.user.schoolId);
  const names = found.filter(s => created.some(l => l.subject_id === s.id)).map(s => s.name);
  await logHistory(req.user, 'added', 'subject', names.join(', '), c.name, { subjects: names });
  res.json({ ok: true, added: created.length, skipped: skipped.length });
}));

router.delete('/class-subjects/:id', auth, teacherOnly, h(async (req, res) => {
  const id = +req.params.id;
  const row = await ClassSubject.findOne({ id }).lean();
  if (!row) return res.status(404).json({ error: 'Subject assignment not found.' });
  const cls = await Class.findOne({ id: row.class_id, school_id: req.user.schoolId }).lean();
  if (!cls) return res.status(404).json({ error: 'Subject assignment not found.' });
  const subj = await Subject.findOne({ id: row.subject_id }).lean();
  const bk = await Book.countDocuments({ class_subject_id: id });
  const ls = await Module.countDocuments({ class_no: classNoFromName(cls.name) || -1, subject: subj?.name });
  if (bk || ls) return res.status(409).json({ error: 'Delete or move its books first.' });
  await logHistory(req.user, 'removed', 'subject', subj?.name, cls.name, {});
  await ClassSubject.deleteOne({ id });
  res.json({ ok: true });
}));

// Update one class-subject relationship (mandatory/optional, year, textbook, active).
router.patch('/class-subjects/:id', auth, teacherOnly, h(async (req, res) => {
  const id = +req.params.id;
  const row = await ClassSubject.findOne({ id }).lean();
  if (!row) return res.status(404).json({ error: 'Subject assignment not found.' });
  const cls = await Class.findOne({ id: row.class_id, school_id: req.user.schoolId }).lean();
  if (!cls) return res.status(404).json({ error: 'Subject assignment not found.' });
  const update = {};
  if (req.body.isMandatory !== undefined) update.is_mandatory = !!req.body.isMandatory;
  if (req.body.isLanguageOption !== undefined) update.is_language_option = !!req.body.isLanguageOption;
  if (req.body.active !== undefined) update.active = !!req.body.active;
  if (req.body.academicYear !== undefined) update.academic_year = clean(req.body.academicYear) || null;
  if (req.body.textbook !== undefined) update.textbook = clean(req.body.textbook) || null;
  res.json(await ClassSubject.findOneAndUpdate({ id }, update, { new: true }).lean());
}));

/* Add and remove subjects for one class. */
router.post('/class-subjects/sync', auth, teacherOnly, h(async (req, res) => {
  const fail = (message, status = 400) => Object.assign(new Error(message), { status });
  const classId = Number(req.body.classId);
  if (!Number.isInteger(classId) || classId <= 0) return res.status(400).json({ error: 'Choose a class.' });
  const addNames = [...new Set((Array.isArray(req.body.addNames) ? req.body.addNames : []).map(n => String(n ?? '').trim()).filter(Boolean))];
  const removeIds = [...new Set((Array.isArray(req.body.removeClassSubjectIds) ? req.body.removeClassSubjectIds : []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
  if (addNames.some(n => n.length > 40)) return res.status(400).json({ error: 'Subject names must be 40 characters or fewer.' });

  try {
    const cls = await Class.findOne({ id: classId, school_id: req.user.schoolId }).lean();
    if (!cls) throw fail('Class not found.', 404);

    if (removeIds.length) {
      const rows = await ClassSubject.find({ class_id: classId, id: { $in: removeIds } }).lean();
      if (rows.length !== removeIds.length) throw fail('Some subjects do not belong to this class.');
      for (const r of rows) {
        const s = await Subject.findOne({ id: r.subject_id }).lean();
        const books = await Book.countDocuments({ class_subject_id: r.id });
        if (books) throw fail(`${s?.name || 'Subject'} has ${books} book${books === 1 ? '' : 's'}. Remove or move the book${books === 1 ? '' : 's'} first.`, 409);
      }
      await ClassSubject.deleteMany({ class_id: classId, id: { $in: removeIds } });
    }

    const linked = await ClassSubject.find({ class_id: classId }).lean();
    const linkedSubjects = await Subject.find({ id: { $in: linked.map(r => r.subject_id) } }).lean();
    const seen = new Set(linkedSubjects.map(s => s.name.toLowerCase()));
    for (const name of addNames) {
      const key = name.toLowerCase();
      if (seen.has(key)) throw fail(`${name} is already in ${cls.name}.`, 409);
      seen.add(key);
      let subj = await Subject.findOne({ school_id: req.user.schoolId, ...ciEqual('name', name) }).lean();
      let created = false;
      if (!subj) {
        subj = (await Subject.create({ school_id: req.user.schoolId, name, code: slugCode(name) })).toJSON();
        created = true;
      }
      const [mx] = await ClassSubject.find({ class_id: classId }).sort({ sort_order: -1 }).limit(1).lean();
      const sortOrder = (mx?.sort_order || 0) + 1;
      const cover = created ? '/img/covers/default.svg' : null;
      const dup = await ClassSubject.findOne({ class_id: classId, subject_id: subj.id }).lean();
      if (dup) throw fail(`${subj.name} is already in ${cls.name}.`, 409);
      await ClassSubject.create({ class_id: classId, subject_id: subj.id, sort_order: sortOrder, cover_image: cover });
      await Subject.updateOne({ id: subj.id }, { last_used_at: new Date(), $inc: { use_count: 1 } });
    }
    if (addNames.length) await Class.updateOne({ id: classId }, { last_used_at: new Date(), $inc: { use_count: 1 } });
    res.json(await groupedMaster(req.user.schoolId));
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not save the changes.' });
  }
}));

/* ---------- Subject suggestions ---------- */
router.get('/subjects/suggestions', auth, teacherOnly, h(async (req, res) => {
  const cls = req.query.classId ? await owned(Class, +req.query.classId, req.user.schoolId) : null;
  if (req.query.classId && !cls) return res.status(404).json({ error: 'Class not found.' });
  const rows = await Subject.find({ school_id: req.user.schoolId })
    .sort({ last_used_at: -1, use_count: -1 }).collation({ locale: 'en', strength: 2 }).lean();
  const linked = new Set((await ClassSubject.find({ class_id: cls?.id || 0 }).lean()).map(r => r.subject_id));
  res.json(rows.map(s => ({
    id: s.id, name: s.name, use_count: s.use_count, last_used_at: s.last_used_at,
    recent: !!s.last_used_at, alreadyInClass: linked.has(s.id)
  })));
}));

/* ---------- Bulk add class + subjects ---------- */
router.post('/class-subjects/bulk', auth, teacherOnly, h(async (req, res) => {
  const fail = (message, status = 400) => Object.assign(new Error(message), { status });
  try {
    let classId = Number(req.body.classId);
    const className = classDisplayName(req.body.className);
    let cls;
    if (Number.isInteger(classId) && classId > 0) {
      cls = await Class.findOne({ id: classId, school_id: req.user.schoolId }).lean();
    } else if (className) {
      if (className.length > 40) throw fail('Class name must be 40 characters or fewer.');
      cls = await Class.findOne({ school_id: req.user.schoolId, ...ciEqual('name', className) }).lean();
      if (!cls) cls = (await Class.create({ school_id: req.user.schoolId, name: className })).toJSON();
    } else throw fail('Choose a class.');
    if (!cls) throw fail('Class not found.', 404);

    const ids = [...new Set((Array.isArray(req.body.subjectIds) ? req.body.subjectIds : []).map(Number))];
    const newNames = [...new Set((Array.isArray(req.body.newSubjectNames) ? req.body.newSubjectNames : []).map(clean))];
    if (ids.some(n => !Number.isInteger(n) || n <= 0)) throw fail('Choose valid subjects.');
    if (newNames.some(n => !n || n.length > 40)) throw fail('Subject names must be between 1 and 40 characters.');
    if (ids.length) {
      const r = await Subject.find({ school_id: req.user.schoolId, id: { $in: ids } }).lean();
      if (r.length !== ids.length) throw fail('Some subjects do not belong to this school.');
    }

    const allIds = [...ids], names = [];
    for (const id of ids) { const s = await Subject.findOne({ id }).lean(); if (s) names.push(s.name); }
    for (const nm of newNames) {
      const existing = await Subject.findOne({ school_id: req.user.schoolId, ...ciEqual('name', nm) }).lean();
      if (existing) { if (!allIds.includes(existing.id)) { allIds.push(existing.id); names.push(existing.name); } continue; }
      const n = await Subject.create({ school_id: req.user.schoolId, name: nm, code: slugCode(nm) });
      allIds.push(n.id); names.push(n.name);
    }
    const dup = await ClassSubject.findOne({ class_id: cls.id, subject_id: { $in: allIds } }).lean();
    if (dup) {
      const s = await Subject.findOne({ id: dup.subject_id }).lean();
      throw fail(`${s?.name} is already in ${cls.name}.`, 409);
    }
    for (const id of allIds) {
      await ClassSubject.create({ class_id: cls.id, subject_id: id });
    }
    await Subject.updateMany({ id: { $in: allIds } }, { last_used_at: new Date(), $inc: { use_count: 1 } });
    await Class.updateOne({ id: cls.id }, { last_used_at: new Date(), $inc: { use_count: 1 } });
    if (names.length) await logHistory(req.user, 'added', 'subject', names.join(', '), cls.name, { subjects: names, classId: cls.id });
    else await logHistory(req.user, 'added', 'class', cls.name, cls.name, { classId: cls.id });
    res.json(await groupedMaster(req.user.schoolId));
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not save subjects.' });
  }
}));

/* ---------- Master history ---------- */
router.get('/master-history', auth, teacherOnly, h(async (req, res) => {
  const where = { school_id: req.user.schoolId };
  if (req.query.className) Object.assign(where, ciEqual('class_name', req.query.className));
  const rows = await MasterHistory.find(where).sort({ created_at: -1, id: -1 }).limit(200).lean();
  const users = await User.find({ id: { $in: rows.map(r => r.user_id).filter(Boolean) } }).select('id name -_id').lean();
  const byId = Object.fromEntries(users.map(u => [u.id, u.name]));
  res.json(rows.map(r => ({
    id: r.id, action: r.action, entity_type: r.entity_type, entity_name: r.entity_name,
    class_name: r.class_name, details: r.details, created_at: r.created_at, user_name: byId[r.user_id] || null
  })));
}));

/* ---------- Subject cover images ---------- */
// Serves cover images. For R2, redirects to a short-lived signed URL.
// Legacy local keys are filename-only; R2 keys are URL-encoded full object keys.
function coverKeyFromParam(raw) {
  let decoded = String(raw || '');
  try { decoded = decodeURIComponent(decoded); } catch { /* keep raw */ }
  if (!decoded) return '';
  // Legacy/local filename
  if (!decoded.includes('/')) return path.basename(decoded);
  // R2 key (covers/school-.../uuid.ext) - only allow cover prefix
  const clean = decoded.replace(/^\/+/, '');
  if (!clean.startsWith('covers/')) return '';
  return clean;
}
function coverKeyFromUrl(url) {
  const raw = String(url || '');
  if (!raw.startsWith('/covers/')) return '';
  return coverKeyFromParam(raw.slice('/covers/'.length));
}

const coverFile = h(async (req, res) => {
  const key = coverKeyFromParam(req.params.key);
  if (!key) return res.status(404).end();
  const exists = await storage.coverExists(key);
  if (!exists) return res.status(404).end();
  const mime = /\.png$/i.test(key) ? 'image/png' : /\.jpe?g$/i.test(key) ? 'image/jpeg' : 'image/webp';
  if (storage.isR2()) {
    const url = await storage.signedCoverUrl(key);
    res.set('Cache-Control', 'private, max-age=300');
    return res.redirect(302, url);
  }
  res.set('Content-Type', mime);
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  const stream = await storage.readCover(key);
  stream.pipe(res);
});
router.get('/covers/:key', coverFile);

router.post('/class-subjects/:id/cover/upload-url', auth, teacherOnly, h(async (req, res) => {
  if (!storage.isR2()) return res.status(400).json({ error: 'Direct upload is not configured. Use multipart upload.', code: 'DIRECT_UPLOAD_UNAVAILABLE' });
  const id = +req.params.id;
  const cs = await ClassSubject.findOne({ id }).lean();
  const cls = cs && await Class.findOne({ id: cs.class_id, school_id: req.user.schoolId }).lean();
  if (!cs || !cls) return res.status(404).json({ error: 'Subject not found.' });
  const signed = await storage.presignCoverUpload({
    contentType: String(req.body.contentType || '').toLowerCase(),
    size: Number(req.body.size || 0),
    schoolId: req.user.schoolId
  });
  res.json(signed);
}));

router.post('/class-subjects/:id/cover/finalize', auth, teacherOnly, h(async (req, res) => {
  if (!storage.isR2()) return res.status(400).json({ error: 'Direct upload is not configured.', code: 'DIRECT_UPLOAD_UNAVAILABLE' });
  const id = +req.params.id;
  const key = String(req.body.key || '');
  if (!key.startsWith(`covers/school-${req.user.schoolId}/`)) return res.status(400).json({ error: 'Invalid upload key.' });
  const cs = await ClassSubject.findOne({ id }).lean();
  const cls = cs && await Class.findOne({ id: cs.class_id, school_id: req.user.schoolId }).lean();
  if (!cs || !cls) return res.status(404).json({ error: 'Subject not found.' });
  const head = await storage.head(key);
  if (!head) return res.status(400).json({ error: 'Uploaded image was not found. Please upload again.' });
  const url = '/covers/' + encodeURIComponent(key);
  await ClassSubject.updateOne({ id }, { cover_image: url });
  const oldKey = coverKeyFromUrl(cs.cover_image);
  if (oldKey) await storage.removeCover(oldKey).catch(() => {});
  res.json({ ok: true, coverImage: url });
}));

router.post('/class-subjects/:id/cover', auth, teacherOnly, storage.imageUpload.single('cover'), h(async (req, res) => {
  const id = +req.params.id;
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Choose a subject.' });
  if (!req.file) return res.status(400).json({ error: 'Choose a JPG, PNG or WebP image.' });
  const type = storage.imageType(req.file.buffer);
  if (!type) return res.status(400).json({ error: 'That file is not a valid JPG, PNG or WebP image.' });
  const cs = await ClassSubject.findOne({ id }).lean();
  const cls = cs && await Class.findOne({ id: cs.class_id, school_id: req.user.schoolId }).lean();
  if (!cs || !cls) return res.status(404).json({ error: 'Subject not found.' });
  const key = await storage.saveCover(req.file.buffer, type.ext, { schoolId: req.user.schoolId });
  const url = '/covers/' + encodeURIComponent(key);
  await ClassSubject.updateOne({ id }, { cover_image: url });
  const oldKey = coverKeyFromUrl(cs.cover_image);
  if (oldKey) await storage.removeCover(oldKey).catch(() => {});
  res.json({ ok: true, coverImage: url });
}));

router.delete('/class-subjects/:id/cover', auth, teacherOnly, h(async (req, res) => {
  const id = +req.params.id;
  const cs = await ClassSubject.findOne({ id }).lean();
  const cls = cs && await Class.findOne({ id: cs.class_id, school_id: req.user.schoolId }).lean();
  if (!cs || !cls) return res.status(404).json({ error: 'Subject not found.' });
  const subj = await Subject.findOne({ id: cs.subject_id }).lean();
  const sample = covers.placeholderForCode(subj?.code);
  await ClassSubject.updateOne({ id }, { cover_image: sample });
  const oldKey = coverKeyFromUrl(cs.cover_image);
  if (oldKey) await storage.removeCover(oldKey).catch(() => {});
  res.json({ ok: true, coverImage: sample });
}));

module.exports = { router, groupedMaster, deleteMasterEntities, coverFile };
