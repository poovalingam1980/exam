// ============================================================================
// SIVAGANGAI E-DESCRIPTIVE EXAM WORKER (exam.ceosvg.in — Standalone Repo v1.00)
// Dedicated GitHub Repo -> Dedicated Cloudflare Worker (exam-ceosvg)
// Shares D1 (cg_ceosvg_db + ceosvg-portal-db), Private R2 (edesc-scripts),
// and AUTH_SECRET (seamless One-Click SSO from cg.ceosvg.in)
// ============================================================================

const PORTAL_AUTH_SALT = "CEOSVG_SEC_SALT_2026_V4::";
const MOBILE_RE = /^[6-9]\d{9}$/;
const UDISE_RE = /^\d{11}$/;

function jsonResponse(obj, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders }
  });
}

function getAuthSecret(env) {
  return String((env && env.AUTH_SECRET) || "ceosvg-default-auth-secret-change-me").trim();
}

function getBearerToken(request) {
  const h = request.headers.get("Authorization") || "";
  if (h.startsWith("Bearer ")) return h.slice(7).trim();
  return "";
}

function safeEqual(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (!sa || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

function clean10Digits(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  if (d.length === 10 && /^[6-9]/.test(d)) return d;
  if (d.length === 12 && d.startsWith("91") && /^[6-9]/.test(d.slice(2))) return d.slice(2);
  if (d.length > 10 && /^[6-9]/.test(d.slice(-10))) return d.slice(-10);
  return d.length === 10 ? d : "";
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function base64UrlEncode(str) {
  return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str) {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  return decodeURIComponent(escape(atob(b64)));
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(str || "")));
  return bytesToHex(new Uint8Array(buf));
}

async function hashPin(pin, saltHex) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey("raw", enc.encode(String(pin)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(String(saltHex)), iterations: 100000, hash: "SHA-256" },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

function bytesToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function signHmacBytes(message, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return new Uint8Array(sig);
}

async function signHmac(message, secret) {
  return bytesToBase64Url(await signHmacBytes(message, secret));
}

async function createSessionToken(payload, secret, ttlSeconds = 60 * 60 * 24 * 30) {
  const body = Object.assign({}, payload, { exp: Math.floor(Date.now() / 1000) + ttlSeconds });
  const encoded = base64UrlEncode(JSON.stringify(body));
  const sig = await signHmac(encoded, secret);
  return `${encoded}.${sig}`;
}

async function verifySessionToken(token, secret) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;
  const rawBytes = await signHmacBytes(encoded, secret);
  const expectedB64 = bytesToBase64Url(rawBytes);
  const expectedHex = bytesToHex(rawBytes);
  if (!safeEqual(sig, expectedB64) && !safeEqual(sig, expectedHex)) return null;
  try {
    const data = JSON.parse(base64UrlDecode(encoded));
    if (!data || !data.exp || data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch {
    return null;
  }
}

async function resolvePortalChunkedVal(portalDb, key, rawVal) {
  if (typeof rawVal !== "string" || rawVal.charCodeAt(0) !== 123 || rawVal.indexOf("__ceosvgChunked") !== 2) return rawVal;
  try {
    const meta = JSON.parse(rawVal);
    const n = Number(meta && meta.chunks) || 0;
    if (n <= 0 || n > 40) return rawVal;
    const cKeys = [];
    for (let i = 0; i < n; i++) cKeys.push(key + "#__chunk_" + i);
    const ph = cKeys.map(() => "?").join(",");
    const cres = await portalDb.prepare(`SELECT k, v FROM portal_kv_store WHERE k IN (${ph})`).bind(...cKeys).all();
    const map = {};
    for (const cr of ((cres && cres.results) || [])) map[cr.k] = cr.v;
    let joined = "";
    for (let i = 0; i < n; i++) {
      const part = map[key + "#__chunk_" + i];
      if (typeof part !== "string") return rawVal;
      joined += part;
    }
    return joined;
  } catch {
    return rawVal;
  }
}

async function verifySchoolViaDirectPortalDb(portalDb, localDb, rawLoginId, password) {
  if (!portalDb) return null;
  try {
    const cleanId = String(rawLoginId || "").trim();
    const digitsOnly = cleanId.replace(/\D/g, "");
    let uNo = "";
    if (UDISE_RE.test(digitsOnly) && localDb) {
      const localSc = await localDb.prepare("SELECT uno FROM schools WHERE udise = ?").bind(digitsOnly).first().catch(() => null);
      if (localSc && localSc.uno) uNo = String(localSc.uno).trim();
    } else {
      uNo = cleanId;
    }
    if (!uNo) return null;

    const [authRow, schoolRow] = await Promise.all([
      portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind(`ceosvg_live/school_auth/${uNo}`).first(),
      portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind(`ceosvg_live/master_schools_by_uno/${uNo}`).first()
    ]);
    if (!authRow || !authRow.v) return null;

    const expectedHash = (await sha256Hex(PORTAL_AUTH_SALT + password)).toLowerCase();
    let parsedAuth = null;
    try { parsedAuth = JSON.parse(authRow.v); } catch { parsedAuth = String(authRow.v).trim(); }

    let matched = false;
    if (typeof parsedAuth === "string") {
      matched = safeEqual(parsedAuth.toLowerCase(), expectedHash);
    } else if (parsedAuth && typeof parsedAuth === "object") {
      const candidateHashes = [
        parsedAuth.hash, parsedAuth.passHash, parsedAuth.passwordHash,
        parsedAuth.pinHash, parsedAuth.sha256, parsedAuth.pwdHash
      ].filter((h) => typeof h === "string" && h.length >= 32);
      for (const h of candidateHashes) {
        if (safeEqual(h.trim().toLowerCase(), expectedHash)) { matched = true; break; }
      }
      if (!matched && parsedAuth.password && String(parsedAuth.password).trim() === password) matched = true;
      if (!matched && parsedAuth.pin && String(parsedAuth.pin).trim() === password) matched = true;
    }
    if (!matched) return null;

    let schoolObj = { uNo };
    if (schoolRow && schoolRow.v) {
      try { schoolObj = Object.assign({ uNo }, JSON.parse(schoolRow.v)); } catch {}
    }
    return { ok: true, verified: true, uNo, school: schoolObj };
  } catch {
    return null;
  }
}

async function sha256HexPlain(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(str || "")));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

function extractBirthYear4(dobRaw) {
  const s = String(dobRaw || "").trim();
  if (!s) return "";
  const m4 = s.match(/(19\d{2}|20\d{2})/);
  if (m4) return m4[1];
  return "";
}

async function resolveSchoolMetaByUno(db, uNo) {
  const u = String(uNo || "").trim();
  if (!db || !u) return { udise: "", school_name: "", block_name: "" };
  const row = await db.prepare("SELECT udise, school_name_en, block_name FROM schools WHERE uno = ? LIMIT 1").bind(u).first().catch(() => null);
  if (row) return { udise: row.udise || "", school_name: row.school_name_en || "", block_name: row.block_name || "" };
  return { udise: "", school_name: "", block_name: "" };
}

async function verifyPortalTeacherCredentials(env, rawLoginId, rawPassword) {
  const loginId = String(rawLoginId || "").trim();
  const password = String(rawPassword || "").trim();
  if (!loginId || !password) return null;

  // Tier 1: Exact portal.ceosvg.in Class Teacher Auth (ceosvg_live/class_teacher_auth/<emisId>)
  if (env.PORTAL_DB) {
    try {
      const ctKey = "ceosvg_live/class_teacher_auth/" + loginId;
      const row = await env.PORTAL_DB.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind(ctKey).first().catch(() => null);
      if (row && row.v) {
        const rec = JSON.parse(await resolvePortalChunkedVal(env.PORTAL_DB, ctKey, row.v));
        if (rec && rec.passHash) {
          const computed = await sha256HexPlain(`${loginId}::${password}`);
          if (safeEqual(computed.toLowerCase(), String(rec.passHash).trim().toLowerCase())) {
            const sch = await resolveSchoolMetaByUno(env.DB, rec.uNo);
            return {
              ok: true,
              source: "portal_class_teacher",
              emis_id: String(rec.emisId || loginId),
              name: String(rec.nameEn || rec.nameTa || loginId).trim(),
              name_ta: String(rec.nameTa || "").trim(),
              desig: String(rec.desig || "Class Teacher").trim(),
              subject: `Class ${rec.std || "10"} (${rec.secId || "A"}) • ${rec.desig || "Class Teacher"}`,
              uNo: String(rec.uNo || ""),
              school_udise: sch.udise,
              school_name: sch.school_name || String(rec.schoolNameEn || rec.schoolNameTa || ""),
              block_name: sch.block_name || "",
              std: String(rec.std || "10"),
              sec_id: String(rec.secId || ""),
              allowed_secs: Array.isArray(rec.allowedSecIds) ? rec.allowedSecIds : (rec.secId ? [rec.secId] : [])
            };
          }
          return { ok: false, error: "வகுப்பாசிரியர் கடவுச்சொல் தவறானது (எ.கா: முதல் 4 இலக்க WhatsApp@பிறந்த ஆண்டு — 9626@1980)." };
        }
      }
    } catch {}

    // Tier 2: Any Subject Teacher in PORTAL_DB (emis_staff_by_uno + school_extra WhatsApp + DOB year)
    if (/^\d{4}@\d{4}$/.test(password) && /^\d{5,15}$/.test(loginId)) {
      try {
        const [wa4Input, yobInput] = password.split("@");
        const likePat = `%${loginId}%`;
        const [metaRow, staffRes, staticRes] = await Promise.all([
          env.PORTAL_DB.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind("ceosvg_live/emis_staff_meta").first().catch(() => null),
          env.PORTAL_DB.prepare("SELECT k, v FROM portal_kv_store WHERE k >= ? AND k < ? AND v LIKE ? LIMIT 6").bind("ceosvg_live/emis_staff_by_uno/", "ceosvg_live/emis_staff_by_uno0", likePat).all().catch(() => ({ results: [] })),
          env.PORTAL_DB.prepare("SELECT k, v FROM portal_kv_store WHERE k >= ? AND k < ? AND v LIKE ? LIMIT 6").bind("ceosvg_live/static_master/emis_staff_by_uno/", "ceosvg_live/static_master/emis_staff_by_uno0", likePat).all().catch(() => ({ results: [] }))
        ]);
        let pool = [];
        if (metaRow && metaRow.v) {
          try { const mo = JSON.parse(metaRow.v); if (Array.isArray(mo.pool)) pool = mo.pool; } catch {}
        }
        const allRows = [
          ...((staffRes && staffRes.results) || []).map(r => ({ uNo: String(r.k || "").replace("ceosvg_live/emis_staff_by_uno/", ""), k: r.k, v: r.v })),
          ...((staticRes && staticRes.results) || []).map(r => ({ uNo: String(r.k || "").replace("ceosvg_live/static_master/emis_staff_by_uno/", ""), k: r.k, v: r.v }))
        ];
        for (const sr of allRows) {
          let arr = [];
          try { arr = JSON.parse(await resolvePortalChunkedVal(env.PORTAL_DB, sr.k, sr.v)); } catch { continue; }
          if (!Array.isArray(arr)) continue;
          const hit = arr.find(r => Array.isArray(r) && String(r[1] || "").trim() === loginId);
          if (!hit) continue;

          // Load school_extra/<uNo> to get updated WhatsApp & DOB
          let prof = null;
          const exRow = await env.PORTAL_DB.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind("ceosvg_live/school_extra/" + sr.uNo).first().catch(() => null);
          if (exRow && exRow.v) {
            try {
              const exObj = JSON.parse(await resolvePortalChunkedVal(env.PORTAL_DB, "ceosvg_live/school_extra/" + sr.uNo, exRow.v));
              if (exObj && exObj.ebs2026 && exObj.ebs2026.staffProfiles && exObj.ebs2026.staffProfiles[loginId]) {
                prof = exObj.ebs2026.staffProfiles[loginId];
              }
            } catch {}
          }
          const phones = [
            prof && prof.whatsapp, prof && prof.whatsappNo, prof && prof.whatsappNumber, prof && prof.mobile, prof && prof.phone, prof && prof.altMobile,
            hit[17], hit[18]
          ].map(clean10Digits).filter(Boolean);
          const yob = extractBirthYear4((prof && prof.dob) || hit[5] || "");
          const waOk = phones.some(ph => ph.slice(0, 4) === wa4Input);
          const yobOk = yob && yob === yobInput;
          if (waOk && yobOk) {
            const sch = await resolveSchoolMetaByUno(env.DB, sr.uNo);
            const desig = String((prof && prof.desig) || pool[hit[3]] || "Subject Teacher").trim();
            const subj = String((prof && prof.subject) || pool[hit[7]] || desig).trim();
            return {
              ok: true,
              source: "portal_subject_teacher",
              emis_id: loginId,
              name: String((prof && prof.name) || hit[2] || loginId).trim(),
              name_ta: String((prof && prof.nameTa) || hit[13] || "").trim(),
              desig,
              subject: subj,
              mobile: phones[0] || "",
              uNo: sr.uNo,
              school_udise: sch.udise,
              school_name: sch.school_name,
              block_name: sch.block_name
            };
          }
          return { ok: false, error: "ஆசிரியர் கடவுச்சொல் பொருந்தவில்லை (முதல் 4 இலக்க WhatsApp@பிறந்த ஆண்டு, எ.கா: 9626@1980)." };
        }
      } catch {}
    }
  }
  return null;
}

async function handleExamSsoHandoff(request, env) {
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  const secret = getAuthSecret(env);
  const rawTok = getBearerToken(request);
  let body = {};
  try { body = await request.json(); } catch {}
  const sess = await verifySessionToken(rawTok || String(body.token || ""), secret);
  if (!sess) return jsonResponse({ ok: false, error: "Valid cg.ceosvg.in session required." }, 401);

  const roleUp = String(sess.role || "STUDENT").toUpperCase();
  const payload = {
    type: "exam_sso",
    role: roleUp === "ADMIN" ? "CEO" : roleUp,
    display_name: String(sess.display_name || sess.name || sess.school_name || roleUp),
    emis: String(sess.emis || sess.emis_id || ""),
    mobile: String(sess.mobile || sess.username || ""),
    school_udise: String(sess.udise || sess.school_udise || ""),
    school_name: String(sess.school_name || ""),
    block_name: String(sess.block_name || sess.block || ""),
    subject: String(sess.subject || ""),
    exp: Date.now() + 120000
  };
  const handoffToken = await createSessionToken(payload, secret);
  return jsonResponse({ ok: true, exam_sso: handoffToken, role: payload.role, display_name: payload.display_name });
}

async function handleExamSsoExchange(request, env) {
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  const secret = getAuthSecret(env);
  let body = {};
  try { body = await request.json(); } catch {}
  const raw = String(body.exam_sso || "").trim();
  const data = await verifySessionToken(raw, secret);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!data || data.type !== "exam_sso" || (data.exp && nowSec > Number(data.exp))) {
    return jsonResponse({ ok: false, error: "SSO இணைப்பு காலாவதியாகிவிட்டது. cg.ceosvg.in வழியே மீண்டும் உள்நுழையவும்." }, 401);
  }
  const freshToken = await createSessionToken({
    role: data.role,
    display_name: data.display_name,
    emis: data.emis,
    mobile: data.mobile,
    udise: data.school_udise,
    school_name: data.school_name,
    block_name: data.block_name,
    subject: data.subject,
    class_group: data.class_group || ""
  }, secret);
  return jsonResponse({
    ok: true,
    role: data.role,
    display_name: data.display_name,
    emis: data.emis,
    mobile: data.mobile,
    school_udise: data.school_udise,
    school_name: data.school_name,
    block_name: data.block_name,
    subject: data.subject,
    class_group: data.class_group || "",
    token: freshToken
  });
}

let _edescSchemaReady = false;

async function ensureEdescSchema(db) {
  if (_edescSchemaReady || !db) return;
  const stmts = [
    `CREATE TABLE IF NOT EXISTS edesc_attempts (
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
      max_score REAL NOT NULL DEFAULT 31,
      status TEXT NOT NULL DEFAULT 'IN_PROGRESS',
      verified_by TEXT DEFAULT '',
      verified_at TEXT DEFAULT '',
      published_at TEXT DEFAULT ''
    )`,
    `CREATE TABLE IF NOT EXISTS edesc_responses (
      response_id INTEGER PRIMARY KEY AUTOINCREMENT,
      attempt_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      selected_option TEXT DEFAULT '',
      typed_text TEXT DEFAULT '',
      is_mcq_correct INTEGER DEFAULT 0,
      mcq_marks REAL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(attempt_id, question_id)
    )`,
    `CREATE TABLE IF NOT EXISTS edesc_answer_files (
      file_id TEXT PRIMARY KEY,
      attempt_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      page_order INTEGER NOT NULL DEFAULT 1,
      r2_key TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'image/webp',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      rotation_deg INTEGER NOT NULL DEFAULT 0,
      quality_score REAL DEFAULT 1.0,
      anonymized_flag INTEGER NOT NULL DEFAULT 1,
      retention_delete_after TEXT DEFAULT '',
      uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS edesc_ai_evaluations (
      eval_id INTEGER PRIMARY KEY AUTOINCREMENT,
      attempt_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      model_name TEXT NOT NULL DEFAULT 'gemini-3.8-flash',
      ocr_extracted_text TEXT DEFAULT '',
      step_breakdown_json TEXT NOT NULL DEFAULT '[]',
      ai_suggested_marks REAL NOT NULL DEFAULT 0,
      max_marks REAL NOT NULL DEFAULT 2,
      confidence_score REAL NOT NULL DEFAULT 0,
      uncertainty_flag INTEGER NOT NULL DEFAULT 0,
      uncertainty_reason TEXT DEFAULT '',
      feedback_ta TEXT DEFAULT '',
      feedback_en TEXT DEFAULT '',
      evaluated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(attempt_id, question_id)
    )`,
    `CREATE TABLE IF NOT EXISTS edesc_teacher_approvals (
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
      UNIQUE(attempt_id, question_id)
    )`,
    `CREATE TABLE IF NOT EXISTS edesc_ai_chats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attempt_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      turn_no INTEGER NOT NULL DEFAULT 1,
      student_message TEXT NOT NULL,
      ai_reply_ta TEXT NOT NULL,
      prev_marks REAL DEFAULT 0,
      new_marks REAL DEFAULT 0,
      score_upgraded INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `ALTER TABLE edesc_attempts ADD COLUMN student_review_status TEXT DEFAULT ''`,
    `ALTER TABLE edesc_attempts ADD COLUMN escalation_reason TEXT DEFAULT ''`,
    `ALTER TABLE section_subject_teachers ADD COLUMN teacher_email TEXT DEFAULT ''`,
    `ALTER TABLE schools ADD COLUMN school_email TEXT DEFAULT ''`,
    `CREATE TABLE IF NOT EXISTS section_subject_teachers (
      school_udise TEXT NOT NULL,
      std TEXT NOT NULL DEFAULT '10',
      section TEXT NOT NULL,
      subject_code TEXT NOT NULL,
      teacher_name TEXT NOT NULL DEFAULT '',
      teacher_mobile TEXT NOT NULL DEFAULT '',
      staff_id TEXT NOT NULL DEFAULT '',
      updated_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (school_udise, std, section, subject_code)
    )`,
    `CREATE TABLE IF NOT EXISTS edesc_audit_logs (
      log_id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_role TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      old_val_json TEXT DEFAULT '{}',
      new_val_json TEXT DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`
  ];
  for (const s of stmts) {
    try { await db.prepare(s).run(); } catch (e) {}
  }
  const seedStmts = [
    `INSERT OR IGNORE INTO edesc_exams (exam_id, title_ta, title_en, class_level, subject_code, status) VALUES ('SVG_10_MATH_PRE_HY_01', '10-ஆம் வகுப்பு கணிதம் — மாதிரித் தேர்வு - 1 (Model Test - 1)', 'Class 10 Mathematics — Model Test - 1', 10, 'MAT', 'ACTIVE')`,
    `INSERT OR IGNORE INTO edesc_exams (exam_id, title_ta, title_en, class_level, subject_code, status) VALUES ('SVG_10_SOC_PRE_HY_01', '10-ஆம் வகுப்பு சமூக அறிவியல் — மாதிரித் தேர்வு - 1 (Model Test - 1)', 'Class 10 Social Science — Model Test - 1', 10, 'SOC', 'ACTIVE')`,
    `INSERT OR IGNORE INTO edesc_questions (question_id, exam_id, q_no, section, q_type, max_marks, question_ta, question_en) VALUES ('Q01','SVG_10_MATH_PILOT_01',1,'A','MCQ',1,'Q01','Q01'),('Q02','SVG_10_MATH_PILOT_01',2,'A','MCQ',1,'Q02','Q02'),('Q03','SVG_10_MATH_PILOT_01',3,'A','MCQ',1,'Q03','Q03'),('Q04','SVG_10_MATH_PILOT_01',4,'A','MCQ',1,'Q04','Q04'),('Q05','SVG_10_MATH_PILOT_01',5,'A','MCQ',1,'Q05','Q05'),('Q06','SVG_10_MATH_PILOT_01',6,'A','MCQ',1,'Q06','Q06'),('Q07','SVG_10_MATH_PILOT_01',7,'A','MCQ',1,'Q07','Q07'),('Q08','SVG_10_MATH_PILOT_01',8,'A','MCQ',1,'Q08','Q08'),('Q09','SVG_10_MATH_PILOT_01',9,'A','MCQ',1,'Q09','Q09'),('Q10','SVG_10_MATH_PILOT_01',10,'A','MCQ',1,'Q10','Q10'),('Q11','SVG_10_MATH_PILOT_01',11,'A','MCQ',1,'Q11','Q11'),('Q12','SVG_10_MATH_PILOT_01',12,'A','MCQ',1,'Q12','Q12'),('Q13','SVG_10_MATH_PILOT_01',13,'A','MCQ',1,'Q13','Q13'),('Q14','SVG_10_MATH_PILOT_01',14,'A','MCQ',1,'Q14','Q14'),('Q15','SVG_10_MATH_PILOT_01',15,'B','SHORT',2,'Q15','Q15'),('Q16','SVG_10_MATH_PILOT_01',16,'B','SHORT',2,'Q16','Q16'),('Q17','SVG_10_MATH_PILOT_01',17,'B','SHORT',2,'Q17','Q17'),('Q18','SVG_10_MATH_PILOT_01',18,'B','SHORT',2,'Q18','Q18'),('Q19','SVG_10_MATH_PILOT_01',19,'B','SHORT',2,'Q19','Q19'),('Q20','SVG_10_MATH_PILOT_01',20,'B','SHORT',2,'Q20','Q20'),('Q21','SVG_10_MATH_PILOT_01',21,'B','SHORT',2,'Q21','Q21'),('Q22','SVG_10_MATH_PILOT_01',22,'B','SHORT',2,'Q22','Q22'),('Q23','SVG_10_MATH_PILOT_01',23,'B','SHORT',2,'Q23','Q23'),('Q24','SVG_10_MATH_PILOT_01',24,'B','SHORT',2,'Q24','Q24'),('Q25','SVG_10_MATH_PILOT_01',25,'C','LONG',5,'Q25','Q25'),('Q26','SVG_10_MATH_PILOT_01',26,'C','LONG',5,'Q26','Q26'),('Q27','SVG_10_MATH_PILOT_01',27,'C','LONG',5,'Q27','Q27'),('Q28','SVG_10_MATH_PILOT_01',28,'C','LONG',5,'Q28','Q28'),('Q29','SVG_10_MATH_PILOT_01',29,'C','LONG',5,'Q29','Q29'),('Q30','SVG_10_MATH_PILOT_01',30,'C','LONG',5,'Q30','Q30'),('Q31','SVG_10_MATH_PILOT_01',31,'C','LONG',5,'Q31','Q31'),('Q32','SVG_10_MATH_PILOT_01',32,'C','LONG',5,'Q32','Q32'),('Q33','SVG_10_MATH_PILOT_01',33,'C','LONG',5,'Q33','Q33'),('Q34','SVG_10_MATH_PILOT_01',34,'C','LONG',5,'Q34','Q34')`
  ];
  for (const ss of seedStmts) { try { await db.prepare(ss).run(); } catch (e) {} }
  for (const colSql of [
    "ALTER TABLE edesc_attempts ADD COLUMN school_name TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE edesc_attempts ADD COLUMN verified_by TEXT DEFAULT ''",
    "ALTER TABLE edesc_attempts ADD COLUMN published_at TEXT DEFAULT ''",
    "ALTER TABLE edesc_attempts ADD COLUMN verified_at TEXT DEFAULT ''",
    "ALTER TABLE edesc_attempts ADD COLUMN time_taken_sec INTEGER DEFAULT 0",
    "ALTER TABLE edesc_attempts ADD COLUMN descriptive_ai_score REAL NOT NULL DEFAULT 0",
    "ALTER TABLE edesc_attempts ADD COLUMN descriptive_final_score REAL NOT NULL DEFAULT 0",
    "ALTER TABLE edesc_attempts ADD COLUMN total_score REAL NOT NULL DEFAULT 0",
    "ALTER TABLE edesc_attempts ADD COLUMN mcq_score REAL NOT NULL DEFAULT 0",
    "ALTER TABLE edesc_attempts ADD COLUMN submitted_at TEXT DEFAULT ''",
    "ALTER TABLE edesc_attempts ADD COLUMN started_at TEXT DEFAULT ''",
    "ALTER TABLE edesc_attempts ADD COLUMN attempt_no INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE edesc_attempts ADD COLUMN retake_status TEXT DEFAULT ''",
    "ALTER TABLE edesc_attempts ADD COLUMN retake_reason TEXT DEFAULT ''",
    "ALTER TABLE edesc_attempts ADD COLUMN retake_approved_by TEXT DEFAULT ''"
  ]) {
    try { await db.prepare(colSql).run(); } catch (e) {}
  }
  _edescSchemaReady = true;
}

function base64ToUint8Array(b64) {
  const binStr = atob(b64);
  const len = binStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binStr.charCodeAt(i);
  return bytes;
}

function resolveSubjectPaidKey(env, examId) {
  if (!env) return "";
  const id = String(examId || "").toUpperCase();
  if (id.includes("_TAM_") || id.includes("TAMIL")) return String(env.GEMINI_KEY_TAMIL || "").trim();
  if (id.includes("_ENG_") || id.includes("ENGLISH")) return String(env.GEMINI_KEY_ENGLISH || "").trim();
  if (id.includes("_MAT_") || id.includes("MATH")) return String(env.GEMINI_KEY_MATHS || "").trim();
  if (id.includes("_SCI_") || id.includes("SCIENCE")) return String(env.GEMINI_KEY_SCIENCE || "").trim();
  if (id.includes("_SOC_") || id.includes("SOCIAL")) return String(env.GEMINI_KEY_SOCIAL || "").trim();
  return "";
}

function buildGeminiKeyChain(env, examId = "") {
  // Dedicated Paid Tier project key per subject (100% ToS-compliant Paid Tier isolation)
  const subjPaidKey = resolveSubjectPaidKey(env, examId);
  const paidKey = String((env && (env.GEMINI_API_KEY || env.GEMINI_PAID_API_KEY)) || "").trim();
  if (subjPaidKey) {
    const chain = [{ tier: "PAID_SUBJECT", key: subjPaidKey }];
    if (paidKey && paidKey !== subjPaidKey) chain.push({ tier: "PAID", key: paidKey });
    return chain;
  }
  const freeRaw = [
    String((env && env.GEMINI_FREE_API_KEY) || "").trim(),
    String((env && env.GEMINI_FREE_API_KEY_2) || "").trim(),
    String((env && env.GEMINI_FREE_API_KEY_3) || "").trim()
  ].filter(Boolean);
  const uniqueFree = freeRaw.filter((k, i, a) => a.indexOf(k) === i);
  if (uniqueFree.length > 1) {
    const startIdx = Math.floor(Math.random() * uniqueFree.length);
    const rotated = uniqueFree.slice(startIdx).concat(uniqueFree.slice(0, startIdx));
    uniqueFree.splice(0, uniqueFree.length, ...rotated);
  }
  const chain = uniqueFree.map(k => ({ tier: "FREE", key: k }));
  if (paidKey && !uniqueFree.includes(paidKey)) chain.push({ tier: "PAID", key: paidKey });
  return chain;
}
function isQuotaOrKeyFailure(status, msg) {
  const s = Number(status || 0);
  const m = String(msg || "").toLowerCase();
  return s === 429 || s === 402 || s === 403 || m.includes("quota") || m.includes("rate limit") || m.includes("resource_exhausted") || m.includes("billing");
}
function isFatalKeyAuthFailure(status, msg) {
  const s = Number(status || 0);
  const m = String(msg || "").toLowerCase();
  return s === 401 || (s === 403 && (m.includes("api key") || m.includes("permission") || m.includes("billing"))) || m.includes("api_key_invalid");
}
function buildGeminiCandidateModels(env, preferLite = false) {
  const envPrimary = String((env && env.GEMINI_MODEL) || "").trim();
  const envLite = String((env && env.GEMINI_LITE_MODEL) || "gemini-3.5-flash-lite").trim();
  const stdFlash = "gemini-3.8-flash";
  const fallbackFlash = "gemini-3.5-flash";
  const list = preferLite
    ? [envLite, envPrimary, stdFlash, "gemini-3.5-flash-lite", fallbackFlash]
    : [envPrimary, stdFlash, envLite, "gemini-3.5-flash-lite", fallbackFlash];
  return list.filter((v, i, a) => v && a.indexOf(v) === i);
}
function extractGeminiText(gJson) {
  const parts = (gJson && gJson.candidates && gJson.candidates[0] && gJson.candidates[0].content && gJson.candidates[0].content.parts) || [];
  const nonThought = parts.filter(p => p && !p.thought && typeof p.text === "string").map(p => p.text).join("\n").trim();
  if (nonThought) return nonThought;
  return parts.map(p => (p && typeof p.text === "string" ? p.text : "")).join("\n").trim();
}
function buildGeminiGenConfig(env, baseCfg, thinkingBudgetDefault = 0, modelName = "") {
  const cfg = { ...baseCfg };
  const mLow = String(modelName || "").toLowerCase();
  const supportsBudget = (mLow.includes("3.8-flash") || mLow.includes("3.5-flash")) && !mLow.includes("lite");
  if (supportsBudget) {
    const envBudget = env && env.GEMINI_THINKING_BUDGET != null && String(env.GEMINI_THINKING_BUDGET).trim() !== ""
      ? Number(env.GEMINI_THINKING_BUDGET)
      : thinkingBudgetDefault;
    if (Number.isFinite(envBudget) && envBudget >= 0) {
      cfg.thinkingConfig = { thinkingBudget: Math.floor(envBudget) };
    }
  }
  return cfg;
}
async function fetchGeminiWithSafeConfig(gUrl, contents, baseGenCfg, thinkBudget, mdl, env, timeoutMs) {
  const cfgWithThink = buildGeminiGenConfig(env, baseGenCfg, thinkBudget, mdl);
  let gResp = await fetch(gUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contents, generationConfig: cfgWithThink }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  let gJson = await gResp.json().catch(() => null);
  // If model rejects thinkingConfig with HTTP 400, retry immediately without thinkingConfig
  if (!gResp.ok && gResp.status === 400 && cfgWithThink.thinkingConfig) {
    const gResp2 = await fetch(gUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents, generationConfig: { ...baseGenCfg } }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const gJson2 = await gResp2.json().catch(() => null);
    return { gResp: gResp2, gJson: gJson2 };
  }
  return { gResp, gJson };
}

const BLIND_EVAL_RULE =
  "STRICT BLIND RE-EVALUATION RULE (CRITICAL): The uploaded answer script may already have been graded by a human teacher. " +
  "You MUST COMPLETELY IGNORE all prior human/teacher markings — including red, green, pink, or contrasting-ink ticks (✓), crosses (✗), circles, underlines, marginal or boxed scores (e.g., 0, ½, 1, 1½, 2/2, 5/5), totals, teacher signatures, stamps, and written teacher remarks or corrections (e.g., 'Good', 'Wrong', 'Check', or teacher-inserted steps/answers). " +
  "NEVER anchor to, copy, or be influenced by any existing marks or ticks on the page. Evaluate ONLY the student's own original handwritten work (typically in blue/black ink or pencil) independently from scratch against the official rubric. " +
  "Only if heavy teacher markings physically obscure the student's handwriting so it cannot be read, set uncertainty_flag to true and explain briefly in Tamil.";

function normalizeQuestionId(rawId, validIds = null) {
  const s = String(rawId || "").trim().toUpperCase();
  if (!s) return "";
  if (validIds && validIds.has(s)) return s;
  const m = s.match(/(\d{1,2})/);
  if (m) {
    const num = Number(m[1]);
    const cand = "Q" + (num < 10 ? "0" + num : String(num));
    if (!validIds || validIds.has(cand)) return cand;
    const candPlain = "Q" + num;
    if (validIds.has(candPlain)) return candPlain;
  }
  return s.replace(/[^A-Z0-9]/g, "");
}

function extractPageNumberFromRow(r) {
  if (r && r.page_number != null && Number(r.page_number) > 0) return Number(r.page_number);
  const txt = String((r && (r.ocr_extracted_text || r.ocr)) || "");
  const m = txt.match(/\[Page\s+(\d+)\]/i);
  return m ? Number(m[1]) : 9999;
}

function safeParseBulkEvaluationsJson(rawTxt) {
  const cleaned = String(rawTxt || "").replace(/^```json\s*/i, "").replace(/```\s*$/, "").trim();
  if (!cleaned) throw new Error("Empty JSON response");
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && Array.isArray(parsed.evaluations)) return parsed;
    if (Array.isArray(parsed)) return { evaluations: parsed };
  } catch (primaryErr) {
    // v1.44-live: Salvage complete evaluation objects if Gemini truncated JSON mid-stream
    const arrIdx = cleaned.indexOf("[");
    if (arrIdx >= 0) {
      const salvaged = [];
      let inStr = false, esc = false, depth = 0, objStart = -1;
      for (let i = arrIdx + 1; i < cleaned.length; i++) {
        const ch = cleaned[i];
        if (inStr) {
          if (esc) { esc = false; continue; }
          if (ch === "\\") { esc = true; continue; }
          if (ch === '"') { inStr = false; }
          continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === "{") {
          if (depth === 0) objStart = i;
          depth++;
        } else if (ch === "}") {
          depth--;
          if (depth === 0 && objStart >= 0) {
            const slice = cleaned.slice(objStart, i + 1);
            try {
              const obj = JSON.parse(slice);
              if (obj && obj.question_id) salvaged.push(obj);
            } catch (_) {}
            objStart = -1;
          }
        }
      }
      if (salvaged.length > 0) {
        return { evaluations: salvaged, salvaged: true };
      }
    }
    throw primaryErr;
  }
  return { evaluations: [] };
}

function computeCappedDescriptiveScore(examId, rows) {
  // v1.43-live: Enforce FIRST-WRITTEN order (Page No -> Script Sequence/rowid). Last-written extra answers get 0 marks!
  const e = String(examId || "").toUpperCase();
  const byQ = new Map();
  (rows || []).forEach((r, idx) => {
    const qId = normalizeQuestionId(r.question_id);
    if (!qId) return;
    const val = Math.max(0, Number(r.marks ?? r.ai_suggested_marks ?? r.final_marks ?? 0));
    const pg = extractPageNumberFromRow(r);
    const seq = r.seq != null ? Number(r.seq) : idx;
    if (!byQ.has(qId)) {
      byQ.set(qId, { m: val, pg, seq });
    } else {
      const prev = byQ.get(qId);
      // Keep higher mark if duplicate option (e.g. 43a/43b), preserving earliest page/seq
      byQ.set(qId, { m: Math.max(prev.m, val), pg: Math.min(prev.pg, pg), seq: Math.min(prev.seq, seq) });
    }
  });

  const hasHighQ = Array.from(byQ.keys()).some(k => Number(k.replace(/^Q/, "")) >= 20);
  const is100Mark = e.includes("TEST_02") || e.includes("PRE_HY") || e.includes("MODEL_02") || e.includes("_100") || hasHighQ;

  const countedIds = new Set();
  const extraIds = new Set();
  let sec2 = 0, sec5 = 0, sec8 = 0;

  if (is100Mark) {
    // Part II (2 Marks: Q15-Q28) — v1.79-live: Ignore 0-mark/struck-out rows; sort by highest marks first (tie-break by page/seq);
    // if Q28 is attempted count Q28 + best 9 from Q15-Q27, else allow best 10 from Q15-Q27 (supports papers where another Q like Q26 is compulsory).
    const hasQ28 = byQ.has("Q28") && byQ.get("Q28").m > 0;
    const secBLimit = hasQ28 ? 9 : 10;
    const secBOpt = [];
    for (let n = 15; n <= 27; n++) {
      const k = "Q" + n;
      if (byQ.has(k) && byQ.get(k).m > 0) { const it = byQ.get(k); secBOpt.push({ id: k, m: Math.min(2, it.m), pg: it.pg, seq: it.seq }); }
    }
    secBOpt.sort((a, b) => (a.pg !== b.pg ? a.pg - b.pg : a.seq - b.seq));
    secBOpt.forEach((it, idx) => {
      if (idx < secBLimit) { countedIds.add(it.id); sec2 += it.m; }
      else { extraIds.add(it.id); }
    });
    if (hasQ28) {
      countedIds.add("Q28");
      sec2 += Math.min(2, byQ.get("Q28").m);
    }
    sec2 = Math.min(20, Math.round(sec2 * 10) / 10);

    // Part III (5 Marks: Q29-Q42) — Compulsory Q42 + FIRST 9 optional answers written (by Page -> Script Order); LAST extra ones get 0
    const secCOpt = [];
    for (let n = 29; n <= 41; n++) {
      const k = "Q" + n;
      if (byQ.has(k)) { const it = byQ.get(k); secCOpt.push({ id: k, m: Math.min(5, it.m), pg: it.pg, seq: it.seq }); }
    }
    secCOpt.sort((a, b) => (a.pg !== b.pg ? a.pg - b.pg : a.seq - b.seq));
    secCOpt.forEach((it, idx) => {
      if (idx < 9) { countedIds.add(it.id); sec5 += it.m; }
      else { extraIds.add(it.id); }
    });
    if (byQ.has("Q42")) {
      countedIds.add("Q42");
      sec5 += Math.min(5, byQ.get("Q42").m);
    }
    sec5 = Math.min(50, Math.round(sec5 * 10) / 10);

    // Part IV (8 Marks: Q43 Geometry, Q44 Graph — Max 2 Qs = 16m)
    for (const k of ["Q43", "Q44"]) {
      if (byQ.has(k)) {
        countedIds.add(k);
        sec8 += Math.min(8, byQ.get(k).m);
      }
    }
    sec8 = Math.min(16, Math.round(sec8 * 10) / 10);

    const total = Math.min(86, Math.round((sec2 + sec5 + sec8) * 10) / 10);
    return { total, sec2, sec5, sec8, countedIds, extraIds, is100Mark: true };
  }

  // 25-Mark Pilot Exams (Q15-Q17: 2m each = 6m, Q18: 5m = 5m -> Max 11m)
  let total = 0;
  for (const [k, it] of byQ.entries()) {
    const n = Number(k.replace(/^Q/, ""));
    if (n >= 15 && n <= 17) { const mv = Math.min(2, it.m); sec2 += mv; total += mv; countedIds.add(k); }
    else if (n === 18) { const mv = Math.min(5, it.m); sec5 += mv; total += mv; countedIds.add(k); }
    else if (n >= 19) { extraIds.add(k); }
  }
  total = Math.min(11, Math.round(total * 10) / 10);
  return { total, sec2: Math.round(sec2 * 10) / 10, sec5: Math.round(sec5 * 10) / 10, sec8: 0, countedIds, extraIds, is100Mark: false };
}

async function recomputeAttemptAiScore(db, attemptId, examId = "") {
  let exId = String(examId || "").trim();
  if (!exId && attemptId) {
    const r = await db.prepare("SELECT exam_id FROM edesc_attempts WHERE attempt_id = ? LIMIT 1").bind(attemptId).first().catch(() => null);
    if (r && r.exam_id) exId = String(r.exam_id);
  }
  const rows = (await db.prepare(
    "SELECT question_id, ai_suggested_marks AS marks, ocr_extracted_text, rowid AS seq FROM edesc_ai_evaluations WHERE attempt_id = ? ORDER BY rowid ASC"
  ).bind(attemptId).all().catch(() => ({ results: [] }))).results || [];
  return computeCappedDescriptiveScore(exId, rows);
}

async function recomputeAttemptFinalScore(db, attemptId, examId = "") {
  let exId = String(examId || "").trim();
  if (!exId && attemptId) {
    const r = await db.prepare("SELECT exam_id FROM edesc_attempts WHERE attempt_id = ? LIMIT 1").bind(attemptId).first().catch(() => null);
    if (r && r.exam_id) exId = String(r.exam_id);
  }
  const rows = (await db.prepare(
    `SELECT ta.question_id, ta.final_marks AS marks, ae.ocr_extracted_text, COALESCE(ae.rowid, ta.rowid) AS seq
     FROM edesc_teacher_approvals ta
     LEFT JOIN edesc_ai_evaluations ae ON ae.attempt_id = ta.attempt_id AND ae.question_id = ta.question_id
     WHERE ta.attempt_id = ?
     ORDER BY COALESCE(ae.rowid, ta.rowid) ASC`
  ).bind(attemptId).all().catch(() => ({ results: [] }))).results || [];
  return computeCappedDescriptiveScore(exId, rows);
}

function getSubjectProfileForExam(examId) {
  const e = String(examId || "").toUpperCase();
  if (e.includes("_SCI_") || e.includes("SCIENCE")) {
    return {
      code: "SCI",
      nameEn: "Science (Physics, Chemistry & Biology)",
      nameTa: "அறிவியல்",
      gradingRules: "Award marks for accurate scientific keywords, correct laws/formulas, properly balanced chemical equations, and neat labelled diagrams (check both drawing accuracy and part labels). Accept equivalent valid Tamil or English scientific terms.",
      chatRules: "ONLY increase revised_marks if you genuinely verify scientific keywords, formulas, balanced equations, or diagram labels visibly present in the handwritten script that were missed during initial grading."
    };
  }
  if (e.includes("_SOC_") || e.includes("SOCIAL")) {
    return {
      code: "SOC",
      nameEn: "Social Science (History, Geography, Civics & Economics)",
      nameTa: "சமூக அறிவியல்",
      gradingRules: "HALF-MARKS (0.5) ALLOWED & EXPECTED (SOCIAL SCIENCE): Unlike Mathematics, you MAY and SHOULD award or deduct 0.5 marks (e.g., 1.5/2, 3.5/5, 4.5/5, 7.5/8) whenever minor keywords, a sub-point, a sub-division, or a secondary detail is missing or slightly imprecise. STRICT FILL-IN-THE-BLANKS VERIFICATION (Q.29): For Fill in the Blanks (Q.29 i-v), FIRST transcribe the EXACT handwritten words the student actually wrote in the script into ocr_extracted_text (e.g. 'i) மும்பை ii) ஆந்திரா ...') — NEVER copy the answer key blindly! Compare each transcribed word strictly against the key and award 0 for any wrong place/name/term. STRICT FACTUAL & MAP ACCURACY: Deduct 0.5 to 1 mark for factual errors (wrong state/place/year, missing required sub-divisions like Siwaliks/சிவாலிக், or generic/irrelevant filler points). For Timelines (Q.41), verify scale, years, and chronological event order. STRICT 5-MARK CALIBRATION (DISTINGUISH & ESSAYS): For Distinguish-Between pairs (e.g., Q.33a), award 2/2 ONLY when at least 2 distinct, substantive contrasting facts are written (NEVER award full marks for circular/tautological points like 'renewable resources are renewable in nature' — give 1/2 or 1.5/2 instead). For 5-mark descriptive questions (causes, notes, short essays), require 5 accurate points or complete subheadings for 5/5; if only 3 causes/points are written, sentences are left incomplete, or years/facts are wrong, cap at 3/5 or 3.5/5. ROTATED & OUT-OF-ORDER MAP DETECTION (Q.42, Q.44): ALWAYS scan EVERY SINGLE PAGE of the PDF (including early pages like Page 1–4 and pages rotated 90° sideways/landscape!) for outline maps of the World, India, or Tamil Nadu — NEVER skip a sideways-rotated or out-of-order map sheet! Verify the ACTUAL geographic location of each marked dot/region on the outline map before awarding 1 mark (e.g., Wind Power/காற்றாலை must be at southern tip Kanyakumari/Muppandal, not central-south; deduct 0.5 to 1 mark for misplaced locations). STRUCK-OUT / CANCELLED ANSWERS RULE: If a student has crossed out or struck through an answer with a large 'X' or diagonal cancellation lines (e.g., cancelled Q.25), IGNORE it completely — DO NOT grade it, award 0 marks, and omit it from evaluated answers! STRICT EITHER/OR RULE FOR 8-MARK QUESTIONS (Q.43 & Q.44): Q.43 (a OR b) and Q.44 (a India Map OR b Tamil Nadu Map) are STRICT EITHER/OR choices worth a FULL 8 MARKS each. If the student attempts ONLY 44(b) Tamil Nadu Map (marking the 8 required TN locations), grade 44(b) out of the FULL 8/8 marks — NEVER expect India Map too, NEVER deduct 4 marks, and NEVER write 'Only TN map attempted here'! 8-MARK ESSAY DEPTH LADDER (Q.43): Match TN State Board teacher valuation strictly by content depth: (a) Half-page listing only 4–5 names with 2–4 word fragments -> award ONLY 3.5–4.5/8; (b) ~1 page covering 5 points with brief 1–2 line bullets -> award 5–6/8; (c) 1.5–3 pages covering 6+ distinct points/reformers with clear explanations -> award 7.5–8/8. 5-MARK BRIEF KEYWORD CAP: If a 5-mark answer contains only 4–5 bare 2–3 word fragments without complete explanations (e.g., bare words for Black Money or Green Revolution), cap at 2–3/5 (never 4/5). MANDATORY PER-PLACE MAP STEPS (Q.42 & Q.44): For Q.42 World Map (5m), ALWAYS output 5 separate 1-mark steps (Step 1..5, 1 mark per place). For Q.44 India/TN Map (8m), ALWAYS output 8 separate 1-mark steps (Step 1..8, 1 mark per place); never collapse map marks into a single summary step, and if all places are marked accurately, award full 5/5 or 8/8 without arbitrary deductions. Accept concise bullet points in Tamil or English.",
      chatRules: "Half-marks (0.5) are allowed in Social Science (e.g., 1.5, 3.5, 4.5). ONLY increase revised_marks if you genuinely verify accurate historical/geographical/civics facts, exact Fill-in-the-Blanks words, point-wise answers, map positions, or timeline years/events visibly written in the handwritten script that were missed during initial grading."
    };
  }
  if (e.includes("_TAM_") || e.includes("TAMIL")) {
    return {
      code: "TAM",
      nameEn: "Tamil",
      nameTa: "தமிழ்",
      gradingRules: "Evaluate Tamil prose, poetry, and grammar answers fairly for content accuracy, key ideas, and grammatical clarity.",
      chatRules: "ONLY increase revised_marks if valid Tamil content points visibly written in the script were missed."
    };
  }
  if (e.includes("_ENG_") || e.includes("ENGLISH")) {
    return {
      code: "ENG",
      nameEn: "English",
      nameTa: "ஆங்கிலம்",
      gradingRules: "Evaluate English comprehension, prose, poetry, and grammar answers fairly for content points and expression.",
      chatRules: "ONLY increase revised_marks if valid content points visibly written in the script were missed."
    };
  }
  return {
    code: "MAT",
    nameEn: "Mathematics",
    nameTa: "கணிதம்",
    gradingRules: "STRICT WHOLE-NUMBER MARKS RULE (MATHEMATICS): NEVER award 0.5 or any half/decimal marks (no 0.5, 1.5, 2.5, etc.) for any step or total in Mathematics! Every step awarded mark, step max mark, and ai_suggested_marks MUST be a whole integer (0, 1, 2, 3, ...). Award step marks fairly even if an alternate valid mathematical method is used. For Practical Geometry (வடிவியல் — 8 marks): verify Rough Diagram (உதவிப்படம்) with labels and measurements, Fair Diagram with visible compass construction arcs (கவராய விற்க்கள்), accurate labeling of vertices/tangents/similar triangles, written measurements, and Construction Steps (வரைமுறைப் படிகள்); since physical ruler/protractor measurement is not possible on a photo, judge by visible arcs, labels, and visual geometric proportion without penalizing photo perspective. For Graph (வரைபடம் — 8 marks): verify Table of Values (மதிப்பு அட்டவணை), Scale (அளவுத்திட்டம்) on X & Y axes, labeled X/Y axes and origin, plotted points, smooth parabola or straight line, intersection point(s), and final Solution / Nature of Roots (தீர்வு); award partial whole-number step marks cleanly even if one plotted point has a minor slip.",
    chatRules: "STRICT WHOLE-NUMBER MARKS RULE (MATHEMATICS): NEVER award 0.5 or half marks — revised_marks and every step awarded mark MUST be whole integers (0, 1, 2, ...). ONLY increase revised_marks if you genuinely verify valid mathematical steps, formulas, answers, or Geometry/Graph elements (rough diagram, compass arcs, construction steps, table of values, scale, axes, plotted curve, or intersection solution) visibly written/drawn in the handwritten script that were missed or misread during initial grading."
  };
}

function sanitizeSubjectStepsAndScore(steps, rawMarks, maxMarks, subjCode) {
  const isMath = String(subjCode || "MAT").toUpperCase() === "MAT";
  const roundMark = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return isMath ? Math.round(n) : Math.round(n * 2) / 2;
  };
  const capMax = isMath ? Math.max(1, Math.round(Number(maxMarks || 1))) : Math.max(0.5, Number(maxMarks || 1));
  const cleanSteps = Array.isArray(steps)
    ? steps.map((s, idx) => {
        const sMax = Math.max(isMath ? 1 : 0.5, roundMark(s && s.max != null ? s.max : 1));
        const sAw = Math.min(sMax, Math.max(0, roundMark(s && s.awarded != null ? s.awarded : 0)));
        return {
          step: Number(s && s.step ? s.step : idx + 1),
          awarded: sAw,
          max: sMax,
          note: String((s && s.note) || "")
        };
      })
    : [];
  let score = Math.min(capMax, Math.max(0, roundMark(rawMarks)));
  if (isMath && cleanSteps.length > 0) {
    const stepSum = cleanSteps.reduce((acc, s) => acc + Number(s.awarded || 0), 0);
    if (stepSum >= 0 && stepSum <= capMax && Math.abs(stepSum - score) <= 1) {
      score = Math.round(stepSum);
    }
  }
  return { steps: cleanSteps, score };
}

function extractSecKeyFromClassGroup(classGroup) {
  const s = String(classGroup || "").trim().toUpperCase();
  if (!s) return "";
  const m = s.match(/(?:SEC(?:TION)?[\s\-_.:]*|[\-\/]\s*)([A-Z0-9]{1,3})\s*$/i) || s.match(/10\s*([A-Z])/i);
  if (m && m[1]) return m[1].toUpperCase();
  if (/^[A-Z]$/.test(s)) return s;
  return "";
}


// ============================================================================
// v1.80-live: Cloudflare Email Service (env.EMAIL.send) — AI Escalation Alerts
// Sends non-blocking Tamil+English notification to Subject Teacher (To) & School (CC)
// ============================================================================
function extractValidEmail(val) {
  const s = String(val || "").trim().toLowerCase();
  if (!s || s.length > 160) return "";
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) ? s : "";
}

function escapeHtmlEmail(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function findEmailInObj(obj, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 3) return "";
  const priorityKeys = [
    "email", "emailId", "email_id", "schoolEmail", "school_email",
    "schoolGmail", "school_gmail", "gmail", "officialEmail", "official_email",
    "hmEmail", "hm_email", "teacherEmail", "teacher_email", "mail", "eMail"
  ];
  for (const k of priorityKeys) {
    if (k in obj) {
      const e = extractValidEmail(obj[k]);
      if (e) return e;
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    if (/mail/i.test(k) && typeof v === "string") {
      const e = extractValidEmail(v);
      if (e) return e;
    }
  }
  for (const sub of ["profile", "basic", "schoolInfo", "contact", "hm"]) {
    if (obj[sub] && typeof obj[sub] === "object") {
      const e = findEmailInObj(obj[sub], depth + 1);
      if (e) return e;
    }
  }
  return "";
}

async function resolveEscalationEmails(env, opts) {
  const schoolUdise = String(opts.schoolUdise || "").trim();
  const std = String(opts.std || "10").trim();
  const section = String(opts.section || "").trim().toUpperCase();
  const subjectCode = String(opts.subjectCode || "").trim().toUpperCase();
  const staffId = String(opts.staffId || "").trim();
  const teacherMobile = String(opts.teacherMobile || "").replace(/\D+/g, "").slice(-10);
  const teacherNameNorm = String(opts.teacherName || "").trim().toLowerCase();

  let schoolEmail = "";
  let teacherEmail = extractValidEmail(opts.teacherEmail || "");
  let uNo = "";
  let schoolName = String(opts.schoolName || "").trim();

  // 1) Resolve school metadata & school_email from DB (cg_ceosvg_db)
  if (env.DB && schoolUdise) {
    const schRow = await env.DB.prepare(
      "SELECT uno, school_name_en, school_email FROM schools WHERE udise = ? LIMIT 1"
    ).bind(schoolUdise).first().catch(() => null);
    if (schRow) {
      uNo = String(schRow.uno || "").trim();
      if (!schoolName && schRow.school_name_en) schoolName = String(schRow.school_name_en).trim();
      if (schRow.school_email) schoolEmail = extractValidEmail(schRow.school_email);
    }
  }

  // 2) Fallback teacher_email from section_subject_teachers if not passed
  if (!teacherEmail && env.DB && schoolUdise && section && subjectCode) {
    const sst = await env.DB.prepare(
      "SELECT teacher_email FROM section_subject_teachers WHERE school_udise = ? AND std = ? AND UPPER(section) = ? AND subject_code = ? LIMIT 1"
    ).bind(schoolUdise, std, section, subjectCode).first().catch(() => null);
    if (sst && sst.teacher_email) teacherEmail = extractValidEmail(sst.teacher_email);
  }

  // 3) Lookup from PORTAL_DB (ceosvg-portal-db) for school & teacher email
  if (env.PORTAL_DB) {
    // 3a) Class teacher auth by EMIS staffId
    if (!teacherEmail && staffId) {
      try {
        const ctKey = "ceosvg_live/class_teacher_auth/" + staffId;
        const ctRow = await env.PORTAL_DB.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind(ctKey).first().catch(() => null);
        if (ctRow && ctRow.v) {
          const ctObj = JSON.parse(await resolvePortalChunkedVal(env.PORTAL_DB, ctKey, ctRow.v));
          teacherEmail = findEmailInObj(ctObj);
          if (!uNo && ctObj && ctObj.uNo) uNo = String(ctObj.uNo).trim();
        }
      } catch {}
    }

    // 3b) School extra / master / auth by uNo
    if (uNo) {
      try {
        const exKey = "ceosvg_live/school_extra/" + uNo;
        const exRow = await env.PORTAL_DB.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind(exKey).first().catch(() => null);
        if (exRow && exRow.v) {
          const exObj = JSON.parse(await resolvePortalChunkedVal(env.PORTAL_DB, exKey, exRow.v));
          if (!schoolEmail) schoolEmail = findEmailInObj(exObj);
          if (!teacherEmail && exObj && exObj.ebs2026 && exObj.ebs2026.staffProfiles) {
            const profs = exObj.ebs2026.staffProfiles;
            if (staffId && profs[staffId]) {
              teacherEmail = findEmailInObj(profs[staffId]);
            }
            if (!teacherEmail && (teacherMobile || teacherNameNorm)) {
              for (const p of Object.values(profs)) {
                if (!p || typeof p !== "object") continue;
                const pm = String(p.mobile || p.phone || p.wa || "").replace(/\D+/g, "").slice(-10);
                const pn = String(p.name || p.nameEn || p.staffName || "").trim().toLowerCase();
                if ((teacherMobile && pm === teacherMobile) || (teacherNameNorm && pn && pn === teacherNameNorm)) {
                  const found = findEmailInObj(p);
                  if (found) { teacherEmail = found; break; }
                }
              }
            }
          }
        }
      } catch {}

      if (!schoolEmail) {
        for (const k of ["ceosvg_live/master_schools_by_uno/" + uNo, "ceosvg_live/school_auth/" + uNo]) {
          try {
            const r = await env.PORTAL_DB.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind(k).first().catch(() => null);
            if (r && r.v) {
              const obj = JSON.parse(r.v);
              schoolEmail = findEmailInObj(obj);
              if (schoolEmail) break;
            }
          } catch {}
        }
      }

      // 3c) Teacher email from emis_staff_by_uno/{uNo}
      if (!teacherEmail && (staffId || teacherMobile || teacherNameNorm)) {
        try {
          const stKey = "ceosvg_live/emis_staff_by_uno/" + uNo;
          const stRow = await env.PORTAL_DB.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind(stKey).first().catch(() => null);
          if (stRow && stRow.v) {
            const stParsed = JSON.parse(await resolvePortalChunkedVal(env.PORTAL_DB, stKey, stRow.v));
            const staffList = Array.isArray(stParsed) ? stParsed : (Array.isArray(stParsed && stParsed.rows) ? stParsed.rows : (stParsed && typeof stParsed === "object" ? Object.values(stParsed) : []));
            for (const s of staffList) {
              if (!s || typeof s !== "object") continue;
              const sid = String(s.emisId || s.staffId || s.id || "").trim();
              const sm = String(s.mobile || s.phone || s.mobileNo || "").replace(/\D+/g, "").slice(-10);
              const sn = String(s.name || s.staffName || s.nameEn || "").trim().toLowerCase();
              const match = (staffId && sid === staffId) || (teacherMobile && sm === teacherMobile) || (teacherNameNorm && sn && sn === teacherNameNorm);
              if (match) {
                const found = findEmailInObj(s);
                if (found) { teacherEmail = found; break; }
              }
            }
          }
        } catch {}
      }
    }
  }

  return { schoolEmail, teacherEmail, uNo, schoolName };
}

async function sendTeacherEscalationEmail(env, payload) {
  if (!env.EMAIL || typeof env.EMAIL.send !== "function") {
    return { sent: false, skipped: true, reason: "EMAIL binding not configured" };
  }
  const attemptId = String(payload.attemptId || "");
  try {
    // 10-minute duplicate suppression guard per attempt_id
    if (env.DB && attemptId) {
      const recent = await env.DB.prepare(
        `SELECT log_id FROM edesc_audit_logs
         WHERE target_id = ? AND action = 'ESCALATION_EMAIL_SENT'
           AND created_at >= datetime('now', '-10 minutes')
         LIMIT 1`
      ).bind(attemptId).first().catch(() => null);
      if (recent) {
        return { sent: false, skipped: true, reason: "rate_limited_10m" };
      }
    }

    const resolved = await resolveEscalationEmails(env, payload);
    const tMail = resolved.teacherEmail;
    const sMail = resolved.schoolEmail;

    let toAddr = "";
    let ccAddr = "";
    if (tMail && sMail && tMail !== sMail) {
      toAddr = tMail;
      ccAddr = sMail;
    } else if (tMail) {
      toAddr = tMail;
    } else if (sMail) {
      toAddr = sMail;
    }

    if (!toAddr) {
      if (env.DB && attemptId) {
        await env.DB.prepare(
          `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, old_val_json, new_val_json, created_at)
           VALUES ('SYSTEM', 'EMAIL_SERVICE', 'ESCALATION_EMAIL_SKIPPED_NO_ADDR', 'ATTEMPT', ?, '{}', ?, datetime('now'))`
        ).bind(attemptId, JSON.stringify({ school_udise: payload.schoolUdise, uNo: resolved.uNo, teacher_name: payload.teacherName })).run().catch(() => {});
      }
      return { sent: false, skipped: true, reason: "no_recipient_email_found" };
    }

    const fromAddr = String(env.EMAIL_FROM || "alerts@exam.ceosvg.in").trim();
    const stuName = payload.studentName || payload.studentEmis || "மாணவர்";
    const stuEmis = payload.studentEmis || "-";
    const clsLabel = `Class ${payload.std || "10"}${payload.section ? " - " + payload.section : ""}`;
    const schName = resolved.schoolName || payload.schoolUdise || "பள்ளி";
    const subjTa = payload.subjectTa || payload.subjectCode || "பாடம்";
    const examTitle = payload.examTitle || payload.examId || "E-Descriptive Exam";
    const aiScore = `${Number(payload.totalScore || 0)} / ${Number(payload.maxMarks || 100)}`;
    const reasonText = payload.reason || "AI மதிப்பீட்டில் கூடுதல் தெளிவுக்காக ஆசிரியர் மறுஆய்வு கோரப்பட்டது.";
    const tchDisplay = payload.teacherName || `${subjTa} ஆசிரியர்`;

    const disputedRowsHtml = (Array.isArray(payload.disputed) && payload.disputed.length)
      ? payload.disputed.map(dq => {
          const qLbl = escapeHtmlEmail(dq.q_no ? `Q.${dq.q_no}` : (dq.question_id || "வினா"));
          const scLbl = (dq.ai_marks !== undefined && dq.max_marks !== undefined) ? `${dq.ai_marks} / ${dq.max_marks}` : "-";
          const rTxt = escapeHtmlEmail(dq.reason || "மறுஆய்வு கோரிக்கை");
          return `<tr><td style="padding:8px;border:1px solid #e2e8f0;font-weight:600;">${qLbl}</td><td style="padding:8px;border:1px solid #e2e8f0;text-align:center;">${escapeHtmlEmail(scLbl)}</td><td style="padding:8px;border:1px solid #e2e8f0;">${rTxt}</td></tr>`;
        }).join("")
      : `<tr><td colspan="3" style="padding:8px;border:1px solid #e2e8f0;">${escapeHtmlEmail(reasonText)}</td></tr>`;

    const subjectLine = `[exam.ceosvg.in] AI மறுமதிப்பீட்டுக் கோரிக்கை • ${stuName} (${subjTa} - ${clsLabel})`;
    const htmlBody = `<!DOCTYPE html>
<html lang="ta"><head><meta charset="utf-8"></head>
<body style="margin:0;padding:16px;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #cbd5e1;">
    <div style="background:linear-gradient(135deg,#0f172a,#1e3a8a);color:#ffffff;padding:18px 22px;">
      <div style="font-size:12px;opacity:0.85;letter-spacing:0.4px;">முதன்மைக் கல்வி அலுவலகம், சிவகங்கை • CEO Office Sivagangai</div>
      <h2 style="margin:6px 0 0;font-size:18px;">📝 மாணவர் AI மதிப்பீட்டு மறுஆய்வு கோரிக்கை</h2>
    </div>
    <div style="padding:20px 22px;font-size:14px;line-height:1.6;">
      <p style="margin-top:0;">வணக்கம் <strong>${escapeHtmlEmail(tchDisplay)}</strong> அவர்களே,</p>
      <p><strong>${escapeHtmlEmail(schName)}</strong> பள்ளியின் கீழ்க்காணும் மாணவர், AI மதிப்பீட்டில் கூடுதல் தெளிவு / மறுஆய்வு கோரி உங்களுக்கு விடைத்தாளை அனுப்பியுள்ளார்:</p>
      <table style="width:100%;border-collapse:collapse;margin:14px 0;font-size:13px;">
        <tr><td style="padding:7px 10px;background:#f8fafc;border:1px solid #e2e8f0;width:36%;font-weight:600;">மாணவர் பெயர் / EMIS</td><td style="padding:7px 10px;border:1px solid #e2e8f0;">${escapeHtmlEmail(stuName)} (${escapeHtmlEmail(stuEmis)})</td></tr>
        <tr><td style="padding:7px 10px;background:#f8fafc;border:1px solid #e2e8f0;font-weight:600;">வகுப்பு &amp; பிரிவு</td><td style="padding:7px 10px;border:1px solid #e2e8f0;">${escapeHtmlEmail(clsLabel)}</td></tr>
        <tr><td style="padding:7px 10px;background:#f8fafc;border:1px solid #e2e8f0;font-weight:600;">பாடம் &amp; தேர்வு</td><td style="padding:7px 10px;border:1px solid #e2e8f0;">${escapeHtmlEmail(subjTa)} — ${escapeHtmlEmail(examTitle)}</td></tr>
        <tr><td style="padding:7px 10px;background:#f8fafc;border:1px solid #e2e8f0;font-weight:600;">AI வழங்கிய மதிப்பெண்</td><td style="padding:7px 10px;border:1px solid #e2e8f0;font-weight:700;color:#1d4ed8;">${escapeHtmlEmail(aiScore)}</td></tr>
        <tr><td style="padding:7px 10px;background:#f8fafc;border:1px solid #e2e8f0;font-weight:600;">பள்ளி / UDISE</td><td style="padding:7px 10px;border:1px solid #e2e8f0;">${escapeHtmlEmail(schName)} (${escapeHtmlEmail(payload.schoolUdise || "-")})</td></tr>
      </table>
      <div style="font-weight:700;margin:14px 0 6px;color:#b91c1c;">மறுஆய்வு கோரப்பட்ட வினாக்கள் &amp; காரணம்:</div>
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead><tr style="background:#fef2f2;color:#991b1b;"><th style="padding:8px;border:1px solid #e2e8f0;text-align:left;">வினா</th><th style="padding:8px;border:1px solid #e2e8f0;">AI மதிப்பெண்</th><th style="padding:8px;border:1px solid #e2e8f0;text-align:left;">மாணவர் குறிப்பு</th></tr></thead>
        <tbody>${disputedRowsHtml}</tbody>
      </table>
      <div style="margin:20px 0 8px;text-align:center;">
        <a href="https://cg.ceosvg.in/teacher-dashboard.html" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;padding:11px 22px;border-radius:8px;font-weight:700;">ஆசிரியர் முகப்பில் மறுஆய்வு செய்க →</a>
      </div>
      <p style="font-size:12px;color:#64748b;margin-top:18px;border-top:1px solid #e2e8f0;padding-top:10px;">
        இது சிவகங்கை மின்-விளக்கவுரைத் தேர்வுத் தளத்திலிருந்து (exam.ceosvg.in) தானாக அனுப்பப்பட்ட அறிவிப்பு மின்னஞ்சல் ஆகும்.
      </p>
    </div>
  </div>
</body></html>`;

    const textBody = [
      `CEO Office Sivagangai - exam.ceosvg.in`,
      `AI Re-Evaluation Request`,
      `Student: ${stuName} (EMIS: ${stuEmis}) | ${clsLabel}`,
      `School: ${schName} (UDISE: ${payload.schoolUdise || "-"})`,
      `Subject/Exam: ${subjTa} - ${examTitle}`,
      `AI Score: ${aiScore}`,
      `Reason: ${reasonText}`,
      `Review Link: https://cg.ceosvg.in/teacher-dashboard.html`
    ].join("\n");

    const emailOpts = {
      from: { name: "Sivagangai Exam Portal", email: fromAddr },
      to: toAddr,
      subject: subjectLine,
      html: htmlBody,
      text: textBody
    };
    if (ccAddr) emailOpts.cc = ccAddr;

    const sendRes = await env.EMAIL.send(emailOpts);
    const msgId = (sendRes && sendRes.messageId) ? String(sendRes.messageId) : "";

    if (env.DB && attemptId) {
      await env.DB.prepare(
        `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, old_val_json, new_val_json, created_at)
         VALUES ('SYSTEM', 'EMAIL_SERVICE', 'ESCALATION_EMAIL_SENT', 'ATTEMPT', ?, '{}', ?, datetime('now'))`
      ).bind(attemptId, JSON.stringify({ to: toAddr, cc: ccAddr || null, messageId: msgId })).run().catch(() => {});
    }
    return { sent: true, to: toAddr, cc: ccAddr || null, messageId: msgId };
  } catch (err) {
    const errMsg = err && err.message ? err.message : String(err);
    if (env.DB && attemptId) {
      await env.DB.prepare(
        `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, old_val_json, new_val_json, created_at)
         VALUES ('SYSTEM', 'EMAIL_SERVICE', 'ESCALATION_EMAIL_FAILED', 'ATTEMPT', ?, '{}', ?, datetime('now'))`
      ).bind(attemptId, JSON.stringify({ error: errMsg.slice(0, 400) })).run().catch(() => {});
    }
    return { sent: false, error: errMsg };
  }
}


// =========================================================================
// v1.81-live: Accurate Wall-Clock Duration + Auto-Expire (60m Zero-Progress)
//             + Auto-Submit Partial Attempts on Timeout
// =========================================================================
function parseUtcSqlDateMs(ts) {
  if (!ts) return 0;
  const s = String(ts).trim();
  if (!s) return 0;
  const iso = s.includes("T") ? (s.endsWith("Z") || /[+-]\d\d:\d\d$/.test(s) ? s : s + "Z") : s.replace(" ", "T") + "Z";
  const ms = Date.parse(iso);
  return isNaN(ms) ? 0 : ms;
}

function getExamLimitMinsV181(examId) {
  const id = String(examId || "");
  return (id.includes("TEST_02") || id.includes("PRE_HY_01")) ? 195 : 105;
}

function computeRealDurationSecV181(row) {
  const storedSec = Math.max(0, Number(row?.time_taken_sec || 0));
  const tStart = parseUtcSqlDateMs(row?.started_at);
  const tEnd = parseUtcSqlDateMs(row?.submitted_at);
  let wallSec = 0;
  if (tStart > 0 && tEnd > tStart) {
    wallSec = Math.floor((tEnd - tStart) / 1000);
    // Sanity cap: ignore impossible multi-day glitches (> 24h)
    if (wallSec > 86400) wallSec = 0;
  }
  if (wallSec > 0) return Math.max(storedSec, wallSec);
  return storedSec;
}

async function sweepStaleInProgressAttempts(env, opts = {}) {
  try {
    let sql = `SELECT a.attempt_id, a.exam_id, a.student_emis, a.started_at, a.status, a.mcq_score,
      (SELECT COUNT(*) FROM edesc_answer_files f WHERE f.attempt_id = a.attempt_id) AS file_count,
      (SELECT COUNT(*) FROM edesc_responses r WHERE r.attempt_id = a.attempt_id AND COALESCE(r.selected_option, '') != '') AS mcq_count,
      (SELECT COALESCE(SUM(r.mcq_marks), 0) FROM edesc_responses r WHERE r.attempt_id = a.attempt_id) AS saved_mcq_marks
      FROM edesc_attempts a
      WHERE a.status IN ('IN_PROGRESS', 'PAUSED')`;
    const binds = [];
    if (opts.examId) { sql += ` AND a.exam_id = ?`; binds.push(opts.examId); }
    if (opts.emis) { sql += ` AND TRIM(a.student_emis) = ?`; binds.push(opts.emis); }
    sql += ` ORDER BY a.rowid DESC LIMIT 120`;
    const rows = (binds.length ? await env.DB.prepare(sql).bind(...binds).all() : await env.DB.prepare(sql).all()).results || [];
    const nowMs = Date.now();
    let expiredZeroCount = 0;
    let autoSubmittedCount = 0;

    for (const r of rows) {
      const startedMs = parseUtcSqlDateMs(r.started_at);
      if (!startedMs) continue;
      const elapsedSec = Math.max(0, Math.floor((nowMs - startedMs) / 1000));
      const elapsedMins = elapsedSec / 60;
      const limitMins = getExamLimitMinsV181(r.exam_id);
      const fc = Number(r.file_count || 0);
      const mc = Number(r.mcq_count || 0);
      const hasProgress = fc > 0 || mc > 0;

      // Rule #2: Zero-progress inactive >= 60 mins -> Auto-Expire so student can start fresh cleanly
      if (!hasProgress && elapsedMins >= 60) {
        for (const delSql of [
          `DELETE FROM edesc_answer_files WHERE attempt_id = ?`,
          `DELETE FROM edesc_responses WHERE attempt_id = ?`,
          `DELETE FROM edesc_attempts WHERE attempt_id = ? AND status IN ('IN_PROGRESS', 'PAUSED')`
        ]) {
          await env.DB.prepare(delSql).bind(r.attempt_id).run().catch(() => {});
        }
        await env.DB.prepare(
          `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, new_val_json, created_at)
           VALUES ('SYSTEM', ?, 'AUTO_EXPIRED_ZERO_PROGRESS', 'ATTEMPT', ?, ?, datetime('now'))`
        ).bind(String(r.student_emis || ''), r.attempt_id, JSON.stringify({ exam_id: r.exam_id, elapsed_mins: Math.round(elapsedMins), reason: "ZERO_PROGRESS_60M" })).run().catch(() => {});
        expiredZeroCount++;
        continue;
      }

      // Rule #3: Partial attempt (has saved MCQ or uploaded files) past exam limitMins -> Auto-Submit instead of deleting!
      if (hasProgress && elapsedMins > limitMins) {
        const calcMcq = Math.max(Number(r.mcq_score || 0), Number(r.saved_mcq_marks || 0));
        const cappedSec = Math.min(limitMins * 60, Math.max(60, elapsedSec));
        await env.DB.prepare(
          `UPDATE edesc_attempts
           SET status = 'SUBMITTED',
               mcq_score = ?,
               total_score = ? + COALESCE(descriptive_ai_score, 0),
               submitted_at = datetime('now'),
               time_taken_sec = CASE WHEN COALESCE(time_taken_sec, 0) > ? THEN time_taken_sec ELSE ? END,
               escalation_reason = CASE WHEN COALESCE(escalation_reason, '') = '' THEN '⏰ தேர்வு நேரம் நிறைவடைந்ததால் சேமித்த பதில்கள் தானாக சமர்ப்பிக்கப்பட்டன (Auto-Submitted)' ELSE escalation_reason END
           WHERE attempt_id = ? AND status IN ('IN_PROGRESS', 'PAUSED')`
        ).bind(calcMcq, calcMcq, cappedSec, cappedSec, r.attempt_id).run().catch(() => {});
        await env.DB.prepare(
          `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, new_val_json, created_at)
           VALUES ('SYSTEM', ?, 'AUTO_SUBMITTED_PARTIAL', 'ATTEMPT', ?, ?, datetime('now'))`
        ).bind(String(r.student_emis || ''), r.attempt_id, JSON.stringify({ exam_id: r.exam_id, elapsed_mins: Math.round(elapsedMins), mcq_count: mc, file_count: fc, mcq_score: calcMcq })).run().catch(() => {});
        autoSubmittedCount++;
      }
    }
    return { expiredZeroCount, autoSubmittedCount };
  } catch (e) {
    return { expiredZeroCount: 0, autoSubmittedCount: 0 };
  }
}

async function handleEdescApi(request, env, path, ctx) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  await ensureEdescSchema(env.DB);
  const url = new URL(request.url);

  // 0) GET /api/edesc/health — Live status check for R2, D1 & Gemini API Key
  if (path === "/api/edesc/health" && request.method === "GET") {
    let r2Count = 0;
    try {
      const r = await env.DB.prepare(`SELECT COUNT(*) AS c FROM edesc_answer_files`).first();
      r2Count = r ? Number(r.c || 0) : 0;
    } catch (e) {}
    return jsonResponse({
      ok: true,
      version: "v1.81-live",
      email_sending_configured: Boolean(env.EMAIL && typeof env.EMAIL.send === "function"),
      email_from: String(env.EMAIL_FROM || "alerts@exam.ceosvg.in"),
      r2_connected: Boolean(env.EDESC_R2),
      d1_connected: Boolean(env.DB),
      gemini_configured: Boolean(env.GEMINI_FREE_API_KEY || env.GEMINI_FREE_API_KEY_2 || env.GEMINI_FREE_API_KEY_3 || env.GEMINI_API_KEY || env.GEMINI_PAID_API_KEY || env.GEMINI_KEY_TAMIL || env.GEMINI_KEY_ENGLISH || env.GEMINI_KEY_MATHS || env.GEMINI_KEY_SCIENCE || env.GEMINI_KEY_SOCIAL),
      gemini_free_configured: Boolean(env.GEMINI_FREE_API_KEY || env.GEMINI_FREE_API_KEY_2 || env.GEMINI_FREE_API_KEY_3),
      gemini_free_keys_count: [env.GEMINI_FREE_API_KEY, env.GEMINI_FREE_API_KEY_2, env.GEMINI_FREE_API_KEY_3].filter(k => String(k || "").trim()).length,
      gemini_paid_configured: Boolean(env.GEMINI_API_KEY || env.GEMINI_PAID_API_KEY || env.GEMINI_KEY_TAMIL || env.GEMINI_KEY_ENGLISH || env.GEMINI_KEY_MATHS || env.GEMINI_KEY_SCIENCE || env.GEMINI_KEY_SOCIAL),
      auto_fallback_ready: Boolean(env.GEMINI_FREE_API_KEY && (env.GEMINI_API_KEY || env.GEMINI_PAID_API_KEY)),
      stored_files_count: r2Count
    });
  }

  // 1) POST /api/edesc/upload-file — Store anonymized compressed WebP in Private R2 (edesc-scripts) + D1 metadata

  // 0b) POST /api/edesc/admin/test-email — Admin 1-Click Test for Cloudflare Email Service
  if (path === "/api/edesc/admin/test-email" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch {}
    const adminKey = String(request.headers.get("x-admin-key") || body.admin_key || "").trim();
    const expectedKey = String(env.ADMIN_KEY || "").trim();
    if (!expectedKey || !adminKey || !safeEqual(adminKey, expectedKey)) {
      return jsonResponse({ ok: false, error: "Unauthorized: valid ADMIN_KEY required." }, 403);
    }
    if (!env.EMAIL || typeof env.EMAIL.send !== "function") {
      return jsonResponse({ ok: false, error: "EMAIL send_email binding is not configured on this Worker." }, 500);
    }
    const toAddr = extractValidEmail(body.to || "");
    if (!toAddr) {
      return jsonResponse({ ok: false, error: "Valid recipient 'to' email address is required." }, 400);
    }
    const fromAddr = String(env.EMAIL_FROM || "alerts@exam.ceosvg.in").trim();
    try {
      const res = await env.EMAIL.send({
        from: { name: "Sivagangai Exam Portal", email: fromAddr },
        to: toAddr,
        subject: "[exam.ceosvg.in] Cloudflare Email Service Test — Success",
        html: `<div style="font-family:Segoe UI,Arial,sans-serif;padding:16px;"><h3>✅ Cloudflare Email Service Active (exam.ceosvg.in v1.80-live)</h3><p>இந்த சோதனை மின்னஞ்சல் <strong>${escapeHtmlEmail(fromAddr)}</strong> முகவரியிலிருந்து வெற்றிகரமாக அனுப்பப்பட்டது.</p><p>இனி மாணவர்கள் AI மதிப்பீட்டில் மறுஆய்வு கோரும்போது சம்பந்தப்பட்ட ஆசிரியர் மற்றும் பள்ளி மின்னஞ்சல்களுக்குத் தானாகவே அறிவிப்பு செல்லும்.</p></div>`,
        text: `Cloudflare Email Service Active (exam.ceosvg.in v1.80-live). Test email sent from ${fromAddr}.`
      });
      return jsonResponse({ ok: true, from: fromAddr, to: toAddr, messageId: res && res.messageId ? res.messageId : null });
    } catch (err) {
      return jsonResponse({ ok: false, error: err && err.message ? err.message : String(err) }, 500);
    }
  }

  if (path === "/api/edesc/upload-file" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {
      return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
    }
    const examId = String(body.exam_id || "SVG_10_MATH_PRE_HY_01").replace(/[^A-Za-z0-9_-]/g, "");
    const attemptId = String(body.attempt_id || ("ATT_" + Date.now().toString(36).toUpperCase())).replace(/[^A-Za-z0-9_-]/g, "");
    const questionId = String(body.question_id || "Q15").replace(/[^A-Za-z0-9_-]/g, "");
    const pageOrder = Math.max(1, Number(body.page_order || 1));
    const rot = Number(body.rotation_deg || 0);
    const dataUrl = String(body.image_data_url || "");
    const m = dataUrl.match(/^data:((?:image\/[a-zA-Z0-9.+-]+)|application\/pdf);base64,(.+)$/);
    if (!m) return jsonResponse({ ok: false, error: "Valid image or PDF data URL required." }, 400);

    const mimeType = m[1];
    const isPdf = mimeType === "application/pdf";
    const ext = isPdf ? "pdf" : (mimeType.includes("webp") ? "webp" : (mimeType.includes("png") ? "png" : "jpg"));
    const bytes = base64ToUint8Array(m[2]);
    const maxBytes = isPdf ? 12 * 1024 * 1024 : 2 * 1024 * 1024;
    if (bytes.byteLength > maxBytes) {
      return jsonResponse({ ok: false, error: isPdf ? "PDF exceeds 12 MB limit." : "Image exceeds 2 MB limit after compression." }, 413);
    }

    const fileId = "F_" + Date.now().toString(36).toUpperCase() + "_" + Math.random().toString(36).slice(2, 6).toUpperCase();
    const r2Key = `edesc/2026/${examId}/${attemptId}_${questionId}_p${pageOrder}_${fileId}.${ext}`;
    const deleteAfter = new Date(Date.now() + 180 * 24 * 3600 * 1000).toISOString().slice(0, 10);

    let storedInR2 = false;
    if (env.EDESC_R2) {
      await env.EDESC_R2.put(r2Key, bytes, {
        httpMetadata: { contentType: mimeType },
        customMetadata: { exam_id: examId, attempt_id: attemptId, question_id: questionId, anonymized: "1" }
      });
      storedInR2 = true;
    }

    const stuEmisUp = String(body.student_emis || "PILOT_STU").trim();
    let nextAttemptNoUp = 1;
    if (stuEmisUp && stuEmisUp !== "PILOT_STU") {
      const doneRows = (await env.DB.prepare(
        `SELECT attempt_id, attempt_no, status, retake_status FROM edesc_attempts
         WHERE exam_id = ? AND TRIM(student_emis) = ? AND status IN ('SUBMITTED','AI_EVALUATED','TEACHER_VERIFIED','PUBLISHED')
         ORDER BY rowid ASC`
      ).bind(examId, stuEmisUp).all().catch(() => ({ results: [] }))).results || [];
      if (doneRows.length >= 2) {
        return jsonResponse({ ok: false, already_submitted: true, error: "அதிகபட்சம் 2 முயற்சிகள் மட்டுமே அனுமதிக்கப்படும். நீங்கள் ஏற்கனவே 2 முயற்சிகளையும் நிறைவு செய்துவிட்டீர்கள்." }, 409);
      }
      if (doneRows.length === 1) {
        if (doneRows[0].retake_status === "APPROVED") {
          nextAttemptNoUp = 2;
        } else {
          return jsonResponse({ ok: false, already_submitted: true, error: "இந்தத் தேர்வை நீங்கள் ஏற்கனவே சமர்ப்பித்துவிட்டீர்கள். 2-ஆம் முயற்சிக்கு மாணவர் முகப்பில் விண்ணப்பித்து ஆசிரியர் அனுமதி பெறவும்." }, 409);
        }
      }
    }

    // Ensure parent attempt row exists before FK insert
    await env.DB.prepare(
      `INSERT OR IGNORE INTO edesc_attempts (attempt_id, exam_id, student_emis, student_name, school_udise, block_name, status, attempt_no)
       VALUES (?, ?, ?, ?, ?, ?, 'IN_PROGRESS', ?)`
    ).bind(
      attemptId, examId,
      stuEmisUp,
      String(body.student_name || "").trim(),
      String(body.school_udise || "").trim(),
      String(body.block_name || "").trim(),
      nextAttemptNoUp
    ).run();

    await env.DB.prepare(
      `INSERT INTO edesc_answer_files (file_id, attempt_id, question_id, page_order, r2_key, mime_type, size_bytes, rotation_deg, anonymized_flag, retention_delete_after)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).bind(fileId, attemptId, questionId, pageOrder, r2Key, mimeType, bytes.byteLength, rot, deleteAfter).run();

    return jsonResponse({
      ok: true,
      file_id: fileId,
      attempt_id: attemptId,
      r2_key: r2Key,
      size_bytes: bytes.byteLength,
      storage: storedInR2 ? "R2_PRIVATE" : "D1_META_ONLY",
      file_url: "/api/edesc/file?key=" + encodeURIComponent(r2Key)
    });
  }

  // 2) GET /api/edesc/file?key=... — Private R2 Answer-Sheet Stream
  if (path === "/api/edesc/file" && request.method === "GET") {
    const key = String(url.searchParams.get("key") || "").trim();
    if (!key || !key.startsWith("edesc/") || key.includes("..")) {
      return jsonResponse({ ok: false, error: "Invalid file key." }, 400);
    }
    if (!env.EDESC_R2) {
      return jsonResponse({ ok: false, error: "EDESC_R2 bucket binding not configured." }, 503);
    }
    const obj = await env.EDESC_R2.get(key);
    if (!obj) return jsonResponse({ ok: false, error: "Answer sheet not found in R2." }, 404);
    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set("Cache-Control", "private, max-age=3600");
    return new Response(obj.body, { headers });
  }

  // 2b) POST /api/edesc/start-attempt — Track live IN_PROGRESS exam students, block re-entry if already submitted, reuse paused/active attempt
  if (path === "/api/edesc/start-attempt" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const examId = String(body.exam_id || "SVG_10_MATH_PRE_HY_01").trim();
    let attemptId = String(body.attempt_id || "").trim();
    const emis = String(body.student_emis || "").trim();
    if (!attemptId || !emis) return jsonResponse({ ok: false, error: "attempt_id & student_emis required" }, 400);
    const doneRows = (await env.DB.prepare(
      `SELECT attempt_id, attempt_no, status, retake_status, mcq_score, total_score FROM edesc_attempts
       WHERE exam_id = ? AND TRIM(student_emis) = ? AND status IN ('SUBMITTED', 'AI_EVALUATED', 'TEACHER_VERIFIED', 'PUBLISHED')
       ORDER BY rowid ASC`
    ).bind(examId, emis).all().catch(() => ({ results: [] }))).results || [];
    let attemptNo = 1;
    if (doneRows.length >= 2) {
      return jsonResponse({
        ok: false,
        already_submitted: true,
        attempt_id: doneRows[doneRows.length - 1].attempt_id,
        status: doneRows[doneRows.length - 1].status,
        error: "அதிகபட்சம் 2 முயற்சிகள் மட்டுமே அனுமதிக்கப்படும். நீங்கள் ஏற்கனவே 2 முயற்சிகளையும் நிறைவு செய்துவிட்டீர்கள்."
      }, 409);
    }
    if (doneRows.length === 1) {
      if (doneRows[0].retake_status === "APPROVED") {
        attemptNo = 2;
      } else {
        return jsonResponse({
          ok: false,
          already_submitted: true,
          attempt_id: doneRows[0].attempt_id,
          status: doneRows[0].status,
          error: "இந்தத் தேர்வை நீங்கள் ஏற்கனவே சமர்ப்பித்துவிட்டீர்கள். 2-ஆம் முயற்சிக்கு மாணவர் முகப்பில் விண்ணப்பித்து ஆசிரியர் அனுமதி பெறவும்."
        }, 409);
      }
    }
    // v1.81-live: Sweep stale zero-progress (>=60m) & timed-out partial attempts for this student+exam first
    const sweepRes = await sweepStaleInProgressAttempts(env, { examId, emis });
    const autoExpiredPrev = sweepRes.expiredZeroCount > 0;
    if (sweepRes.autoSubmittedCount > 0) {
      return jsonResponse({
        ok: false,
        already_submitted: true,
        auto_submitted: true,
        error: "உங்கள் முந்தைய தேர்வின் நேரம் நிறைவடைந்ததால் சேமித்த பதில்கள் தானாக சமர்ப்பிக்கப்பட்டுவிட்டன. ஆசிரியர் ஒப்புதல் அளித்தவுடன் முடிவு தோன்றும்."
      }, 409);
    }

    const graceLog = await env.DB.prepare(
      `SELECT id FROM edesc_audit_logs WHERE action = 'STUDENT_GRACE_RESTART' AND actor_id = ? AND new_val_json LIKE ? LIMIT 1`
    ).bind(emis, `%"exam_id":"${examId}"%`).first().catch(() => null);
    const graceRestartUsed = Boolean(graceLog && graceLog.id);

    const existingOpen = await env.DB.prepare(
      `SELECT attempt_id, attempt_no, started_at, status FROM edesc_attempts
       WHERE exam_id = ? AND TRIM(student_emis) = ? AND status IN ('IN_PROGRESS', 'PAUSED') ORDER BY rowid DESC LIMIT 1`
    ).bind(examId, emis).first().catch(() => null);

    if (existingOpen && existingOpen.attempt_id) {
      attemptId = existingOpen.attempt_id;
      await env.DB.prepare(
        `UPDATE edesc_attempts SET status = 'IN_PROGRESS', attempt_no = ? WHERE attempt_id = ?`
      ).bind(attemptNo, attemptId).run().catch(() => {});
      // Rule #1 Auto-Resume: Fetch saved MCQ responses & uploaded descriptive files from D1
      const savedMcqRows = (await env.DB.prepare(
        `SELECT question_id, selected_option FROM edesc_responses WHERE attempt_id = ? AND COALESCE(selected_option, '') != ''`
      ).bind(attemptId).all().catch(() => ({ results: [] }))).results || [];
      const savedMcq = {};
      for (const mr of savedMcqRows) {
        if (mr.question_id && mr.selected_option) savedMcq[mr.question_id] = mr.selected_option;
      }
      const savedFiles = (await env.DB.prepare(
        `SELECT question_id, page_no, r2_key, mime_type, file_size FROM edesc_answer_files WHERE attempt_id = ? ORDER BY question_id ASC, page_no ASC`
      ).bind(attemptId).all().catch(() => ({ results: [] }))).results || [];
      const startedMs = parseUtcSqlDateMs(existingOpen.started_at);
      const elapsedSec = startedMs > 0 ? Math.max(0, Math.floor((Date.now() - startedMs) / 1000)) : 0;
      return jsonResponse({
        ok: true,
        attempt_id: attemptId,
        attempt_no: attemptNo,
        status: "IN_PROGRESS",
        resumed: true,
        started_at: existingOpen.started_at || "",
        server_now: new Date().toISOString(),
        elapsed_sec: elapsedSec,
        saved_mcq: savedMcq,
        saved_files: savedFiles,
        grace_restart_used: graceRestartUsed
      });
    }

    const nowSqlRes = await env.DB.prepare(`SELECT datetime('now') AS now_sql`).first().catch(() => ({ now_sql: "" }));
    const startedSql = (nowSqlRes && nowSqlRes.now_sql) ? nowSqlRes.now_sql : new Date().toISOString().slice(0, 19).replace("T", " ");
    await env.DB.prepare(
      `INSERT OR IGNORE INTO edesc_attempts (attempt_id, exam_id, student_emis, student_name, school_udise, block_name, status, attempt_no, started_at)
       VALUES (?, ?, ?, ?, ?, ?, 'IN_PROGRESS', ?, ?)`
    ).bind(
      attemptId, examId, emis,
      String(body.student_name || "").trim(),
      String(body.school_udise || "").trim(),
      String(body.block_name || "").trim(),
      attemptNo, startedSql
    ).run().catch(() => {});
    return jsonResponse({
      ok: true,
      attempt_id: attemptId,
      attempt_no: attemptNo,
      status: "IN_PROGRESS",
      resumed: false,
      is_fresh_attempt: true,
      auto_expired_prev: autoExpiredPrev,
      started_at: startedSql,
      server_now: new Date().toISOString(),
      elapsed_sec: 0,
      saved_mcq: {},
      saved_files: [],
      grace_restart_used: graceRestartUsed
    });
  }


  // 2b) POST /api/edesc/save-progress — v1.81-live: Incremental Auto-Save of MCQ progress for seamless Auto-Resume
  if (path === "/api/edesc/save-progress" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) { return jsonResponse({ ok: false, error: "Invalid JSON" }, 400); }
    const attemptId = String(body.attempt_id || "").trim();
    if (!attemptId) return jsonResponse({ ok: false, error: "attempt_id required" }, 400);
    const att = await env.DB.prepare(
      `SELECT attempt_id, status FROM edesc_attempts WHERE attempt_id = ? LIMIT 1`
    ).bind(attemptId).first().catch(() => null);
    if (!att || !["IN_PROGRESS", "PAUSED"].includes(att.status)) {
      return jsonResponse({ ok: false, ignored: true });
    }
    const mcqMap = body.mcq && typeof body.mcq === "object" ? body.mcq : {};
    const mcqKey = body.mcq_key && typeof body.mcq_key === "object" ? body.mcq_key : {};
    let savedCount = 0;
    let totalMarks = 0;
    for (const [qId, opt] of Object.entries(mcqMap)) {
      const optStr = String(opt || "").trim();
      if (!qId || !optStr) continue;
      const isCorrect = mcqKey[qId] && mcqKey[qId] === optStr ? 1 : 0;
      totalMarks += isCorrect;
      await env.DB.prepare(
        `INSERT INTO edesc_responses (attempt_id, question_id, selected_option, is_mcq_correct, mcq_marks, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(attempt_id, question_id) DO UPDATE SET
           selected_option=excluded.selected_option,
           is_mcq_correct=excluded.is_mcq_correct,
           mcq_marks=excluded.mcq_marks,
           updated_at=datetime('now')`
      ).bind(attemptId, qId, optStr, isCorrect, isCorrect).run().catch(() => {});
      savedCount++;
    }
    if (savedCount > 0) {
      await env.DB.prepare(
        `UPDATE edesc_attempts SET mcq_score = ? WHERE attempt_id = ? AND status IN ('IN_PROGRESS', 'PAUSED')`
      ).bind(totalMarks, attemptId).run().catch(() => {});
    }
    return jsonResponse({ ok: true, saved: savedCount, mcq_score: totalMarks });
  }

  // 2c) POST /api/edesc/student/grace-restart — v1.81-live: Rule #4 Controlled 1-Time Grace Self-Restart (first 10 mins, 0 uploaded files)
  if (path === "/api/edesc/student/grace-restart" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) { return jsonResponse({ ok: false, error: "Invalid JSON" }, 400); }
    const attemptId = String(body.attempt_id || "").trim();
    const examId = String(body.exam_id || "SVG_10_MATH_PRE_HY_01").trim();
    const emis = String(body.student_emis || "").trim();
    if (!attemptId || !emis) return jsonResponse({ ok: false, error: "attempt_id மற்றும் student_emis அவசியம்." }, 400);

    const att = await env.DB.prepare(
      `SELECT attempt_id, exam_id, student_emis, student_name, school_udise, block_name, status, attempt_no, started_at
       FROM edesc_attempts WHERE attempt_id = ? AND TRIM(student_emis) = ? LIMIT 1`
    ).bind(attemptId, emis).first().catch(() => null);
    if (!att || !["IN_PROGRESS", "PAUSED"].includes(att.status)) {
      return jsonResponse({ ok: false, error: "செயலில் உள்ள முயற்சி இல்லை அல்லது ஏற்கனவே சமர்ப்பிக்கப்பட்டது." }, 400);
    }
    const startedMs = parseUtcSqlDateMs(att.started_at);
    const elapsedMins = startedMs > 0 ? (Date.now() - startedMs) / 60000 : 0;
    if (elapsedMins > 10.5) {
      return jsonResponse({ ok: false, error: "முதல் 10 நிமிட சலுகை நேரம் முடிந்துவிட்டது. தொடர முடியாவிட்டால் ஆசிரியரைத் தொடர்பு கொள்ளவும்." }, 403);
    }
    const fc = await env.DB.prepare(`SELECT COUNT(*) AS c FROM edesc_answer_files WHERE attempt_id = ?`).bind(attemptId).first().catch(() => ({ c: 0 }));
    if (Number(fc?.c || 0) > 0) {
      return jsonResponse({ ok: false, error: "விடைத்தாள் படங்கள் பதிவேற்றப்பட்டுவிட்டதால் சுய-மறுதொடக்கம் அனுமதிக்கப்படாது." }, 403);
    }
    const prevGrace = await env.DB.prepare(
      `SELECT id FROM edesc_audit_logs WHERE action = 'STUDENT_GRACE_RESTART' AND actor_id = ? AND new_val_json LIKE ? LIMIT 1`
    ).bind(emis, `%"exam_id":"${att.exam_id || examId}"%`).first().catch(() => null);
    if (prevGrace && prevGrace.id) {
      return jsonResponse({ ok: false, error: "இந்தத் தேர்விற்கான 1 முறை சுய-மறுதொடக்க சலுகையை நீங்கள் ஏற்கனவே பயன்படுத்திவிட்டீர்கள்." }, 403);
    }

    for (const delSql of [
      `DELETE FROM edesc_answer_files WHERE attempt_id = ?`,
      `DELETE FROM edesc_responses WHERE attempt_id = ?`,
      `DELETE FROM edesc_attempts WHERE attempt_id = ? AND status IN ('IN_PROGRESS', 'PAUSED')`
    ]) {
      await env.DB.prepare(delSql).bind(attemptId).run().catch(() => {});
    }
    const newAttemptId = "ATT_" + Date.now().toString(36).toUpperCase() + "_" + Math.random().toString(36).slice(2, 6).toUpperCase();
    const nowSqlRes = await env.DB.prepare(`SELECT datetime('now') AS now_sql`).first().catch(() => ({ now_sql: "" }));
    const startedSql = (nowSqlRes && nowSqlRes.now_sql) ? nowSqlRes.now_sql : new Date().toISOString().slice(0, 19).replace("T", " ");
    await env.DB.prepare(
      `INSERT INTO edesc_attempts (attempt_id, exam_id, student_emis, student_name, school_udise, block_name, status, attempt_no, started_at)
       VALUES (?, ?, ?, ?, ?, ?, 'IN_PROGRESS', ?, ?)`
    ).bind(newAttemptId, att.exam_id || examId, emis, att.student_name || "", att.school_udise || "", att.block_name || "", Number(att.attempt_no || 1), startedSql).run();

    await env.DB.prepare(
      `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, new_val_json, created_at)
       VALUES ('STUDENT', ?, 'STUDENT_GRACE_RESTART', 'ATTEMPT', ?, ?, datetime('now'))`
    ).bind(emis, newAttemptId, JSON.stringify({ exam_id: att.exam_id || examId, prev_attempt_id: attemptId, elapsed_mins: Math.round(elapsedMins * 10) / 10 })).run().catch(() => {});

    return jsonResponse({
      ok: true,
      attempt_id: newAttemptId,
      started_at: startedSql,
      server_now: new Date().toISOString(),
      elapsed_sec: 0,
      grace_restart_used: true
    });
  }

  // 3) POST /api/edesc/submit — Save student attempt & auto-graded MCQ responses in D1
  if (path === "/api/edesc/submit" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {
      return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
    }
    const examId = String(body.exam_id || "SVG_10_MATH_PRE_HY_01").trim();
    const attemptId = String(body.attempt_id || ("ATT_" + Date.now().toString(36).toUpperCase() + "_" + Math.random().toString(36).slice(2, 6).toUpperCase())).trim();
    const emis = String(body.student_emis || "").trim();
    const name = String(body.student_name || "").trim();
    if (!emis) return jsonResponse({ ok: false, error: "மாணவர் EMIS எண் அவசியம். முதலில் உள்நுழையவும்." }, 400);

    // Max-2-Attempts Lock: Attempt 1 always allowed; Attempt 2 allowed ONLY when Attempt 1 has retake_status = 'APPROVED'
    const doneRowsSub = (await env.DB.prepare(
      `SELECT attempt_id, attempt_no, status, retake_status FROM edesc_attempts
       WHERE exam_id = ? AND TRIM(student_emis) = ? AND status IN ('SUBMITTED', 'AI_EVALUATED', 'TEACHER_VERIFIED', 'PUBLISHED')
       ORDER BY rowid ASC`
    ).bind(examId, emis).all().catch(() => ({ results: [] }))).results || [];
    let attemptNoSub = 1;
    if (doneRowsSub.length >= 2) {
      return jsonResponse({
        ok: false,
        already_submitted: true,
        attempt_id: doneRowsSub[doneRowsSub.length - 1].attempt_id,
        error: "அதிகபட்சம் 2 முயற்சிகள் மட்டுமே அனுமதிக்கப்படும். நீங்கள் ஏற்கனவே 2 முயற்சிகளையும் நிறைவு செய்துவிட்டீர்கள்."
      }, 409);
    }
    if (doneRowsSub.length === 1) {
      if (doneRowsSub[0].retake_status === "APPROVED") {
        attemptNoSub = 2;
      } else {
        return jsonResponse({
          ok: false,
          already_submitted: true,
          attempt_id: doneRowsSub[0].attempt_id,
          error: "இந்தத் தேர்வை நீங்கள் ஏற்கனவே சமர்ப்பித்துவிட்டீர்கள். 2-ஆம் முயற்சிக்கு ஆசிரியர் அனுமதி அவசியம்."
        }, 409);
      }
    }
    const udise = String(body.school_udise || "").trim();
    const block = String(body.block_name || "").trim();
    const mcqScore = Number(body.mcq_score || 0);
    const clientTimeSec = Math.max(0, Number(body.time_taken_sec || 0));
    // v1.81-live: Compute true server wall-clock duration from started_at (prevents mobile sleep/camera setInterval freeze)
    const prevStartRow = await env.DB.prepare(
      `SELECT started_at FROM edesc_attempts WHERE attempt_id = ? LIMIT 1`
    ).bind(attemptId).first().catch(() => null);
    const startedMsSub = parseUtcSqlDateMs(prevStartRow?.started_at);
    let serverWallSec = 0;
    if (startedMsSub > 0) {
      const diff = Math.floor((Date.now() - startedMsSub) / 1000);
      if (diff > 0 && diff <= 86400) serverWallSec = diff;
    }
    const timeTakenSec = Math.max(serverWallSec, clientTimeSec, 1);
    const mcqMap = body.mcq && typeof body.mcq === "object" ? body.mcq : {};
    const mcqKey = body.mcq_key && typeof body.mcq_key === "object" ? body.mcq_key : {};

    await env.DB.prepare(
      `INSERT INTO edesc_attempts (attempt_id, exam_id, student_emis, student_name, school_udise, block_name, mcq_score, total_score, status, attempt_no, submitted_at, time_taken_sec)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SUBMITTED', ?, datetime('now'), ?)
       ON CONFLICT(attempt_id) DO UPDATE SET
         student_emis=excluded.student_emis,
         student_name=excluded.student_name,
         school_udise=excluded.school_udise,
         block_name=excluded.block_name,
         mcq_score=excluded.mcq_score,
         total_score=excluded.mcq_score + COALESCE(edesc_attempts.descriptive_ai_score, 0),
         status='SUBMITTED',
         attempt_no=excluded.attempt_no,
         submitted_at=datetime('now'),
         time_taken_sec=CASE WHEN excluded.time_taken_sec > 0 THEN excluded.time_taken_sec ELSE edesc_attempts.time_taken_sec END`
    ).bind(attemptId, examId, emis, name, udise, block, mcqScore, mcqScore, attemptNoSub, timeTakenSec).run();

    for (const [qId, opt] of Object.entries(mcqMap)) {
      const isCorrect = mcqKey[qId] && mcqKey[qId] === opt ? 1 : 0;
      await env.DB.prepare(
        `INSERT INTO edesc_responses (attempt_id, question_id, selected_option, is_mcq_correct, mcq_marks, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(attempt_id, question_id) DO UPDATE SET
           selected_option=excluded.selected_option,
           is_mcq_correct=excluded.is_mcq_correct,
           mcq_marks=excluded.mcq_marks,
           updated_at=datetime('now')`
      ).bind(attemptId, qId, String(opt || ""), isCorrect, isCorrect).run();
    }

    // Remove any leftover ghost IN_PROGRESS / PAUSED attempts for this same student + exam
    try {
      await env.DB.prepare(
        `DELETE FROM edesc_attempts WHERE exam_id = ? AND TRIM(student_emis) = ? AND attempt_id != ? AND status IN ('IN_PROGRESS', 'PAUSED')`
      ).bind(examId, emis, attemptId).run();
    } catch (e) {}

    return jsonResponse({ ok: true, attempt_id: attemptId, mcq_score: mcqScore, status: "SUBMITTED" });
  }

  // 3b) POST /api/edesc/leave-attempt — Mark IN_PROGRESS as PAUSED (or remove if empty) when student exits/pauses
  if (path === "/api/edesc/leave-attempt" && request.method === "POST") {
    let body = {};
    try {
      const raw = await request.text();
      body = raw ? JSON.parse(raw) : {};
    } catch (e) {}
    const attemptId = String(body.attempt_id || "").trim();
    if (attemptId) {
      try {
        const att = await env.DB.prepare(`SELECT attempt_id, status FROM edesc_attempts WHERE attempt_id = ? LIMIT 1`).bind(attemptId).first();
        if (att && (att.status === "IN_PROGRESS" || att.status === "PAUSED")) {
          if (body.expired === true) {
            const fcEx = await env.DB.prepare(`SELECT COUNT(*) AS c FROM edesc_answer_files WHERE attempt_id = ?`).bind(attemptId).first().catch(() => ({ c: 0 }));
            const rcEx = await env.DB.prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(mcq_marks), 0) AS m FROM edesc_responses WHERE attempt_id = ? AND COALESCE(selected_option, '') != ''`).bind(attemptId).first().catch(() => ({ c: 0, m: 0 }));
            const hasWork = Number(fcEx?.c || 0) > 0 || Number(rcEx?.c || 0) > 0;
            if (hasWork) {
              // Rule #3: Preserve & Auto-Submit partial work instead of deleting!
              const attFull = await env.DB.prepare(`SELECT exam_id, student_emis, started_at, mcq_score FROM edesc_attempts WHERE attempt_id = ? LIMIT 1`).bind(attemptId).first().catch(() => null);
              const startedMsEx = parseUtcSqlDateMs(attFull?.started_at);
              const wallEx = startedMsEx > 0 ? Math.min(getExamLimitMinsV181(attFull?.exam_id) * 60, Math.max(60, Math.floor((Date.now() - startedMsEx) / 1000))) : getExamLimitMinsV181(attFull?.exam_id) * 60;
              const calcMcqEx = Math.max(Number(attFull?.mcq_score || 0), Number(rcEx?.m || 0));
              await env.DB.prepare(
                `UPDATE edesc_attempts
                 SET status = 'SUBMITTED',
                     mcq_score = ?,
                     total_score = ? + COALESCE(descriptive_ai_score, 0),
                     submitted_at = datetime('now'),
                     time_taken_sec = ?,
                     escalation_reason = '⏰ தேர்வு நேரம் நிறைவடைந்ததால் சேமித்த பதில்கள் தானாக சமர்ப்பிக்கப்பட்டன (Auto-Submitted)'
                 WHERE attempt_id = ? AND status IN ('IN_PROGRESS', 'PAUSED')`
              ).bind(calcMcqEx, calcMcqEx, wallEx, attemptId).run().catch(() => {});
              await env.DB.prepare(
                `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, new_val_json, created_at)
                 VALUES ('SYSTEM', ?, 'AUTO_SUBMITTED_PARTIAL', 'ATTEMPT', ?, ?, datetime('now'))`
              ).bind(String(attFull?.student_emis || ''), attemptId, JSON.stringify({ exam_id: attFull?.exam_id || '', mcq_count: Number(rcEx?.c || 0), file_count: Number(fcEx?.c || 0), mcq_score: calcMcqEx })).run().catch(() => {});
              return jsonResponse({ ok: true, expired: true, auto_submitted: true, cancelled: false });
            }
            for (const delSql of [
              `DELETE FROM edesc_answer_files WHERE attempt_id = ?`,
              `DELETE FROM edesc_responses WHERE attempt_id = ?`,
              `DELETE FROM edesc_attempts WHERE attempt_id = ? AND status IN ('IN_PROGRESS', 'PAUSED')`
            ]) {
              await env.DB.prepare(delSql).bind(attemptId).run().catch(() => {});
            }
            return jsonResponse({ ok: true, expired: true, auto_submitted: false, cancelled: true });
          }
          if (att.status === "IN_PROGRESS") {
            const fc = await env.DB.prepare(`SELECT COUNT(*) AS c FROM edesc_answer_files WHERE attempt_id = ?`).bind(attemptId).first();
            const rc = await env.DB.prepare(`SELECT COUNT(*) AS c FROM edesc_responses WHERE attempt_id = ?`).bind(attemptId).first();
            if (Number(fc?.c || 0) === 0 && Number(rc?.c || 0) === 0) {
              await env.DB.prepare(`DELETE FROM edesc_attempts WHERE attempt_id = ? AND status = 'IN_PROGRESS'`).bind(attemptId).run();
            } else {
              await env.DB.prepare(`UPDATE edesc_attempts SET status = 'PAUSED' WHERE attempt_id = ? AND status = 'IN_PROGRESS'`).bind(attemptId).run();
            }
          }
        }
      } catch (e) {}
    }
    return jsonResponse({ ok: true });
  }

  // 4) POST /api/edesc/evaluate-ai — Zero-PII Gemini 3.8 Flash Vision + Auto-Persist to D1
  if (path === "/api/edesc/evaluate-ai" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {
      return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
    }
    const keyChain = buildGeminiKeyChain(env, body.exam_id || "");
    if (!keyChain.length) {
      return jsonResponse({
        ok: false,
        configured: false,
        error: "GEMINI_API_KEY / GEMINI_FREE_API_KEY secret is not configured yet."
      }, 200);
    }
    const candidateModels = buildGeminiCandidateModels(env, maxMarks <= 2);
    const attemptId = String(body.attempt_id || "").trim();
    const questionId = String(body.question_id || "Q15").trim();
    const questionText = String(body.question_text || "").slice(0, 1500);
    const maxMarks = Number(body.max_marks || 2);
    const rubric = Array.isArray(body.rubric) ? body.rubric : [];
    const dataUrl = String(body.image_data_url || "");
    let mimeType = "";
    let b64Data = "";
    const m = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (m) {
      mimeType = m[1];
      b64Data = m[2];
    } else {
      let r2Key = String(body.r2_key || "").trim();
      if (!r2Key && dataUrl.includes("key=")) {
        try {
          const uObj = new URL(dataUrl, "https://exam.ceosvg.in");
          r2Key = (uObj.searchParams.get("key") || "").trim();
        } catch (e) {}
      }
      if (r2Key && r2Key.startsWith("edesc/") && !r2Key.includes("..") && env.EDESC_R2) {
        const obj = await env.EDESC_R2.get(r2Key);
        if (obj) {
          const buf = await obj.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let bin = "";
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
          }
          b64Data = btoa(bin);
          mimeType = (obj.httpMetadata && obj.httpMetadata.contentType) || "image/webp";
        }
      }
    }
    if (!mimeType || !b64Data) {
      return jsonResponse({ ok: false, error: "Valid base64 image_data_url or stored R2 script required." }, 400);
    }

    let evalExamId = String(body.exam_id || "").trim();
    if (!evalExamId && attemptId) {
      const exRow = await env.DB.prepare("SELECT exam_id FROM edesc_attempts WHERE attempt_id = ? LIMIT 1").bind(attemptId).first().catch(() => null);
      if (exRow && exRow.exam_id) evalExamId = String(exRow.exam_id);
    }
    const subjProf = getSubjectProfileForExam(evalExamId);

    const prompt = [
      `You are an experienced Tamil Nadu State Board Class 10 ${subjProf.nameEn} examiner.`,
      "Evaluate ONLY the handwritten student answer (including any diagrams, equations, or timelines) in the attached anonymized image against the marking scheme.",
      "Read both Tamil and English handwriting carefully.",
      BLIND_EVAL_RULE,
      subjProf.gradingRules,
          "UNIVERSAL STRUCK-OUT / CANCELLED ANSWER RULE (ALL SUBJECTS): If a student has crossed out, struck through, or drawn a large X or diagonal cancellation lines over any answer, IGNORE that cancelled answer completely — DO NOT grade it, award 0 marks, and DO NOT include it in your JSON output!",
          "UNIVERSAL ZERO-HALLUCINATION EVIDENCE RULE (ALL SUBJECTS): Every step_breakdown note MUST describe ONLY facts, names, formulas, or points PHYSICALLY WRITTEN in the student's script. NEVER echo a rubric keyword, leader name (e.g., E.V.R., Ramalinga Swamigal), or cause (e.g., economic exploitation) that the student did NOT actually write! If a required rubric point is absent from the script, award 0 for that step (never 0.5).",
          "UNIVERSAL WRONG-TOPIC / MISMATCHED ANSWER RULE (ALL SUBJECTS): If a student writes the answer to a COMPLETELY DIFFERENT question or unrelated topic under a question number (e.g., writing Agriculture definition under Q.28 HDI), award strictly 0 marks (NEVER give 0.5 or 1/2 sympathy marks for an off-topic answer)! Also scan below every horizontal divider line on every page for UNNUMBERED answers (where the student forgot to write the question number like 38) and match them accurately by subject content to the correct unanswered question_id; whenever an answer is written WITHOUT a question number, still award its deserved marks in this practice exam, AND you MUST start feedback_ta with this EXACT Tamil warning: \"⚠️ எச்சரிக்கை: வினா எண் எழுதாமல் எழுதியுள்ளீர்கள்! இதுபோன்று பொதுத்தேர்வில் எழுதினால் தங்களுக்கு மதிப்பெண் அளிக்கப்படாது; மிகக் கவனமாக வினா எண் குறிப்பிட்டு எழுத வேண்டும்.\"",
      "If handwriting is blurry, scratched out, or uncertain, set uncertainty_flag to true and explain briefly in Tamil.",
      `Question: ${questionText}`,
      `Max Marks: ${maxMarks}`,
      `Marking Scheme (Rubric): ${JSON.stringify(rubric)}`,
      "Respond STRICTLY as valid JSON matching this schema:",
      '{"ocr_extracted_text":"string","steps":[{"step":1,"awarded":0,"max":1,"note":"string"}],"ai_suggested_marks":0,"confidence_score":0.95,"uncertainty_flag":false,"uncertainty_reason":"","feedback_ta":"string","feedback_en":"string"}'
    ].join("\n");

    const reqPayload = JSON.stringify({
      contents: [{
        parts: [
          { text: prompt },
          { inline_data: { mime_type: mimeType, data: b64Data } }
        ]
      }],
      generationConfig: buildGeminiGenConfig(env, {
        temperature: 0.1,
        maxOutputTokens: 1024,
        responseMimeType: "application/json"
      }, maxMarks <= 2 ? 0 : 256)
    });

    let lastErr = "No Gemini model succeeded.";
    for (const keyItem of keyChain) {
      const apiKey = keyItem.key;
      let switchToNextKey = false;
      for (const mdl of candidateModels) {
      const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      let gResp;
      try {
        gResp = await fetch(gUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: reqPayload,
          signal: AbortSignal.timeout(keyItem.tier === "FREE" && keyChain.length > 1 ? 22000 : 28000)
        });
      } catch (tErr) {
        lastErr = `[${keyItem.tier}] ${mdl} timeout/network: ${tErr && tErr.message ? tErr.message : String(tErr)}`;
        if (keyItem.tier === "FREE" && keyChain.length > 1) { switchToNextKey = true; break; }
        continue;
      }
      if (gResp.ok) {
        const gJson = await gResp.json();
        const rawText = extractGeminiText(gJson) || "{}";
        let parsed = {};
        try { parsed = JSON.parse(rawText); } catch (e) { parsed = { raw: rawText }; }
        const sanSingle = sanitizeSubjectStepsAndScore(parsed.steps, parsed.ai_suggested_marks ?? 0, maxMarks, subjProf.code);
        if (Array.isArray(parsed.steps)) parsed.steps = sanSingle.steps;
        parsed.ai_suggested_marks = sanSingle.score;

        let savedToD1 = false;
        if (attemptId) {
          try {
            const aiMarks = Number(parsed.ai_suggested_marks ?? 0);
            const conf = Number(parsed.confidence_score ?? 0.9);
            const uFlag = parsed.uncertainty_flag || conf < 0.8 ? 1 : 0;
            await env.DB.prepare(
              `INSERT INTO edesc_ai_evaluations
               (attempt_id, question_id, model_name, ocr_extracted_text, step_breakdown_json, ai_suggested_marks, max_marks, confidence_score, uncertainty_flag, uncertainty_reason, feedback_ta, feedback_en, evaluated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
               ON CONFLICT(attempt_id, question_id) DO UPDATE SET
                 model_name=excluded.model_name,
                 ocr_extracted_text=excluded.ocr_extracted_text,
                 step_breakdown_json=excluded.step_breakdown_json,
                 ai_suggested_marks=excluded.ai_suggested_marks,
                 confidence_score=excluded.confidence_score,
                 uncertainty_flag=excluded.uncertainty_flag,
                 uncertainty_reason=excluded.uncertainty_reason,
                 feedback_ta=excluded.feedback_ta,
                 feedback_en=excluded.feedback_en,
                 evaluated_at=datetime('now')`
            ).bind(
              attemptId, questionId, mdl,
              String(parsed.ocr_extracted_text || ""),
              JSON.stringify(parsed.steps || []),
              aiMarks, maxMarks, conf, uFlag,
              String(parsed.uncertainty_reason || ""),
              String(parsed.feedback_ta || ""),
              String(parsed.feedback_en || "")
            ).run();

            const cappedSingle = await recomputeAttemptAiScore(env.DB, attemptId, evalExamId);
            const descAi = cappedSingle.total;
            await env.DB.prepare(
              `UPDATE edesc_attempts SET descriptive_ai_score = ?, total_score = CASE WHEN status = 'PUBLISHED' THEN total_score ELSE ROUND(mcq_score + ?, 1) END, status = CASE WHEN status IN ('IN_PROGRESS','SUBMITTED') THEN 'AI_EVALUATED' ELSE status END WHERE attempt_id = ?`
            ).bind(descAi, descAi, attemptId).run();

            await env.DB.prepare(
              `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, new_val_json)
               VALUES ('SYSTEM_AI', ?, 'AI_EVAL', 'QUESTION', ?, ?)`
            ).bind(mdl, `${attemptId}:${questionId}`, JSON.stringify({ ai_marks: aiMarks, conf })).run();
            savedToD1 = true;
          } catch (dbErr) {}
        }
        return jsonResponse({ ok: true, model: mdl, key_tier_used: keyItem.tier, saved_to_d1: savedToD1, evaluation: parsed });
      }
      const errTxt = await gResp.text();
      lastErr = `[${keyItem.tier}] ${mdl} (${gResp.status}): ${errTxt.slice(0, 220)}`;
      if (isQuotaOrKeyFailure(gResp.status, errTxt)) {
        switchToNextKey = true;
        break;
      }
      }
      if (!switchToNextKey && keyChain.length === 1) break;
    }
    return jsonResponse({ ok: false, error: "Gemini API error: " + lastErr }, 200);
  }

  // 4b) POST /api/edesc/evaluate-ai-bulk — Multi-Page Booklet Gemini 3.8 Flash Vision Auto-Grader (Section B / C)
  if (path === "/api/edesc/evaluate-ai-bulk" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {
      return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
    }
    const keyChain = buildGeminiKeyChain(env, body.exam_id || "");
    if (!keyChain.length) return jsonResponse({ ok: false, configured: false, error: "GEMINI_API_KEY / GEMINI_FREE_API_KEY not configured." }, 200);

    const attemptId = String(body.attempt_id || "").trim();
    const section = String(body.section || "B").trim().toUpperCase();
    const questions = Array.isArray(body.questions) ? body.questions : [];
    const r2Keys = Array.isArray(body.r2_keys) ? body.r2_keys : [];
    const inlineUrls = Array.isArray(body.pages_data_urls) ? body.pages_data_urls : [];
    const pdfR2Key = String(body.pdf_r2_key || "").trim();
    const pdfDataUrl = String(body.pdf_data_url || "").trim();

    async function readR2AsInlinePart(key, defaultMime) {
      if (!key || !key.startsWith("edesc/") || key.includes("..") || !env.EDESC_R2) return null;
      const obj = await env.EDESC_R2.get(key);
      if (!obj) return null;
      const buf = await obj.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = "";
      const chunk = 0x8000;
      for (let j = 0; j < bytes.length; j += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(j, j + chunk));
      }
      const b64 = btoa(bin);
      const mime = (obj.httpMetadata && obj.httpMetadata.contentType) || defaultMime || "image/jpeg";
      return { mime, b64 };
    }

    const imgParts = [];
    // v1.38-live PDF-First: Prefer the single compiled multi-page PDF booklet (1 fast R2 read, reads 100% of all pages)
    if (pdfDataUrl || pdfR2Key) {
      let mime = "";
      let b64 = "";
      const pm = pdfDataUrl.match(/^data:(application\/pdf);base64,(.+)$/);
      if (pm) {
        mime = pm[1]; b64 = pm[2];
      } else if (pdfR2Key) {
        const got = await readR2AsInlinePart(pdfR2Key, "application/pdf");
        if (got) { mime = got.mime; b64 = got.b64; }
      }
      if (mime && b64) {
        imgParts.push({ text: `[Student Uploaded Complete Multi-Page Answer Booklet PDF — Section ${section}]` });
        imgParts.push({ inline_data: { mime_type: mime, data: b64 } });
      }
    }
    // Fallback to individual scanned JPEG pages only if no compiled PDF is available
    if (!imgParts.length) {
      for (let i = 0; i < Math.max(r2Keys.length, inlineUrls.length); i++) {
        let mime = "";
        let b64 = "";
        const rawUrl = String(inlineUrls[i] || "");
        const mm = rawUrl.match(/^data:((?:image\/[a-zA-Z0-9.+-]+)|application\/pdf);base64,(.+)$/);
        if (mm) {
          mime = mm[1];
          b64 = mm[2];
        } else {
          const key = String(r2Keys[i] || "").trim();
          const got = await readR2AsInlinePart(key, key.endsWith(".pdf") ? "application/pdf" : "image/jpeg");
          if (got) { mime = got.mime; b64 = got.b64; }
        }
        if (mime && b64) {
          imgParts.push({ text: mime === "application/pdf" ? `[Student Uploaded Answer Booklet PDF — Section ${section}]` : `[Scanned Answer Sheet Page ${i + 1}]` });
          imgParts.push({ inline_data: { mime_type: mime, data: b64 } });
        }
      }
    }
    if (!imgParts.length) {
      return jsonResponse({ ok: false, error: "மதிப்பீடு செய்ய ஸ்கேன் செய்யப்பட்ட பக்கங்கள் அல்லது PDF கோப்பு எதுவும் இல்லை." }, 400);
    }

    const qListText = questions.map(q => {
      const rubShort = Array.isArray(q.rubric) ? q.rubric.map(r => `S${r.step}(${r.marks}m):${String(r.en || r.ta || '').slice(0, 140)}`).join("; ") : "";
      return `- ${q.id} (Q.${q.qNo}, ${q.max_marks}m): ${String(q.text || "").slice(0, 260)}${rubShort ? " | " + rubShort : ""}`;
    }).join("\n");

    let bulkExamId = String(body.exam_id || "").trim();
    if (!bulkExamId && attemptId) {
      const exRow = await env.DB.prepare("SELECT exam_id FROM edesc_attempts WHERE attempt_id = ? LIMIT 1").bind(attemptId).first().catch(() => null);
      if (exRow && exRow.exam_id) bulkExamId = String(exRow.exam_id);
    }
    const bulkSubjProf = getSubjectProfileForExam(bulkExamId);

    const bulkPrompt = [
      `You are a fast, experienced Tamil Nadu State Board Class 10 ${bulkSubjProf.nameEn} examiner.`,
      section === "ALL"
        ? "The student uploaded a single combined handwritten answer booklet (PDF / scanned pages) containing ALL descriptive questions (2-mark, 5-mark, and any 8-mark questions)."
        : (section === "D"
          ? (bulkSubjProf.code === "SOC"
            ? "The attached PDF is a COMPLETE multi-section Class 10 Social Science answer booklet. FOCUS EXCLUSIVELY ON PART IV — 8-MARK ESSAY (Q.43 a OR b) AND MAP MARKING (Q.44 a India Map OR b Tamil Nadu Map). Ignore all 2-mark and 5-mark answers. Carefully scan EVERY SINGLE PAGE (including early pages 1–4 and 90°-rotated sideways landscape pages!) for the 8-mark essay and hand-marked outline maps of India or Tamil Nadu! For Q.44 Map Marking, award 1 mark per accurately marked and labeled place (max 8 marks). Students may write 43(a), 43(b), 44(a), 44(b), or omit the question number on the map sheet — detect them visually!"
            : "The attached PDF is a COMPLETE multi-section answer booklet. FOCUS EXCLUSIVELY ON PART IV — 8-MARK PRACTICAL GEOMETRY (Q.43) AND GRAPH (Q.44). Ignore all 2-mark and 5-mark answers. Carefully scan EVERY SINGLE PAGE for hand-drawn geometric constructions (triangles, tangents, rough diagrams, compass arcs, construction steps) and graph sheets (tables of values, X/Y axes, plotted parabolas or curves, solutions). Students may write 43(a), 43(b), 43a, 44(a), 44(b), or omit the number on the graph sheet — detect them visually from the diagram/graph!")
          : (section === "B"
            ? "The attached PDF is a COMPLETE multi-section answer booklet containing Part II (2-mark), Part III (5-mark), and Part IV (8-mark) answers. FOCUS EXCLUSIVELY ON PART II — 2-MARK QUESTIONS (Q.15 to Q.28 listed below). Completely IGNORE all 5-mark (Q.29–Q.42) and 8-mark (Q.43–Q.44) answers."
            : (section === "C"
              ? (bulkSubjProf.code === "SOC"
                ? "The attached PDF is a COMPLETE multi-section Class 10 Social Science answer booklet. FOCUS EXCLUSIVELY ON PART III — 5-MARK QUESTIONS (Q.29 to Q.42 listed below), including Fill in the Blanks (Q.29 — MUST transcribe all 5 exact handwritten words written by the student before grading each blank strictly against the key!), Distinguish/Give Reasons (Q.33), Timeline 1920–1950 (Q.41), and Compulsory World Map (Q.42 — MUST scan EVERY SINGLE PAGE including early pages 1–4 and 90°-rotated sideways landscape outline map sheets so a rotated World Map is NEVER missed! Verify exact geographic position before awarding 1 mark per place). Completely IGNORE all 2-mark (Q.15–Q.28) and 8-mark (Q.43–Q.44) answers."
                : "The attached PDF is a COMPLETE multi-section answer booklet containing Part II (2-mark), Part III (5-mark), and Part IV (8-mark) answers. FOCUS EXCLUSIVELY ON PART III — 5-MARK QUESTIONS (Q.29 to Q.42 listed below). Completely IGNORE all 2-mark (Q.15–Q.28) and 8-mark (Q.43–Q.44) answers.")
              : `The student uploaded handwritten answer sheet pages/PDF for Section ${section}.`))),
      "CRITICAL QUESTION ID RULE: Always return the exact canonical question_id from the Question list below (e.g., \"Q15\", \"Q28\", \"Q42\", \"Q43\", \"Q44\"). NEVER append sub-option letters like \"Q43(a)\", \"Q43a\", or \"Q44(b)\". For internal-choice questions (Q43 a/b or Q44 a/b), if a student attempted both (a) and (b), evaluate both mentally and return the higher-scoring one under \"Q43\" or \"Q44\".",
      "Read ALL attached pages carefully in order. Match handwritten question numbers in Tamil or English (e.g., Q.15, Q15, 15, 15., (15), வி.15, 16, 17, 18, etc.) to the Question list below. If a student forgot to write a question number, match the written solution to the corresponding question by its mathematical/scientific/historical content.",
      BLIND_EVAL_RULE,
      bulkSubjProf.gradingRules,
          "UNIVERSAL STRUCK-OUT / CANCELLED ANSWER RULE (ALL SUBJECTS): If a student has crossed out, struck through, or drawn a large X or diagonal cancellation lines over any answer, IGNORE that cancelled answer completely — DO NOT grade it, award 0 marks, and DO NOT include it in your JSON output!",
          "UNIVERSAL ZERO-HALLUCINATION EVIDENCE RULE (ALL SUBJECTS): Every step_breakdown note MUST describe ONLY facts, names, formulas, or points PHYSICALLY WRITTEN in the student's script. NEVER echo a rubric keyword, leader name (e.g., E.V.R., Ramalinga Swamigal), or cause (e.g., economic exploitation) that the student did NOT actually write! If a required rubric point is absent from the script, award 0 for that step (never 0.5).",
          "UNIVERSAL WRONG-TOPIC / MISMATCHED ANSWER RULE (ALL SUBJECTS): If a student writes the answer to a COMPLETELY DIFFERENT question or unrelated topic under a question number (e.g., writing Agriculture definition under Q.28 HDI), award strictly 0 marks (NEVER give 0.5 or 1/2 sympathy marks for an off-topic answer)! Also scan below every horizontal divider line on every page for UNNUMBERED answers (where the student forgot to write the question number like 38) and match them accurately by subject content to the correct unanswered question_id; whenever an answer is written WITHOUT a question number, still award its deserved marks in this practice exam, AND you MUST start feedback_ta with this EXACT Tamil warning: \"⚠️ எச்சரிக்கை: வினா எண் எழுதாமல் எழுதியுள்ளீர்கள்! இதுபோன்று பொதுத்தேர்வில் எழுதினால் தங்களுக்கு மதிப்பெண் அளிக்கப்படாது; மிகக் கவனமாக வினா எண் குறிப்பிட்டு எழுத வேண்டும்.\"",
      "STRICT SKIP RULE: ONLY include a question in the evaluations array if the student ACTUALLY WROTE an answer for it in the PDF. NEVER emit 0-mark placeholder entries for unattempted or skipped questions! For EVERY genuinely written answer (even if mathematically wrong), award accurate step-by-step marks against the rubric and the exact 1-based page_number where it appears. Return the evaluations array in the EXACT chronological order the student wrote them (from Page 1 top to the last page bottom), NOT sorted by question number. Keep ocr_extracted_text <= 60 chars (up to 120 chars for Fill-in-the-Blanks Q29 so all 5 student-written words are transcribed verbatim), each step note <= 40 chars, feedback_ta <= 90 chars (up to 180 chars when including an unnumbered-answer warning), and leave feedback_en empty to save output tokens.",
      "Questions & Rubrics:",
      qListText,
      "Respond STRICTLY as valid JSON matching this schema:",
      '{"evaluations":[{"question_id":"Q15","page_number":1,"ocr_extracted_text":"short summary","steps":[{"step":1,"awarded":1,"max":1,"note":"short note"}],"ai_suggested_marks":2,"confidence_score":0.92,"uncertainty_flag":false,"uncertainty_reason":"","feedback_ta":"தமிழ் பின்னூட்டம்","feedback_en":"English feedback"}]}'
    ].join("\n");

    const candidateModels = buildGeminiCandidateModels(env, section === "B");
    const bulkThinkBudget = (section === "B") ? 0 : 256;
    const bulkContents = [{ parts: [{ text: bulkPrompt }, ...imgParts] }];
    const bulkBaseCfg = {
      temperature: 0.1,
      maxOutputTokens: questions.length > 8 ? 6144 : (section === "ALL" ? 4096 : 3072),
      responseMimeType: "application/json"
    };

    const errList = [];
    let lastErr = "No Gemini model succeeded.";
    for (const keyItem of keyChain) {
      const apiKey = keyItem.key;
      let jumpToPaidKey = false;
      for (const mdl of candidateModels) {
      const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      try {
        const toMs = keyItem.tier === "FREE" && keyChain.length > 1
          ? (imgParts.length >= 16 || r2Keys.length >= 8 || questions.length > 8 ? 48000 : 32000)
          : (imgParts.length >= 16 || r2Keys.length >= 8 || questions.length > 8 ? 60000 : 42000);
        const { gResp, gJson } = await fetchGeminiWithSafeConfig(gUrl, bulkContents, bulkBaseCfg, bulkThinkBudget, mdl, env, toMs);
        if (!gResp.ok || !gJson) {
          const msg = (gJson && gJson.error && gJson.error.message) || `HTTP ${gResp.status}`;
          errList.push(`[${keyItem.tier}] ${mdl}: ${msg}`);
          lastErr = errList.join(" | ");
          if (isFatalKeyAuthFailure(gResp.status, msg)) { jumpToPaidKey = true; break; }
          continue;
        }
        const rawTxt = extractGeminiText(gJson);
        const parsed = safeParseBulkEvaluationsJson(rawTxt);
        let evalList = Array.isArray(parsed.evaluations) ? parsed.evaluations : [];

        // v1.45-live: Strip any hallucinated 0-mark placeholder entries for unattempted/blank questions so they never consume Choice-Cap slots
        const unattemptedRe = /(not\s+attempted|unattempted|no\s+answer\s+found|not\s+answered|blank|skipped|விடையளிக்கப்படவில்லை|எழுதப்படவில்லை|விடை\s+எழுதவில்லை|விடை\s+இல்லை)/i;
        evalList = evalList.filter(ev => {
          const mVal = Number(ev && ev.ai_suggested_marks || 0);
          if (mVal > 0) return true;
          const combinedTxt = `${ev?.ocr_extracted_text || ""} ${ev?.feedback_ta || ""} ${ev?.feedback_en || ""}`;
          return !unattemptedRe.test(combinedTxt);
        });

        // Only add a 0-mark fallback row for small single-call exams (never pollute 100-mark sectioned batches)
        if (evalList.length === 0 && questions.length > 0 && section === "ALL" && questions.length <= 6) {
          const firstQ = questions[0];
          evalList = [{
            question_id: firstQ.id,
            page_number: 1,
            ocr_extracted_text: "பதிவேற்றிய விடைத்தாளில் இந்தப் பிரிவின் வினாக்களுக்குப் பொருத்தமான விடை கண்டறியப்படவில்லை.",
            steps: [{ step: 1, awarded: 0, max: Number(firstQ.max_marks || 3), note: "வினாத்தாளுக்குப் பொருத்தமற்ற / வெற்று விடை" }],
            ai_suggested_marks: 0,
            confidence_score: 0.5,
            uncertainty_flag: true,
            uncertainty_reason: "பதிவேற்றிய விடைத்தாள் இந்தப் பிரிவின் வினாக்களுடன் பொருந்தவில்லை; ஆசிரியர் நேரடியாகச் சரிபார்க்கவும்.",
            feedback_ta: "பதிவேற்றிய விடைத்தாள் இந்தப் பிரிவின் வினாக்களுடன் பொருந்தவில்லை. ஆசிரியர் சரிபார்ப்பு அவசியம்.",
            feedback_en: "Uploaded answer sheet did not match the questions in this section; teacher review required."
          }];
        }

        // Normalize question IDs (e.g., Q43(a) -> Q43) and deduplicate keeping higher-scoring option
        const validQIds = new Set(questions.map(q => String(q.id || "").toUpperCase()));
        const qMaxMap = {};
        questions.forEach(q => { qMaxMap[String(q.id || "").toUpperCase()] = Number(q.max_marks || 2); });
        const dedupMap = new Map();
        for (const ev of evalList) {
          const normId = normalizeQuestionId(ev.question_id, validQIds);
          if (!normId || (validQIds.size > 0 && !validQIds.has(normId))) continue;
          const maxM = qMaxMap[normId] || (section === "D" ? 8 : (section === "C" ? 5 : 2));
          const sanEv = sanitizeSubjectStepsAndScore(ev.steps, ev.ai_suggested_marks || 0, maxM, bulkSubjProf.code);
          const sug = sanEv.score;
          const cleanedEv = { ...ev, question_id: normId, steps: sanEv.steps.length ? sanEv.steps : ev.steps, ai_suggested_marks: sug };
          if (!dedupMap.has(normId) || sug > Number(dedupMap.get(normId).ai_suggested_marks || 0)) {
            dedupMap.set(normId, cleanedEv);
          }
        }
        evalList = Array.from(dedupMap.values());

        // Persist each detected question evaluation to D1 and recompute Choice-Capped AI total
        if (attemptId && evalList.length) {
          for (const ev of evalList) {
            const qId = ev.question_id;
            const maxM = qMaxMap[qId] || (section === "D" ? 8 : (section === "C" ? 5 : 2));
            const sug = Math.min(maxM, Math.max(0, Number(ev.ai_suggested_marks || 0)));
            const conf = Math.min(1, Math.max(0, Number(ev.confidence_score ?? 0.9)));
            const unc = ev.uncertainty_flag ? 1 : (conf < 0.8 ? 1 : 0);
            const stepsWithPage = Array.isArray(ev.steps) ? ev.steps : [];
            const ocrWithPage = `[Page ${Number(ev.page_number || 1)}] ${String(ev.ocr_extracted_text || "")}`;
            await env.DB.prepare(
              `INSERT INTO edesc_ai_evaluations (attempt_id, question_id, model_name, ocr_extracted_text, step_breakdown_json, ai_suggested_marks, max_marks, confidence_score, uncertainty_flag, uncertainty_reason, feedback_ta, feedback_en, evaluated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
               ON CONFLICT(attempt_id, question_id) DO UPDATE SET
                 model_name=excluded.model_name, ocr_extracted_text=excluded.ocr_extracted_text,
                 step_breakdown_json=excluded.step_breakdown_json, ai_suggested_marks=excluded.ai_suggested_marks,
                 max_marks=excluded.max_marks, confidence_score=excluded.confidence_score,
                 uncertainty_flag=excluded.uncertainty_flag, uncertainty_reason=excluded.uncertainty_reason,
                 feedback_ta=excluded.feedback_ta, feedback_en=excluded.feedback_en, evaluated_at=datetime('now')`
            ).bind(
              attemptId, qId, mdl, ocrWithPage, JSON.stringify(stepsWithPage),
              sug, maxM, conf, unc, String(ev.uncertainty_reason || ""),
              String(ev.feedback_ta || ""), String(ev.feedback_en || "")
            ).run().catch(() => {});
          }
          const capped = await recomputeAttemptAiScore(env.DB, attemptId, bulkExamId);
          const aiSum = capped.total;
          const attMeta = await env.DB.prepare("SELECT status, verified_by, mcq_score FROM edesc_attempts WHERE attempt_id = ? LIMIT 1").bind(attemptId).first().catch(() => null);
          const isAiOnlyPublished = attMeta && attMeta.status === "PUBLISHED" && (!attMeta.verified_by || String(attMeta.verified_by).startsWith("AI-Verified"));
          if (isAiOnlyPublished) {
            for (const ev of evalList) {
              const qId = ev.question_id;
              const maxM = qMaxMap[qId] || (section === "D" ? 8 : (section === "C" ? 5 : 2));
              const sug = Math.min(maxM, Math.max(0, Number(ev.ai_suggested_marks || 0)));
              await env.DB.prepare(
                `INSERT INTO edesc_teacher_approvals (attempt_id, question_id, teacher_id, teacher_name, ai_marks, final_marks, override_reason, teacher_remark, approved_at)
                 VALUES (?, ?, 'AI-Verified', 'AI-Verified (மாணவர் ஏற்பு)', ?, ?, 'AI-Verified (Re-Evaluated)', ?, datetime('now'))
                 ON CONFLICT(attempt_id, question_id) DO UPDATE SET
                   ai_marks = excluded.ai_marks,
                   final_marks = CASE WHEN edesc_teacher_approvals.teacher_id = 'AI-Verified' THEN excluded.final_marks ELSE edesc_teacher_approvals.final_marks END,
                   teacher_remark = CASE WHEN edesc_teacher_approvals.teacher_id = 'AI-Verified' THEN excluded.teacher_remark ELSE edesc_teacher_approvals.teacher_remark END,
                   approved_at = datetime('now')`
              ).bind(attemptId, qId, sug, sug, String(ev.feedback_ta || "")).run().catch(() => {});
            }
            const syncedFin = await recomputeAttemptFinalScore(env.DB, attemptId);
            const finSum = syncedFin.total;
            await env.DB.prepare(
              `UPDATE edesc_attempts SET descriptive_ai_score = ?, descriptive_final_score = ?, total_score = ROUND(mcq_score + ?, 1) WHERE attempt_id = ?`
            ).bind(aiSum, finSum, finSum, attemptId).run().catch(() => {});
          } else {
            await env.DB.prepare(
              `UPDATE edesc_attempts SET descriptive_ai_score = ?, total_score = CASE WHEN status = 'PUBLISHED' THEN total_score ELSE ROUND(mcq_score + ?, 1) END, status = CASE WHEN status IN ('IN_PROGRESS','SUBMITTED') THEN 'AI_EVALUATED' ELSE status END WHERE attempt_id = ?`
            ).bind(aiSum, aiSum, attemptId).run().catch(() => {});
          }
        }

        return jsonResponse({ ok: true, model: mdl, key_tier_used: keyItem.tier, section, count: evalList.length, evaluations: evalList });
      } catch (e) {
        errList.push(`[${keyItem.tier}] ${mdl}: ${String(e && e.message || e)}`);
        lastErr = errList.join(" | ");
        if (keyItem.tier === "FREE" && keyChain.length > 1) { jumpToPaidKey = true; break; }
      }
      }
      if (!jumpToPaidKey && keyChain.length === 1) break;
    }
    return jsonResponse({ ok: false, error: "Bulk Gemini Vision AI failed: " + lastErr }, 502);
  }

  // 5) POST /api/edesc/teacher-verify — Save mandatory teacher approval, override & immutable D1 audit log
  // 4C) POST /api/edesc/student-ai-chat — Student-First Bounded AI Re-Check Chat (Max 2 turns/Q, Auto-Saves Upgraded Score)
  if (path === "/api/edesc/student-ai-chat" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {
      return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
    }
    const attemptId = String(body.attempt_id || "").trim();
    const questionId = String(body.question_id || "").trim();
    const stuMsg = String(body.student_message || "").replace(/\s+/g, " ").trim().slice(0, 400);
    const questionText = String(body.question_text || "").slice(0, 1500);
    const maxMarks = Math.max(1, Number(body.max_marks || 2));
    const rubric = Array.isArray(body.rubric) ? body.rubric : [];

    if (!attemptId || !questionId || stuMsg.length < 2) {
      return jsonResponse({ ok: false, error: "வினா மற்றும் உங்கள் சந்தேகக் குறிப்பு அவசியம்." }, 400);
    }

    const attRow = await env.DB.prepare("SELECT * FROM edesc_attempts WHERE attempt_id = ? LIMIT 1").bind(attemptId).first().catch(() => null);
    if (!attRow) return jsonResponse({ ok: false, was_reset: true, error: "இந்தத் தேர்வுப் பதிவு ஏற்கனவே ரத்து (Reset) செய்யப்பட்டுவிட்டது. தயவுசெய்து மாணவர் முகப்புக்குச் சென்று தேர்வை மீண்டும் தொடங்கவும்." }, 404);

    const prevChats = (await env.DB.prepare(
      "SELECT id, turn_no, student_message, ai_reply_ta, prev_marks, new_marks, score_upgraded, created_at FROM edesc_ai_chats WHERE attempt_id = ? AND question_id = ? ORDER BY turn_no ASC"
    ).bind(attemptId, questionId).all().catch(() => ({ results: [] }))).results || [];

    if (prevChats.length >= 2) {
      return jsonResponse({
        ok: false,
        limit_reached: true,
        error: "இந்த வினாவிற்கான 2 AI உரையாடல் வாய்ப்புகளும் நிறைவடைந்துவிட்டன. இன்னும் திருப்தி இல்லையென்றால் 'கணித ஆசிரியருக்கு அனுப்பு (Forward)' பொத்தானை அழுத்தவும்."
      }, 429);
    }

    const evalRow = await env.DB.prepare(
      "SELECT * FROM edesc_ai_evaluations WHERE attempt_id = ? AND question_id = ? LIMIT 1"
    ).bind(attemptId, questionId).first().catch(() => null);

    const prevMarks = evalRow ? Number(evalRow.ai_suggested_marks || 0) : 0;
    const prevOcr = evalRow ? String(evalRow.ocr_extracted_text || "") : "";
    const prevFb = evalRow ? String(evalRow.feedback_ta || "") : "";
    const prevSteps = evalRow ? String(evalRow.step_breakdown_json || "[]") : "[]";

    const parts = [];
    const scriptParts = [];
    try {
      const allFiles = (await env.DB.prepare(
        `SELECT question_id, page_order, r2_key, mime_type FROM edesc_answer_files
         WHERE attempt_id = ?
         ORDER BY page_order ASC, rowid ASC`
      ).bind(attemptId).all().catch(() => ({ results: [] }))).results || [];

      const exactFiles = allFiles.filter(f => String(f.question_id || "").toUpperCase() === questionId.toUpperCase());
      const secBookletImgs = allFiles.filter(f => /^BOOKLET_SEC_|^BULK_/i.test(String(f.question_id || "")) && !String(f.mime_type || "").includes("pdf"));
      const pdfBooklets = allFiles.filter(f => /^BOOKLET_PDF_/i.test(String(f.question_id || "")) || String(f.mime_type || "").includes("pdf"));

      // v1.38-live PDF-First: Prefer compiled multi-page PDF booklet so ALL pages are read in 1 fast R2 read
      let targetFiles = [];
      if (exactFiles.length) targetFiles = exactFiles.slice(0, 12);
      else if (pdfBooklets.length) targetFiles = pdfBooklets.slice(0, 4);
      else if (secBookletImgs.length) targetFiles = secBookletImgs.slice(0, 25);
      else targetFiles = allFiles.slice(0, 25);

      if (env.EDESC_R2 && targetFiles.length) {
        for (let fi = 0; fi < targetFiles.length; fi++) {
          const fr = targetFiles[fi];
          if (!fr || !fr.r2_key) continue;
          const obj = await env.EDESC_R2.get(fr.r2_key);
          if (!obj) continue;
          const buf = await obj.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let bin = "";
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
          }
          const b64 = btoa(bin);
          const mime = (obj.httpMetadata && obj.httpMetadata.contentType) || fr.mime_type || (String(fr.r2_key).endsWith(".pdf") ? "application/pdf" : "image/jpeg");
          scriptParts.push({ text: mime === "application/pdf" ? `[Student Handwritten Answer Booklet PDF]` : `[Student Answer Sheet Page ${fi + 1}]` });
          scriptParts.push({ inline_data: { mime_type: mime, data: b64 } });
        }
      }
    } catch (e) {}

    const keyChain = buildGeminiKeyChain(env, body.exam_id || (attRow && attRow.exam_id) || "");
    if (!keyChain.length) {
      return jsonResponse({ ok: false, error: "Gemini API key is not configured." }, 503);
    }

    const chatHistoryTxt = prevChats.map(c => `Turn ${c.turn_no} Student: ${c.student_message}\nTurn ${c.turn_no} Examiner: ${c.ai_reply_ta} (Marks: ${c.new_marks}/${maxMarks})`).join("\n");

    const chatSubjProf = getSubjectProfileForExam(body.exam_id || (attRow && attRow.exam_id) || "");
    const recheckPrompt = [
      `You are a fair, strict Tamil Nadu State Board Class 10 ${chatSubjProf.nameEn} examiner conducting a student-requested re-evaluation chat.`,
      "CRITICAL INTEGRITY RULES:",
      "1. Re-examine the attached handwritten answer script carefully against the official Marking Scheme and the student's message.",
      "2. STRICT BLIND RULE: Completely IGNORE any prior human/teacher markings on the script (red/green ticks ✓, crosses ✗, marginal/circled scores like 2/2 or 5/5, signatures, or teacher-written corrections). Never award or adjust marks based on prior teacher ticks/scores — rely ONLY on the student's own original handwritten work.",
      "3. NEVER increase marks merely because the student asks, pleads, or demands more marks without written proof in the script.",
      `4. ${chatSubjProf.chatRules}`,
      `5. NEVER decrease marks below the previous awarded marks (${prevMarks}). revised_marks MUST satisfy: ${prevMarks} <= revised_marks <= ${maxMarks} (${chatSubjProf.code === "MAT" ? "WHOLE INTEGERS ONLY: 0, 1, 2, ... — NEVER 0.5" : "in 0.5 increments"}).`,
      "6. Reply warmly, clearly, and concisely in Tamil (3-5 sentences) explaining step-by-step why marks were kept or upgraded.",
      `Question (${questionId}): ${questionText}`,
      `Max Marks: ${maxMarks}`,
      `Official Rubric: ${JSON.stringify(rubric)}`,
      `Previous AI Marks: ${prevMarks} / ${maxMarks}`,
      `Previous AI Feedback: ${prevFb}`,
      `Previous OCR Summary: ${prevOcr.slice(0, 600)}`,
      `Previous Step Breakdown: ${prevSteps.slice(0, 800)}`,
      chatHistoryTxt ? `Prior Chat:\n${chatHistoryTxt}` : "",
      `Student's Current Question / Claim: "${stuMsg}"`,
      "Respond STRICTLY as valid JSON matching this schema:",
      '{"reply_ta":"string","revised_marks":0,"score_upgraded":false,"upgrade_reason":"string","steps":[{"step":1,"awarded":0,"max":1,"note":"string"}]}'
    ].filter(Boolean).join("\n");

    parts.push({ text: recheckPrompt });
    const needsVisualRecheck = !prevOcr || prevOcr.trim().length < 12 || /(எழுதி|பார்|மீண்டும்|சரிபார்|தவறு|மதிப்பெண்|கூட்டு|பக்கம்|படி|wrote|written|check|recheck|sheet|page|script|mark|wrong|step|diagram|graph)/i.test(stuMsg);
    if (needsVisualRecheck) {
      for (const sp of scriptParts) parts.push(sp);
    }

    const candidateModels = buildGeminiCandidateModels(env, true);
    const chatContents = [{ parts }];
    const chatBaseCfg = { temperature: 0.1, maxOutputTokens: 768, responseMimeType: "application/json" };

    let parsed = null;
    let usedModel = "";
    let lastErr = "AI மறுஆய்வு தோல்வி.";
    for (const keyItem of keyChain) {
      let switchKey = false;
      for (const mdl of candidateModels) {
        try {
          const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(keyItem.key)}`;
          const chatTo = keyItem.tier === "FREE" && keyChain.length > 1
            ? (needsVisualRecheck ? 28000 : 18000)
            : (needsVisualRecheck ? 40000 : 25000);
          const { gResp, gJson } = await fetchGeminiWithSafeConfig(gUrl, chatContents, chatBaseCfg, 0, mdl, env, chatTo);
          if (gResp.ok && gJson) {
            const rawText = extractGeminiText(gJson) || "{}";
            try { parsed = JSON.parse(rawText); } catch { parsed = { reply_ta: rawText, revised_marks: prevMarks, score_upgraded: false }; }
            usedModel = mdl;
            break;
          } else {
            lastErr = `[${keyItem.tier}] ${mdl} HTTP ${gResp.status}`;
            if (isFatalKeyAuthFailure(gResp.status, "") && keyItem.tier === "FREE" && keyChain.length > 1) {
              switchKey = true;
              break;
            }
          }
        } catch (tErr) {
          lastErr = String(tErr && tErr.message ? tErr.message : tErr);
          if (keyItem.tier === "FREE" && keyChain.length > 1) { switchKey = true; break; }
        }
      }
      if (parsed) break;
      if (switchKey) continue;
    }

    if (!parsed) {
      return jsonResponse({ ok: false, error: "AI மறுஆய்வு இணைப்பில் தற்காலிகப் பிழை. சிறிது நேரம் கழித்து மீண்டும் முயற்சிக்கவும்.", details: lastErr }, 502);
    }

    let rawRev = Number(parsed.revised_marks);
    if (!Number.isFinite(rawRev)) rawRev = prevMarks;
    const sanChat = sanitizeSubjectStepsAndScore(parsed.steps, rawRev, maxMarks, chatSubjProf.code);
    if (Array.isArray(parsed.steps)) parsed.steps = sanChat.steps;
    const floorPrev = chatSubjProf.code === "MAT" ? Math.round(prevMarks) : prevMarks;
    const newMarks = Math.max(floorPrev, Math.min(maxMarks, sanChat.score));
    const upgraded = newMarks > prevMarks;
    const replyTa = String(parsed.reply_ta || (upgraded ? "உங்கள் விடைத்தாளை மீண்டும் சரிபார்த்ததில் கூடுதல் படிநிலை மதிப்பெண் வழங்கப்பட்டு உடனடியாகச் சேமிக்கப்பட்டுள்ளது." : "விடைத்தாளை மீண்டும் சரிபார்த்ததில் தற்போதைய மதிப்பெண்ணே சரியானதாக உள்ளது.")).trim();
    const upgradeReason = String(parsed.upgrade_reason || "").trim();
    const turnNo = prevChats.length + 1;

    await env.DB.prepare(
      `INSERT INTO edesc_ai_chats (attempt_id, question_id, turn_no, student_message, ai_reply_ta, prev_marks, new_marks, score_upgraded, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    ).bind(attemptId, questionId, turnNo, stuMsg, replyTa, prevMarks, newMarks, upgraded ? 1 : 0).run();

    let updatedDescScore = Number(attRow.descriptive_ai_score || 0);
    let updatedTotalScore = Number(attRow.total_score || attRow.mcq_score || 0);

    // IMMEDIATELY SAVE UPGRADED SCORE TO D1 (v1.79-live: always keep step_breakdown_json & OCR synced with upgraded marks!)
    let finalStepsArr = [];
    let finalMergedFb = prevFb;
    let finalOcrTxt = evalRow ? String(evalRow.ocr_extracted_text || "") : "";
    if (upgraded) {
      const parsedSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
      const parsedSum = parsedSteps.reduce((s, st) => s + Number((st && st.marks) || 0), 0);
      if (parsedSteps.length && Math.abs(parsedSum - newMarks) <= 0.01) {
        finalStepsArr = parsedSteps;
      } else {
        finalStepsArr = [{
          step: "AI மறுஆய்வு மதிப்பீடு (Re-evaluated)",
          marks: newMarks,
          max: maxMarks,
          note: String(replyTa || "மாணவர் விடைத்தாள் மறுஆய்வு செய்யப்பட்டு மதிப்பெண் உயர்த்தப்பட்டது.").slice(0, 180)
        }];
      }
      const stepsJson = JSON.stringify(finalStepsArr);
      finalMergedFb = `[AI மறுஆய்வு]: ${replyTa}`;
      if (!finalOcrTxt) finalOcrTxt = "[AI மறுஆய்வு மூலம் விடைத்தாள் சரிபார்க்கப்பட்டது]";
      const mergedFb = finalMergedFb;
      if (evalRow) {
        await env.DB.prepare(
          `UPDATE edesc_ai_evaluations
           SET ai_suggested_marks = ?, step_breakdown_json = ?, feedback_ta = ?, ocr_extracted_text = ?, evaluated_at = datetime('now')
           WHERE attempt_id = ? AND question_id = ?`
        ).bind(newMarks, stepsJson, mergedFb, finalOcrTxt, attemptId, questionId).run();
      } else {
        await env.DB.prepare(
          `INSERT INTO edesc_ai_evaluations (attempt_id, question_id, model_name, ocr_extracted_text, step_breakdown_json, ai_suggested_marks, max_marks, confidence_score, uncertainty_flag, uncertainty_reason, feedback_ta, evaluated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0.9, 0, '', ?, datetime('now'))
           ON CONFLICT(attempt_id, question_id) DO UPDATE SET
             model_name = excluded.model_name,
             step_breakdown_json = excluded.step_breakdown_json,
             ai_suggested_marks = excluded.ai_suggested_marks,
             feedback_ta = excluded.feedback_ta,
             evaluated_at = datetime('now')`
        ).bind(attemptId, questionId, usedModel, finalOcrTxt, stepsJson, newMarks, maxMarks, mergedFb).run();
      }

      const cappedChat = await recomputeAttemptAiScore(env.DB, attemptId, body.exam_id || (attRow && attRow.exam_id) || "");
      updatedDescScore = cappedChat.total;
      const mcqSc = Number(attRow.mcq_score || 0);
      updatedTotalScore = chatSubjProf.code === "MAT" ? Math.round(mcqSc + updatedDescScore) : Math.round((mcqSc + updatedDescScore) * 2) / 2;

      await env.DB.prepare(
        `UPDATE edesc_attempts
         SET descriptive_ai_score = ?, descriptive_final_score = ?, total_score = ?
         WHERE attempt_id = ?`
      ).bind(updatedDescScore, updatedDescScore, updatedTotalScore, attemptId).run();

      await env.DB.prepare(
        `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, old_val_json, new_val_json, created_at)
         VALUES ('AI_RECHECK', ?, 'AI_CHAT_UPGRADE', 'QUESTION', ?, ?, ?, datetime('now'))`
      ).bind(
        attRow.student_emis || "STUDENT",
        `${attemptId}:${questionId}`,
        JSON.stringify({ prev_marks: prevMarks }),
        JSON.stringify({ new_marks: newMarks, reason: upgradeReason, turn_no: turnNo })
      ).run();
    }

    return jsonResponse({
      ok: true,
      attempt_id: attemptId,
      question_id: questionId,
      turn_no: turnNo,
      turns_remaining: Math.max(0, 2 - turnNo),
      reply_ta: replyTa,
      prev_marks: prevMarks,
      new_marks: newMarks,
      score_upgraded: upgraded,
      upgrade_reason: upgradeReason,
      updated_desc_score: updatedDescScore,
      updated_total_score: updatedTotalScore,
      updated_steps: upgraded ? finalStepsArr : undefined,
      updated_feedback_ta: upgraded ? finalMergedFb : undefined,
      updated_ocr: upgraded ? finalOcrTxt : undefined
    });
  }

  // 4D) POST /api/edesc/student-accept-ai — Student accepts AI evaluation -> Immediately Publish as AI-Verified
  if (path === "/api/edesc/student-accept-ai" && request.method === "POST") {
    let body = {};
    try {
      const rawTxt = await request.text();
      body = rawTxt ? JSON.parse(rawTxt) : {};
    } catch {}
    const attemptId = String(body.attempt_id || "").trim();
    const autoOnExit = !!body.auto_on_exit;
    if (!attemptId) return jsonResponse({ ok: false, error: "attempt_id required." }, 400);

    const attRow = await env.DB.prepare("SELECT * FROM edesc_attempts WHERE attempt_id = ? LIMIT 1").bind(attemptId).first().catch(() => null);
    if (!attRow) return jsonResponse({ ok: false, error: "தேர்வுப் பதிவு கிடைக்கவில்லை." }, 404);
    if (autoOnExit && attRow.status !== "AI_EVALUATED") {
      return jsonResponse({ ok: true, skipped: true, status: attRow.status });
    }

    const evals = (await env.DB.prepare(
      "SELECT question_id, ai_suggested_marks, feedback_ta FROM edesc_ai_evaluations WHERE attempt_id = ?"
    ).bind(attemptId).all().catch(() => ({ results: [] }))).results || [];

    const cappedAccept = await recomputeAttemptAiScore(env.DB, attemptId, attRow.exam_id);
    const descScore = cappedAccept.total;
    const mcqScore = Number(attRow.mcq_score || 0);
    const totalScore = Math.round(mcqScore + descScore);

    const stmts = [];
    for (const ev of evals) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO edesc_teacher_approvals (attempt_id, question_id, teacher_id, teacher_name, ai_marks, final_marks, override_reason, teacher_remark, approved_at)
           VALUES (?, ?, 'AI-Verified', 'AI-Verified (மாணவர் ஏற்பு)', ?, ?, 'AI-Verified (Student Accepted)', ?, datetime('now'))
           ON CONFLICT(attempt_id, question_id) DO UPDATE SET
             final_marks = excluded.final_marks,
             ai_marks = excluded.ai_marks,
             override_reason = excluded.override_reason,
             teacher_remark = excluded.teacher_remark,
             approved_at = datetime('now')`
        ).bind(attemptId, ev.question_id, Number(ev.ai_suggested_marks || 0), Number(ev.ai_suggested_marks || 0), String(ev.feedback_ta || ""))
      );
    }
    stmts.push(
      env.DB.prepare(
        `UPDATE edesc_attempts
         SET descriptive_ai_score = ?, descriptive_final_score = ?, total_score = ?,
             status = 'PUBLISHED', student_review_status = 'STUDENT_ACCEPTED',
             verified_by = 'AI-Verified (மாணவர் ஏற்பு)', published_at = datetime('now')
         WHERE attempt_id = ?`
      ).bind(descScore, descScore, totalScore, attemptId)
    );
    stmts.push(
      env.DB.prepare(
        `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, old_val_json, new_val_json, created_at)
         VALUES ('STUDENT', ?, 'STUDENT_ACCEPT_AI', 'ATTEMPT', ?, '{}', ?, datetime('now'))`
      ).bind(attRow.student_emis || "STUDENT", attemptId, JSON.stringify({ mcq_score: mcqScore, desc_score: descScore, total_score: totalScore }))
    );
    await env.DB.batch(stmts);

    return jsonResponse({
      ok: true,
      attempt_id: attemptId,
      status: "PUBLISHED",
      student_review_status: "STUDENT_ACCEPTED",
      mcq_score: mcqScore,
      descriptive_final_score: descScore,
      total_score: totalScore
    });
  }

  // 4E) POST /api/edesc/escalate-teacher — Forward to Maths Teacher ONLY when still unsatisfied after AI
  if (path === "/api/edesc/escalate-teacher" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch {}
    const attemptId = String(body.attempt_id || "").trim();
    const disputed = Array.isArray(body.disputed_questions) ? body.disputed_questions : [];
    const generalNote = String(body.general_note || "").trim().slice(0, 400);
    let formattedReason = String(body.reason || "").trim();
    if (disputed.length) {
      const lines = disputed.map(dq => {
        const qLbl = dq.q_no ? `Q.${dq.q_no}` : String(dq.question_id || "வினா");
        const scLbl = (dq.ai_marks !== undefined && dq.max_marks !== undefined) ? ` (${dq.ai_marks}/${dq.max_marks})` : "";
        const rTxt = String(dq.reason || "மறுஆய்வு கோரிக்கை").trim();
        return `${qLbl}${scLbl}: ${rTxt}`;
      });
      if (generalNote) lines.push(`பொதுக் குறிப்பு: ${generalNote}`);
      formattedReason = lines.join(" | ");
    }
    const reason = formattedReason.slice(0, 1500);
    if (!attemptId) return jsonResponse({ ok: false, error: "attempt_id required." }, 400);

    const attRow = await env.DB.prepare("SELECT * FROM edesc_attempts WHERE attempt_id = ? LIMIT 1").bind(attemptId).first().catch(() => null);
    if (!attRow) return jsonResponse({ ok: false, error: "தேர்வுப் பதிவு கிடைக்கவில்லை." }, 404);

    await env.DB.batch([
      env.DB.prepare(
        `UPDATE edesc_attempts
         SET status = 'ESCALATED_TO_TEACHER', student_review_status = 'ESCALATED_TO_TEACHER',
             escalation_reason = ?
         WHERE attempt_id = ?`
      ).bind(reason || "AI மதிப்பீட்டில் கூடுதல் தெளிவுக்காக ஆசிரியர் மறுஆய்வு கோரப்பட்டது.", attemptId),
      env.DB.prepare(
        `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, old_val_json, new_val_json, created_at)
         VALUES ('STUDENT', ?, 'ESCALATE_TO_TEACHER', 'ATTEMPT', ?, '{}', ?, datetime('now'))`
      ).bind(attRow.student_emis || "STUDENT", attemptId, JSON.stringify({ reason }))
    ]);

    const stuInfo = await env.DB.prepare(
      "SELECT assigned_teacher_name, assigned_teacher_mobile, class_group, school_udise FROM students WHERE emis_id = ? OR mobile = ? LIMIT 1"
    ).bind(String(attRow.student_emis || "").trim(), String(attRow.student_emis || "").trim()).first().catch(() => null);
    const escSubjProf = getSubjectProfileForExam(attRow.exam_id);
    const stuSecKey = extractSecKeyFromClassGroup((stuInfo && stuInfo.class_group) || "");
    const escUdise = String(attRow.school_udise || (stuInfo && stuInfo.school_udise) || "").trim();
    let assignedTchName = "";
    let assignedTchMobile = "";
    let assignedStaffId = "";
    let assignedTchEmail = "";
    if (escUdise && stuSecKey) {
      const sstRow = await env.DB.prepare(
        "SELECT teacher_name, teacher_mobile, staff_id, teacher_email FROM section_subject_teachers WHERE school_udise = ? AND std = '10' AND UPPER(section) = ? AND subject_code = ? LIMIT 1"
      ).bind(escUdise, stuSecKey, escSubjProf.code).first().catch(() => null);
      if (sstRow) {
        if (sstRow.teacher_name) assignedTchName = String(sstRow.teacher_name).trim();
        if (sstRow.teacher_mobile) assignedTchMobile = String(sstRow.teacher_mobile).trim();
        if (sstRow.staff_id) assignedStaffId = String(sstRow.staff_id).trim();
        if (sstRow.teacher_email) assignedTchEmail = String(sstRow.teacher_email).trim();
      }
    }
    if (!assignedTchName && escSubjProf.code === "MAT") {
      assignedTchName = String((stuInfo && stuInfo.assigned_teacher_name) || "").trim();
      assignedTchMobile = assignedTchMobile || String((stuInfo && stuInfo.assigned_teacher_mobile) || "").trim();
    }

    // v1.80-live: Non-blocking Cloudflare Email Service notification to Teacher (To) & School (CC)
    const emailReady = Boolean(env.EMAIL && typeof env.EMAIL.send === "function");
    if (emailReady) {
      const examMeta = await env.DB.prepare("SELECT title, max_marks FROM edesc_exams WHERE exam_id = ? LIMIT 1").bind(attRow.exam_id || "").first().catch(() => null);
      const emailPayload = {
        attemptId,
        schoolUdise: escUdise,
        schoolName: attRow.school_name || "",
        studentName: attRow.student_name || "",
        studentEmis: attRow.student_emis || "",
        std: "10",
        section: stuSecKey,
        subjectCode: escSubjProf.code,
        subjectTa: escSubjProf.nameTa,
        examId: attRow.exam_id || "",
        examTitle: (examMeta && examMeta.title) || attRow.exam_id || "",
        maxMarks: (examMeta && examMeta.max_marks) || 100,
        totalScore: attRow.total_score || attRow.descriptive_ai_score || 0,
        teacherName: assignedTchName,
        teacherMobile: assignedTchMobile,
        staffId: assignedStaffId,
        teacherEmail: assignedTchEmail,
        disputed,
        reason: reason || "AI மதிப்பீட்டில் கூடுதல் தெளிவுக்காக ஆசிரியர் மறுஆய்வு கோரப்பட்டது."
      };
      const emailPromise = sendTeacherEscalationEmail(env, emailPayload);
      if (ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(emailPromise);
      } else {
        await emailPromise.catch(() => {});
      }
    }

    const tchMsg = assignedTchName
      ? `உங்கள் விடைத்தாள் மற்றும் AI உரையாடல் பதிவு உங்கள் ${escSubjProf.nameTa} ஆசிரியர் ${assignedTchName} அவர்களின் மறுஆய்விற்கு மட்டும் அனுப்பப்பட்டுள்ளது.`
      : `உங்கள் விடைத்தாள் மற்றும் AI உரையாடல் பதிவு உங்கள் ${escSubjProf.nameTa} ஆசிரியரின் மறுஆய்விற்கு அனுப்பப்பட்டுள்ளது.`;
    return jsonResponse({
      ok: true,
      attempt_id: attemptId,
      status: "ESCALATED_TO_TEACHER",
      assigned_teacher_name: assignedTchName,
      email_notification_queued: emailReady,
      message: tchMsg
    });
  }

  if (path === "/api/edesc/teacher-verify" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {
      return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
    }
    const attemptId = String(body.attempt_id || "").trim();
    const questionId = String(body.question_id || "").trim();
    const teacherId = String(body.teacher_id || "MATH_TEACHER_SVG01").trim();
    const teacherName = String(body.teacher_name || "Class 10 Maths Teacher").trim();
    const publishNow = Boolean(body.publish);

    if (!attemptId) return jsonResponse({ ok: false, error: "attempt_id required." }, 400);

    if (questionId) {
      const attMeta = await env.DB.prepare("SELECT exam_id FROM edesc_attempts WHERE attempt_id = ? LIMIT 1").bind(attemptId).first().catch(() => null);
      const tvSubj = getSubjectProfileForExam(attMeta && attMeta.exam_id);
      const aiMarks = tvSubj.code === "MAT" ? Math.round(Number(body.ai_marks || 0)) : Number(body.ai_marks || 0);
      const rawFinal = Number(body.final_marks ?? aiMarks);
      const finalMarks = tvSubj.code === "MAT" ? Math.round(rawFinal) : rawFinal;
      const reason = String(body.override_reason || "").trim();
      const remark = String(body.teacher_remark || "").trim();

      await env.DB.prepare(
        `INSERT INTO edesc_teacher_approvals (attempt_id, question_id, teacher_id, teacher_name, ai_marks, final_marks, override_reason, teacher_remark, approved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(attempt_id, question_id) DO UPDATE SET
           teacher_id=excluded.teacher_id,
           teacher_name=excluded.teacher_name,
           final_marks=excluded.final_marks,
           override_reason=excluded.override_reason,
           teacher_remark=excluded.teacher_remark,
           approved_at=datetime('now')`
      ).bind(attemptId, questionId, teacherId, teacherName, aiMarks, finalMarks, reason, remark).run();

      await env.DB.prepare(
        `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, old_val_json, new_val_json)
         VALUES ('TEACHER', ?, ?, 'QUESTION', ?, ?, ?)`
      ).bind(
        teacherId,
        finalMarks !== aiMarks ? "MARK_OVERRIDE" : "VERIFY_AI_MARK",
        `${attemptId}:${questionId}`,
        JSON.stringify({ ai_marks: aiMarks }),
        JSON.stringify({ final_marks: finalMarks, reason })
      ).run();
    }

    // When publishing directly, auto-carry forward any AI-graded questions not yet manually saved by teacher
    if (publishNow) {
      try {
        const aiRows = (await env.DB.prepare(
          `SELECT question_id, ai_suggested_marks, feedback_ta FROM edesc_ai_evaluations WHERE attempt_id = ?`
        ).bind(attemptId).all()).results || [];
        for (const ar of aiRows) {
          await env.DB.prepare(
            `INSERT INTO edesc_teacher_approvals (attempt_id, question_id, teacher_id, teacher_name, ai_marks, final_marks, override_reason, teacher_remark, approved_at)
             VALUES (?, ?, ?, ?, ?, ?, '', ?, datetime('now'))
             ON CONFLICT(attempt_id, question_id) DO UPDATE SET
               ai_marks = excluded.ai_marks,
               final_marks = CASE WHEN edesc_teacher_approvals.teacher_id = 'AI-Verified' THEN excluded.final_marks ELSE edesc_teacher_approvals.final_marks END,
               teacher_id = CASE WHEN edesc_teacher_approvals.teacher_id = 'AI-Verified' THEN excluded.teacher_id ELSE edesc_teacher_approvals.teacher_id END,
               teacher_name = CASE WHEN edesc_teacher_approvals.teacher_id = 'AI-Verified' THEN excluded.teacher_name ELSE edesc_teacher_approvals.teacher_name END,
               approved_at = datetime('now')`
          ).bind(
            attemptId, ar.question_id, teacherId, teacherName,
            Number(ar.ai_suggested_marks || 0), Number(ar.ai_suggested_marks || 0),
            String(ar.feedback_ta || "")
          ).run();
        }
      } catch (e) {}
    }

    const cappedFin = await recomputeAttemptFinalScore(env.DB, attemptId);
    const descFinal = cappedFin.total;

    if (publishNow) {
      await env.DB.prepare(
        `UPDATE edesc_attempts SET descriptive_final_score = ?, total_score = ROUND(mcq_score + ?, 1), status = 'PUBLISHED', verified_by = ?, verified_at = datetime('now'), published_at = datetime('now') WHERE attempt_id = ?`
      ).bind(descFinal, descFinal, teacherId, attemptId).run();
      await env.DB.prepare(
        `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, new_val_json)
         VALUES ('TEACHER', ?, 'PUBLISH_RESULT', 'ATTEMPT', ?, ?)`
      ).bind(teacherId, attemptId, JSON.stringify({ descriptive_final_score: descFinal })).run();
    } else {
      await env.DB.prepare(
        `UPDATE edesc_attempts SET descriptive_final_score = ?, total_score = ROUND(mcq_score + ?, 1), status = 'TEACHER_VERIFIED', verified_by = ?, verified_at = datetime('now') WHERE attempt_id = ?`
      ).bind(descFinal, descFinal, teacherId, attemptId).run();
    }

    return jsonResponse({ ok: true, attempt_id: attemptId, descriptive_final_score: descFinal, published: publishNow });
  }

  // 5b) POST /api/edesc/reset-attempt — Teacher resets a student's attempt so they can retake the exam
  if (path === "/api/edesc/reset-attempt" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const attemptId = String(body.attempt_id || "").trim();
    const teacherName = String(body.teacher_name || "TEACHER").trim();
    const reason = String(body.reason || "ஆசிரியர் மறுதேர்வு அனுமதி (Teacher Reset)").trim();
    if (!attemptId) return jsonResponse({ ok: false, error: "attempt_id required." }, 400);

    const existing = await env.DB.prepare(`SELECT attempt_id, exam_id, student_emis, student_name, status, submitted_at, started_at FROM edesc_attempts WHERE attempt_id = ?`).bind(attemptId).first();
    if (!existing) return jsonResponse({ ok: false, error: "தேர்வுப் பதிவு கிடைக்கவில்லை." }, 404);

    // Delete stored R2 answer-sheet images cleanly
    const filesRes = await env.DB.prepare(`SELECT r2_key FROM edesc_answer_files WHERE attempt_id = ?`).bind(attemptId).all().catch(() => ({ results: [] }));
    if (env.EDESC_R2) {
      for (const f of (filesRes.results || [])) {
        if (f && f.r2_key) {
          try { await env.EDESC_R2.delete(f.r2_key); } catch (e) {}
        }
      }
    }

    // Delete ALL D1 child records (including edesc_ai_chats) & parent attempt row so student can retake cleanly
    for (const delSql of [
      `DELETE FROM edesc_ai_chats WHERE attempt_id = ?`,
      `DELETE FROM edesc_teacher_approvals WHERE attempt_id = ?`,
      `DELETE FROM edesc_ai_evaluations WHERE attempt_id = ?`,
      `DELETE FROM edesc_answer_files WHERE attempt_id = ?`,
      `DELETE FROM edesc_responses WHERE attempt_id = ?`,
      `DELETE FROM edesc_attempts WHERE attempt_id = ?`
    ]) {
      await env.DB.prepare(delSql).bind(attemptId).run().catch(() => {});
    }
    const stillThere = await env.DB.prepare(`SELECT attempt_id FROM edesc_attempts WHERE attempt_id = ?`).bind(attemptId).first().catch(() => null);
    if (stillThere) {
      return jsonResponse({ ok: false, error: "தரவுத்தளத்தில் பழைய பதிவை நீக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்." }, 500);
    }

    // Record immutable audit trail
    await env.DB.prepare(
      `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_id, new_val_json)
       VALUES ('TEACHER', ?, 'RESET_ATTEMPT', ?, ?)`
    ).bind(
      teacherName,
      attemptId,
      JSON.stringify({ student_emis: existing.student_emis, student_name: existing.student_name, reason })
    ).run().catch(() => {});

    return jsonResponse({ ok: true, reset: true, attempt_id: attemptId, student_name: existing.student_name || existing.student_emis });
  }

  // 5c) POST /api/edesc/decide-retake — Teacher approves or rejects a student's 2nd-attempt request (Max 2 attempts, preserves Attempt 1)
  if (path === "/api/edesc/decide-retake" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const attemptId = String(body.attempt_id || "").trim();
    const decision = String(body.decision || "APPROVED").trim().toUpperCase();
    const teacherName = String(body.teacher_name || "TEACHER").trim();
    if (!attemptId || !["APPROVED", "REJECTED"].includes(decision)) {
      return jsonResponse({ ok: false, error: "attempt_id and decision (APPROVED/REJECTED) required." }, 400);
    }
    const att = await env.DB.prepare(`SELECT * FROM edesc_attempts WHERE attempt_id = ? LIMIT 1`).bind(attemptId).first();
    if (!att) return jsonResponse({ ok: false, error: "Attempt not found." }, 404);
    if (Number(att.attempt_no || 1) >= 2) {
      return jsonResponse({ ok: false, error: "அதிகபட்சம் 2 முயற்சிகள் மட்டுமே அனுமதிக்கப்படும்." }, 400);
    }
    const cntRow = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM edesc_attempts WHERE exam_id = ? AND TRIM(student_emis) = ? AND status IN ('SUBMITTED','AI_EVALUATED','TEACHER_VERIFIED','PUBLISHED')`
    ).bind(att.exam_id, String(att.student_emis || "").trim()).first();
    if (decision === "APPROVED" && Number(cntRow?.c || 0) >= 2) {
      return jsonResponse({ ok: false, error: "இந்த மாணவர் ஏற்கனவே 2-ஆம் முயற்சியை முடித்துவிட்டார்." }, 400);
    }
    await env.DB.prepare(
      `UPDATE edesc_attempts SET retake_status = ?, retake_approved_by = ? WHERE attempt_id = ?`
    ).bind(decision, teacherName, attemptId).run();
    await env.DB.prepare(
      `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, new_val_json)
       VALUES ('TEACHER', ?, ?, 'ATTEMPT', ?, ?)`
    ).bind(teacherName, decision === "APPROVED" ? "RETAKE_APPROVED" : "RETAKE_REJECTED", attemptId, JSON.stringify({ student_emis: att.student_emis, decision })).run().catch(() => {});
    return jsonResponse({ ok: true, attempt_id: attemptId, retake_status: decision });
  }

  // 6) GET /api/edesc/attempts — Filtered by school_udise (Teacher) or published_only (CEO)
  if (path === "/api/edesc/attempts" && request.method === "GET") {
    await sweepStaleInProgressAttempts(env);
    await autoAcceptStaleAiAttempts(env);
    const schoolUdise = String(url.searchParams.get("school_udise") || "").trim();
    const teacherNameQ = String(url.searchParams.get("teacher_name") || "").trim();
    const teacherMobQ = clean10Digits(url.searchParams.get("teacher_mobile") || "");
    const publishedOnly = url.searchParams.get("published_only") === "1";
    let sql = `SELECT a.*,
      COALESCE(NULLIF(sc.school_name_en, ''), NULLIF(sc.school_name_ta, ''), NULLIF(st.school_name, ''), a.school_udise, '') AS school_name,
      COALESCE(NULLIF(a.block_name, ''), NULLIF(sc.block_name, ''), '') AS resolved_block,
      COALESCE(st.class_group, '') AS class_group,
      COALESCE(st.assigned_teacher_name, '') AS assigned_teacher_name,
      COALESCE(st.assigned_teacher_mobile, '') AS assigned_teacher_mobile,
      (SELECT COUNT(DISTINCT f.question_id) FROM edesc_answer_files f WHERE f.attempt_id = a.attempt_id) AS file_count,
      (SELECT COUNT(DISTINCT e.question_id) FROM edesc_ai_evaluations e WHERE e.attempt_id = a.attempt_id) AS eval_count,
      (SELECT COUNT(DISTINCT p.question_id) FROM edesc_teacher_approvals p WHERE p.attempt_id = a.attempt_id) AS approval_count
      FROM edesc_attempts a
      LEFT JOIN schools sc ON sc.udise = a.school_udise
      LEFT JOIN students st ON (st.emis_id = a.student_emis OR st.mobile = a.student_emis)
      WHERE 1=1`;
    const binds = [];
    if (schoolUdise) { sql += ` AND a.school_udise = ?`; binds.push(schoolUdise); }
    if (publishedOnly) { sql += ` AND a.status IN ('TEACHER_VERIFIED','PUBLISHED')`; }
    sql += ` ORDER BY a.rowid DESC LIMIT 200`;
    const stmt = env.DB.prepare(sql);
    const res = binds.length ? await stmt.bind(...binds).all() : await stmt.all();

    // v1.35-live: Strict Multi-Subject Section-Teacher Isolation via section_subject_teachers
    const sstMap = new Map();
    if (schoolUdise) {
      const sstRows = (await env.DB.prepare(
        "SELECT section, subject_code, teacher_name, teacher_mobile FROM section_subject_teachers WHERE school_udise = ? AND std = '10'"
      ).bind(schoolUdise).all().catch(() => ({ results: [] }))).results || [];
      for (const sr of sstRows) {
        const sk = String(sr.section || "").trim().toUpperCase();
        const sc = String(sr.subject_code || "").trim().toUpperCase();
        if (sk && sc) sstMap.set(`${sk}::${sc}`, { name: sr.teacher_name || "", mobile: sr.teacher_mobile || "" });
      }
    }
    const normTchName = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9\u0B80-\u0BFF]+/g, " ").trim();
    const qNameNorm = normTchName(teacherNameQ);
    const filterByTeacher = Boolean(teacherMobQ || (qNameNorm && qNameNorm !== "teacher" && qNameNorm !== "district evaluator" && qNameNorm !== "ஆசிரியர்"));
    const scopedRows = filterByTeacher
      ? (res.results || []).filter(r => {
          const subjCode = getSubjectProfileForExam(r.exam_id).code;
          const sk = extractSecKeyFromClassGroup(r.class_group || "");
          const sstHit = sk ? sstMap.get(`${sk}::${subjCode}`) : null;
          let effName = "";
          let effMob = "";
          if (sstHit && (sstHit.name || sstHit.mobile)) {
            effName = sstHit.name;
            effMob = sstHit.mobile;
          } else if (subjCode === "MAT") {
            effName = r.assigned_teacher_name || "";
            effMob = r.assigned_teacher_mobile || "";
          }
          const aMob = clean10Digits(effMob);
          const aName = normTchName(effName);
          if (!aMob && !aName) return true;
          if (teacherMobQ && aMob && aMob === teacherMobQ) return true;
          if (qNameNorm && aName && (aName === qNameNorm || aName.includes(qNameNorm) || qNameNorm.includes(aName))) return true;
          return false;
        })
      : (res.results || []);

    const nowMs = Date.now();
    const submittedByStu = new Map();
    for (const r of scopedRows) {
      if (['SUBMITTED', 'AI_EVALUATED', 'ESCALATED_TO_TEACHER', 'TEACHER_VERIFIED', 'PUBLISHED'].includes(r.status)) {
        const k = `${r.exam_id}::${String(r.student_emis || '').trim()}`;
        const arr = submittedByStu.get(k) || [];
        arr.push(r);
        submittedByStu.set(k, arr);
      }
    }
    const list = scopedRows
      .filter(row => {
        const k = `${row.exam_id}::${String(row.student_emis || '').trim()}`;
        const subs = submittedByStu.get(k) || [];
        if (row.status === 'IN_PROGRESS' || row.status === 'PAUSED') {
          if (subs.length >= 2) return false;
          if (subs.length === 1 && subs[0].retake_status !== 'APPROVED') return false;
        }
        return true;
      })
      .map(row => {
        const sec = computeRealDurationSecV181(row);
        let effStatus = row.status;
        if (effStatus === 'IN_PROGRESS' && row.started_at) {
          const tStart = parseUtcSqlDateMs(row.started_at);
          if (tStart > 0 && (nowMs - tStart) > 60 * 60 * 1000) {
            effStatus = 'PAUSED';
          }
        }
        return { ...row, status: effStatus, computed_time_sec: sec };
      });
    const summary = {
      live_writing: list.filter(x => x.status === 'IN_PROGRESS').length,
      submitted_total: list.filter(x => !['IN_PROGRESS', 'PAUSED'].includes(x.status)).length,
      ai_pending: list.filter(x => x.status === 'SUBMITTED' && Number(x.file_count || 0) > 0 && Number(x.eval_count || 0) === 0).length,
      teacher_pending: list.filter(x => ['SUBMITTED', 'AI_EVALUATED', 'ESCALATED_TO_TEACHER', 'TEACHER_VERIFIED'].includes(x.status)).length,
      escalated_count: list.filter(x => x.status === 'ESCALATED_TO_TEACHER').length,
      published: list.filter(x => x.status === 'PUBLISHED').length
    };
    return jsonResponse({ ok: true, attempts: list, summary });
  }

  // 6b) GET /api/edesc/student-portal?emis=... — Student Dashboard: profile, active exams, own attempts with percentage
  if (path === "/api/edesc/student-portal" && request.method === "GET") {
    const emis = String(url.searchParams.get("emis") || "").trim();
    const examsRes = await env.DB.prepare(
      `SELECT exam_id, title_ta, title_en, class_level, subject_code, total_marks, duration_min, status FROM edesc_exams WHERE status = 'ACTIVE' ORDER BY created_at ASC`
    ).all().catch(() => ({ results: [] }));
    let stuProfile = null;
    let attempts = [];
    if (emis) {
      stuProfile = await env.DB.prepare(
        `SELECT s.id, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.name, s.class_group,
                s.school_udise, COALESCE(sc.school_name_en, s.school_name, '') AS school_name,
                COALESCE(sc.block_name, s.block_name, '') AS block_name
         FROM students s LEFT JOIN schools sc ON sc.udise = s.school_udise
         WHERE s.emis_id = ? OR s.mobile = ? LIMIT 1`
      ).bind(emis, emis).first().catch(() => null);
      const attRes = await env.DB.prepare(
        `SELECT attempt_id, exam_id, student_emis, student_name, school_udise, block_name,
                mcq_score, descriptive_ai_score, descriptive_final_score, total_score,
                status, verified_by, submitted_at, verified_at
         FROM edesc_attempts WHERE student_emis = ?
         ORDER BY COALESCE(submitted_at, started_at) DESC LIMIT 50`
      ).bind(emis).all().catch(() => ({ results: [] }));
      attempts = (attRes.results || []).map(a => ({
        ...a,
        percentage: Math.round((Number(a.total_score || a.mcq_score || 0) / 31) * 1000) / 10
      }));
    }
    return jsonResponse({ ok: true, student: stuProfile, exams: examsRes.results || [], attempts });
  }

  // 6c) GET /api/edesc/student-review?attempt_id=... — Read-only Post-Finalization Review (ONLY when PUBLISHED)
  if (path === "/api/edesc/student-review" && request.method === "GET") {
    const attemptId = String(url.searchParams.get("attempt_id") || "").trim();
    if (!attemptId) return jsonResponse({ ok: false, error: "attempt_id required." }, 400);
    const attempt = await env.DB.prepare(`SELECT * FROM edesc_attempts WHERE attempt_id = ?`).bind(attemptId).first();
    if (!attempt) return jsonResponse({ ok: false, error: "தேர்வுப் பதிவு கிடைக்கவில்லை." }, 404);
    if (attempt.status !== "PUBLISHED") {
      return jsonResponse({ ok: false, error: "ஆசிரியர் மதிப்பீட்டை இறுதி செய்து வெளியிட்ட பின்னரே வினா-விடை Review திறக்கும்." }, 403);
    }
    const responses = (await env.DB.prepare(`SELECT question_id, selected_option, is_mcq_correct, mcq_marks FROM edesc_responses WHERE attempt_id = ? ORDER BY question_id`).bind(attemptId).all()).results || [];
    const files = (await env.DB.prepare(`SELECT file_id, question_id, page_order, r2_key FROM edesc_answer_files WHERE attempt_id = ? ORDER BY question_id, page_order`).bind(attemptId).all()).results || [];
    const evals = (await env.DB.prepare(`SELECT question_id, ai_suggested_marks, max_marks, step_breakdown_json, feedback_ta FROM edesc_ai_evaluations WHERE attempt_id = ? ORDER BY question_id`).bind(attemptId).all()).results || [];
    const approvals = (await env.DB.prepare(`SELECT question_id, final_marks, teacher_remarks, teacher_name, approved_at FROM edesc_teacher_approvals WHERE attempt_id = ? ORDER BY question_id`).bind(attemptId).all()).results || [];
    return jsonResponse({
      ok: true,
      attempt: { ...attempt, percentage: Math.round((Number(attempt.total_score || 0) / 31) * 1000) / 10 },
      responses, files, evals, approvals
    });
  }

  // 7) GET /api/edesc/attempt-detail?attempt_id=... — Full R2 files + AI evals + Teacher approvals + Audit logs
  if (path === "/api/edesc/attempt-detail" && request.method === "GET") {
    const attemptId = String(url.searchParams.get("attempt_id") || "").trim();
    if (!attemptId) return jsonResponse({ ok: false, error: "attempt_id required." }, 400);
    const attempt = await env.DB.prepare(`SELECT * FROM edesc_attempts WHERE attempt_id = ?`).bind(attemptId).first();
    const responses = await env.DB.prepare(`SELECT question_id, selected_option, is_mcq_correct, mcq_marks FROM edesc_responses WHERE attempt_id = ? ORDER BY question_id`).bind(attemptId).all();
    const files = await env.DB.prepare(`SELECT * FROM edesc_answer_files WHERE attempt_id = ? ORDER BY question_id, page_order`).bind(attemptId).all();
    const evals = await env.DB.prepare(`SELECT * FROM edesc_ai_evaluations WHERE attempt_id = ?`).bind(attemptId).all();
    const approvals = await env.DB.prepare(`SELECT * FROM edesc_teacher_approvals WHERE attempt_id = ?`).bind(attemptId).all();
    const logs = await env.DB.prepare(`SELECT * FROM edesc_audit_logs WHERE target_id LIKE ? ORDER BY log_id DESC LIMIT 40`).bind(attemptId + "%").all();
    return jsonResponse({
      ok: true,
      attempt: attempt || null,
      responses: responses.results || [],
      files: files.results || [],
      evaluations: evals.results || [],
      approvals: approvals.results || [],
      ai_chats: ((await env.DB.prepare("SELECT * FROM edesc_ai_chats WHERE attempt_id = ? ORDER BY question_id ASC, turn_no ASC").bind(attemptId).all().catch(() => ({ results: [] }))).results || []),
      audit_logs: logs.results || []
    });
  }

  // 8) GET /api/edesc/analytics — Live District / Block / R2 Stats from D1
  if (path === "/api/edesc/analytics" && request.method === "GET") {
    await autoAcceptStaleAiAttempts(env);
    const agg = await env.DB.prepare(
      `SELECT
        COUNT(*) AS total_attempts,
        SUM(CASE WHEN status IN ('TEACHER_VERIFIED','PUBLISHED') THEN 1 ELSE 0 END) AS verified_count,
        AVG(total_score) AS avg_score
       FROM edesc_attempts`
    ).first();
    const filesAgg = await env.DB.prepare(
      `SELECT COUNT(*) AS r2_files, COALESCE(SUM(size_bytes), 0) AS total_bytes FROM edesc_answer_files`
    ).first();
    const blocks = await env.DB.prepare(
      `SELECT block_name, COUNT(*) AS students, AVG(total_score) AS avg_score
       FROM edesc_attempts WHERE block_name != '' GROUP BY block_name ORDER BY avg_score DESC`
    ).all();
    return jsonResponse({
      ok: true,
      r2_connected: Boolean(env.EDESC_R2),
      total_attempts: agg ? Number(agg.total_attempts || 0) : 0,
      verified_count: agg ? Number(agg.verified_count || 0) : 0,
      avg_score: agg && agg.avg_score ? Number(Number(agg.avg_score).toFixed(2)) : 0,
      r2_files: filesAgg ? Number(filesAgg.r2_files || 0) : 0,
      r2_kb: filesAgg ? Math.round(Number(filesAgg.total_bytes || 0) / 1024) : 0,
      blocks: blocks.results || []
    });
  }


  // 9) GET /api/edesc/questions — Fetch custom/D1-saved questions for an exam
  if (path === "/api/edesc/questions" && request.method === "GET") {
    const examId = String(url.searchParams.get("exam_id") || "SVG_10_MATH_PRE_HY_01").trim();
    const res = await env.DB.prepare(
      `SELECT question_id, q_no, section, q_type, max_marks, chapter_no, chapter_name_ta, chapter_name_en, competency, question_ta, question_en, options_json, correct_option, marking_scheme_json
       FROM edesc_questions WHERE exam_id = ? AND LENGTH(question_ta) > 4 ORDER BY q_no ASC`
    ).bind(examId).all();
    return jsonResponse({ ok: true, exam_id: examId, questions: res.results || [] });
  }

  // 10) POST /api/edesc/admin/question — Add or update a question + rubric in D1 Question Bank
  if (path === "/api/edesc/admin/question" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {
      return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
    }
    const examId = String(body.exam_id || "SVG_10_MATH_PRE_HY_01").trim();
    const qNo = Math.max(1, Number(body.q_no || 35));
    const qId = String(body.question_id || ("Q" + String(qNo).padStart(2, "0"))).trim();
    const sec = String(body.section || "B").toUpperCase();
    const qType = sec === "A" ? "MCQ" : (sec === "B" ? "SHORT" : "LONG");
    const maxMarks = Number(body.max_marks || (sec === "A" ? 1 : (sec === "B" ? 2 : 5)));
    const qTa = String(body.question_ta || "").trim();
    const qEn = String(body.question_en || qTa).trim();
    if (!qTa) return jsonResponse({ ok: false, error: "Question text is required." }, 400);

    await env.DB.prepare(
      `INSERT INTO edesc_questions
       (question_id, exam_id, q_no, section, q_type, max_marks, chapter_no, chapter_name_ta, chapter_name_en, competency, question_ta, question_en, options_json, correct_option, marking_scheme_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(question_id) DO UPDATE SET
         q_no=excluded.q_no, section=excluded.section, q_type=excluded.q_type, max_marks=excluded.max_marks,
         chapter_no=excluded.chapter_no, chapter_name_ta=excluded.chapter_name_ta, chapter_name_en=excluded.chapter_name_en,
         competency=excluded.competency, question_ta=excluded.question_ta, question_en=excluded.question_en,
         options_json=excluded.options_json, correct_option=excluded.correct_option, marking_scheme_json=excluded.marking_scheme_json`
    ).bind(
      qId, examId, qNo, sec, qType, maxMarks,
      Number(body.chapter_no || 1),
      String(body.chapter_name_ta || "கணிதம்"),
      String(body.chapter_name_en || "Mathematics"),
      String(body.competency || "Application"),
      qTa, qEn,
      JSON.stringify(body.options || []),
      String(body.correct_option || ""),
      JSON.stringify(body.rubric || [])
    ).run();

    return jsonResponse({ ok: true, question_id: qId, message: "Question saved to D1 Question Bank." });
  }


function isStateBoardSchoolRow(scRow) {
  if (!scRow) return false;
  const mgmt = String(scRow.management || "").trim().toUpperCase();
  if (mgmt === "6CB" || mgmt === "5IC" || mgmt === "4CG" || mgmt.includes("CBSE") || mgmt.includes("ICSE") || mgmt.includes("CENTRAL")) return false;
  const nm = String(scRow.school_name_en || "").toUpperCase();
  if (nm.includes("CBSE") || nm.includes("ICSE") || nm.includes("KENDRIYA VIDYALAYA") || nm.includes("JAWAHAR NAVODAYA")) return false;
  const lvl = String(scRow.level || "").trim().toUpperCase();
  if (lvl === "MS" || lvl === "PS" || lvl === "PRIMARY" || lvl === "MIDDLE" || lvl.includes("MIDDLE") || lvl.includes("PRIMARY")) return false;
  return true;
}

function isClass10Value(rawCls) {
  const s = String(rawCls || "").trim().toUpperCase();
  if (!s) return false;
  if (/\b(12|11|9|8|7|6|XII|XI|IX|\+2|\+1)\b/.test(s)) return false;
  if (/^(12|11|9|8|7|6)/.test(s)) return false;
  return /(^|\b|CLASS\s*|STD\s*)(10|10TH|X|SSLC)(\b|\s|[-_A-Z]|$)/.test(s);
}

async function checkStateBoardSchool(db, udise) {
  const u = String(udise || "").trim();
  if (!u || !db) return { ok: false, school: null };
  const sc = await db.prepare(
    "SELECT udise, school_name_en, management, level FROM schools WHERE TRIM(udise) = ? OR TRIM(uno) = ? LIMIT 1"
  ).bind(u, u).first().catch(() => null);
  return { ok: Boolean(sc && isStateBoardSchoolRow(sc)), school: sc || null };
}

  // 11) POST /api/edesc/role-login — Real D1 Student (EMIS+PIN) & Teacher (Mobile+PIN) + CEO Auth
  if (path === "/api/edesc/role-login" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {
      return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
    }
    const role = String(body.role || "STUDENT").toUpperCase();
    const secret = getAuthSecret(env);

    if (role === "STUDENT") {
      const emis = String(body.student_emis || "").replace(/\D/g, "");
      const pin = String(body.pin || "").trim();
      if (!emis) return jsonResponse({ ok: false, error: "மாணவர் EMIS எண் அவசியம்." }, 400);

      let stu = await env.DB.prepare(
        "SELECT id, emis_id, name, school_udise, school_name, block_name, class_group, pin_hash, pin_salt FROM students WHERE emis_id = ? OR mobile = ?"
      ).bind(emis, emis).first().catch(() => null);

      let verifiedByPortalDob = false;
      if (/^\d{4}@(19|20)\d{2}$/.test(pin) && env.PORTAL_DB) {
        const expPre = emis.slice(-4);
        if (pin.slice(0, 4) !== expPre) {
          return jsonResponse({ ok: false, error: "கடவுச்சொல்லின் முதல் 4 இலக்கம் உங்கள் EMIS கடைசி 4 இலக்கமாக (" + expPre + "@YYYY) இருக்க வேண்டும்." }, 401);
        }
        const enteredYear = pin.slice(5, 9);
        const likePat = "%" + emis + "%";
        const hits = await env.PORTAL_DB.prepare(
          "SELECT k, v FROM portal_kv_store WHERE k >= ? AND k < ? AND v LIKE ? LIMIT 8"
        ).bind("ceosvg_live/ra_split/", "ceosvg_live/ra_split0", likePat).all().catch(() => ({ results: [] }));
        let foundStuObj = null;
        let foundUno = "";
        for (const r of ((hits && hits.results) || [])) {
          const fullV = await resolvePortalChunkedVal(env.PORTAL_DB, r.k, r.v);
          let parsed = null;
          try { parsed = JSON.parse(fullV); } catch {}
          if (!parsed || typeof parsed !== "object") continue;
          const col = parsed.students || parsed.roster || parsed.list;
          const arr = Array.isArray(col) ? col : (col && typeof col === "object" ? Object.values(col) : []);
          const hit = arr.find(s => s && String(s.emisId ?? s.emis ?? s.emis_id ?? s.EMIS_ID ?? s.studentEmis ?? "").replace(/\D/g, "") === emis);
          if (hit) {
            const rawDob = hit.dob ?? hit.DOB ?? hit.dateOfBirth ?? hit.date_of_birth ?? hit.birthDate ?? hit.stuDob ?? "";
            const mYr = String(rawDob).match(/(19\d{2}|20\d{2})/);
            if (mYr && mYr[1]) {
              foundStuObj = { hit, yr: mYr[1] };
              const mu = String(r.k || "").match(/^ceosvg_live\/ra_split\/([^/#]+)\//);
              if (mu) foundUno = mu[1];
              break;
            }
          }
        }
        if (!foundStuObj) {
          return jsonResponse({ ok: false, error: "portal.ceosvg.in தரவில் இந்த EMIS எண்ணிற்கான பிறந்த தேதி கிடைக்கவில்லை. 4-இலக்க PIN கொண்டு உள்நுழையவும்." }, 401);
        }
        if (foundStuObj.yr !== enteredYear) {
          return jsonResponse({ ok: false, error: "பிறந்த வருடம் (Year of Birth) தவறானது." }, 401);
        }
        verifiedByPortalDob = true;
        if (!stu) {
          let scName = "", scUdise = "", scBlk = "";
          if (foundUno) {
            const sc = await env.DB.prepare("SELECT udise, school_name_en, block_name FROM schools WHERE uno = ? LIMIT 1").bind(foundUno).first().catch(() => null);
            if (sc) { scUdise = sc.udise || ""; scName = sc.school_name_en || ""; scBlk = sc.block_name || ""; }
          }
          const sName = String(foundStuObj.hit.nameEn ?? foundStuObj.hit.name ?? foundStuObj.hit.studentName ?? "Student").trim();
          const sCls = String(foundStuObj.hit.className ?? foundStuObj.hit.class ?? foundStuObj.hit.std ?? foundStuObj.hit.class_group ?? "").trim();
          stu = { emis_id: emis, name: sName, school_udise: scUdise, school_name: scName, block_name: scBlk, class_group: sCls };
        }
      }

      if (stu) {
        if (!verifiedByPortalDob && pin && stu.pin_hash && stu.pin_salt) {
          const chk = await hashPin(pin, stu.pin_salt);
          if (!safeEqual(chk, stu.pin_hash)) {
            return jsonResponse({ ok: false, error: "தவறான கடவுச்சொல் / PIN. EMIS கடைசி 4 இலக்கம்@பிறந்த வருடம் அல்லது 4-இலக்க PIN உள்ளிடவும்." }, 401);
          }
        }
        // v1.28-live: Enforce State Board HS/HSS + Class 10 eligibility
        const sbStu = await checkStateBoardSchool(env.DB, stu.school_udise || "");
        if (!sbStu.ok) {
          return jsonResponse({
            ok: false,
            edesc_ineligible: true,
            error: "ℹ️ E-Descriptive (மின்-விரிவுரைத் தேர்வு) தற்போது சிவகங்கை மாவட்டத்தில் தமிழ்நாடு மாநிலப் பாடத்திட்டத்தின் கீழ் பட்டியலிடப்பட்டுள்ள உயர்நிலை / மேல்நிலைப்பள்ளிகளின் (State Board HS/HSS) 10-ஆம் வகுப்பு மாணவர்கள் மற்றும் ஆசிரியர்களுக்கு மட்டுமே அனுமதிக்கப்பட்டுள்ளது."
          }, 403);
        }
        const stuCls = String(stu.class_group || "").trim();
        if (!isClass10Value(stuCls)) {
          const clsNote = stuCls ? ` (உங்கள் வகுப்பு: ${stuCls})` : "";
          return jsonResponse({
            ok: false,
            edesc_ineligible: true,
            error: `ℹ️ E-Descriptive (மின்-விரிவுரைத் தேர்வு) தற்போது தமிழ்நாடு மாநிலப் பாடத்திட்டப் பள்ளிகளின் 10-ஆம் வகுப்பு (SSLC) மாணவர்களுக்கு மட்டுமே திறக்கப்பட்டுள்ளது${clsNote}. மற்ற வகுப்பு மாணவர்கள் cg.ceosvg.in தளத்தின் Student Profile, MCQ பயிற்சி மற்றும் உயர்கல்வி வழிகாட்டுதல் பகுதியைப் பயன்படுத்தலாம்.`
          }, 403);
        }
        const token = await createSessionToken({ role: "STUDENT", emis: stu.emis_id, name: stu.name, udise: stu.school_udise || "", block: stu.block_name || "" }, secret);
        return jsonResponse({
          ok: true, role: "STUDENT", verified_from_d1: true,
          display_name: stu.name, emis: stu.emis_id,
          school_udise: stu.school_udise || "", school_name: stu.school_name || "", block_name: stu.block_name || "",
          token
        });
      }
      return jsonResponse({ ok: false, error: "இந்த EMIS எண் பதிவு செய்யப்படவில்லை. EMIS கடைசி 4 இலக்கம்@பிறந்த வருடம் (எ.கா: " + emis.slice(-4) + "@2011) கொண்டு உள்நுழையவும்." }, 404);
    }

    if (role === "SCHOOL") {
      const rawSid = String(body.school_id || body.uNo || body.udise || "").trim();
      const pwd = String(body.passcode || body.password || "").trim();
      if (!rawSid || !pwd) return jsonResponse({ ok: false, error: "பள்ளி U.No / UDISE மற்றும் கடவுச்சொல் அவசியம்." }, 400);
      const portalOk = await verifySchoolViaDirectPortalDb(env.PORTAL_DB, env.DB, rawSid, pwd).catch(() => null);
      if (portalOk && portalOk.ok) {
        const sc = portalOk.school || {};
        const sbSc = await checkStateBoardSchool(env.DB, sc.udiseNo || "");
        if (!sbSc.ok) {
          return jsonResponse({
            ok: false,
            edesc_ineligible: true,
            error: "ℹ️ E-Descriptive (மின்-விரிவுரைத் தேர்வு) தற்போது சிவகங்கை மாவட்ட மாநிலப் பாடத்திட்ட உயர்நிலை / மேல்நிலைப்பள்ளிகளுக்கு (State Board HS/HSS) மட்டுமே அனுமதிக்கப்பட்டுள்ளது."
          }, 403);
        }
        const token = await createSessionToken({ role: "SCHOOL", display_name: sc.nameEn || sc.nameTa || rawSid, udise: sc.udiseNo || "", school_name: sc.nameEn || "", block_name: sc.block || "" }, secret);
        return jsonResponse({ ok: true, role: "SCHOOL", verified_from_d1: true, display_name: sc.nameEn || sc.nameTa || rawSid, school_udise: sc.udiseNo || "", school_name: sc.nameEn || "", block_name: sc.block || "", token });
      }
      return jsonResponse({ ok: false, error: "பள்ளி U.No / UDISE அல்லது கடவுச்சொல் தவறானது." }, 401);
    }

    if (role === "TEACHER") {
      const rawId = String(body.emis_id || body.mobile || "").trim();
      const mobile = rawId.replace(/\D/g, "");
      const pin = String(body.passcode || "").trim();
      if (!pin) return jsonResponse({ ok: false, error: "ஆசிரியர் கடவுச்சொல் (எ.கா: 9626@1980) அல்லது 4-இலக்க PIN அவசியம்." }, 400);

      // v5.06: First verify portal.ceosvg.in Class Teacher / Subject Teacher (EMIS + WA4@YOB)
      if (rawId) {
        const ptRes = await verifyPortalTeacherCredentials(env, rawId, pin);
        if (ptRes && ptRes.ok) {
          const sbTch = await checkStateBoardSchool(env.DB, ptRes.school_udise || "");
          if (!sbTch.ok) {
            return jsonResponse({
              ok: false,
              edesc_ineligible: true,
              error: "ℹ️ E-Descriptive விடைத்தாள் மதிப்பீட்டுத் தளம் சிவகங்கை மாவட்ட மாநிலப் பாடத்திட்டப் பள்ளிகளில் (State Board HS/HSS) பட்டியலிடப்பட்டுள்ள ஆசிரியர்களுக்கு மட்டுமே அனுமதிக்கப்பட்டுள்ளது."
            }, 403);
          }
          const token = await createSessionToken({
            role: "TEACHER",
            emis: ptRes.emis_id,
            name: ptRes.name,
            udise: ptRes.school_udise || "",
            school_name: ptRes.school_name || "",
            block_name: ptRes.block_name || "",
            subject: ptRes.subject || ""
          }, secret);
          return jsonResponse({
            ok: true, role: "TEACHER", verified_from_d1: true, auth_source: ptRes.source,
            display_name: ptRes.name, emis: ptRes.emis_id, mobile: ptRes.mobile || "",
            school_udise: ptRes.school_udise || "", school_name: ptRes.school_name || "", block_name: ptRes.block_name || "",
            subject: ptRes.subject || "", token
          });
        }
        if (ptRes && ptRes.ok === false) {
          return jsonResponse({ ok: false, error: ptRes.error }, 401);
        }
      }

      if (mobile && MOBILE_RE.test(mobile)) {
        const tch = await env.DB.prepare(
          "SELECT id, username, display_name, school_udise, school_name, block_name, subject, pin_hash, pin_salt, active FROM portal_users WHERE role = 'teacher' AND username = ?"
        ).bind(mobile).first().catch(() => null);
        if (tch && tch.active) {
          const chk = await hashPin(pin, tch.pin_salt);
          if (!safeEqual(chk, tch.pin_hash)) {
            return jsonResponse({ ok: false, error: "தவறான ஆசிரியர் 4-இலக்க PIN." }, 401);
          }
          const sbTch2 = await checkStateBoardSchool(env.DB, tch.school_udise || "");
          if (!sbTch2.ok) {
            return jsonResponse({
              ok: false,
              edesc_ineligible: true,
              error: "ℹ️ E-Descriptive விடைத்தாள் மதிப்பீட்டுத் தளம் சிவகங்கை மாவட்ட மாநிலப் பாடத்திட்டப் பள்ளிகளில் (State Board HS/HSS) பட்டியலிடப்பட்டுள்ள ஆசிரியர்களுக்கு மட்டுமே அனுமதிக்கப்பட்டுள்ளது."
            }, 403);
          }
          const token = await createSessionToken({ role: "TEACHER", user_id: tch.id, name: tch.display_name, udise: tch.school_udise || "", subject: tch.subject || "" }, secret);
          return jsonResponse({
            ok: true, role: "TEACHER", verified_from_d1: true,
            display_name: tch.display_name, mobile: tch.username,
            school_udise: tch.school_udise || "", school_name: tch.school_name || "", block_name: tch.block_name || "", subject: tch.subject || "",
            token
          });
        }
      }

      const adminKey = env.ADMIN_KEY || "";
      if (adminKey && safeEqual(pin, adminKey)) {
        const tName = String(body.teacher_name || "District Evaluator").trim();
        const token = await createSessionToken({ role: "TEACHER", name: tName, udise: String(body.school_udise || "") }, secret);
        return jsonResponse({ ok: true, role: "TEACHER", verified_from_d1: true, display_name: tName, school_udise: String(body.school_udise || ""), token });
      }
      return jsonResponse({ ok: false, error: "தவறான ஆசிரியர் EMIS ID / மொபைல் அல்லது கடவுச்சொல். portal.ceosvg.in கடவுச்சொல் (WA4@YOB) அல்லது பள்ளியில் உருவாக்கிய 4-இலக்க PIN உள்ளிடவும்." }, 401);
    }

    if (role === "CEO") {
      const pass = String(body.passcode || "").trim();
      const adminKey = env.ADMIN_KEY || "";
      const ceoPass = env.CEO_PASSWORD || "";
      if (!adminKey && !ceoPass) {
        return jsonResponse({ ok: false, error: "Cloudflare exam-ceosvg அமைப்பில் ADMIN_KEY Secret சேர்க்கப்படவில்லை." }, 503);
      }
      const okAdmin = adminKey && safeEqual(pass, adminKey);
      const okCeo = ceoPass && safeEqual(pass, ceoPass);
      if (!pass || (!okAdmin && !okCeo)) {
        return jsonResponse({ ok: false, error: "தவறான CEO / அலுவலர் கடவுச்சொல்." }, 401);
      }
      const token = await createSessionToken({ role: "CEO", name: "CEO / District Officer, Sivagangai" }, secret);
      return jsonResponse({ ok: true, role: "CEO", display_name: "CEO / District Officer, Sivagangai", token });
    }

    return jsonResponse({ ok: false, error: "Invalid role." }, 400);
  }

  return jsonResponse({ ok: false, error: "Unknown E-Descriptive endpoint: " + path }, 404);
}

function buildDynamicCeosvgCors(request) {
  const origin = String(request.headers.get("Origin") || "").trim();
  const allowed = /^https:\/\/([a-z0-9-]+\.)?ceosvg\.in$/i.test(origin);
  const hdrs = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, x-admin-key",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
  if (allowed) hdrs["Access-Control-Allow-Origin"] = origin;
  return hdrs;
}

function withCeosvgCors(resp, corsHdrs) {
  const out = new Response(resp.body, resp);
  for (const [k, v] of Object.entries(corsHdrs)) out.headers.set(k, v);
  return out;
}


async function autoAcceptStaleAiAttempts(env) {
  if (!env || !env.DB) return 0;
  try {
    const stale = (await env.DB.prepare(
      `SELECT attempt_id, exam_id, mcq_score
       FROM edesc_attempts
       WHERE status = 'AI_EVALUATED'
         AND datetime(COALESCE(NULLIF(submitted_at, ''), started_at)) <= datetime('now', '-15 minutes')
       LIMIT 30`
    ).all().catch(() => ({ results: [] }))).results || [];
    if (!stale.length) return 0;
    const nowIso = new Date().toISOString();
    let count = 0;
    for (const att of stale) {
      try {
        const capped = await recomputeAttemptAiScore(env.DB, att.attempt_id, att.exam_id);
        const descScore = capped.total;
        const mcqScore = Number(att.mcq_score || 0);
        const totalScore = Math.round(mcqScore + descScore);
        await env.DB.batch([
          env.DB.prepare(
            `UPDATE edesc_attempts
             SET status = 'PUBLISHED',
                 student_review_status = 'AUTO_ACCEPTED_AI',
                 descriptive_ai_score = ?,
                 descriptive_final_score = ?,
                 total_score = ?,
                 escalation_reason = 'தானியங்கி AI ஒப்புதல் (மாணவர் நேர வரம்பிற்குள் மறுஆய்வு கோராததால்)',
                 published_at = COALESCE(NULLIF(published_at, ''), ?)
             WHERE attempt_id = ? AND status = 'AI_EVALUATED'`
          ).bind(descScore, descScore, totalScore, nowIso, att.attempt_id),
          env.DB.prepare(
            `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, old_val_json, new_val_json, created_at)
             VALUES ('SYSTEM', 'AUTO_AI_ACCEPT', 'AUTO_ACCEPT_STALE_AI', 'ATTEMPT', ?, '{"status":"AI_EVALUATED"}', ?, ?)`
          ).bind(att.attempt_id, JSON.stringify({ status: "PUBLISHED", total_score: totalScore }), nowIso)
        ]);
        count++;
      } catch {}
    }
    return count;
  } catch {
    return 0;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname;
    const corsHdrs = buildDynamicCeosvgCors(request);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHdrs });
    }

    if (p.startsWith("/api/")) {
      const apiResp = await (async () => {
        try {
          if (p === "/api/sso/exam-handoff") return await handleExamSsoHandoff(request, env);
          if (p === "/api/sso/exam-exchange") return await handleExamSsoExchange(request, env);
          if (p.startsWith("/api/edesc/")) return await handleEdescApi(request, env, p, ctx);
          return jsonResponse({ ok: false, error: "Exam API endpoint not found: " + p }, 404);
        } catch (err) {
          return jsonResponse({ ok: false, error: "Exam Worker error (" + p + "): " + (err && err.message ? err.message : String(err)) }, 500);
        }
      })();
      return withCeosvgCors(apiResp, corsHdrs);
    }

    // Serve root & /e-descriptive/ seamlessly from public/index.html
    if (p === "/e-descriptive" || p === "/e-descriptive/" || p === "/e-descriptive/index.html") {
      const rewritten = new URL("/index.html" + url.search, url.origin);
      if (env.ASSETS) return env.ASSETS.fetch(new Request(rewritten.toString(), request));
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not Found", { status: 404 });
  }
};
