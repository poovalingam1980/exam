-- cg.ceosvg.in (v4.50) — Cloudflare D1 Schema Extension (Sivagangai Schools & MCQ Scores)
-- Note: src/worker.js also auto-creates these tables safely on first run.

CREATE TABLE IF NOT EXISTS schools (
  udise TEXT PRIMARY KEY,
  uno TEXT DEFAULT '',
  dge_no TEXT DEFAULT '',
  block_name TEXT NOT NULL DEFAULT '',
  assembly TEXT DEFAULT '',
  school_name_en TEXT NOT NULL DEFAULT '',
  school_name_ta TEXT DEFAULT '',
  management TEXT DEFAULT '',
  level TEXT DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_schools_block ON schools(block_name);

CREATE TABLE IF NOT EXISTS mcq_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  chapter_id TEXT NOT NULL,
  class_name TEXT DEFAULT '',
  subject TEXT DEFAULT '',
  chapter_title TEXT DEFAULT '',
  score INTEGER NOT NULL,
  total INTEGER NOT NULL,
  pct INTEGER NOT NULL,
  mode TEXT DEFAULT 'Quiz',
  submitted_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mcq_student ON mcq_scores(student_id);
CREATE INDEX IF NOT EXISTS idx_mcq_subject ON mcq_scores(class_name, subject);

-- Add school columns to existing students table (ignore error if already added):
ALTER TABLE students ADD COLUMN school_udise TEXT DEFAULT '';
ALTER TABLE students ADD COLUMN school_name TEXT DEFAULT '';
ALTER TABLE students ADD COLUMN block_name TEXT DEFAULT '';
