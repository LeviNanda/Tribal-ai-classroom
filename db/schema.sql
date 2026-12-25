CREATE TABLE IF NOT EXISTS schools (
  id SERIAL PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  languages TEXT[] NOT NULL DEFAULT '{Santali,Ho,Mundari,Kui}',
  voice_enabled BOOLEAN NOT NULL DEFAULT TRUE, subtitles BOOLEAN NOT NULL DEFAULT TRUE,
  password_hash TEXT);
ALTER TABLE schools ADD COLUMN IF NOT EXISTS password_hash TEXT;
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, school_id INT REFERENCES schools(id), name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('teacher','student','admin')), class_no INT,
  created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS modules (
  id SERIAL PRIMARY KEY, class_no INT NOT NULL, subject TEXT NOT NULL, title TEXT NOT NULL);
ALTER TABLE modules ADD COLUMN IF NOT EXISTS chapter_no INT;
ALTER TABLE modules ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_modules_class_subject_chapter ON modules(class_no, subject, chapter_no) WHERE chapter_no IS NOT NULL;
CREATE TABLE IF NOT EXISTS lessons (
  id SERIAL PRIMARY KEY, module_id INT REFERENCES modules(id) ON DELETE CASCADE,
  position INT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS questions (
  id SERIAL PRIMARY KEY, module_id INT REFERENCES modules(id) ON DELETE CASCADE,
  prompt TEXT NOT NULL, options JSONB NOT NULL, answer INT NOT NULL);
CREATE TABLE IF NOT EXISTS classrooms (
  id SERIAL PRIMARY KEY, school_id INT REFERENCES schools(id), teacher_id INT REFERENCES users(id),
  class_no INT NOT NULL, subject TEXT NOT NULL, module_id INT REFERENCES modules(id),
  topic_ids INT[],
  language TEXT NOT NULL, presenter TEXT NOT NULL DEFAULT 'female',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','live','ended')),
  scheduled_for TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT now());
ALTER TABLE classrooms ADD COLUMN IF NOT EXISTS topic_ids INT[];
CREATE TABLE IF NOT EXISTS sessions (
  id SERIAL PRIMARY KEY, classroom_id INT REFERENCES classrooms(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ DEFAULT now(), ended_at TIMESTAMPTZ,
  current_lesson INT NOT NULL DEFAULT 1, paused BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS interactions (
  id SERIAL PRIMARY KEY, session_id INT REFERENCES sessions(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id), kind TEXT NOT NULL, question TEXT, answer TEXT,
  language TEXT, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS attempts (
  id SERIAL PRIMARY KEY, user_id INT REFERENCES users(id), module_id INT REFERENCES modules(id),
  classroom_id INT REFERENCES classrooms(id), score INT NOT NULL, total INT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now());
CREATE INDEX IF NOT EXISTS idx_classrooms_teacher ON classrooms(teacher_id, status);
CREATE INDEX IF NOT EXISTS idx_attempts_module ON attempts(module_id, created_at);

/* ---------- Master management: classes, subjects, books ---------- */
CREATE TABLE IF NOT EXISTS classes (
  id SERIAL PRIMARY KEY, school_id INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name TEXT NOT NULL, last_used_at TIMESTAMPTZ, use_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS idx_classes_school_name ON classes(school_id, lower(name));
ALTER TABLE classes ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ;
ALTER TABLE classes ADD COLUMN IF NOT EXISTS use_count INT NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS subjects (
  id SERIAL PRIMARY KEY, school_id INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name TEXT NOT NULL, last_used_at TIMESTAMPTZ, use_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS idx_subjects_school_name ON subjects(school_id, lower(name));
ALTER TABLE subjects ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ;
ALTER TABLE subjects ADD COLUMN IF NOT EXISTS use_count INT NOT NULL DEFAULT 0;
ALTER TABLE subjects ADD COLUMN IF NOT EXISTS code TEXT;
CREATE TABLE IF NOT EXISTS class_subjects (
  id SERIAL PRIMARY KEY, class_id INT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  subject_id INT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  UNIQUE(class_id, subject_id));
ALTER TABLE class_subjects ADD COLUMN IF NOT EXISTS cover_image TEXT;
ALTER TABLE class_subjects ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_class_subjects_order ON class_subjects(class_id, sort_order);
CREATE TABLE IF NOT EXISTS books (
  id SERIAL PRIMARY KEY, school_id INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  class_subject_id INT NOT NULL REFERENCES class_subjects(id) ON DELETE RESTRICT,
  title TEXT NOT NULL, author TEXT, edition TEXT, year TEXT,
  file_key TEXT NOT NULL, file_name TEXT NOT NULL, file_size BIGINT NOT NULL,
  page_count INT, uploaded_by INT REFERENCES users(id), created_at TIMESTAMPTZ DEFAULT now());
CREATE INDEX IF NOT EXISTS idx_books_school ON books(school_id, created_at);
CREATE TABLE IF NOT EXISTS master_history (
  id SERIAL PRIMARY KEY, school_id INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id), action TEXT NOT NULL, entity_type TEXT NOT NULL,
  entity_name TEXT NOT NULL, class_name TEXT, details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now());
CREATE INDEX IF NOT EXISTS idx_master_history_school ON master_history(school_id, created_at DESC);

/* Backfill from the existing modules table (keeps current data working). */
INSERT INTO classes(school_id, name)
SELECT s.id, 'Class ' || m.class_no FROM schools s
JOIN (SELECT DISTINCT class_no FROM modules) m ON true
ON CONFLICT DO NOTHING;
INSERT INTO subjects(school_id, name)
SELECT s.id, m.subject FROM schools s
JOIN (SELECT DISTINCT subject FROM modules) m ON true
ON CONFLICT DO NOTHING;
INSERT INTO class_subjects(class_id, subject_id)
SELECT c.id, sj.id
FROM classes c
JOIN subjects sj ON sj.school_id = c.school_id
JOIN (SELECT DISTINCT class_no, subject FROM modules) m
  ON c.name = 'Class ' || m.class_no AND sj.name = m.subject
ON CONFLICT DO NOTHING;
