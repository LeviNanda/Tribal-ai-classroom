/**
 * Shared helpers used by the Express routes.
 */
const fs = require('fs');
const path = require('path');
const { MasterHistory } = require('../models');

const clean = v => String(v ?? '').trim().replace(/\s+/g, ' ');

// "6" or "class 6" both become "Class 6"; other names are kept as typed.
const classDisplayName = n => {
  const s = clean(n);
  const m = s.match(/^(?:class\s*)?(\d+)$/i);
  return m ? 'Class ' + m[1] : s;
};

const classNoFromName = n => {
  const m = clean(n).match(/(\d+)/);
  return m ? +m[1] : null;
};

const escapeRegex = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Case-insensitive exact match on a field: { name: /^science$/i }
const ciEqual = (field, value) => ({ [field]: new RegExp('^' + escapeRegex(clean(value)) + '$', 'i') });

// Cover resolution: custom file <classNo>-<code>.webp on disk > class_subjects.cover_image > sample placeholder.
const covers = require('../covers');
const coversDir = path.join(__dirname, '..', 'public', 'img', 'covers');
function effectiveCover(classNo, code, dbCover) {
  if (classNo && code) {
    const custom = `${classNo}-${code}.webp`;
    if (fs.existsSync(path.join(coversDir, custom))) return '/img/covers/' + custom;
  }
  return dbCover || covers.placeholderForCode(code);
}

const logHistory = (user, action, entityType, entityName, className, details) =>
  MasterHistory.create({
    school_id: user.schoolId,
    user_id: user.id,
    action,
    entity_type: entityType,
    entity_name: entityName,
    class_name: className || null,
    details: details || {}
  });

// Express async wrapper with the same generic 500 the old server used.
const h = fn => (req, res) => fn(req, res).catch(e => {
  console.error(e);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

module.exports = { clean, classDisplayName, classNoFromName, escapeRegex, ciEqual, effectiveCover, logHistory, h };
