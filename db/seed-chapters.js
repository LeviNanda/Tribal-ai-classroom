/**
 * Idempotent Odisha chapter seed for Classes 3-8.
 * Run with: npm run seed:chapters
 *
 * Chapters come from db/chapters.odisha.json (only chapter numbers, titles and
 * textbook references - no textbook content). For every school it matches the
 * existing class_subject rows (it NEVER creates classes or subjects) and inserts
 * one module per chapter. Existing modules are adopted by chapter number or by
 * the same title only when they have no chapter number yet; titles are never
 * overwritten and nothing the user added is deleted.
 */
require('dotenv').config();
const fs = require('fs'), path = require('path'), pool = require('./pool');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'chapters.odisha.json'), 'utf8'));

function classNoFromName(name) {
  const m = String(name || '').match(/(\d+)/);
  return m ? +m[1] : null;
}
const isPlaceholderTitle = t => /^(demo|sample)(\b|\s|$)/i.test(String(t || '').trim());

async function ensureColumns() {
  await pool.query(`ALTER TABLE modules ADD COLUMN IF NOT EXISTS chapter_no INT`);
  await pool.query(`ALTER TABLE modules ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_modules_class_subject_chapter ON modules(class_no, subject, chapter_no) WHERE chapter_no IS NOT NULL`);
}

async function ensureChapter(client, classNo, subject, ch) {
  const no = Number(ch.no);
  const chapterNo = Number.isInteger(no) ? no : null;
  const row = (await client.query(
    `SELECT id, title, chapter_no, sort_order FROM modules
     WHERE class_no=$1 AND subject=$2 AND (chapter_no=$3 OR (chapter_no IS NULL AND lower(title)=lower($4)))
     ORDER BY (chapter_no=$3) DESC NULLS LAST, id LIMIT 1`,
    [classNo, subject, chapterNo, ch.title])).rows[0];
  if (row) {
    if (row.chapter_no === null || !row.sort_order) {
      await client.query(`UPDATE modules SET chapter_no=COALESCE(chapter_no,$2), sort_order=CASE WHEN sort_order=0 THEN $3 ELSE sort_order END WHERE id=$1`, [row.id, chapterNo, chapterNo]);
      return { status: 'adopted', id: row.id };
    }
    return { status: 'kept', id: row.id };
  }
  const ins = await client.query(`INSERT INTO modules(class_no,subject,title,chapter_no,sort_order) VALUES($1,$2,$3,$4,$5) RETURNING id`, [classNo, subject, ch.title, chapterNo, chapterNo]);
  return { status: 'added', id: ins.rows[0].id };
}

// Sample topics (lessons) for a chapter. Only inserts missing titles; never
// deletes or overwrites lessons the user added.
async function ensureTopics(client, moduleId, topics) {
  let added = 0, kept = 0;
  let pos = (await client.query(`SELECT COALESCE(max(position),0) n FROM lessons WHERE module_id=$1`, [moduleId])).rows[0].n;
  for (const title of topics || []) {
    const t = String(title || '').trim();
    if (!t) continue;
    const exists = await client.query(`SELECT 1 FROM lessons WHERE module_id=$1 AND lower(title)=lower($2)`, [moduleId, t]);
    if (exists.rowCount) { kept++; continue; }
    await client.query(`INSERT INTO lessons(module_id,position,title,content) VALUES($1,$2,$3,'')`, [moduleId, ++pos, t]);
    added++;
  }
  return { added, kept };
}

async function removePlaceholder(client, classNo, subject) {
  const rows = (await client.query(
    `SELECT m.id, m.title FROM modules m
     WHERE m.class_no=$1 AND m.subject=$2
       AND NOT EXISTS(SELECT 1 FROM lessons l WHERE l.module_id=m.id)
       AND NOT EXISTS(SELECT 1 FROM classrooms c WHERE c.module_id=m.id)`, [classNo, subject])).rows.filter(r => isPlaceholderTitle(r.title));
  for (const r of rows) await client.query(`DELETE FROM modules WHERE id=$1`, [r.id]);
  return rows.map(r => r.title);
}

(async () => {
  await ensureColumns();
  const schools = (await pool.query(`SELECT id, code FROM schools ORDER BY id`)).rows;
  if (!schools.length) throw new Error('No schools found - run the database seed first.');

  // Pre-validate every JSON subject against every school before writing anything.
  const missing = [];
  const targets = new Map(); // "classNo|subject" -> { classId }
  for (const school of schools) {
    const classes = (await pool.query(`SELECT id, name FROM classes WHERE school_id=$1`, [school.id])).rows;
    for (const [classNo, subjects] of Object.entries(data.classes)) {
      const cls = classes.find(c => classNoFromName(c.name) === +classNo);
      for (const subject of Object.keys(subjects)) {
        const cs = cls ? (await pool.query(`SELECT cs.id FROM class_subjects cs JOIN subjects s ON s.id=cs.subject_id WHERE cs.class_id=$1 AND lower(s.name)=lower($2)`, [cls.id, subject])).rows[0] : null;
        if (!cs) missing.push(`${school.code || school.id} / Class ${classNo} / ${subject}`);
        else targets.set(classNo + '|' + subject, { classId: cls.id });
      }
    }
  }
  if (missing.length) {
    console.error('Cannot match these class/subject pairs in the database (nothing was seeded):');
    missing.forEach(m => console.error(' - ' + m));
    process.exit(1);
  }

  const totals = { added: 0, adopted: 0, kept: 0, removed: 0 };
  for (const school of schools) {
    const classes = (await pool.query(`SELECT id, name FROM classes WHERE school_id=$1`, [school.id])).rows;
    console.log(`\nSchool ${school.code || school.id}`);
    for (const [classNo, subjects] of Object.entries(data.classes)) {
      const cls = classes.find(c => classNoFromName(c.name) === +classNo);
      if (!cls) continue;
      const client = await pool.connect();
      const stats = { added: 0, adopted: 0, kept: 0, removed: 0 };
      try {
        await client.query('BEGIN');
        for (const [subject, entry] of Object.entries(subjects)) {
          const chapters = Array.isArray(entry.chapters) ? entry.chapters : [];
          if (!chapters.length) { console.log(`  Class ${classNo} ${subject}: no verified chapters (verify:true) - skipped`); continue; }
          const local = { added: 0, adopted: 0, kept: 0, topics: 0 };
          for (const ch of [...chapters].sort((a, b) => (a.no || 0) - (b.no || 0))) {
            const r = await ensureChapter(client, +classNo, subject, ch);
            local[r.status]++; stats[r.status]++;
            if (Array.isArray(ch.topics) && ch.topics.length) local.topics += (await ensureTopics(client, r.id, ch.topics)).added;
          }
          stats.removed += (await removePlaceholder(client, +classNo, subject)).length;
          console.log(`  Class ${classNo} ${subject}: ${chapters.length} chapters (${local.added} added, ${local.adopted} adopted, ${local.kept} kept), ${local.topics} topics added`);
        }
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally { client.release(); }
      console.log(`  Class ${classNo} total: +${stats.added} added, ${stats.adopted} adopted, ${stats.kept} kept, ${stats.removed} placeholders removed`);
      for (const k of Object.keys(totals)) totals[k] += stats[k];
    }
  }
  console.log(`\nDone. All schools: +${totals.added} added, ${totals.adopted} adopted, ${totals.kept} kept, ${totals.removed} placeholders removed. No chapters were deleted or renamed.`);
})().then(() => pool.end()).catch(e => { console.error(e); process.exit(1); });
