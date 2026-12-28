-- ============================================================================
-- Cloudflare D1 Schema — cg.ceosvg.in (Higher Education & Career Guidance)
-- Database Name: cg_ceosvg_db (Binding Name in Cloudflare Pages: DB)
-- ============================================================================

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mobile TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  class_group TEXT DEFAULT '',
  pin_hash TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  last_login_at TEXT DEFAULT (datetime('now')),
  login_count INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS bookmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  page_url TEXT NOT NULL,
  course_title TEXT NOT NULL,
  category TEXT DEFAULT '',
  saved_at TEXT DEFAULT (datetime('now')),
  UNIQUE(student_id, page_url),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS login_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  device_type TEXT DEFAULT 'unknown',
  action TEXT NOT NULL,
  logged_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_bookmarks_student ON bookmarks(student_id);
CREATE INDEX IF NOT EXISTS idx_login_logs_student ON login_logs(student_id);
