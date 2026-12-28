-- cg.ceosvg.in v4.59 — 5-Role RBAC & 10-Digit EMIS D1 Schema
-- Note: src/worker.js auto-creates these tables idempotently via ensureExtendedSchema(env.DB)

CREATE TABLE IF NOT EXISTS portal_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL,
  username TEXT NOT NULL,
  display_name TEXT DEFAULT '',
  school_udise TEXT DEFAULT '',
  block_name TEXT DEFAULT '',
  pin_hash TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  must_change_password INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1,
  login_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  last_login_at TEXT DEFAULT (datetime('now')),
  UNIQUE(role, username)
);

CREATE TABLE IF NOT EXISTS public_bookmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  page_url TEXT NOT NULL,
  course_title TEXT NOT NULL,
  category TEXT DEFAULT '',
  saved_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, page_url),
  FOREIGN KEY (user_id) REFERENCES portal_users(id) ON DELETE CASCADE
);
