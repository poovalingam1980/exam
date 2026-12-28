-- =========================================================================
-- SIVAGANGAI E-DESCRIPTIVE — Cloudflare D1 Database Schema (Phase 1 Pilot)
-- Target Database: cg_ceosvg_db (SQLite / Cloudflare D1)
-- Integration: cg.ceosvg.in (v4.96+)
-- Command to apply:
--   wrangler d1 execute cg_ceosvg_db --remote --file=d1_schema_e_descriptive.sql
-- =========================================================================

PRAGMA foreign_keys = ON;

-- 1. Examinations Master (Pilot: Class 10 Mathematics — 84 Marks)
CREATE TABLE IF NOT EXISTS edesc_exams (
  exam_id TEXT PRIMARY KEY,
  title_ta TEXT NOT NULL,
  title_en TEXT NOT NULL,
  class_level INTEGER NOT NULL DEFAULT 10,
  subject_code TEXT NOT NULL DEFAULT 'MATH',
  subject_name_ta TEXT NOT NULL DEFAULT 'கணிதம்',
  subject_name_en TEXT NOT NULL DEFAULT 'Mathematics',
  medium TEXT NOT NULL DEFAULT 'BOTH', -- 'TA', 'EN', 'BOTH'
  duration_mins INTEGER NOT NULL DEFAULT 150,
  total_questions INTEGER NOT NULL DEFAULT 34,
  total_marks REAL NOT NULL DEFAULT 84,
  section_config_json TEXT NOT NULL DEFAULT '{"A":{"count":14,"marks":1},"B":{"count":10,"marks":2},"C":{"count":10,"marks":5}}',
  status TEXT NOT NULL DEFAULT 'ACTIVE', -- 'DRAFT', 'ACTIVE', 'CLOSED', 'ARCHIVED'
  start_at TEXT DEFAULT '',
  end_at TEXT DEFAULT '',
  created_by TEXT DEFAULT 'CEO_ADMIN',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Question Bank & Step-Wise Marking Scheme (Rubric)
CREATE TABLE IF NOT EXISTS edesc_questions (
  question_id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL,
  q_no INTEGER NOT NULL,
  section TEXT NOT NULL, -- 'A', 'B', 'C'
  q_type TEXT NOT NULL, -- 'MCQ', 'SHORT', 'LONG'
  max_marks REAL NOT NULL DEFAULT 1,
  chapter_no INTEGER DEFAULT 1,
  chapter_name_ta TEXT DEFAULT '',
  chapter_name_en TEXT DEFAULT '',
  learning_outcome TEXT DEFAULT '',
  competency TEXT DEFAULT '', -- 'Knowledge', 'Understanding', 'Application', 'Problem Solving'
  difficulty TEXT NOT NULL DEFAULT 'MEDIUM', -- 'EASY', 'MEDIUM', 'HARD'
  question_ta TEXT NOT NULL,
  question_en TEXT NOT NULL,
  options_json TEXT DEFAULT '[]', -- For Section A MCQs: [{"key":"A","ta":"...","en":"..."}]
  correct_option TEXT DEFAULT '', -- 'A', 'B', 'C', 'D'
  marking_scheme_json TEXT NOT NULL DEFAULT '[]', -- [{"step":1,"desc_en":"Formula","desc_ta":"சூத்திரம்","marks":1}, ...]
  model_answer_text TEXT DEFAULT '',
  FOREIGN KEY (exam_id) REFERENCES edesc_exams(exam_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_edesc_questions_exam ON edesc_questions(exam_id, section, q_no);

-- 3. Student Exam Attempts & Consolidated Scores
CREATE TABLE IF NOT EXISTS edesc_attempts (
  attempt_id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL,
  student_emis TEXT NOT NULL,
  student_name TEXT NOT NULL DEFAULT '',
  school_udise TEXT NOT NULL DEFAULT '',
  school_name TEXT NOT NULL DEFAULT '',
  block_name TEXT NOT NULL DEFAULT '',
  medium TEXT NOT NULL DEFAULT 'TA',
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  submitted_at TEXT DEFAULT '',
  mcq_score REAL NOT NULL DEFAULT 0,
  descriptive_ai_score REAL NOT NULL DEFAULT 0,
  descriptive_final_score REAL NOT NULL DEFAULT 0,
  total_score REAL NOT NULL DEFAULT 0,
  max_score REAL NOT NULL DEFAULT 84,
  status TEXT NOT NULL DEFAULT 'IN_PROGRESS', -- 'IN_PROGRESS', 'SUBMITTED', 'AI_EVALUATED', 'TEACHER_VERIFIED', 'PUBLISHED'
  verified_by TEXT DEFAULT '',
  verified_at TEXT DEFAULT '',
  published_at TEXT DEFAULT '',
  FOREIGN KEY (exam_id) REFERENCES edesc_exams(exam_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_edesc_attempts_exam_status ON edesc_attempts(exam_id, status);
CREATE INDEX IF NOT EXISTS idx_edesc_attempts_school_block ON edesc_attempts(block_name, school_udise);
CREATE INDEX IF NOT EXISTS idx_edesc_attempts_student ON edesc_attempts(student_emis, exam_id);

-- 4. Student Question-Wise Responses (MCQs & Optional Typed Notes)
CREATE TABLE IF NOT EXISTS edesc_responses (
  response_id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  selected_option TEXT DEFAULT '',
  typed_text TEXT DEFAULT '',
  is_mcq_correct INTEGER DEFAULT 0,
  mcq_marks REAL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(attempt_id, question_id),
  FOREIGN KEY (attempt_id) REFERENCES edesc_attempts(attempt_id) ON DELETE CASCADE,
  FOREIGN KEY (question_id) REFERENCES edesc_questions(question_id) ON DELETE CASCADE
);

-- 5. Protected Answer Sheet Files (Private Cloudflare R2 Keys — Never Public)
CREATE TABLE IF NOT EXISTS edesc_answer_files (
  file_id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  page_order INTEGER NOT NULL DEFAULT 1,
  r2_key TEXT NOT NULL, -- e.g. 'edesc/2026/EXAM_10M_01/anon_a8f92c_q15_p1.webp'
  mime_type TEXT NOT NULL DEFAULT 'image/webp',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  rotation_deg INTEGER NOT NULL DEFAULT 0,
  quality_score REAL DEFAULT 1.0, -- Client-side blur/brightness check score
  anonymized_flag INTEGER NOT NULL DEFAULT 1, -- 1 = PII header cropped/stripped before AI
  retention_delete_after TEXT DEFAULT '', -- Controlled post-term deletion date
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (attempt_id) REFERENCES edesc_attempts(attempt_id) ON DELETE CASCADE,
  FOREIGN KEY (question_id) REFERENCES edesc_questions(question_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_edesc_files_attempt_q ON edesc_answer_files(attempt_id, question_id, page_order);

-- 6. AI-Assisted Evaluations (Gemini Vision Step-Mark Output)
CREATE TABLE IF NOT EXISTS edesc_ai_evaluations (
  eval_id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  model_name TEXT NOT NULL DEFAULT 'gemini-2.5-flash',
  ocr_extracted_text TEXT DEFAULT '',
  step_breakdown_json TEXT NOT NULL DEFAULT '[]', -- [{"step":1,"awarded":1,"max":1,"reason":"Correct formula"}]
  ai_suggested_marks REAL NOT NULL DEFAULT 0,
  max_marks REAL NOT NULL DEFAULT 2,
  confidence_score REAL NOT NULL DEFAULT 0, -- 0.0 to 1.0
  uncertainty_flag INTEGER NOT NULL DEFAULT 0, -- 1 = Requires priority teacher inspection
  uncertainty_reason TEXT DEFAULT '',
  feedback_ta TEXT DEFAULT '',
  feedback_en TEXT DEFAULT '',
  evaluated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(attempt_id, question_id),
  FOREIGN KEY (attempt_id) REFERENCES edesc_attempts(attempt_id) ON DELETE CASCADE,
  FOREIGN KEY (question_id) REFERENCES edesc_questions(question_id) ON DELETE CASCADE
);

-- 7. Mandatory Teacher Verification & Mark Overrides
CREATE TABLE IF NOT EXISTS edesc_teacher_approvals (
  approval_id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  teacher_id TEXT NOT NULL,
  teacher_name TEXT NOT NULL DEFAULT '',
  ai_marks REAL NOT NULL DEFAULT 0,
  final_marks REAL NOT NULL DEFAULT 0,
  override_reason TEXT DEFAULT '',
  teacher_remark TEXT DEFAULT '',
  approved_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(attempt_id, question_id),
  FOREIGN KEY (attempt_id) REFERENCES edesc_attempts(attempt_id) ON DELETE CASCADE,
  FOREIGN KEY (question_id) REFERENCES edesc_questions(question_id) ON DELETE CASCADE
);

-- 8. Immutable Audit Logs (Mark Changes, Approvals, Publications, Deletions)
CREATE TABLE IF NOT EXISTS edesc_audit_logs (
  log_id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_role TEXT NOT NULL, -- 'CEO', 'DEO', 'BEO', 'HM', 'TEACHER', 'STUDENT', 'SYSTEM_AI'
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL, -- 'MARK_OVERRIDE', 'APPROVE_SCRIPT', 'PUBLISH_RESULT', 'AI_EVAL', 'FILE_DELETE'
  target_type TEXT NOT NULL, -- 'ATTEMPT', 'QUESTION', 'FILE', 'EXAM'
  target_id TEXT NOT NULL,
  old_val_json TEXT DEFAULT '{}',
  new_val_json TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_edesc_audit_target ON edesc_audit_logs(target_type, target_id, created_at);

-- 9. AI Evaluation Rate-Limit Queue (Essential for $0 Gemini Free Tier 5-15 RPM)
CREATE TABLE IF NOT EXISTS edesc_ai_queue (
  queue_id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 5,
  status TEXT NOT NULL DEFAULT 'PENDING', -- 'PENDING', 'PROCESSING', 'DONE', 'FAILED'
  retry_count INTEGER NOT NULL DEFAULT 0,
  next_retry_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_error TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(attempt_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_edesc_queue_pending ON edesc_ai_queue(status, next_retry_at, priority);

-- 10. Remedial Learning Resources Bank
CREATE TABLE IF NOT EXISTS edesc_remedial_activities (
  remedial_id TEXT PRIMARY KEY,
  class_level INTEGER NOT NULL DEFAULT 10,
  subject_code TEXT NOT NULL DEFAULT 'MATH',
  chapter_no INTEGER NOT NULL,
  competency TEXT DEFAULT '',
  title_ta TEXT NOT NULL,
  title_en TEXT NOT NULL,
  resource_type TEXT NOT NULL DEFAULT 'PRACTICE_MODULE', -- 'VIDEO', 'WORKSHEET', 'PRACTICE_MODULE', 'FORMULA_SHEET'
  resource_url TEXT DEFAULT '',
  trigger_below_pct REAL NOT NULL DEFAULT 50
);

-- 11. Student-Wise Auto-Assigned Remedial Tracking
CREATE TABLE IF NOT EXISTS edesc_student_remedials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id TEXT NOT NULL,
  student_emis TEXT NOT NULL,
  remedial_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ASSIGNED', -- 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED'
  assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT DEFAULT '',
  UNIQUE(attempt_id, remedial_id),
  FOREIGN KEY (attempt_id) REFERENCES edesc_attempts(attempt_id) ON DELETE CASCADE,
  FOREIGN KEY (remedial_id) REFERENCES edesc_remedial_activities(remedial_id) ON DELETE CASCADE
);

-- 12. Role-Based Access Control (CEO, DEO, BEO, HM, Teacher, Student)
CREATE TABLE IF NOT EXISTS edesc_roles (
  role_id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_identifier TEXT NOT NULL, -- EMIS / UDISE / Teacher Mobile / Officer ID
  role_type TEXT NOT NULL, -- 'CEO', 'DEO', 'BEO', 'HM', 'TEACHER', 'STUDENT'
  display_name TEXT NOT NULL DEFAULT '',
  scope_block TEXT DEFAULT '', -- Blank for CEO; Block name for BEO/DEO
  scope_udise TEXT DEFAULT '', -- School UDISE for HM/Teacher/Student
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_identifier, role_type)
);

-- =========================================================================
-- SEED DATA: Phase 1 Pilot Exam (Class 10 Mathematics — 84 Marks)
-- =========================================================================
INSERT OR IGNORE INTO edesc_exams (
  exam_id, title_ta, title_en, class_level, subject_code,
  subject_name_ta, subject_name_en, medium, duration_mins,
  total_questions, total_marks, status
) VALUES (
  'SVG_10_MATH_PILOT_01',
  '10-ஆம் வகுப்பு கணிதம் — சிவகங்கை மின்-விரிவுரை முன்னோட்டத் தேர்வு 1',
  'Class 10 Mathematics — Sivagangai E-Descriptive Pilot Exam 1',
  10, 'MATH', 'கணிதம்', 'Mathematics', 'BOTH', 150, 34, 84, 'ACTIVE'
);

INSERT OR IGNORE INTO edesc_remedial_activities
  (remedial_id, class_level, subject_code, chapter_no, competency, title_ta, title_en, resource_type, resource_url, trigger_below_pct)
VALUES
  ('REM_10M_CH1', 10, 'MATH', 1, 'Understanding', 'அத்தியாயம் 1: உறவுகளும் சார்புகளும் — அடிப்படைப் பயிற்சி', 'Ch 1: Relations & Functions — Foundation Drill', 'WORKSHEET', '/ncert-mcqs/index.html', 50),
  ('REM_10M_CH2', 10, 'MATH', 2, 'Application', 'அத்தியாயம் 2: எண்களும் தொடர்வரிசைகளும் — கூட்டு/பெருக்குத் தொடர் சூத்திரங்கள்', 'Ch 2: Numbers & Sequences — AP/GP Formula Practice', 'FORMULA_SHEET', '/ncert-mcqs/index.html', 50),
  ('REM_10M_CH3', 10, 'MATH', 3, 'Problem Solving', 'அத்தியாயம் 3: இயற்கணிதம் — இருபடிச் சமன்பாடு & அணிகள்', 'Ch 3: Algebra — Quadratic Equations & Matrices', 'PRACTICE_MODULE', '/ncert-mcqs/index.html', 50),
  ('REM_10M_CH6', 10, 'MATH', 6, 'Application', 'அத்தியாயம் 6: முக்கோணவியல் — ஏற்றக்கோணம் & இறக்கக்கோணம் பயிற்சி', 'Ch 6: Trigonometry — Heights & Distances Visual Guide', 'WORKSHEET', '/ncert-mcqs/index.html', 55),
  ('REM_10M_CH7', 10, 'MATH', 7, 'Problem Solving', 'அத்தியாயம் 7: அளவியல் — உருளை, கூம்பு, கோளம் சூத்திர அட்டை', 'Ch 7: Mensuration — 3D Solids Formula & Step Guide', 'FORMULA_SHEET', '/ncert-mcqs/index.html', 55);
