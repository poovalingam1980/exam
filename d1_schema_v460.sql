-- =========================================================================
-- cg.ceosvg.in — Cloudflare D1 Schema Extension (v4.60)
-- Note: src/worker.js also creates these tables automatically on first request.
-- =========================================================================

CREATE TABLE IF NOT EXISTS portal_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  target_audience TEXT NOT NULL DEFAULT 'all',
  filter_level TEXT DEFAULT '',
  filter_mgmt TEXT DEFAULT '',
  filter_block TEXT DEFAULT '',
  target_udise TEXT DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'normal',
  action_url TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS mail_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_email TEXT NOT NULL,
  school_udise TEXT DEFAULT '',
  school_name TEXT DEFAULT '',
  subject TEXT NOT NULL,
  transport TEXT DEFAULT 'apps_script',
  status TEXT DEFAULT 'sent',
  error_msg TEXT DEFAULT '',
  sent_at TEXT NOT NULL DEFAULT (datetime('now'))
);
