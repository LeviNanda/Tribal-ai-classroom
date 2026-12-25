const { School, Class } = require('../models');

/* The classes every school is expected to have out of the box. */
const DEFAULT_CLASS_NAMES = ['Class 3', 'Class 4', 'Class 5', 'Class 6', 'Class 7', 'Class 8'];

/**
 * Make sure each school has the six default classes (Class 3-8).
 * Idempotent: classes that already exist are left untouched and nothing is deleted,
 * so restarting the server never creates duplicates or harms existing data.
 * Returns the number of classes it had to create.
 */
async function ensureDefaultClasses(schoolId) {
  const filter = Number.isInteger(schoolId) ? { id: schoolId } : {};
  const schools = await School.find(filter).lean();
  let added = 0;
  for (const school of schools) {
    for (const name of DEFAULT_CLASS_NAMES) {
      if (await Class.findOne({ school_id: school.id, name }).lean()) continue;
      await Class.create({ school_id: school.id, name });
      added++;
    }
  }
  return added;
}

module.exports = { DEFAULT_CLASS_NAMES, ensureDefaultClasses };
