/**
 * Idempotent curriculum seed for the Odisha Board subject list.
 * Run with: npm run seed:curriculum
 *
 * For every school it ensures Classes 3-8 exist and assigns the subjects from
 * db/curriculum.odisha.json. Running it again:
 *   - never duplicates classes, subjects or class_subjects rows
 *   - never overwrites a cover_image the user changed
 *   - never deletes anything the user added
 * New schools are picked up automatically the next time it runs.
 */
require('dotenv').config();
const fs = require('fs'), path = require('path'), pool = require('./pool');
const { placeholderForCode } = require('../covers');

const curriculum = JSON.parse(fs.readFileSync(path.join(__dirname, 'curriculum.odisha.json'), 'utf8'));

function classNoFromName(name) {
  const m = String(name || '').match(/(\d+)/);
  return m ? +m[1] : null;
}

async function seedSchool(client, school) {
  const stats = { classes: 0, subjects: 0, assignments: 0, covers: 0 };
  for (const [classNo, entries] of Object.entries(curriculum.classes)) {
    const className = 'Class ' + classNo;
    let cls = (await client.query(`SELECT id FROM classes WHERE school_id=$1 AND lower(name)=lower($2)`, [school.id, className])).rows[0];
    if (!cls) {
      // Reuse an existing class with the same number (e.g. it was saved as "3").
      const all = (await client.query(`SELECT id, name FROM classes WHERE school_id=$1 ORDER BY id`, [school.id])).rows;
      cls = all.filter(c => classNoFromName(c.name) === +classNo).sort((a, b) => String(a.name).length - String(b.name).length)[0];
    }
    if (!cls) {
      const ins = await client.query(`INSERT INTO classes(school_id,name) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id`, [school.id, className]);
      if (ins.rows[0]) { cls = ins.rows[0]; stats.classes++; }
      else cls = (await client.query(`SELECT id FROM classes WHERE school_id=$1 AND lower(name)=lower($2)`, [school.id, className])).rows[0];
    }
    for (const entry of entries) {
      const name = String(entry.name || '').trim();
      if (!name) continue;
      const code = entry.code ? String(entry.code).trim().toLowerCase() : null;
      const insSub = await client.query(`INSERT INTO subjects(school_id,name) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id`, [school.id, name]);
      let subj = insSub.rows[0];
      if (subj) stats.subjects++;
      else subj = (await client.query(`SELECT id FROM subjects WHERE school_id=$1 AND lower(name)=lower($2)`, [school.id, name])).rows[0];
      if (!subj) continue;
      // Only fill a missing code; keep any code the user set.
      if (code) await client.query(`UPDATE subjects SET code=COALESCE(code,$2) WHERE id=$1`, [subj.id, code]);
      const cover = code ? placeholderForCode(code) : null;
      const order = Number(entry.order) || 0;
      const r = await client.query(
        `INSERT INTO class_subjects(class_id,subject_id,sort_order,cover_image) VALUES($1,$2,$3,$4)
         ON CONFLICT (class_id,subject_id) DO UPDATE SET
           sort_order = CASE WHEN class_subjects.sort_order = 0 THEN EXCLUDED.sort_order ELSE class_subjects.sort_order END,
           cover_image = COALESCE(class_subjects.cover_image, EXCLUDED.cover_image)
         RETURNING (xmax = 0) AS inserted`,
        [cls.id, subj.id, order, cover]);
      const row = r.rows[0] || {};
      if (row.inserted) stats.assignments++;
      if (row.inserted && cover) stats.covers++;
    }
  }
  return stats;
}

(async () => {
  const schools = (await pool.query(`SELECT id, code, name FROM schools ORDER BY id`)).rows;
  if (!schools.length) { console.log('No schools found - nothing to seed.'); return; }
  const total = { classes: 0, subjects: 0, assignments: 0, covers: 0 };
  for (const school of schools) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const s = await seedSchool(client, school);
      await client.query('COMMIT');
      for (const k of Object.keys(total)) total[k] += s[k];
      console.log(`${school.code} (${school.name}): +${s.classes} classes, +${s.subjects} subjects, +${s.assignments} assignments, ${s.covers} covers set`);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }
  console.log(`Done. ${schools.length} school(s): +${total.classes} classes, +${total.subjects} subjects, +${total.assignments} assignments. Existing covers and user subjects untouched.`);
})().then(() => pool.end()).catch(e => { console.error(e); process.exit(1); });
