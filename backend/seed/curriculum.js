/**
 * Central subject directory & default Odisha State Board curriculum (Classes 3-8).
 *
 * These are INITIAL DEFAULTS, not permanent restrictions: every entry is a
 * normal MongoDB record that an administrator can edit, deactivate or remove
 * from a class in Master Management.
 *
 * Notes:
 * - Classes 3-5 use TWAU/EVS as one integrated learning area; Science and
 *   Social Science start from Class 6.
 * - Hindi, Sanskrit and Urdu are seeded as OPTIONAL language options
 *   (is_language_option), never as compulsory subjects.
 * - No official textbook names are invented; the textbook fields stay empty
 *   until verified SCERT material is entered by an administrator.
 */
const { Class, Subject, ClassSubject } = require('../models');

const DEFAULT_CLASSES = [3, 4, 5, 6, 7, 8];
const DEFAULT_YEAR = process.env.ACADEMIC_YEAR || '2025-26';

const SUBJECT_DIRECTORY = {
  'Odia': { category: 'Language', code: 'odia' },
  'English': { category: 'Language', code: 'english' },
  'Mathematics': { category: 'Core', code: 'mathematics' },
  'The World Around Us / Environmental Studies (TWAU/EVS)': { category: 'Core', code: 'twau-evs' },
  'Science': { category: 'Core', code: 'science' },
  'Social Science': { category: 'Core', code: 'social-science' },
  'Hindi': { category: 'Language', code: 'hindi' },
  'Sanskrit': { category: 'Language', code: 'sanskrit' },
  'Urdu': { category: 'Language', code: 'urdu' },
  'Art Education': { category: 'Co-curricular', code: 'art-education' },
  'Physical Education & Well-being': { category: 'Co-curricular', code: 'physical-education' },
  'Vocational Education': { category: 'Vocational', code: 'vocational-education' }
};

const PRIMARY_SUBJECTS = [
  'Odia', 'English', 'Mathematics',
  'The World Around Us / Environmental Studies (TWAU/EVS)',
  'Art Education', 'Physical Education & Well-being'
];

const UPPER_PRIMARY_SUBJECTS = [
  'Odia', 'English', 'Mathematics', 'Science', 'Social Science',
  'Hindi', 'Sanskrit', 'Urdu',
  'Art Education', 'Physical Education & Well-being', 'Vocational Education'
];

const CLASS_CURRICULUM = {
  3: PRIMARY_SUBJECTS, 4: PRIMARY_SUBJECTS, 5: PRIMARY_SUBJECTS,
  6: UPPER_PRIMARY_SUBJECTS, 7: UPPER_PRIMARY_SUBJECTS, 8: UPPER_PRIMARY_SUBJECTS
};

const LANGUAGE_OPTIONS = new Set(['Hindi', 'Sanskrit', 'Urdu']);

const escapeRegex = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactName = name => new RegExp('^' + escapeRegex(name) + '$', 'i');

/**
 * Idempotent: running it again never duplicates classes, subjects or links and
 * never deletes existing records.
 */
async function seedCurriculum(schoolId, { year = DEFAULT_YEAR } = {}) {
  const report = { classesCreated: 0, subjectsCreated: 0, assignmentsCreated: 0 };
  for (const no of DEFAULT_CLASSES) {
    const className = 'Class ' + no;
    let cls = await Class.findOne({ school_id: schoolId, name: exactName(className) });
    if (!cls) {
      cls = await Class.create({ school_id: schoolId, name: className });
      report.classesCreated++;
    }
    let order = 0;
    for (const subjectName of CLASS_CURRICULUM[no]) {
      order++;
      const def = SUBJECT_DIRECTORY[subjectName] || {};
      let subj = await Subject.findOne({ school_id: schoolId, name: exactName(subjectName) });
      if (!subj) {
        subj = await Subject.create({
          school_id: schoolId, name: subjectName, code: def.code || null, category: def.category || 'Other'
        });
        report.subjectsCreated++;
      } else if (!subj.category && def.category) {
        subj.category = def.category;
        if (!subj.code) subj.code = def.code || null;
        await subj.save();
      }
      const link = await ClassSubject.findOne({ class_id: cls.id, subject_id: subj.id });
      if (!link) {
        await ClassSubject.create({
          class_id: cls.id,
          subject_id: subj.id,
          sort_order: order,
          academic_year: year,
          is_mandatory: !LANGUAGE_OPTIONS.has(subjectName),
          is_language_option: LANGUAGE_OPTIONS.has(subjectName)
        });
        report.assignmentsCreated++;
      }
    }
  }
  return report;
}

module.exports = {
  DEFAULT_CLASSES, DEFAULT_YEAR, SUBJECT_DIRECTORY, CLASS_CURRICULUM,
  PRIMARY_SUBJECTS, UPPER_PRIMARY_SUBJECTS, LANGUAGE_OPTIONS, seedCurriculum
};
