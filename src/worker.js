// ============================================================================
// Cloudflare Worker + Static Assets — cg.ceosvg.in (v4.95)
// 5-Role RBAC System: Student (10-digit EMIS), School (11-digit UDISE),
// Public (10-digit Mobile), CEO (Read-Only Executive), Admin (Full Control)
// Backed by Cloudflare D1 (DB) + Static Assets (ASSETS)
// ============================================================================

const enc = new TextEncoder();
const dec = new TextDecoder();
const EMIS_RE = /^\d{10}$/;
const MOBILE_RE = /^[6-9]\d{9}$/;
const UDISE_RE = /^\d{11}$/;
const PIN_RE = /^\d{4}$/;
const PASS_RE = /^.{4,64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normalizeMgmtGroup(m) {
  const s = String(m || "").trim().toUpperCase();
  if (s === "1G" || s === "4CG" || s.includes("GOVT") || s.includes("GOVERNMENT")) return "govt";
  if (s === "2A" || s.includes("AIDED")) return "aided";
  if (s === "3P" || s === "5IC" || s === "6CB" || s.includes("PRIV") || s.includes("MATRIC") || s.includes("CBSE") || s.includes("ICSE")) return "private";
  return "other";
}

let _schemaReady = false;

function jsonResponse(data, status = 200, cacheCtrl = "no-store") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheCtrl
    }
  });
}

async function ensureExtendedSchema(db) {
  if (_schemaReady || !db) return;
  try {
    await db.prepare(`CREATE TABLE IF NOT EXISTS schools (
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
    )`).run();

    await db.prepare(`CREATE TABLE IF NOT EXISTS mcq_scores (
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
    )`).run();

    await db.prepare(`CREATE TABLE IF NOT EXISTS portal_users (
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
    )`).run();

    await db.prepare(`CREATE TABLE IF NOT EXISTS public_bookmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      page_url TEXT NOT NULL,
      course_title TEXT NOT NULL,
      category TEXT DEFAULT '',
      saved_at TEXT DEFAULT (datetime('now')),
      UNIQUE(user_id, page_url),
      FOREIGN KEY (user_id) REFERENCES portal_users(id) ON DELETE CASCADE
    )`).run();

    await db.prepare(`CREATE TABLE IF NOT EXISTS portal_notifications (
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
    )`).run();

    await db.prepare(`CREATE TABLE IF NOT EXISTS section_subject_teachers (
      school_udise TEXT NOT NULL,
      std TEXT NOT NULL DEFAULT '10',
      section TEXT NOT NULL,
      subject_code TEXT NOT NULL,
      teacher_name TEXT NOT NULL DEFAULT '',
      teacher_mobile TEXT NOT NULL DEFAULT '',
      staff_id TEXT NOT NULL DEFAULT '',
      updated_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (school_udise, std, section, subject_code)
    )`).run();

    await db.prepare(`CREATE TABLE IF NOT EXISTS mail_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_email TEXT NOT NULL,
      school_udise TEXT DEFAULT '',
      school_name TEXT DEFAULT '',
      subject TEXT NOT NULL,
      transport TEXT DEFAULT 'apps_script',
      status TEXT DEFAULT 'sent',
      error_msg TEXT DEFAULT '',
      sent_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`).run();

    await db.prepare(`CREATE TABLE IF NOT EXISTS email_otps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL,
      identifier TEXT NOT NULL,
      email TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      otp_salt TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER DEFAULT 0,
      used INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    )`).run();

    for (const col of [
      "school_udise TEXT DEFAULT ''",
      "school_name TEXT DEFAULT ''",
      "block_name TEXT DEFAULT ''",
      "emis_id TEXT DEFAULT ''",
      "district TEXT DEFAULT 'Sivagangai'",
      "email TEXT DEFAULT ''",
      "assigned_teacher_name TEXT DEFAULT ''",
      "assigned_teacher_mobile TEXT DEFAULT ''",
      "assigned_teacher_subject TEXT DEFAULT ''"
    ]) {
      try { await db.prepare(`ALTER TABLE students ADD COLUMN ${col}`).run(); } catch {}
    }
    for (const col of [
      "district TEXT DEFAULT 'Sivagangai'",
      "school_name TEXT DEFAULT ''",
      "subject TEXT DEFAULT ''",
      "email TEXT DEFAULT ''"
    ]) {
      try { await db.prepare(`ALTER TABLE portal_users ADD COLUMN ${col}`).run(); } catch {}
    }
    for (const col of [
      "uno TEXT DEFAULT ''",
      "dge_no TEXT DEFAULT ''",
      "school_email TEXT DEFAULT ''",
      "hm_name TEXT DEFAULT ''",
      "hm_whatsapp TEXT DEFAULT ''",
      "profile_updated_at TEXT DEFAULT ''",
      "login_enabled INTEGER DEFAULT 1"
    ]) {
      try { await db.prepare(`ALTER TABLE schools ADD COLUMN ${col}`).run(); } catch {}
    }
    _schemaReady = true;
  } catch (e) {
    // Non-fatal if already initialized
  }
}

function isStateBoardSchool(sc) {
  const mgmt = String((sc && sc.management) || "").trim().toUpperCase();
  if (mgmt === "6CB" || mgmt === "5IC" || mgmt === "4CG" || mgmt.includes("CBSE") || mgmt.includes("ICSE")) return false;
  const nm = String((sc && sc.school_name_en) || "").toUpperCase();
  if (nm.includes("CBSE") || nm.includes("ICSE") || nm.includes("KENDRIYA VIDYALAYA") || nm.includes("JAWAHAR NAVODAYA")) return false;
  return true;
}


const PORTAL_AUTH_SALT = "CEOSVG_SEC_SALT_2026_V4::";

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(String(text)));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

function normalizePortalSchoolRow(raw, fallbackUno = "") {
  if (!raw || typeof raw !== "object") return null;
  const udiseRaw = raw.udiseNo ?? raw.udise ?? raw.UDISE_NO ?? raw.udiseCode ?? raw.udise_code ?? raw.udise_no ?? "";
  const udise = String(udiseRaw).replace(/\D/g, "").slice(0, 11);
  if (!UDISE_RE.test(udise)) return null;

  const uno = String(raw.uNo ?? raw.uno ?? raw.UNIQUE_NO ?? raw.uniqueNo ?? raw.unique_no ?? fallbackUno ?? "").trim().slice(0, 20);
  const dgeNo = String(raw.dgeNo ?? raw.dge_no ?? raw.DGE_NO ?? "").trim().slice(0, 30);
  const blockName = String(raw.block ?? raw.blockName ?? raw.block_name ?? raw.BLOCK ?? "").trim().slice(0, 80);
  const assembly = String(raw.assembly ?? raw.ASSEMBLY ?? "").trim().slice(0, 80);
  const nameEn = String(raw.nameEn ?? raw.schoolNameEn ?? raw.school_name_en ?? raw.schoolName ?? raw.School_Name ?? raw.name ?? "").trim().slice(0, 180);
  const nameTa = String(raw.nameTa ?? raw.schoolNameTa ?? raw.school_name_ta ?? "").trim().slice(0, 180);
  const management = String(raw.management ?? raw.mgmt ?? raw.MANAGEMENT ?? raw.mgmtCode ?? "").trim().slice(0, 30);
  const level = String(raw.level ?? raw.schoolLevel ?? raw.LEVEL ?? raw.category ?? "").trim().toUpperCase().slice(0, 20);
  const hmName = String(raw.hmName ?? raw.hm_name ?? raw.HM_Name ?? raw.headmaster ?? raw.principal ?? "").trim().slice(0, 100);

  const rawMob = String(raw.hmWhatsapp ?? raw.hm_whatsapp ?? raw.hmMobile ?? raw.HM_Mobile ?? raw.whatsapp ?? raw.mobile ?? raw.phone ?? "").replace(/\D/g, "");
  const mob10 = rawMob.length >= 10 ? rawMob.slice(-10) : rawMob;
  const hmWhatsapp = MOBILE_RE.test(mob10) ? mob10 : "";

  const rawEmail = String(raw.schoolEmail ?? raw.school_email ?? raw.School_Gmail_Old ?? raw.email ?? raw.gmail ?? "").trim().toLowerCase().slice(0, 120);
  const schoolEmail = EMAIL_RE.test(rawEmail) ? rawEmail : "";

  return {
    udise,
    uno,
    dge_no: dgeNo,
    block_name: blockName,
    assembly,
    school_name_en: nameEn,
    school_name_ta: nameTa,
    management,
    level,
    hm_name: hmName,
    hm_whatsapp: hmWhatsapp,
    school_email: schoolEmail
  };
}

async function readAllSchoolsFromPortalDb(portalDb) {
  const byUdise = new Map();
  let latestUpdatedAt = 0;

  function ingestCollection(parsed) {
    if (!parsed) return;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const rec = normalizePortalSchoolRow(item);
        if (rec) byUdise.set(rec.udise, rec);
      }
      return;
    }
    if (typeof parsed === "object") {
      if (Array.isArray(parsed.schools)) { ingestCollection(parsed.schools); return; }
      if (Array.isArray(parsed.data)) { ingestCollection(parsed.data); return; }
      if (Array.isArray(parsed.rows)) { ingestCollection(parsed.rows); return; }
      for (const [k, val] of Object.entries(parsed)) {
        if (val && typeof val === "object") {
          const rec = normalizePortalSchoolRow(val, k);
          if (rec) byUdise.set(rec.udise, rec);
        }
      }
    }
  }

  // 1) Read master store key: ceosvg_live/stores/CEOSVG_MASTER_SCHOOLS
  try {
    const storeRow = await portalDb.prepare(
      "SELECT v, updated_at FROM portal_kv_store WHERE k = 'ceosvg_live/stores/CEOSVG_MASTER_SCHOOLS'"
    ).first();
    if (storeRow && storeRow.v) {
      latestUpdatedAt = Math.max(latestUpdatedAt, Number(storeRow.updated_at || 0));
      ingestCollection(JSON.parse(storeRow.v));
    }
  } catch {}

  // 2) Also read individual school keys: ceosvg_live/master_schools_by_uno/{uNo} (merges latest per-school edits)
  try {
    const indRes = await portalDb.prepare(
      "SELECT k, v, updated_at FROM portal_kv_store WHERE k LIKE 'ceosvg_live/master_schools_by_uno/%'"
    ).all();
    for (const row of (indRes.results || [])) {
      latestUpdatedAt = Math.max(latestUpdatedAt, Number(row.updated_at || 0));
      const keyUno = String(row.k || "").split("/").pop() || "";
      try {
        const rec = normalizePortalSchoolRow(JSON.parse(row.v), keyUno);
        if (rec) {
          const prev = byUdise.get(rec.udise) || {};
          byUdise.set(rec.udise, {
            udise: rec.udise,
            uno: rec.uno || prev.uno || "",
            dge_no: rec.dge_no || prev.dge_no || "",
            block_name: rec.block_name || prev.block_name || "",
            assembly: rec.assembly || prev.assembly || "",
            school_name_en: rec.school_name_en || prev.school_name_en || "",
            school_name_ta: rec.school_name_ta || prev.school_name_ta || "",
            management: rec.management || prev.management || "",
            level: rec.level || prev.level || "",
            hm_name: rec.hm_name || prev.hm_name || "",
            hm_whatsapp: rec.hm_whatsapp || prev.hm_whatsapp || "",
            school_email: rec.school_email || prev.school_email || ""
          });
        }
      } catch {}
    }
  } catch {}

  return { schools: Array.from(byUdise.values()), latestUpdatedAt };
}

async function verifySchoolViaDirectPortalDb(portalDb, localDb, rawLoginId, password) {
  if (!portalDb) return null;
  try {
    const cleanId = String(rawLoginId || "").trim();
    const digitsOnly = cleanId.replace(/\D/g, "");
    let uNo = "";

    if (UDISE_RE.test(digitsOnly)) {
      const localSc = await localDb.prepare("SELECT uno FROM schools WHERE udise = ?").bind(digitsOnly).first();
      if (localSc && localSc.uno) {
        uNo = String(localSc.uno).trim();
      } else {
        const allP = await readAllSchoolsFromPortalDb(portalDb);
        const found = allP.schools.find((s) => s.udise === digitsOnly);
        if (found && found.uno) uNo = found.uno;
      }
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
    }
    if (!matched) return null;

    let schoolObj = { uNo };
    if (schoolRow && schoolRow.v) {
      try { schoolObj = Object.assign({ uNo }, JSON.parse(schoolRow.v)); } catch {}
    }
    return { ok: true, verified: true, uNo, school: schoolObj, token: "" };
  } catch {
    return null;
  }
}

function compareByUno(a, b) {
  const ua = String((a && a.uno) || "").trim();
  const ub = String((b && b.uno) || "").trim();
  const na = ua ? Number(ua) : NaN;
  const nb = ub ? Number(ub) : NaN;
  const aNum = ua !== "" && Number.isFinite(na);
  const bNum = ub !== "" && Number.isFinite(nb);
  if (aNum && bNum) return na !== nb ? na - nb : String(a.school_name_en || "").localeCompare(String(b.school_name_en || ""));
  if (aNum) return -1;
  if (bNum) return 1;
  if (ua && ub && ua !== ub) return ua.localeCompare(ub);
  if (ua) return -1;
  if (ub) return 1;
  return String((a && a.school_name_en) || "").localeCompare(String((b && b.school_name_en) || ""));
}

function isStateBoardHss(sc) {
  return isStateBoardSchool(sc) && String((sc && sc.level) || "").trim().toUpperCase() === "HSS";
}

function generateSaltHex(len = 16) {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function generateRandomDigits(len = 4) {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < len; i++) {
    const d = i === 0 ? (1 + (bytes[i] % 9)) : (bytes[i] % 10);
    out += String(d);
  }
  return out;
}

async function hashPin(pin, saltHex) {
  const keyMaterial = await crypto.subtle.importKey(
    "raw", enc.encode(String(pin)), { name: "PBKDF2" }, false, ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(String(saltHex)), iterations: 100000, hash: "SHA-256" },
    keyMaterial, 256
  );
  return Array.from(new Uint8Array(derived), (b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function toBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hmacSign(dataStr, secret) {
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(dataStr));
  return toBase64Url(new Uint8Array(sig));
}

async function createSessionToken(payload, secret, ttlSeconds = 60 * 60 * 24 * 30) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = toBase64Url(enc.encode(JSON.stringify({ ...payload, exp })));
  const sig = await hmacSign(body, secret);
  return `${body}.${sig}`;
}

async function verifySessionToken(token, secret) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expectedSig = await hmacSign(body, secret);
  if (!safeEqual(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(dec.decode(fromBase64Url(body)));
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function getBearerToken(request) {
  const auth = request.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim();
  const url = new URL(request.url);
  return url.searchParams.get("token") || "";
}

function getAuthSecret(env) {
  return env.AUTH_SECRET || "ceosvg-fallback-change-in-cloudflare-env";
}

function detectDeviceType(request) {
  const ua = (request.headers.get("User-Agent") || "").toLowerCase();
  return /mobile|android|iphone|ipad|ipod/.test(ua) ? "mobile" : "desktop";
}

function csvEscape(val) {
  const s = val == null ? "" : String(val);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsvResponse(rows, filename) {
  const headers = rows.length ? Object.keys(rows[0]) : ["empty"];
  const lines = [headers.join(",")];
  for (const r of rows) lines.push(headers.map((h) => csvEscape(r[h])).join(","));
  return new Response("\uFEFF" + lines.join("\r\n"), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store"
    }
  });
}

function checkAdminKey(request, env) {
  const expectedKey = env.ADMIN_KEY || "";
  if (!expectedKey) return { ok: false, status: 503, error: "ADMIN_KEY secret is not configured." };
  const url = new URL(request.url);
  const providedKey = request.headers.get("x-admin-key") || url.searchParams.get("key") || "";
  if (!safeEqual(providedKey, expectedKey)) {
    return { ok: false, status: 403, error: "தவறான நிர்வாகி கடவுச்சொல் (Invalid Admin Key)." };
  }
  return { ok: true };
}

// ============================================================================
// PUBLIC SCHOOLS LIST
// ============================================================================
async function handleSchoolsPublic(request, env) {
  if (request.method !== "GET") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  if (!env.DB) return jsonResponse({ ok: true, schools: [] });
  await ensureExtendedSchema(env.DB);
  const res = await env.DB.prepare(
    "SELECT udise, block_name, assembly, school_name_en, school_name_ta, management, level FROM schools ORDER BY block_name ASC, school_name_en ASC"
  ).all();
  return jsonResponse({ ok: true, schools: res.results || [] }, 200, "public, max-age=300");
}

// ============================================================================
// 1. STUDENT AUTH (10-DIGIT EMIS ID + 4-DIGIT PIN)
// ============================================================================
async function handleAuth(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);

  if (request.method === "GET") {
    const session = await verifySessionToken(getBearerToken(request), secret);
    if (!session || !session.student_id) return jsonResponse({ ok: false, error: "Invalid or expired session." }, 401);
    const student = await env.DB.prepare(
      "SELECT id, mobile, emis_id, name, class_group, school_udise, school_name, block_name, login_count, last_login_at FROM students WHERE id = ?"
    ).bind(session.student_id).first();
    if (!student) return jsonResponse({ ok: false, error: "Account not found." }, 404);
    student.emis_id = student.emis_id || student.mobile;
    const bm = await env.DB.prepare(
      "SELECT page_url, course_title, category, saved_at FROM bookmarks WHERE student_id = ? ORDER BY saved_at DESC"
    ).bind(student.id).all();
    return jsonResponse({ ok: true, role: "student", student, bookmarks: bm.results || [] });
  }

  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON payload." }, 400); }
    const action = String(body.action || "").trim().toLowerCase();
    const emisId = String(body.emis_id || body.mobile || "").replace(/\D/g, "");
    const pin = String(body.pin || "").trim();
    const device = detectDeviceType(request);

    if (!EMIS_RE.test(emisId)) {
      return jsonResponse({ ok: false, error: "சரியான 10-இலக்க EMIS ID எண்ணை உள்ளிடவும் (Valid 10-digit EMIS ID required)." }, 400);
    }
    const isEmisYobPwd = STU_EMIS_YOB_RE.test(pin);
    if (action === "register" && !PIN_RE.test(pin)) {
      return jsonResponse({ ok: false, error: "4-இலக்க எண் PIN உள்ளிடவும் (4-digit numeric PIN required)." }, 400);
    }
    if (action !== "register" && !PIN_RE.test(pin) && !isEmisYobPwd) {
      return jsonResponse({ ok: false, error: "கடவுச்சொல் தவறு! EMIS கடைசி 4 இலக்கம்@பிறந்த வருடம் (எ.கா: " + emisId.slice(-4) + "@2011) அல்லது 4-இலக்க PIN உள்ளிடவும்." }, 400);
    }

    if (action === "register") {
      const name = String(body.name || "").trim().slice(0, 80);
      const email = String(body.email || "").trim().toLowerCase().slice(0, 120);
      const classGroup = String(body.class_group || "").trim().slice(0, 60);
      const district = String(body.district || "Sivagangai").trim().slice(0, 80) || "Sivagangai";
      const schoolUdise = String(body.school_udise || "").trim().slice(0, 30);
      const schoolName = String(body.school_name || "").trim().slice(0, 180);
      const blockName = String(body.block_name || (district !== "Sivagangai" ? district : "")).trim().slice(0, 80);
      if (name.length < 2) return jsonResponse({ ok: false, error: "Please enter student name." }, 400);
      if (!EMAIL_RE.test(email)) return jsonResponse({ ok: false, error: "Please enter a valid email address (for PIN recovery)." }, 400);

      const existing = await env.DB.prepare("SELECT id FROM students WHERE mobile = ? OR emis_id = ?").bind(emisId, emisId).first();
      if (existing) {
        return jsonResponse({ ok: false, error: "This 10-digit EMIS ID is already registered. Please use Login." }, 409);
      }

      const salt = generateSaltHex(16);
      const pinHash = await hashPin(pin, salt);
      const res = await env.DB.prepare(
        "INSERT INTO students (mobile, emis_id, name, email, class_group, school_udise, school_name, block_name, district, pin_hash, pin_salt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(emisId, emisId, name, email, classGroup, schoolUdise, schoolName, blockName, district, pinHash, salt).run();
      const studentId = res.meta.last_row_id;

      await env.DB.prepare(
        "INSERT INTO login_logs (student_id, device_type, action) VALUES (?, ?, 'register')"
      ).bind(studentId, device).run();

      const token = await createSessionToken({ role: "student", student_id: studentId, emis_id: emisId, mobile: emisId }, secret);
      return jsonResponse({
        ok: true,
        role: "student",
        token,
        student: { id: studentId, emis_id: emisId, mobile: emisId, name, class_group: classGroup, school_udise: schoolUdise, school_name: schoolName, block_name: blockName, login_count: 1 },
        bookmarks: []
      }, 201);
    }

    if (action === "login") {
      let student = await env.DB.prepare(
        "SELECT id, mobile, emis_id, name, class_group, school_udise, school_name, block_name, pin_hash, pin_salt, login_count FROM students WHERE mobile = ? OR emis_id = ?"
      ).bind(emisId, emisId).first();

      let verifiedByPortalDob = false;
      if (isEmisYobPwd) {
        const expectedPrefix = emisId.slice(-4);
        const enteredPrefix = pin.slice(0, 4);
        const enteredYear = pin.slice(5, 9);
        if (enteredPrefix !== expectedPrefix) {
          return jsonResponse({ ok: false, error: "கடவுச்சொல்லின் முதல் 4 இலக்கம் உங்கள் EMIS எண்ணின் கடைசி 4 இலக்கமாக (" + expectedPrefix + "@" + enteredYear + ") இருக்க வேண்டும்." }, 401);
        }
        const pInfo = env.PORTAL_DB
          ? await fetchStudentPortalProfileAndMarks(env.PORTAL_DB, env.DB, emisId, (student && student.school_udise) || "").catch(() => null)
          : null;
        if (!pInfo || !pInfo.birth_year) {
          return jsonResponse({ ok: false, error: "portal.ceosvg.in தரவில் இந்த EMIS எண்ணிற்கான பிறந்த தேதி (DOB) கிடைக்கவில்லை. உங்கள் 4-இலக்க PIN கொண்டு உள்நுழையவும்." }, 401);
        }
        if (String(pInfo.birth_year) !== enteredYear) {
          return jsonResponse({ ok: false, error: "பிறந்த வருடம் (Year of Birth) தவறானது. portal.ceosvg.in-இல் உள்ள உங்கள் பிறந்த வருடத்தைச் சரியாக உள்ளிடவும்." }, 401);
        }
        verifiedByPortalDob = true;
        if (!student) {
          const salt = generateSaltHex(16);
          const pinHash = await hashPin(pin, salt);
          const ins = await env.DB.prepare(
            "INSERT INTO students (mobile, emis_id, name, class_group, school_udise, school_name, block_name, district, pin_hash, pin_salt, login_count, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'Sivagangai', ?, ?, 0, datetime('now'), datetime('now'))"
          ).bind(emisId, emisId, pInfo.name || "Student", pInfo.class_group || "", pInfo.school_udise || "", pInfo.school_name || "", pInfo.block_name || "", pinHash, salt).run();
          student = {
            id: ins.meta.last_row_id,
            mobile: emisId,
            emis_id: emisId,
            name: pInfo.name || "Student",
            class_group: pInfo.class_group || "",
            school_udise: pInfo.school_udise || "",
            school_name: pInfo.school_name || "",
            block_name: pInfo.block_name || "",
            login_count: 0
          };
        }
      }

      if (!verifiedByPortalDob) {
        if (!student) {
          return jsonResponse({ ok: false, error: "இந்த 10-இலக்க EMIS ID பதிவு செய்யப்படவில்லை. EMIS கடைசி 4 இலக்கம்@பிறந்த வருடம் (எ.கா: " + emisId.slice(-4) + "@2011) கொண்டு நேரடியாக உள்நுழையலாம்." }, 404);
        }
        const checkHash = await hashPin(pin, student.pin_salt);
        if (!safeEqual(checkHash, student.pin_hash)) {
          return jsonResponse({ ok: false, error: "தவறான கடவுச்சொல் / PIN. EMIS கடைசி 4 இலக்கம்@பிறந்த வருடம் (எ.கா: " + emisId.slice(-4) + "@2011) அல்லது 4-இலக்க PIN உள்ளிடவும்." }, 401);
        }
      }

      await env.DB.prepare(
        "UPDATE students SET last_login_at = datetime('now'), login_count = login_count + 1, emis_id = COALESCE(NULLIF(emis_id,''), mobile) WHERE id = ?"
      ).bind(student.id).run();
      await env.DB.prepare(
        "INSERT INTO login_logs (student_id, device_type, action) VALUES (?, ?, 'login')"
      ).bind(student.id, device).run();

      const bm = await env.DB.prepare(
        "SELECT page_url, course_title, category, saved_at FROM bookmarks WHERE student_id = ? ORDER BY saved_at DESC"
      ).bind(student.id).all();
      const eid = student.emis_id || student.mobile;
      const token = await createSessionToken({ role: "student", student_id: student.id, emis_id: eid, mobile: eid }, secret);
      return jsonResponse({
        ok: true,
        role: "student",
        token,
        student: {
          id: student.id,
          emis_id: eid,
          mobile: eid,
          name: student.name,
          class_group: student.class_group,
          school_udise: student.school_udise || "",
          school_name: student.school_name || "",
          block_name: student.block_name || "",
          login_count: (student.login_count || 0) + 1
        },
        bookmarks: bm.results || []
      });
    }

    return jsonResponse({ ok: false, error: "Unsupported action." }, 400);
  }

  return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
}

// ============================================================================
// 2. PUBLIC LOGIN (10-DIGIT MOBILE + 4-DIGIT PIN)
// ============================================================================
async function handlePublicAuth(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);

  if (request.method === "GET") {
    const session = await verifySessionToken(getBearerToken(request), secret);
    if (!session || session.role !== "public" || !session.user_id) {
      return jsonResponse({ ok: false, error: "Invalid or expired public session." }, 401);
    }
    const user = await env.DB.prepare(
      "SELECT id, username, display_name, block_name, login_count, last_login_at FROM portal_users WHERE id = ? AND role = 'public' AND active = 1"
    ).bind(session.user_id).first();
    if (!user) return jsonResponse({ ok: false, error: "Public account not found." }, 404);
    const bm = await env.DB.prepare(
      "SELECT page_url, course_title, category, saved_at FROM public_bookmarks WHERE user_id = ? ORDER BY saved_at DESC"
    ).bind(user.id).all();
    return jsonResponse({
      ok: true,
      role: "public",
      user: { id: user.id, mobile: user.username, name: user.display_name, location: user.block_name, login_count: user.login_count },
      bookmarks: bm.results || []
    });
  }

  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON." }, 400); }
    const action = String(body.action || "").trim().toLowerCase();
    const mobile = String(body.mobile || "").replace(/\D/g, "");
    const pin = String(body.pin || "").trim();

    if (!MOBILE_RE.test(mobile)) {
      return jsonResponse({ ok: false, error: "சரியான 10-இலக்க அலைபேசி எண்ணை உள்ளிடவும் (Valid 10-digit mobile required)." }, 400);
    }
    if (!PIN_RE.test(pin)) {
      return jsonResponse({ ok: false, error: "4-இலக்க எண் PIN உள்ளிடவும் (4-digit PIN required)." }, 400);
    }

    if (action === "register") {
      const name = String(body.name || "").trim().slice(0, 80);
      const email = String(body.email || "").trim().toLowerCase().slice(0, 120);
      const location = String(body.location || body.block_name || "").trim().slice(0, 80);
      if (name.length < 2) return jsonResponse({ ok: false, error: "Please enter your name." }, 400);
      if (!EMAIL_RE.test(email)) return jsonResponse({ ok: false, error: "Please enter a valid email address (for PIN recovery)." }, 400);

      const existing = await env.DB.prepare("SELECT id FROM portal_users WHERE role = 'public' AND username = ?").bind(mobile).first();
      if (existing) {
        return jsonResponse({ ok: false, error: "This mobile number is already registered. Please use Login." }, 409);
      }

      const salt = generateSaltHex(16);
      const pinHash = await hashPin(pin, salt);
      const res = await env.DB.prepare(
        "INSERT INTO portal_users (role, username, display_name, email, block_name, pin_hash, pin_salt, must_change_password, active, login_count) VALUES ('public', ?, ?, ?, ?, ?, ?, 0, 1, 1)"
      ).bind(mobile, name, email, location, pinHash, salt).run();
      const userId = res.meta.last_row_id;

      const token = await createSessionToken({ role: "public", user_id: userId, username: mobile, display_name: name }, secret);
      return jsonResponse({
        ok: true,
        role: "public",
        token,
        user: { id: userId, mobile, name, location, login_count: 1 },
        bookmarks: []
      }, 201);
    }

    if (action === "login") {
      const user = await env.DB.prepare(
        "SELECT id, username, display_name, block_name, pin_hash, pin_salt, active, login_count FROM portal_users WHERE role = 'public' AND username = ?"
      ).bind(mobile).first();
      if (!user || !user.active) {
        return jsonResponse({ ok: false, error: "இந்த எண் பொதுமக்கள் கணக்கில் பதிவு செய்யப்படவில்லை. முதலில் பதிவு (Register) செய்யவும்." }, 404);
      }
      const checkHash = await hashPin(pin, user.pin_salt);
      if (!safeEqual(checkHash, user.pin_hash)) {
        return jsonResponse({ ok: false, error: "தவறான 4-இலக்க PIN. மீண்டும் முயற்சிக்கவும்." }, 401);
      }
      await env.DB.prepare("UPDATE portal_users SET last_login_at = datetime('now'), login_count = login_count + 1 WHERE id = ?").bind(user.id).run();
      const bm = await env.DB.prepare(
        "SELECT page_url, course_title, category, saved_at FROM public_bookmarks WHERE user_id = ? ORDER BY saved_at DESC"
      ).bind(user.id).all();
      const token = await createSessionToken({ role: "public", user_id: user.id, username: user.username, display_name: user.display_name }, secret);
      return jsonResponse({
        ok: true,
        role: "public",
        token,
        user: { id: user.id, mobile: user.username, name: user.display_name, location: user.block_name, login_count: (user.login_count || 0) + 1 },
        bookmarks: bm.results || []
      });
    }

    return jsonResponse({ ok: false, error: "Unsupported action." }, 400);
  }

  return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
}

// ============================================================================
// ============================================================================
// v5.06: UNIFIED PORTAL.CEOSVG.IN CLASS/SUBJECT TEACHER AUTH (EMIS + WA4@YOB)
//        & CROSS-SUBDOMAIN SSO HANDOFF (cg.ceosvg.in <-> exam.ceosvg.in)
// ============================================================================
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


// ============================================================================
// E-DESCRIPTIVE ELIGIBILITY (STATE BOARD HS/HSS + CLASS 10 ONLY) & ADMIN CLEANUP (v5.28)
// ============================================================================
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

async function checkSchoolStateBoardEligibility(db, udise) {
  const u = String(udise || "").trim();
  if (!u || !db) {
    return {
      eligible: false,
      school: null,
      reason_code: "NO_STATE_BOARD_SCHOOL",
      message_ta: "ℹ️ E-Descriptive (மின்-விரிவுரைத் தேர்வு) தற்போது சிவகங்கை மாவட்டத்தில் தமிழ்நாடு மாநிலப் பாடத்திட்டத்தின் கீழ் பட்டியலிடப்பட்டுள்ள உயர்நிலை / மேல்நிலைப்பள்ளிகளுக்கு (State Board HS/HSS) மட்டுமே அனுமதிக்கப்பட்டுள்ளது."
    };
  }
  const sc = await db.prepare(
    "SELECT udise, school_name_en, school_name_ta, block_name, management, level FROM schools WHERE TRIM(udise) = ? OR TRIM(uno) = ? LIMIT 1"
  ).bind(u, u).first().catch(() => null);
  if (!sc || !isStateBoardSchoolRow(sc)) {
    return {
      eligible: false,
      school: sc || null,
      reason_code: "NOT_STATE_BOARD_SCHOOL",
      message_ta: "ℹ️ E-Descriptive (மின்-விரிவுரைத் தேர்வு) தற்போது சிவகங்கை மாவட்டத்தில் தமிழ்நாடு மாநிலப் பாடத்திட்டத்தின் கீழ் பட்டியலிடப்பட்டுள்ள அரசு, அரசு உதவிபெறும் மற்றும் மெட்ரிக் உயர்நிலை / மேல்நிலைப்பள்ளிகளின் (State Board HS/HSS) 10-ஆம் வகுப்பு மாணவர்கள் மற்றும் ஆசிரியர்களுக்கு மட்டுமே அனுமதிக்கப்பட்டுள்ளது."
    };
  }
  return { eligible: true, school: sc, reason_code: "OK", message_ta: "" };
}

async function checkStudentEdescEligibility(db, stuRow, fallbackClass = "") {
  const udise = String((stuRow && stuRow.school_udise) || "").trim();
  const scCheck = await checkSchoolStateBoardEligibility(db, udise);
  if (!scCheck.eligible) {
    return {
      eligible: false,
      school_is_state_board: false,
      is_class_10: false,
      class_label: String((stuRow && stuRow.class_group) || fallbackClass || "").trim(),
      reason_code: scCheck.reason_code,
      message_ta: scCheck.message_ta
    };
  }
  const clsRaw = String((stuRow && stuRow.class_group) || fallbackClass || "").trim();
  if (!isClass10Value(clsRaw)) {
    const clsTxt = clsRaw ? ` (உங்கள் தற்போதைய வகுப்பு: ${clsRaw})` : "";
    return {
      eligible: false,
      school_is_state_board: true,
      is_class_10: false,
      class_label: clsRaw,
      reason_code: "NOT_CLASS_10",
      message_ta: `ℹ️ E-Descriptive (மின்-விரிவுரைத் தேர்வு) தற்போது தமிழ்நாடு மாநிலப் பாடத்திட்டப் பள்ளிகளின் 10-ஆம் வகுப்பு (SSLC) மாணவர்களுக்கு மட்டுமே திறக்கப்பட்டுள்ளது${clsTxt}. நீங்கள் இந்தத் தளத்தின் Student Profile, MCQ பயிற்சித் தேர்வுகள் மற்றும் உயர்கல்வி வழிகாட்டுதல் பகுதியை முழுமையாகப் பயன்படுத்தலாம்.`
    };
  }
  return {
    eligible: true,
    school_is_state_board: true,
    is_class_10: true,
    class_label: clsRaw,
    reason_code: "OK",
    message_ta: ""
  };
}

async function handleAdminEdescCleanup(request, env) {
  const auth = checkAdminKey(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound." }, 503);
  await ensureEdescSchema(env.DB);

  // IST Today & Tomorrow helper (UTC + 5:30)
  const istNow = new Date(Date.now() + 330 * 60 * 1000);
  const todayIst = istNow.toISOString().slice(0, 10);
  const tomorrowIst = new Date(istNow.getTime() + 24 * 3600 * 1000).toISOString().slice(0, 10);

  if (request.method === "GET") {
    const totAtt = await env.DB.prepare("SELECT COUNT(*) AS c FROM edesc_attempts").first().catch(() => ({ c: 0 }));
    const totFiles = await env.DB.prepare("SELECT COUNT(*) AS c FROM edesc_answer_files").first().catch(() => ({ c: 0 }));
    const byDateRes = await env.DB.prepare(
      `SELECT substr(datetime(COALESCE(submitted_at, started_at, datetime('now')), '+5 hours', '+30 minutes'), 1, 10) AS dt_ist,
              COUNT(*) AS cnt
       FROM edesc_attempts
       GROUP BY dt_ist
       ORDER BY dt_ist DESC
       LIMIT 30`
    ).all().catch(() => ({ results: [] }));

    let r2Count = 0;
    if (env.EDESC_R2) {
      try {
        let cursor = undefined;
        let guard = 0;
        do {
          const list = await env.EDESC_R2.list({ prefix: "edesc/", limit: 500, cursor });
          r2Count += (list.objects || []).length;
          cursor = list.truncated ? list.cursor : undefined;
          guard++;
        } while (cursor && guard < 20);
      } catch (e) {}
    }

    return jsonResponse({
      ok: true,
      today_ist: todayIst,
      tomorrow_ist: tomorrowIst,
      total_attempts: Number((totAtt && totAtt.c) || 0),
      total_files_d1: Number((totFiles && totFiles.c) || 0),
      r2_objects_count: r2Count,
      by_date_ist: (byDateRes && byDateRes.results) || []
    });
  }

  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  let body = {};
  try { body = await request.json(); } catch {}
  const mode = String(body.mode || "all").trim().toLowerCase();

  if (mode === "all") {
    const cAtt = Number(((await env.DB.prepare("SELECT COUNT(*) AS c FROM edesc_attempts").first().catch(() => ({ c: 0 }))) || {}).c || 0);
    const cFiles = Number(((await env.DB.prepare("SELECT COUNT(*) AS c FROM edesc_answer_files").first().catch(() => ({ c: 0 }))) || {}).c || 0);
    const cApp = Number(((await env.DB.prepare("SELECT COUNT(*) AS c FROM edesc_teacher_approvals").first().catch(() => ({ c: 0 }))) || {}).c || 0);
    const cAi = Number(((await env.DB.prepare("SELECT COUNT(*) AS c FROM edesc_ai_evaluations").first().catch(() => ({ c: 0 }))) || {}).c || 0);
    const cResp = Number(((await env.DB.prepare("SELECT COUNT(*) AS c FROM edesc_responses").first().catch(() => ({ c: 0 }))) || {}).c || 0);
    const cAud = Number(((await env.DB.prepare("SELECT COUNT(*) AS c FROM edesc_audit_logs").first().catch(() => ({ c: 0 }))) || {}).c || 0);

    await env.DB.batch([
      env.DB.prepare("DELETE FROM edesc_teacher_approvals"),
      env.DB.prepare("DELETE FROM edesc_ai_evaluations"),
      env.DB.prepare("DELETE FROM edesc_answer_files"),
      env.DB.prepare("DELETE FROM edesc_responses"),
      env.DB.prepare("DELETE FROM edesc_audit_logs"),
      env.DB.prepare("DELETE FROM edesc_attempts")
    ]);

    let deletedR2 = 0;
    if (env.EDESC_R2) {
      try {
        let cursor = undefined;
        let guard = 0;
        do {
          const list = await env.EDESC_R2.list({ prefix: "edesc/", limit: 500, cursor });
          const keys = (list.objects || []).map((o) => o.key).filter(Boolean);
          if (keys.length) {
            await env.EDESC_R2.delete(keys);
            deletedR2 += keys.length;
          }
          cursor = list.truncated ? list.cursor : undefined;
          guard++;
        } while (cursor && guard < 30);
      } catch (e) {}
    }

    return jsonResponse({
      ok: true,
      mode: "all",
      deleted_attempts: cAtt,
      deleted_files_d1: cFiles,
      deleted_r2_objects: deletedR2,
      deleted_approvals: cApp,
      deleted_ai_evals: cAi,
      deleted_responses: cResp,
      deleted_audit_logs: cAud,
      message: `அனைத்து E-Descriptive சோதனை முயற்சிகளும் சுத்தப்படுத்தப்பட்டன (${cAtt} முயற்சிகள், ${deletedR2} Private R2 விடைத்தாள்கள் நீக்கப்பட்டன).`
    });
  }

  if (mode === "date_range") {
    const fromDate = String(body.from_date || todayIst).trim().slice(0, 10);
    const toDate = String(body.to_date || fromDate).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      return jsonResponse({ ok: false, error: "சரியான தேதி வடிவம் (YYYY-MM-DD) அவசியம்." }, 400);
    }
    const attRows = (await env.DB.prepare(
      `SELECT attempt_id FROM edesc_attempts
       WHERE substr(datetime(COALESCE(submitted_at, started_at, datetime('now')), '+5 hours', '+30 minutes'), 1, 10) BETWEEN ? AND ?
          OR substr(COALESCE(submitted_at, started_at, ''), 1, 10) BETWEEN ? AND ?`
    ).bind(fromDate, toDate, fromDate, toDate).all().catch(() => ({ results: [] }))).results || [];

    const attIds = attRows.map((r) => r.attempt_id).filter(Boolean);
    if (!attIds.length) {
      return jsonResponse({
        ok: true,
        mode: "date_range",
        from_date: fromDate,
        to_date: toDate,
        deleted_attempts: 0,
        deleted_files_d1: 0,
        deleted_r2_objects: 0,
        message: `${fromDate} முதல் ${toDate} வரை நீக்குவதற்கு E-Descriptive சோதனை முயற்சிகள் ஏதுமில்லை.`
      });
    }

    let deletedR2 = 0;
    let deletedFilesD1 = 0;
    // Process in chunks of 40 to stay well within SQLite bind parameter limits
    for (let i = 0; i < attIds.length; i += 40) {
      const chunk = attIds.slice(i, i + 40);
      const ph = chunk.map(() => "?").join(",");
      const fileRows = (await env.DB.prepare(
        `SELECT r2_key FROM edesc_answer_files WHERE attempt_id IN (${ph})`
      ).bind(...chunk).all().catch(() => ({ results: [] }))).results || [];
      const r2Keys = fileRows.map((f) => f.r2_key).filter(Boolean);
      deletedFilesD1 += fileRows.length;
      if (env.EDESC_R2 && r2Keys.length) {
        try {
          await env.EDESC_R2.delete(r2Keys);
          deletedR2 += r2Keys.length;
        } catch (e) {}
      }
      await env.DB.batch([
        env.DB.prepare(`DELETE FROM edesc_teacher_approvals WHERE attempt_id IN (${ph})`).bind(...chunk),
        env.DB.prepare(`DELETE FROM edesc_ai_evaluations WHERE attempt_id IN (${ph})`).bind(...chunk),
        env.DB.prepare(`DELETE FROM edesc_answer_files WHERE attempt_id IN (${ph})`).bind(...chunk),
        env.DB.prepare(`DELETE FROM edesc_responses WHERE attempt_id IN (${ph})`).bind(...chunk),
        env.DB.prepare(`DELETE FROM edesc_audit_logs WHERE target_id IN (${ph})`).bind(...chunk),
        env.DB.prepare(`DELETE FROM edesc_attempts WHERE attempt_id IN (${ph})`).bind(...chunk)
      ]);
    }

    return jsonResponse({
      ok: true,
      mode: "date_range",
      from_date: fromDate,
      to_date: toDate,
      deleted_attempts: attIds.length,
      deleted_files_d1: deletedFilesD1,
      deleted_r2_objects: deletedR2,
      message: `${fromDate} – ${toDate} தேதிகளில் பதிவு செய்யப்பட்ட ${attIds.length} சோதனை முயற்சிகள் மற்றும் ${deletedR2} Private R2 விடைத்தாள்கள் நீக்கப்பட்டன.`
    });
  }

  return jsonResponse({ ok: false, error: "Unsupported cleanup mode." }, 400);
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
  let dispName = String(sess.display_name || sess.name || sess.school_name || roleUp);
  let emisVal = String(sess.emis || sess.emis_id || "");
  let udiseVal = String(sess.udise || sess.school_udise || "");
  let schNameVal = String(sess.school_name || "");
  let blkVal = String(sess.block_name || sess.block || "");
  let clsVal = String(sess.class_group || "");

  if (roleUp === "STUDENT" && env.DB) {
    try {
      const stuId = sess.student_id || sess.id || 0;
      const sRow = stuId
        ? await env.DB.prepare(
            `SELECT COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.name, s.class_group, s.school_udise,
                    COALESCE(sc.school_name_en, s.school_name, '') AS school_name,
                    COALESCE(sc.block_name, s.block_name, '') AS block_name
             FROM students s LEFT JOIN schools sc ON sc.udise = s.school_udise WHERE s.id = ? LIMIT 1`
          ).bind(stuId).first()
        : (emisVal ? await env.DB.prepare(
            `SELECT COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.name, s.class_group, s.school_udise,
                    COALESCE(sc.school_name_en, s.school_name, '') AS school_name,
                    COALESCE(sc.block_name, s.block_name, '') AS block_name
             FROM students s LEFT JOIN schools sc ON sc.udise = s.school_udise WHERE s.emis_id = ? OR s.mobile = ? LIMIT 1`
          ).bind(emisVal, emisVal).first() : null);
      if (sRow) {
        if (sRow.name) dispName = String(sRow.name);
        if (sRow.emis_id) emisVal = String(sRow.emis_id);
        if (sRow.school_udise) udiseVal = String(sRow.school_udise);
        if (sRow.school_name) schNameVal = String(sRow.school_name);
        if (sRow.block_name) blkVal = String(sRow.block_name);
        if (sRow.class_group) clsVal = String(sRow.class_group);
      }
    } catch (e) {}
  }

  // v5.28: Enforce State Board HS/HSS + Class 10 eligibility gate for E-Descriptive
  if (env.DB) {
    if (roleUp === "STUDENT") {
      const stuElig = await checkStudentEdescEligibility(env.DB, { school_udise: udiseVal, class_group: clsVal }, clsVal);
      if (!stuElig.eligible) {
        return jsonResponse({
          ok: false,
          edesc_ineligible: true,
          reason_code: stuElig.reason_code,
          error: stuElig.message_ta
        }, 403);
      }
    } else if (roleUp === "TEACHER" || roleUp === "SCHOOL") {
      const scElig = await checkSchoolStateBoardEligibility(env.DB, udiseVal);
      if (!scElig.eligible) {
        const msg = roleUp === "TEACHER"
          ? "ℹ️ E-Descriptive விடைத்தாள் மதிப்பீட்டுத் தளம் சிவகங்கை மாவட்ட மாநிலப் பாடத்திட்டப் பள்ளிகளில் (State Board HS/HSS) பட்டியலிடப்பட்டுள்ள ஆசிரியர்களுக்கு மட்டுமே அனுமதிக்கப்பட்டுள்ளது."
          : scElig.message_ta;
        return jsonResponse({
          ok: false,
          edesc_ineligible: true,
          reason_code: scElig.reason_code,
          error: msg
        }, 403);
      }
    }
  }

  const payload = {
    type: "exam_sso",
    role: roleUp === "ADMIN" ? "CEO" : roleUp,
    display_name: dispName,
    emis: emisVal,
    mobile: String(sess.mobile || sess.username || ""),
    school_udise: udiseVal,
    school_name: schNameVal,
    block_name: blkVal,
    class_group: clsVal,
    subject: String(sess.subject || "")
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
  if (!data || data.type !== "exam_sso" || (data.exp && Date.now() > Number(data.exp))) {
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
    subject: data.subject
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
    token: freshToken
  });
}

// 2B. TEACHER REGISTRATION & LOGIN (10-DIGIT MOBILE + 4-DIGIT PIN, ALL DISTRICTS)
// ============================================================================
async function handleTeacherAuth(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);

  if (request.method === "GET") {
    const session = await verifySessionToken(getBearerToken(request), secret);
    if (!session || session.role !== "teacher" || !session.user_id) {
      return jsonResponse({ ok: false, error: "Invalid or expired session." }, 401);
    }
    const user = await env.DB.prepare(
      "SELECT id, username AS mobile, display_name AS name, district, school_udise, school_name, block_name, subject, login_count FROM portal_users WHERE id = ? AND role = 'teacher' AND active = 1"
    ).bind(session.user_id).first();
    if (!user) return jsonResponse({ ok: false, error: "Teacher account not found." }, 404);
    const bm = await env.DB.prepare(
      "SELECT page_url, course_title, category, saved_at FROM public_bookmarks WHERE user_id = ? ORDER BY saved_at DESC"
    ).bind(user.id).all();
    return jsonResponse({ ok: true, role: "teacher", user, bookmarks: bm.results || [] });
  }

  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON payload." }, 400); }
    const action = String(body.action || "").trim().toLowerCase();
    const rawId = String(body.emis_id || body.login_id || body.mobile || "").trim();
    const mobile = rawId.replace(/\D/g, "");
    const pin = String(body.password || body.pin || "").trim();

    if (action === "login") {
      // First try portal.ceosvg.in Class Teacher / Subject Teacher Auth (EMIS ID + WA4@YOB, e.g. 9626@1980)
      const portalRes = await verifyPortalTeacherCredentials(env, rawId, pin);
      if (portalRes && portalRes.ok) {
        const token = await createSessionToken({
          role: "teacher",
          emis_id: portalRes.emis_id,
          username: portalRes.mobile || portalRes.emis_id,
          display_name: portalRes.name,
          udise: portalRes.school_udise || "",
          school_name: portalRes.school_name || "",
          block_name: portalRes.block_name || "",
          subject: portalRes.subject || ""
        }, secret);
        return jsonResponse({
          ok: true,
          role: "teacher",
          auth_source: portalRes.source,
          token,
          user: {
            id: 0,
            emis_id: portalRes.emis_id,
            mobile: portalRes.mobile || portalRes.emis_id,
            name: portalRes.name,
            district: "Sivagangai",
            school_udise: portalRes.school_udise || "",
            school_name: portalRes.school_name || "",
            block_name: portalRes.block_name || "",
            subject: portalRes.subject || portalRes.desig || "Teacher"
          },
          bookmarks: []
        });
      }
      if (portalRes && portalRes.ok === false) {
        return jsonResponse({ ok: false, error: portalRes.error }, 401);
      }
    }

    if (!MOBILE_RE.test(mobile)) {
      return jsonResponse({ ok: false, error: "சரியான ஆசிரியர் EMIS ID (portal.ceosvg.in) அல்லது 10-இலக்க மொபைல் எண்ணை உள்ளிடவும்." }, 400);
    }
    if (!PIN_RE.test(pin)) {
      return jsonResponse({ ok: false, error: "கடவுச்சொல் (எ.கா: 9626@1980) அல்லது 4-இலக்க PIN உள்ளிடவும்." }, 400);
    }

    if (action === "register") {
      const name = String(body.name || "").trim().slice(0, 80);
      const email = String(body.email || "").trim().toLowerCase().slice(0, 120);
      const district = String(body.district || "Sivagangai").trim().slice(0, 80) || "Sivagangai";
      const schoolUdise = String(body.school_udise || "").trim().slice(0, 30);
      const schoolName = String(body.school_name || "").trim().slice(0, 180);
      const blockName = String(body.block_name || (district !== "Sivagangai" ? district : "")).trim().slice(0, 80);
      const subject = String(body.subject || "").trim().slice(0, 80);
      if (name.length < 2) return jsonResponse({ ok: false, error: "Please enter teacher full name." }, 400);
      if (!EMAIL_RE.test(email)) return jsonResponse({ ok: false, error: "Please enter a valid email address (for PIN recovery)." }, 400);
      if (schoolName.length < 2) return jsonResponse({ ok: false, error: "Please select or enter school name." }, 400);

      const exists = await env.DB.prepare("SELECT id FROM portal_users WHERE role = 'teacher' AND username = ?").bind(mobile).first();
      if (exists) {
        return jsonResponse({ ok: false, error: "This mobile number is already registered as a Teacher. Please use Login." }, 409);
      }

      const salt = generateSaltHex(16);
      const pinHash = await hashPin(pin, salt);
      const res = await env.DB.prepare(
        `INSERT INTO portal_users (role, username, display_name, email, school_udise, block_name, district, school_name, subject, pin_hash, pin_salt, must_change_password, active, login_count)
         VALUES ('teacher', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 1)`
      ).bind(mobile, name, email, schoolUdise, blockName, district, schoolName, subject, pinHash, salt).run();
      const userId = res.meta.last_row_id;
      const token = await createSessionToken({ role: "teacher", user_id: userId, username: mobile, display_name: name }, secret);
      return jsonResponse({
        ok: true,
        role: "teacher",
        token,
        user: { id: userId, mobile, name, district, school_udise: schoolUdise, school_name: schoolName, block_name: blockName, subject, login_count: 1 },
        bookmarks: []
      }, 201);
    }

    if (action === "login") {
      const user = await env.DB.prepare(
        "SELECT id, username, display_name, district, school_udise, school_name, block_name, subject, pin_hash, pin_salt, active, login_count FROM portal_users WHERE role = 'teacher' AND username = ?"
      ).bind(mobile).first();
      if (!user || !user.active) {
        return jsonResponse({ ok: false, error: "This mobile number is not registered as a Teacher. Please use New Register." }, 404);
      }
      const checkHash = await hashPin(pin, user.pin_salt);
      if (!safeEqual(checkHash, user.pin_hash)) {
        return jsonResponse({ ok: false, error: "Invalid 4-digit PIN. Please try again." }, 401);
      }
      await env.DB.prepare("UPDATE portal_users SET last_login_at = datetime('now'), login_count = login_count + 1 WHERE id = ?").bind(user.id).run();
      const bm = await env.DB.prepare(
        "SELECT page_url, course_title, category, saved_at FROM public_bookmarks WHERE user_id = ? ORDER BY saved_at DESC"
      ).bind(user.id).all();
      const token = await createSessionToken({ role: "teacher", user_id: user.id, username: user.username, display_name: user.display_name }, secret);
      return jsonResponse({
        ok: true,
        role: "teacher",
        token,
        user: {
          id: user.id,
          mobile: user.username,
          name: user.display_name,
          district: user.district || "Sivagangai",
          school_udise: user.school_udise || "",
          school_name: user.school_name || "",
          block_name: user.block_name || "",
          subject: user.subject || "",
          login_count: (user.login_count || 0) + 1
        },
        bookmarks: bm.results || []
      });
    }

    return jsonResponse({ ok: false, error: "Unsupported action." }, 400);
  }

  return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
}

// ============================================================================
// 2C. FORGOT PIN — EMAIL OTP RESET (STUDENT / TEACHER / PUBLIC)
// ============================================================================
async function handleForgotPinOtp(request, env) {
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);

  let body;
  try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON payload." }, 400); }

  const step = String(body.step || "").trim().toLowerCase();
  const role = String(body.role || "").trim().toLowerCase();
  const identifier = String(body.identifier || body.emis_id || body.mobile || "").replace(/\D/g, "");
  const email = String(body.email || "").trim().toLowerCase().slice(0, 120);

  if (!["student", "teacher", "public"].includes(role)) {
    return jsonResponse({ ok: false, error: "Invalid role for Email OTP reset." }, 400);
  }
  if ((role === "student" && !EMIS_RE.test(identifier)) || (role !== "student" && !MOBILE_RE.test(identifier))) {
    return jsonResponse({ ok: false, error: role === "student" ? "Valid 10-digit EMIS ID required." : "Valid 10-digit mobile number required." }, 400);
  }
  if (!EMAIL_RE.test(email)) {
    return jsonResponse({ ok: false, error: "Please enter a valid registered email address." }, 400);
  }

  // Locate account & verify registered email
  let acct = null;
  if (role === "student") {
    acct = await env.DB.prepare(
      "SELECT id, name, email FROM students WHERE emis_id = ? OR mobile = ? LIMIT 1"
    ).bind(identifier, identifier).first();
  } else {
    acct = await env.DB.prepare(
      "SELECT id, display_name AS name, email FROM portal_users WHERE role = ? AND username = ? AND active = 1 LIMIT 1"
    ).bind(role, identifier).first();
  }

  if (!acct) {
    return jsonResponse({ ok: false, error: "No registered account found for this ID." }, 404);
  }
  const savedEmail = String(acct.email || "").trim().toLowerCase();
  if (!savedEmail) {
    return jsonResponse({
      ok: false,
      error: role === "student"
        ? "No email address is registered for this student account. Please reset your PIN via your School Login."
        : "No email address is registered for this account. Please contact the Admin."
    }, 400);
  }
  if (savedEmail !== email) {
    return jsonResponse({ ok: false, error: "Email address does not match our records for this account." }, 403);
  }

  if (step === "send_otp") {
    const otp = generateRandomDigits(6);
    const salt = generateSaltHex(16);
    const otpHash = await hashPin(otp, salt);
    const expiresAt = Date.now() + (10 * 60 * 1000); // 10 minutes

    // Mark any prior unused OTPs for this account as used
    await env.DB.prepare(
      "UPDATE email_otps SET used = 1 WHERE role = ? AND identifier = ? AND used = 0"
    ).bind(role, identifier).run();

    await env.DB.prepare(
      "INSERT INTO email_otps (role, identifier, email, otp_hash, otp_salt, expires_at, attempts, used) VALUES (?, ?, ?, ?, ?, ?, 0, 0)"
    ).bind(role, identifier, email, otpHash, salt, expiresAt).run();

    const roleLabel = role === "student" ? "Student" : (role === "teacher" ? "Teacher" : "Public");
    const subject = "cg.ceosvg.in — Password / PIN Reset OTP (" + roleLabel + ")";
    const textBody =
      `Dear ${acct.name || roleLabel},\n\n` +
      `Your 6-digit OTP to reset your 4-digit PIN on cg.ceosvg.in (${roleLabel} Login) is:\n\n` +
      `OTP: ${otp}\n\n` +
      `This OTP is valid for 10 minutes. Do not share it with anyone.\n\n` +
      `— Higher Education & Career Guidance Portal (cg.ceosvg.in)`;
    const htmlBody =
      `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:12px;">` +
        `<h2 style="color:#1e3a8a;margin:0 0 10px;">🔐 PIN Reset OTP — cg.ceosvg.in</h2>` +
        `<p style="color:#334155;font-size:14px;">Dear <strong>${escapeHtmlSimple(acct.name || roleLabel)}</strong>,</p>` +
        `<p style="color:#334155;font-size:14px;">Use the following 6-digit OTP to reset your <strong>${roleLabel}</strong> 4-digit PIN:</p>` +
        `<div style="background:#eff6ff;border:2px dashed #2563eb;border-radius:10px;padding:14px;text-align:center;font-size:28px;font-weight:900;letter-spacing:6px;color:#1e3a8a;margin:16px 0;">${otp}</div>` +
        `<p style="color:#64748b;font-size:12px;">Valid for 10 minutes. If you did not request this, please ignore this email.</p>` +
      `</div>`;

    let mailOk = false;
    let mailErr = "";
    let transport = "none";

    if (env.GAS_MAIL_WEBHOOK_URL) {
      transport = "apps_script";
      const gasRes = await callGasMailer(env, {
        action: "send_batch",
        messages: [{ to: email, subject, body: textBody, htmlBody }]
      });
      if (gasRes && gasRes.ok) {
        const firstRes = Array.isArray(gasRes.results) && gasRes.results[0];
        mailOk = firstRes ? !!firstRes.ok : true;
        if (!mailOk) mailErr = (firstRes && firstRes.error) || "Apps Script mail delivery failed.";
      } else {
        mailErr = (gasRes && gasRes.error) || "Apps Script mailer failed.";
      }
    } else if (env.RESEND_API_KEY) {
      transport = "resend";
      const rRes = await sendViaResend(env, email, subject, textBody, htmlBody);
      mailOk = !!(rRes && rRes.ok);
      if (!mailOk) mailErr = (rRes && rRes.error) || "Resend delivery failed.";
    } else {
      mailErr = "Email service is not configured on the server (GAS_MAIL_WEBHOOK_URL / RESEND_API_KEY).";
    }

    await env.DB.prepare(
      "INSERT INTO mail_logs (recipient_email, school_udise, school_name, subject, transport, status, error_msg) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(email, identifier, roleLabel + " OTP", subject, transport, mailOk ? "sent" : "failed", mailErr).run().catch(() => {});

    if (!mailOk) {
      return jsonResponse({ ok: false, error: "Could not send OTP email: " + mailErr }, 502);
    }
    return jsonResponse({ ok: true, message: "A 6-digit OTP has been sent to your registered email address (valid for 10 minutes)." });
  }

  if (step === "verify_reset") {
    const otp = String(body.otp || "").replace(/\D/g, "").trim();
    const newPin = String(body.new_pin || "").trim();
    if (!/^\d{6}$/.test(otp)) {
      return jsonResponse({ ok: false, error: "Please enter the 6-digit OTP sent to your email." }, 400);
    }
    if (!PIN_RE.test(newPin)) {
      return jsonResponse({ ok: false, error: "New PIN must be exactly 4 digits." }, 400);
    }

    const rec = await env.DB.prepare(
      "SELECT id, otp_hash, otp_salt, expires_at, attempts FROM email_otps WHERE role = ? AND identifier = ? AND email = ? AND used = 0 ORDER BY id DESC LIMIT 1"
    ).bind(role, identifier, email).first();

    if (!rec) {
      return jsonResponse({ ok: false, error: "No active OTP found. Please request a new OTP." }, 400);
    }
    if (Date.now() > Number(rec.expires_at || 0)) {
      await env.DB.prepare("UPDATE email_otps SET used = 1 WHERE id = ?").bind(rec.id).run();
      return jsonResponse({ ok: false, error: "OTP has expired. Please request a new OTP." }, 400);
    }
    if (Number(rec.attempts || 0) >= 5) {
      await env.DB.prepare("UPDATE email_otps SET used = 1 WHERE id = ?").bind(rec.id).run();
      return jsonResponse({ ok: false, error: "Too many failed attempts. Please request a new OTP." }, 429);
    }

    const checkHash = await hashPin(otp, rec.otp_salt);
    if (!safeEqual(checkHash, rec.otp_hash)) {
      await env.DB.prepare("UPDATE email_otps SET attempts = attempts + 1 WHERE id = ?").bind(rec.id).run();
      return jsonResponse({ ok: false, error: "Invalid OTP. Please check your email and try again." }, 401);
    }

    const newSalt = generateSaltHex(16);
    const newHash = await hashPin(newPin, newSalt);
    if (role === "student") {
      await env.DB.prepare("UPDATE students SET pin_hash = ?, pin_salt = ? WHERE id = ?").bind(newHash, newSalt, acct.id).run();
    } else {
      await env.DB.prepare("UPDATE portal_users SET pin_hash = ?, pin_salt = ? WHERE id = ?").bind(newHash, newSalt, acct.id).run();
    }
    await env.DB.prepare("UPDATE email_otps SET used = 1 WHERE id = ?").bind(rec.id).run();

    return jsonResponse({ ok: true, message: "PIN reset successful! Please sign in with your new 4-digit PIN." });
  }

  return jsonResponse({ ok: false, error: "Unsupported OTP step." }, 400);
}

// ============================================================================
// 3. SCHOOL LOGIN (11-DIGIT UDISE + PASSWORD) & STRICT UDISE DASHBOARD + STUDENT PIN RESET
// ============================================================================
async function handleSchoolAuth(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);

  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON." }, 400); }
  const action = String(body.action || "login").trim().toLowerCase();

  const PORTAL_AUTH_BASE = "https://ceosvg-fb-cache.poovalingam1980.workers.dev";

  async function issueSchoolSessionFromPortal(pData, isSso) {
    const pSchool = (pData && pData.school) || {};
    const pUdise = String(pSchool.udiseNo || pSchool.udise || "").replace(/\D/g, "");
    const pUno = String(pData.uNo || pSchool.uNo || "").trim();

    let sc = null;
    if (UDISE_RE.test(pUdise)) {
      sc = await env.DB.prepare("SELECT udise, uno, block_name, assembly, school_name_en, school_name_ta, management, level, login_enabled FROM schools WHERE udise = ?").bind(pUdise).first();
    }
    if (!sc && pUno) {
      sc = await env.DB.prepare("SELECT udise, uno, block_name, assembly, school_name_en, school_name_ta, management, level, login_enabled FROM schools WHERE uno = ?").bind(pUno).first();
    }

    const udise = (sc && sc.udise) || pUdise || pUno;
    if (!udise) {
      return jsonResponse({ ok: false, error: "பள்ளி UDISE / U.No அடையாளம் கண்டறியப்படவில்லை." }, 400);
    }
    if (sc && Number(sc.login_enabled) === 0) {
      return jsonResponse({
        ok: false,
        error: "உங்கள் பள்ளி உள்நுழைவு தற்காலிகமாக நிறுத்தி வைக்கப்பட்டுள்ளது (தற்போது மாநிலப் பாடத்திட்ட மேல்நிலைப்பள்ளிகளுக்கு மட்டுமே MCQ பயிற்சி செயல்பாட்டில் உள்ளது). • School login is temporarily suspended by CEO Office."
      }, 403);
    }

    const schoolNameEn = (sc && sc.school_name_en) || pSchool.nameEn || pSchool.nameTa || udise;
    const schoolNameTa = (sc && sc.school_name_ta) || pSchool.nameTa || "";
    const blockName = (sc && sc.block_name) || pSchool.block || "";

    // Ensure a synced portal_users record exists for login tracking (must_change_password = 0 for portal.ceosvg.in auth)
    let user = await env.DB.prepare(
      "SELECT id, active FROM portal_users WHERE role = 'school' AND username = ?"
    ).bind(udise).first();
    if (user && Number(user.active) === 0) {
      return jsonResponse({
        ok: false,
        error: "உங்கள் பள்ளி உள்நுழைவு தற்காலிகமாக நிறுத்தி வைக்கப்பட்டுள்ளது. • School login is temporarily suspended by CEO Office."
      }, 403);
    }

    let userId = user ? user.id : 0;
    if (user) {
      await env.DB.prepare(
        "UPDATE portal_users SET display_name = ?, block_name = ?, must_change_password = 0, last_login_at = datetime('now'), login_count = login_count + 1 WHERE id = ?"
      ).bind(schoolNameEn, blockName, user.id).run();
    } else {
      const salt = generateSaltHex(16);
      const randHash = await hashPin(generateSaltHex(16), salt);
      const ins = await env.DB.prepare(
        `INSERT INTO portal_users (role, username, display_name, school_udise, block_name, pin_hash, pin_salt, must_change_password, active, login_count, last_login_at)
         VALUES ('school', ?, ?, ?, ?, ?, ?, 0, 1, 1, datetime('now'))`
      ).bind(udise, schoolNameEn, udise, blockName, randHash, salt).run();
      userId = (ins.meta && ins.meta.last_row_id) || 0;
    }

    // Backfill uno / hm_name in schools if missing
    if (sc && (pUno || pSchool.hmName)) {
      await env.DB.prepare(
        `UPDATE schools
         SET uno = COALESCE(NULLIF(uno, ''), ?),
             hm_name = COALESCE(NULLIF(hm_name, ''), ?)
         WHERE udise = ?`
      ).bind(pUno, String(pSchool.hmName || "").trim().slice(0, 100), udise).run();
    }

    const token = await createSessionToken({
      role: "school",
      user_id: userId,
      udise,
      uno: (sc && sc.uno) || pUno,
      school_name: schoolNameEn,
      block_name: blockName,
      auth_source: "portal.ceosvg.in"
    }, secret, 60 * 60 * 24 * 7);

    return jsonResponse({
      ok: true,
      role: "school",
      sso: !!isSso,
      auth_source: "portal.ceosvg.in",
      portal_token: pData.token || "",
      portal_exp: pData.exp || (Date.now() + 12 * 60 * 60 * 1000),
      token,
      must_change_password: false,
      school: {
        udise,
        uno: (sc && sc.uno) || pUno,
        school_name_en: schoolNameEn,
        school_name_ta: schoolNameTa,
        block_name: blockName,
        assembly: sc ? sc.assembly : "",
        level: sc ? sc.level : "",
        management: sc ? sc.management : ""
      }
    });
  }

  if (action === "portal_sso") {
    const ssoCode = String(body.sso_code || body.code || "").trim();
    const portalToken = String(body.portal_token || body.token || "").trim();
    if (!ssoCode && !portalToken) {
      return jsonResponse({ ok: false, error: "SSO code or portal token required." }, 400);
    }
    try {
      let pRes, pData;
      if (ssoCode) {
        pRes = await fetch(`${PORTAL_AUTH_BASE}/__auth/sso-exchange`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: ssoCode })
        });
        pData = await pRes.json().catch(() => ({}));
        if (!pRes.ok || !pData.ok || !pData.verified || !pData.token) {
          return jsonResponse({ ok: false, error: pData.error || "SSO இணைப்பு காலாவதியாகிவிட்டது. மீண்டும் உள்நுழையவும்." }, 401);
        }
      } else {
        pRes = await fetch(`${PORTAL_AUTH_BASE}/__auth/verify`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${portalToken}` },
          body: JSON.stringify({ token: portalToken })
        });
        pData = await pRes.json().catch(() => ({}));
        if (!pRes.ok || !pData.ok || !pData.valid) {
          return jsonResponse({ ok: false, error: "portal.ceosvg.in அமர்வு காலாவதியாகிவிட்டது. மீண்டும் உள்நுழையவும்." }, 401);
        }
        pData.token = portalToken;
      }
      return await issueSchoolSessionFromPortal(pData, true);
    } catch (err) {
      return jsonResponse({ ok: false, error: "portal.ceosvg.in SSO சரிபார்ப்புப் பிழை. மீண்டும் முயற்சிக்கவும்." }, 502);
    }
  }

  if (action === "login") {
    const rawLoginId = String(body.login_id || body.loginId || body.udise || body.username || "").trim();
    const password = String(body.password || body.pin || "").trim();
    if (!rawLoginId) {
      return jsonResponse({ ok: false, error: "பள்ளி U.No அல்லது 11-இலக்க UDISE எண்ணை உள்ளிடவும் (School U.No or UDISE required)." }, 400);
    }
    if (!password) {
      return jsonResponse({ ok: false, error: "கடவுச்சொல் அல்லது 6-இலக்க PIN-ஐ உள்ளிடவும் (Password / PIN required)." }, 400);
    }

    // 0) Ultra-Fast 0ms Direct PORTAL_DB (ceosvg-portal-db) School Auth verification
    if (env.PORTAL_DB) {
      const directData = await verifySchoolViaDirectPortalDb(env.PORTAL_DB, env.DB, rawLoginId, password);
      if (directData && directData.verified) {
        return await issueSchoolSessionFromPortal(directData, false);
      }
    }

    // 1) Secondary: Verify against portal.ceosvg.in Unified Auth Worker (U.No OR 11-digit UDISE + Password / 6-digit PIN)
    try {
      const pRes = await fetch(`${PORTAL_AUTH_BASE}/__auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: "school",
          loginId: rawLoginId,
          password,
          aud: "cg.ceosvg.in"
        })
      });
      const pData = await pRes.json().catch(() => ({}));
      if (pRes.ok && pData.ok && pData.verified && pData.token) {
        return await issueSchoolSessionFromPortal(pData, false);
      }
    } catch (portalErr) {
      // Fall through to local D1 check if portal worker is temporarily unreachable
    }

    // 2) Fallback: Local D1 school password check (for schools using locally generated cg.ceosvg.in temp passwords)
    const digitsOnly = rawLoginId.replace(/\D/g, "");
    let sc = null;
    if (UDISE_RE.test(digitsOnly)) {
      sc = await env.DB.prepare("SELECT udise, uno, block_name, assembly, school_name_en, school_name_ta, management, level, login_enabled FROM schools WHERE udise = ?").bind(digitsOnly).first();
    } else {
      sc = await env.DB.prepare("SELECT udise, uno, block_name, assembly, school_name_en, school_name_ta, management, level, login_enabled FROM schools WHERE uno = ?").bind(rawLoginId).first();
    }
    const udise = (sc && sc.udise) || (UDISE_RE.test(digitsOnly) ? digitsOnly : "");
    if (sc && Number(sc.login_enabled) === 0) {
      return jsonResponse({
        ok: false,
        error: "உங்கள் பள்ளி உள்நுழைவு தற்காலிகமாக நிறுத்தி வைக்கப்பட்டுள்ளது (தற்போது மாநிலப் பாடத்திட்ட மேல்நிலைப்பள்ளிகளுக்கு மட்டுமே MCQ பயிற்சி செயல்பாட்டில் உள்ளது). • School login is temporarily suspended by CEO Office."
      }, 403);
    }
    const user = udise ? await env.DB.prepare(
      "SELECT id, username, display_name, school_udise, block_name, pin_hash, pin_salt, must_change_password, active, login_count FROM portal_users WHERE role = 'school' AND username = ?"
    ).bind(udise).first() : null;

    if (!user) {
      return jsonResponse({
        ok: false,
        error: "தவறான பள்ளி U.No / UDISE எண் அல்லது கடவுச்சொல். portal.ceosvg.in உள்நுழைவு விவரங்களைச் சரிபார்க்கவும். (Invalid portal.ceosvg.in School Login)"
      }, 401);
    }
    if (!user.active) {
      return jsonResponse({
        ok: false,
        error: "உங்கள் பள்ளி உள்நுழைவு தற்காலிகமாக நிறுத்தி வைக்கப்பட்டுள்ளது. • School login is temporarily suspended by CEO Office."
      }, 403);
    }
    const checkHash = await hashPin(password, user.pin_salt);
    if (!safeEqual(checkHash, user.pin_hash)) {
      return jsonResponse({
        ok: false,
        error: "தவறான பள்ளி U.No / UDISE எண் அல்லது கடவுச்சொல். portal.ceosvg.in உள்நுழைவு விவரங்களைச் சரிபார்க்கவும்."
      }, 401);
    }

    await env.DB.prepare("UPDATE portal_users SET last_login_at = datetime('now'), login_count = login_count + 1 WHERE id = ?").bind(user.id).run();
    const schoolName = (sc && (sc.school_name_en || sc.school_name_ta)) || user.display_name || udise;
    const blockName = (sc && sc.block_name) || user.block_name || "";

    const token = await createSessionToken({
      role: "school",
      user_id: user.id,
      udise,
      uno: sc ? sc.uno : "",
      school_name: schoolName,
      block_name: blockName
    }, secret, 60 * 60 * 24 * 7);

    return jsonResponse({
      ok: true,
      role: "school",
      token,
      must_change_password: !!user.must_change_password,
      school: {
        udise,
        uno: sc ? sc.uno : "",
        school_name_en: sc ? sc.school_name_en : schoolName,
        school_name_ta: sc ? sc.school_name_ta : "",
        block_name: blockName,
        assembly: sc ? sc.assembly : "",
        level: sc ? sc.level : "",
        management: sc ? sc.management : ""
      }
    });
  }

  if (action === "change_password") {
    const session = await verifySessionToken(getBearerToken(request), secret);
    if (!session || session.role !== "school" || !session.user_id) {
      return jsonResponse({ ok: false, error: "Unauthorized school session." }, 401);
    }
    const newPassword = String(body.new_password || "").trim();
    if (!PASS_RE.test(newPassword) || newPassword.length < 6) {
      return jsonResponse({ ok: false, error: "புதிய கடவுச்சொல் குறைந்தது 6 எழுத்துகள்/எண்கள் இருக்க வேண்டும் (Minimum 6 characters)." }, 400);
    }
    const salt = generateSaltHex(16);
    const hash = await hashPin(newPassword, salt);
    await env.DB.prepare(
      "UPDATE portal_users SET pin_hash = ?, pin_salt = ?, must_change_password = 0 WHERE id = ? AND role = 'school'"
    ).bind(hash, salt, session.user_id).run();
    return jsonResponse({ ok: true, message: "பள்ளி கடவுச்சொல் வெற்றிகரமாக மாற்றப்பட்டது!" });
  }

  return jsonResponse({ ok: false, error: "Unsupported action." }, 400);
}

async function handleStudentDashboard(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || String(session.role || "").toLowerCase() !== "student") {
    return jsonResponse({ ok: false, error: "Unauthorized student session." }, 401);
  }
  const stuId = session.student_id || session.id || 0;
  const rawEmis = String(session.emis || session.emis_id || session.mobile || "").trim();

  let stuRow = null;
  if (stuId) {
    stuRow = await env.DB.prepare(
      `SELECT s.id, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.mobile, s.name, s.class_group,
              s.school_udise, COALESCE(sc.school_name_en, s.school_name, '') AS school_name,
              COALESCE(sc.block_name, s.block_name, '') AS block_name,
              COALESCE(s.assigned_teacher_name, '') AS assigned_teacher_name,
              COALESCE(s.assigned_teacher_mobile, '') AS assigned_teacher_mobile,
              COALESCE(s.assigned_teacher_subject, '') AS assigned_teacher_subject
       FROM students s
       LEFT JOIN schools sc ON sc.udise = s.school_udise
       WHERE s.id = ? LIMIT 1`
    ).bind(stuId).first().catch(() => null);
  }
  if (!stuRow && rawEmis) {
    stuRow = await env.DB.prepare(
      `SELECT s.id, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.mobile, s.name, s.class_group,
              s.school_udise, COALESCE(sc.school_name_en, s.school_name, '') AS school_name,
              COALESCE(sc.block_name, s.block_name, '') AS block_name,
              COALESCE(s.assigned_teacher_name, '') AS assigned_teacher_name,
              COALESCE(s.assigned_teacher_mobile, '') AS assigned_teacher_mobile,
              COALESCE(s.assigned_teacher_subject, '') AS assigned_teacher_subject
       FROM students s
       LEFT JOIN schools sc ON sc.udise = s.school_udise
       WHERE s.emis_id = ? OR s.mobile = ? LIMIT 1`
    ).bind(rawEmis, rawEmis).first().catch(() => null);
  }
  const emisKey = (stuRow && (stuRow.emis_id || stuRow.mobile)) || rawEmis;
  const resolvedStuId = (stuRow && stuRow.id) || stuId || 0;

  let mcqScores = [];
  if (resolvedStuId) {
    mcqScores = (await env.DB.prepare(
      `SELECT id, chapter_id, class_name, subject, chapter_title, score, total, pct, mode, submitted_at
       FROM mcq_scores WHERE student_id = ? ORDER BY submitted_at DESC LIMIT 200`
    ).bind(resolvedStuId).all().catch(() => ({ results: [] }))).results || [];
  }

  let edescAttempts = [];
  let edescApprovals = [];
  if (emisKey || rawEmis) {
    try {
      await ensureEdescSchema(env.DB);
      const k1 = String(emisKey || rawEmis || "").trim();
      const k2 = String((stuRow && stuRow.mobile) || k1).trim();
      const k3 = String(rawEmis || k1).trim();
      const allAtts = (await env.DB.prepare(
        `SELECT * FROM edesc_attempts
         WHERE TRIM(student_emis) = ? OR TRIM(student_emis) = ? OR TRIM(student_emis) = ?
         ORDER BY rowid ASC LIMIT 50`
      ).bind(k1, k2, k3).all()).results || [];
      const submittedAtts = allAtts.filter((a) => !["IN_PROGRESS", "PAUSED"].includes(a.status));
      const seenNo = new Map();
      edescAttempts = submittedAtts.map((a) => {
        const ex = a.exam_id || "SVG_10_MATH_PILOT_01";
        const idx = (seenNo.get(ex) || 0) + 1;
        seenNo.set(ex, idx);
        return { ...a, attempt_no: Number(a.attempt_no || idx) };
      });

      const pubAttempt = edescAttempts.find((a) => a.status === "PUBLISHED" || a.status === "TEACHER_VERIFIED");
      if (pubAttempt) {
        try {
          edescApprovals = (await env.DB.prepare(
            `SELECT * FROM edesc_teacher_approvals WHERE attempt_id = ? ORDER BY question_id ASC`
          ).bind(pubAttempt.attempt_id).all()).results || [];
        } catch (e2) {}
      }
    } catch (e) {}
  }

  const mcqBest = mcqScores.length ? Math.max(...mcqScores.map((m) => Number(m.pct || 0))) : 0;
  const edescLatest = edescAttempts.length ? Number(edescAttempts[edescAttempts.length - 1].total_score || edescAttempts[edescAttempts.length - 1].mcq_score || 0) : null;

  let portalProfile = null;
  if (env.PORTAL_DB && emisKey) {
    portalProfile = await fetchStudentPortalProfileAndMarks(
      env.PORTAL_DB,
      env.DB,
      emisKey,
      (stuRow && stuRow.school_udise) || session.udise || ""
    ).catch(() => null);
  }

  const fallbackPortalClass = (portalProfile && portalProfile.profile && portalProfile.profile.class_name) || session.class_group || "";
  const edescEligibility = await checkStudentEdescEligibility(
    env.DB,
    stuRow || { school_udise: session.udise || "", class_group: fallbackPortalClass },
    fallbackPortalClass
  );

  return jsonResponse({
    ok: true,
    edesc_eligibility: edescEligibility,
    student: stuRow || {
      id: resolvedStuId,
      emis_id: emisKey,
      name: session.name || session.display_name || "Student",
      school_udise: session.udise || "",
      school_name: session.school_name || "",
      block_name: session.block || ""
    },
    stats: {
      edesc_count: edescAttempts.length,
      edesc_latest_score: edescLatest,
      mcq_count: mcqScores.length,
      mcq_best_pct: mcqBest
    },
    edesc_attempts: edescAttempts,
    edesc_approvals: edescApprovals,
    mcq_scores: mcqScores,
    portal_profile: portalProfile
  });
}

async function handleTeacherDashboard(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  await ensureEdescSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || String(session.role || "").toLowerCase() !== "teacher") {
    return jsonResponse({ ok: false, error: "Unauthorized teacher session." }, 401);
  }
  const mob = String(session.username || session.mobile || "").trim();
  const uid = session.user_id || 0;

  let userRow = null;
  if (uid) {
    userRow = await env.DB.prepare(
      `SELECT u.id, u.username, u.display_name, u.subject, u.school_udise,
              COALESCE(sc.school_name_en, '') AS school_name,
              COALESCE(sc.block_name, '') AS block_name
       FROM portal_users u LEFT JOIN schools sc ON sc.udise = u.school_udise
       WHERE u.id = ? LIMIT 1`
    ).bind(uid).first().catch(() => null);
  }
  if (!userRow && mob) {
    userRow = await env.DB.prepare(
      `SELECT u.id, u.username, u.display_name, u.subject, u.school_udise,
              COALESCE(sc.school_name_en, '') AS school_name,
              COALESCE(sc.block_name, '') AS block_name
       FROM portal_users u LEFT JOIN schools sc ON sc.udise = u.school_udise
       WHERE u.username = ? AND u.role = 'teacher' LIMIT 1`
    ).bind(mob).first().catch(() => null);
  }

  const udise = String((userRow && userRow.school_udise) || session.udise || "").trim();
  const teacherName = String((userRow && userRow.display_name) || session.display_name || "ஆசிரியர்").trim();
  const teacherMob = String((userRow && userRow.username) || mob || "").trim();

  let students = [];
  if (udise) {
    students = (await env.DB.prepare(
      `SELECT s.id, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.name, s.class_group,
              COALESCE(s.assigned_teacher_name, '') AS assigned_teacher_name,
              COALESCE(s.assigned_teacher_mobile, '') AS assigned_teacher_mobile,
              (SELECT COUNT(*) FROM mcq_scores m WHERE m.student_id = s.id) AS mcq_count,
              (SELECT ROUND(AVG(m.pct), 1) FROM mcq_scores m WHERE m.student_id = s.id) AS avg_mcq_pct
       FROM students s
       WHERE s.school_udise = ?
       ORDER BY s.name ASC LIMIT 400`
    ).bind(udise).all().catch(() => ({ results: [] }))).results || [];
  }

  let mcqScores = [];
  if (udise) {
    mcqScores = (await env.DB.prepare(
      `SELECT m.id, s.name AS student_name, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.class_group,
              m.class_name, m.subject, m.chapter_title, m.score, m.total, m.pct, m.mode, m.submitted_at
       FROM mcq_scores m JOIN students s ON m.student_id = s.id
       WHERE s.school_udise = ?
       ORDER BY m.submitted_at DESC LIMIT 200`
    ).bind(udise).all().catch(() => ({ results: [] }))).results || [];
  }

  // v5.32: Strict Assigned-Teacher-Only Isolation (each section's Maths teacher sees ONLY their own students & appeals)
  const normTch = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9\u0B80-\u0BFF]+/g, " ").trim();
  const myNameNorm = normTch(teacherName);
  const myMob10 = clean10Digits(teacherMob);
  const isMyStudent = (aNameRaw, aMobRaw) => {
    const aMob = clean10Digits(aMobRaw || "");
    const aName = normTch(aNameRaw || "");
    if (!aMob && !aName) return true; // unassigned fallback within school
    if (myMob10 && aMob && aMob === myMob10) return true;
    if (myNameNorm && myNameNorm !== "ஆசிரியர்" && myNameNorm !== "teacher" && aName && (aName === myNameNorm || aName.includes(myNameNorm) || myNameNorm.includes(aName))) return true;
    return false;
  };

  // v5.33: Load multi-subject section_subject_teachers for this school
  const sstBySecSubj = new Map();
  const myAssignedSections = new Set();
  if (udise) {
    const sstRows = (await env.DB.prepare(
      `SELECT section, subject_code, teacher_name, teacher_mobile FROM section_subject_teachers WHERE school_udise = ? AND std = '10'`
    ).bind(udise).all().catch(() => ({ results: [] }))).results || [];
    for (const r of sstRows) {
      const sk = normalizeSecKey(r.section || "");
      const sc = String(r.subject_code || "").toUpperCase();
      if (sk && sc) {
        sstBySecSubj.set(`${sk}::${sc}`, { name: r.teacher_name || "", mobile: r.teacher_mobile || "" });
        if (isMyStudent(r.teacher_name, r.teacher_mobile)) myAssignedSections.add(sk);
      }
    }
  }

  students = students.filter(st => {
    const sk = extractStudentSectionKey(st);
    if (sk && myAssignedSections.has(sk)) return true;
    return isMyStudent(st.assigned_teacher_name, st.assigned_teacher_mobile);
  });
  const myEmisSet = new Set(students.map(st => String(st.emis_id || "").trim()).filter(Boolean));
  mcqScores = mcqScores.filter(m => myEmisSet.has(String(m.emis_id || "").trim()));

  let edescAttempts = [];
  if (udise) {
    const rawEdesc = (await env.DB.prepare(
      `SELECT a.*,
              COALESCE(s.class_group, '') AS class_group,
              COALESCE(s.assigned_teacher_name, '') AS assigned_teacher_name,
              COALESCE(s.assigned_teacher_mobile, '') AS assigned_teacher_mobile
       FROM edesc_attempts a
       LEFT JOIN students s ON (s.emis_id = a.student_emis OR s.mobile = a.student_emis)
       WHERE (a.school_udise = ? OR a.student_emis IN (SELECT COALESCE(NULLIF(emis_id,''), mobile) FROM students WHERE school_udise = ?))
         AND a.status NOT IN ('IN_PROGRESS', 'PAUSED')
       ORDER BY CASE WHEN a.status = 'ESCALATED_TO_TEACHER' THEN 0 ELSE 1 END, a.rowid DESC LIMIT 300`
    ).bind(udise, udise).all().catch(() => ({ results: [] }))).results || [];
    edescAttempts = rawEdesc.filter(a => {
      const subjCode = detectExamSubjectCode(a.exam_id);
      const sk = extractStudentSectionKey({ class_group: a.class_group || "" });
      const mapped = sk ? sstBySecSubj.get(`${sk}::${subjCode}`) : null;
      if (mapped && (mapped.name || mapped.mobile)) {
        return isMyStudent(mapped.name, mapped.mobile);
      }
      if (subjCode === "MAT") {
        return isMyStudent(a.assigned_teacher_name, a.assigned_teacher_mobile);
      }
      const mySubjCode = detectSubjectCodeFromKey((userRow && userRow.subject) || "");
      return !mySubjCode || mySubjCode === subjCode;
    });
  }

  const stats = {
    total_students: students.length,
    mcq_attempts: mcqScores.length,
    edesc_submitted: edescAttempts.length,
    edesc_pending_approval: edescAttempts.filter(x => ['SUBMITTED', 'AI_EVALUATED', 'ESCALATED_TO_TEACHER', 'TEACHER_VERIFIED'].includes(x.status)).length,
    edesc_escalated: edescAttempts.filter(x => x.status === 'ESCALATED_TO_TEACHER').length,
    edesc_published: edescAttempts.filter(x => x.status === 'PUBLISHED').length,
    retake_requests: edescAttempts.filter(x => x.retake_status === 'REQUESTED').length
  };

  return jsonResponse({
    ok: true,
    teacher: {
      name: teacherName,
      mobile: teacherMob,
      subject: (userRow && userRow.subject) || "",
      school_udise: udise,
      school_name: (userRow && userRow.school_name) || "",
      block_name: (userRow && userRow.block_name) || ""
    },
    stats,
    students,
    mcq_scores: mcqScores,
    edesc_attempts: edescAttempts
  });
}

async function handleSchoolData(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || session.role !== "school" || !session.udise) {
    return jsonResponse({ ok: false, error: "Unauthorized school session." }, 401);
  }
  const udise = session.udise;

  const [schoolRow, userRow, studentsRes, mcqRes] = await Promise.all([
    env.DB.prepare("SELECT udise, uno, block_name, assembly, school_name_en, school_name_ta, management, level, school_email, hm_name, hm_whatsapp, profile_updated_at, login_enabled FROM schools WHERE udise = ?").bind(udise).first(),
    env.DB.prepare("SELECT active, must_change_password, login_count, last_login_at FROM portal_users WHERE id = ?").bind(session.user_id).first(),
    env.DB.prepare(`SELECT s.id, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.mobile, s.name, s.class_group,
                           COALESCE(s.assigned_teacher_name, '') AS assigned_teacher_name,
                           COALESCE(s.assigned_teacher_mobile, '') AS assigned_teacher_mobile,
                           COALESCE(s.assigned_teacher_subject, '') AS assigned_teacher_subject,
                           s.login_count, s.created_at, s.last_login_at,
                           COUNT(m.id) AS mcq_attempts, COALESCE(ROUND(AVG(m.pct), 1), 0) AS avg_mcq_pct,
                           COALESCE(MAX(m.pct), 0) AS best_mcq_pct
                    FROM students s LEFT JOIN mcq_scores m ON m.student_id = s.id
                    WHERE s.school_udise = ?
                    GROUP BY s.id ORDER BY s.last_login_at DESC`).bind(udise).all(),
    env.DB.prepare(`SELECT m.id, m.student_id, s.name AS student_name, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id,
                           s.class_group, m.chapter_id, m.class_name, m.subject, m.chapter_title,
                           m.score, m.total, m.pct, m.mode, m.submitted_at
                    FROM mcq_scores m JOIN students s ON m.student_id = s.id
                    WHERE s.school_udise = ?
                    ORDER BY m.submitted_at DESC LIMIT 1000`).bind(udise).all()
  ]);

  if ((schoolRow && Number(schoolRow.login_enabled) === 0) || (userRow && Number(userRow.active) === 0)) {
    return jsonResponse({
      ok: false,
      error: "உங்கள் பள்ளி உள்நுழைவு தற்காலிகமாக நிறுத்தி வைக்கப்பட்டுள்ளது. • School login is temporarily suspended by CEO Office."
    }, 403);
  }
  const students = studentsRes.results || [];
  const mcqScores = mcqRes.results || [];
  const mcqParticipants = new Set(mcqScores.map((m) => m.student_id)).size;
  const avgPct = mcqScores.length
    ? Math.round((mcqScores.reduce((a, m) => a + Number(m.pct || 0), 0) / mcqScores.length) * 10) / 10
    : 0;
  const bestPct = mcqScores.length ? Math.max(...mcqScores.map((m) => Number(m.pct || 0))) : 0;

  // v5.08: E-Descriptive Exam attempts & marks for this school
  let edescAttempts = [];
  try {
    await ensureEdescSchema(env.DB);
    const edRes = await env.DB.prepare(
      `SELECT a.*,
              COALESCE(s.class_group, '') AS class_group,
              COALESCE(s.assigned_teacher_name, '') AS assigned_teacher_name
       FROM edesc_attempts a
       LEFT JOIN students s ON (s.emis_id = a.student_emis OR s.mobile = a.student_emis)
       WHERE (a.school_udise = ?
          OR a.student_emis IN (SELECT COALESCE(NULLIF(emis_id,''), mobile) FROM students WHERE school_udise = ?))
         AND a.status NOT IN ('IN_PROGRESS', 'PAUSED')
       ORDER BY a.rowid ASC
       LIMIT 500`
    ).bind(udise, udise).all();
    edescAttempts = edRes.results || [];
  } catch (e) {}

  const edescPublished = edescAttempts.filter((x) => x.status === "PUBLISHED").length;
  const edescPending = edescAttempts.filter((x) => x.status !== "PUBLISHED").length;
  const edescAvg = edescAttempts.length
    ? Math.round((edescAttempts.reduce((sum, x) => sum + Number(x.total_score || 0), 0) / edescAttempts.length) * 10) / 10
    : 0;

  return jsonResponse({
    ok: true,
    edesc_attempts: edescAttempts,
    edesc_stats: {
      total_attempts: edescAttempts.length,
      published_count: edescPublished,
      pending_count: edescPending,
      avg_total_score: edescAvg
    },
    must_change_password: !!(userRow && userRow.must_change_password),
    needs_profile_setup: !!(
      (userRow && userRow.must_change_password) ||
      !(schoolRow && schoolRow.school_email) ||
      !(schoolRow && schoolRow.hm_whatsapp)
    ),
    school: schoolRow || { udise, school_name_en: session.school_name || udise, block_name: session.block_name || "" },
    stats: {
      registered_students: students.length,
      mcq_participants: mcqParticipants,
      total_attempts: mcqScores.length,
      avg_pct: avgPct,
      best_pct: bestPct
    },
    students,
    mcq_scores: mcqScores
  });
}

async function handleSchoolExport(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || session.role !== "school" || !session.udise) {
    return jsonResponse({ ok: false, error: "Unauthorized school session." }, 401);
  }
  const udise = session.udise;
  const type = (new URL(request.url).searchParams.get("type") || "students").toLowerCase();

  if (type === "edesc") {
    await ensureEdescSchema(env.DB);
    const rows = (await env.DB.prepare(
      `SELECT a.student_emis AS EMIS_ID, a.student_name AS Student_Name,
              COALESCE(s.class_group, '') AS Class_Group,
              COALESCE(s.assigned_teacher_name, '') AS Assigned_Teacher,
              a.exam_id AS Exam_ID, a.mcq_score AS MCQ_Score_14,
              a.descriptive_ai_score AS AI_Step_Score_70,
              a.descriptive_final_score AS Teacher_Final_70,
              a.total_score AS Total_Score_84, a.status AS Status,
              a.verified_by AS Verified_By, a.submitted_at AS Submitted_At
       FROM edesc_attempts a
       LEFT JOIN students s ON (s.emis_id = a.student_emis OR s.mobile = a.student_emis)
       WHERE a.school_udise = ?
          OR a.student_emis IN (SELECT COALESCE(NULLIF(emis_id,''), mobile) FROM students WHERE school_udise = ?)
       ORDER BY COALESCE(a.submitted_at, a.started_at) DESC`
    ).bind(udise, udise).all()).results || [];
    return toCsvResponse(rows, `school_${udise}_edescriptive_marks.csv`);
  }
  if (type === "mcq_scores") {
    const res = await env.DB.prepare(
      `SELECT s.name AS student_name, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.class_group,
              m.class_name, m.subject, m.chapter_title, m.score, m.total, m.pct, m.mode, m.submitted_at
       FROM mcq_scores m JOIN students s ON m.student_id = s.id
       WHERE s.school_udise = ? ORDER BY m.submitted_at DESC`
    ).bind(udise).all();
    return toCsvResponse(res.results || [], `school_${udise}_mcq_scores.csv`);
  }

  if (type === "teachers") {
    const scRow = await env.DB.prepare("SELECT uno, school_name_en FROM schools WHERE udise = ?").bind(udise).first();
    const schoolUno = String((scRow && scRow.uno) || session.uno || "").trim();
    const portalTeachers = env.PORTAL_DB && schoolUno ? await extractTeachersFromPortalDb(env.PORTAL_DB, schoolUno) : [];
    const regRes = await env.DB.prepare(
      "SELECT username AS mobile, display_name AS name, subject, active, login_count FROM portal_users WHERE role = 'teacher' AND school_udise = ?"
    ).bind(udise).all();
    const regByMob = new Map();
    const regByName = new Map();
    for (const rt of ((regRes && regRes.results) || [])) {
      if (rt.mobile) regByMob.set(String(rt.mobile).replace(/\D/g, "").slice(-10), rt);
      if (rt.name) regByName.set(String(rt.name).trim().toLowerCase(), rt);
    }
    const rows = [];
    const seen = new Set();
    for (const pt of portalTeachers) {
      const mob = String(pt.whatsapp || pt.mobile || "").replace(/\D/g, "").slice(-10);
      const regHit = (mob && regByMob.get(mob)) || regByName.get(String(pt.name || "").trim().toLowerCase());
      const dedupKey = (pt.staff_id || "") + "|" + mob + "|" + String(pt.name || "").toLowerCase();
      seen.add(dedupKey);
      rows.push({
        staff_id: pt.staff_id || "",
        teacher_name: pt.name || "",
        teacher_name_ta: pt.name_ta || "",
        designation: pt.desig || "",
        subject: pt.subject || "",
        class_taught: pt.class_taught || pt.std || "",
        whatsapp_mobile: mob,
        alt_mobile: pt.alt_mobile || "",
        email: pt.email || "",
        login_status: regHit ? "Registered" : "Not Created"
      });
    }
    for (const rt of ((regRes && regRes.results) || [])) {
      const mob = String(rt.mobile || "").replace(/\D/g, "").slice(-10);
      const already = rows.some(r => (mob && r.whatsapp_mobile === mob) || r.teacher_name.toLowerCase() === String(rt.name || "").trim().toLowerCase());
      if (!already) {
        rows.push({
          staff_id: "",
          teacher_name: rt.name || "",
          teacher_name_ta: "",
          designation: "Subject Teacher",
          subject: rt.subject || "",
          class_taught: "",
          whatsapp_mobile: mob,
          alt_mobile: "",
          email: "",
          login_status: "Registered"
        });
      }
    }
    return toCsvResponse(rows, `school_${udise}_teachers_whatsapp.csv`);
  }

  const res = await env.DB.prepare(
    `SELECT COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.name, s.class_group,
            COALESCE(s.assigned_teacher_name, '') AS assigned_teacher_name,
            COALESCE(s.assigned_teacher_mobile, '') AS assigned_teacher_whatsapp,
            COALESCE(s.assigned_teacher_subject, '') AS assigned_teacher_subject,
            s.login_count,
            COUNT(m.id) AS mcq_attempts, COALESCE(ROUND(AVG(m.pct), 1), 0) AS avg_mcq_pct, s.last_login_at
     FROM students s LEFT JOIN mcq_scores m ON m.student_id = s.id
     WHERE s.school_udise = ? GROUP BY s.id ORDER BY s.name ASC`
  ).bind(udise).all();
  return toCsvResponse(res.results || [], `school_${udise}_students.csv`);
}

async function handleSchoolResetStudentPin(request, env) {
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || session.role !== "school" || !session.udise) {
    return jsonResponse({ ok: false, error: "Unauthorized school session." }, 401);
  }

  let body;
  try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON." }, 400); }
  const studentId = Number(body.student_id || 0);
  let newPin = String(body.new_pin || "").trim();
  if (!newPin) newPin = generateRandomDigits(4);
  if (!PIN_RE.test(newPin)) {
    return jsonResponse({ ok: false, error: "புதிய PIN 4-இலக்க எண்ணாக இருக்க வேண்டும் (4-digit numeric PIN required)." }, 400);
  }
  if (!studentId) return jsonResponse({ ok: false, error: "student_id required." }, 400);

  // Strict UDISE ownership check
  const st = await env.DB.prepare(
    "SELECT id, name, COALESCE(NULLIF(emis_id,''), mobile) AS emis_id, school_udise, school_name FROM students WHERE id = ? AND school_udise = ?"
  ).bind(studentId, session.udise).first();
  if (!st) {
    return jsonResponse({ ok: false, error: "இந்த மாணவர் உங்கள் பள்ளியில் பதிவு செய்யப்படவில்லை (Access denied)." }, 403);
  }

  const salt = generateSaltHex(16);
  const hash = await hashPin(newPin, salt);
  await env.DB.prepare("UPDATE students SET pin_hash = ?, pin_salt = ? WHERE id = ?").bind(hash, salt, st.id).run();
  await env.DB.prepare("INSERT INTO login_logs (student_id, device_type, action) VALUES (?, ?, 'pin_reset_by_school')")
    .bind(st.id, detectDeviceType(request)).run();

  return jsonResponse({
    ok: true,
    student_id: st.id,
    student_name: st.name,
    emis_id: st.emis_id,
    school_name: st.school_name || session.school_name || "",
    new_pin: newPin
  });
}

// ============================================================================
// SCHOOL PORTAL: 12TH STUDENT EMIS LOOKUP (DIRECT PORTAL_DB) & ACCOUNT CREATE
// ============================================================================
function portalD1PrefixEnd(prefix) {
  const p = String(prefix || "");
  if (!p) return " ";
  return p.slice(0, -1) + String.fromCharCode(p.charCodeAt(p.length - 1) + 1);
}

async function resolvePortalChunkedVal(portalDb, key, rawVal) {
  if (typeof rawVal !== "string" || rawVal.charCodeAt(0) !== 123 || rawVal.indexOf("__ceosvgChunked") === -1) {
    return rawVal;
  }
  try {
    const meta = JSON.parse(rawVal);
    const n = Number(meta && meta.chunks) || 0;
    if (!meta || !meta.__ceosvgChunked || n <= 0 || n > 40) return rawVal;
    const cKeys = [];
    for (let ci = 0; ci < n; ci++) cKeys.push(key + "#__chunk_" + ci);
    const ph = cKeys.map(() => "?").join(",");
    const cres = await portalDb.prepare(`SELECT k, v FROM portal_kv_store WHERE k IN (${ph})`).bind(...cKeys).all();
    const map = {};
    for (const cr of ((cres && cres.results) || [])) map[cr.k] = cr.v;
    let joined = "";
    for (let ci = 0; ci < n; ci++) {
      const part = map[key + "#__chunk_" + ci];
      if (typeof part !== "string") return rawVal;
      joined += part;
    }
    return joined;
  } catch {
    return rawVal;
  }
}

function buildGroupLabelFromMaster(groupRaw, sectionRaw, cm12Obj, groupMasterObj, defaultStd = "12") {
  let gCode = String(groupRaw || "").trim();
  const sec = String(sectionRaw || "").trim();

  // Try resolving section -> group from cm12 metadata if student record lacks group
  if (!gCode && cm12Obj && typeof cm12Obj === "object" && sec) {
    const secSources = [cm12Obj.sections, cm12Obj.sectionMap, cm12Obj.groups, cm12Obj.classes];
    for (const src of secSources) {
      if (!src) continue;
      if (Array.isArray(src)) {
        const hit = src.find((x) => x && (String(x.secId || x.section || x.id || x.name || "").trim().toUpperCase() === sec.toUpperCase()));
        if (hit) {
          gCode = String(hit.groupName || hit.group || hit.groupCode || hit.stream || hit.label || "").trim();
          if (gCode) break;
        }
      } else if (typeof src === "object") {
        const hit = src[sec] || src[sec.toUpperCase()];
        if (hit && typeof hit === "object") {
          gCode = String(hit.groupName || hit.group || hit.groupCode || hit.stream || hit.label || "").trim();
          if (gCode) break;
        } else if (typeof hit === "string" && hit.trim()) {
          gCode = hit.trim();
          break;
        }
      }
    }
  }

  // Resolve group code via CEOSVG_HSS_GROUP_MASTER_V1 if available
  let gName = gCode;
  if (gCode && groupMasterObj) {
    if (Array.isArray(groupMasterObj)) {
      const gm = groupMasterObj.find((g) => g && (String(g.code || g.groupCode || g.id || "").trim() === gCode));
      if (gm) gName = String(gm.shortName || gm.name || gm.groupName || gm.label || gCode).trim();
    } else if (typeof groupMasterObj === "object") {
      const gm = groupMasterObj[gCode];
      if (typeof gm === "string" && gm.trim()) gName = gm.trim();
      else if (gm && typeof gm === "object") gName = String(gm.shortName || gm.name || gm.groupName || gm.label || gCode).trim();
    }
  }

  const stdPrefix = /^(9|10|11|12)$/.test(String(defaultStd || "").trim()) ? String(defaultStd).trim() : "12";
  const stdTitle = stdPrefix + "th Std";

  if (gName && sec && !gName.toLowerCase().includes(sec.toLowerCase())) {
    const hasStd = /^(9|10|11|12)\b/.test(gName);
    return (hasStd ? `${gName} (${sec})` : `${stdPrefix} - ${gName} (${sec})`).slice(0, 60);
  }
  if (gName) {
    const hasStd = /^(9|10|11|12)\b/.test(gName);
    return (hasStd ? gName : `${stdPrefix} - ${gName}`).slice(0, 60);
  }
  if (sec) return (`${stdPrefix} - Sec ${sec}`).slice(0, 60);
  return stdTitle;
}

function findEmisInStudentCollection(col, targetEmis) {
  if (!col) return null;
  const arr = Array.isArray(col) ? col : (typeof col === "object" ? Object.values(col) : []);
  for (const s of arr) {
    if (!s || typeof s !== "object") continue;
    const rawEmis = String(s.emisId ?? s.emis ?? s.emis_id ?? s.EMIS_ID ?? s.studentEmis ?? "").replace(/\D/g, "");
    if (rawEmis === targetEmis) return s;
  }
  return null;
}


const STU_EMIS_YOB_RE = /^\d{4}@(19|20)\d{2}$/;

function extractDobYearFromValue(raw) {
  if (raw == null) return "";
  if (typeof raw === "number" && raw > 20000 && raw < 60000) {
    // Excel serial date
    const dt = new Date(Math.round((raw - 25569) * 86400 * 1000));
    if (!Number.isNaN(dt.getTime())) {
      const yr = dt.getUTCFullYear();
      if (yr >= 1995 && yr <= 2020) return String(yr);
    }
  }
  const s = String(raw).trim();
  if (!s) return "";
  const m = s.match(/(19\d{2}|20\d{2})/);
  return m ? m[1] : "";
}

function formatDobDisplayValue(raw) {
  if (raw == null) return "";
  if (typeof raw === "number" && raw > 20000 && raw < 60000) {
    const dt = new Date(Math.round((raw - 25569) * 86400 * 1000));
    if (!Number.isNaN(dt.getTime())) {
      const dd = String(dt.getUTCDate()).padStart(2, "0");
      const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
      return `${dd}-${mm}-${dt.getUTCFullYear()}`;
    }
  }
  const s = String(raw).trim();
  if (!s) return "";
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return `${iso[3].padStart(2, "0")}-${iso[2].padStart(2, "0")}-${iso[1]}`;
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) return `${dmy[1].padStart(2, "0")}-${dmy[2].padStart(2, "0")}-${dmy[3]}`;
  return s.slice(0, 20);
}

const PORTAL_SUBJ_LABEL_MAP = {
  tam: "தமிழ் (Tamil)", tamil: "தமிழ் (Tamil)", l1: "தமிழ் (Tamil)", lang: "தமிழ் (Tamil)", language: "தமிழ் (Tamil)",
  eng: "ஆங்கிலம் (English)", english: "ஆங்கிலம் (English)", l2: "ஆங்கிலம் (English)",
  mat: "கணிதம் (Maths)", math: "கணிதம் (Maths)", maths: "கணிதம் (Maths)", mathematics: "கணிதம் (Maths)",
  sci: "அறிவியல் (Science)", science: "அறிவியல் (Science)",
  soc: "சமூக அறிவியல் (Social)", social: "சமூக அறிவியல் (Social)", ss: "சமூக அறிவியல் (Social)", socialscience: "சமூக அறிவியல் (Social)",
  phy: "இயற்பியல் (Physics)", physics: "இயற்பியல் (Physics)",
  che: "வேதியியல் (Chemistry)", chem: "வேதியியல் (Chemistry)", chemistry: "வேதியியல் (Chemistry)",
  bio: "உயிரியல் (Biology)", biology: "உயிரியல் (Biology)",
  bot: "தாவரவியல் (Botany)", botany: "தாவரவியல் (Botany)",
  zoo: "விலங்கியல் (Zoology)", zoology: "விலங்கியல் (Zoology)",
  cs: "கணினி அறிவியல் (CS)", compsci: "கணினி அறிவியல் (CS)", computerscience: "கணினி அறிவியல் (CS)",
  ca: "கணினிப் பயன்பாடு (CA)", compapp: "கணினிப் பயன்பாடு (CA)",
  acc: "கணக்குப்பதிவியல் (Accountancy)", accountancy: "கணக்குப்பதிவியல் (Accountancy)",
  com: "வணிகவியல் (Commerce)", commerce: "வணிகவியல் (Commerce)",
  eco: "பொருளியல் (Economics)", economics: "பொருளியல் (Economics)",
  bm: "வணிகக் கணிதம் (Bus. Maths)", busmaths: "வணிகக் கணிதம் (Bus. Maths)",
  his: "வரலாறு (History)", history: "வரலாறு (History)",
  geo: "புவியியல் (Geography)", geography: "புவியியல் (Geography)"
};

function classifyPortalTermKey(termKey, termObj) {
  const raw = `${termKey || ""} ${(termObj && (termObj.examName || termObj.termName || termObj.title || termObj.label || termObj.term)) || ""}`.toLowerCase();
  if (/half|hy\b|_hy|hy_|term[\s_-]*2|t2\b|அரையாண்டு/.test(raw)) {
    return { slot: "halfyearly", order: 3, label_ta: "அரையாண்டுத் தேர்வு", label_en: "Half-Yearly" };
  }
  if (/mid[\s_-]*2|mt[\s_-]*2|m2\b|2nd[\s_-]*mid|second[\s_-]*mid|இரண்டாம்\s*இடை|2-?ஆம்\s*இடை/.test(raw)) {
    return { slot: "midterm2", order: 2, label_ta: "2-ஆம் இடைப்பருவம்", label_en: "2nd Mid-Term" };
  }
  if (/quarter|qtr|term[\s_-]*1|t1\b|காலாண்டு/.test(raw)) {
    return { slot: "quarterly", order: 1, label_ta: "காலாண்டுத் தேர்வு", label_en: "Quarterly" };
  }
  if (/mid[\s_-]*1|mt[\s_-]*1|m1\b|1st[\s_-]*mid|முதல்\s*இடை/.test(raw)) {
    return { slot: "midterm1", order: 0, label_ta: "1-ஆம் இடைப்பருவம்", label_en: "1st Mid-Term" };
  }
  return { slot: "other_" + String(termKey || "exam").replace(/[^a-z0-9_]/gi, ""), order: 4, label_ta: String((termObj && (termObj.examName || termObj.title)) || termKey || "தேர்வு"), label_en: String(termKey || "Exam") };
}

function extractMarksFromPortalStudent(stuObj, termObj) {
  const subjects = [];
  const skipKeys = new Set([
    "emis", "emisid", "emis_id", "studentemis", "name", "nameen", "nameta", "studentname", "studentnameta",
    "dob", "dateofbirth", "date_of_birth", "birthdate", "gender", "sex", "std", "class", "classname",
    "section", "sec", "secid", "group", "groupname", "groupcode", "stream", "medium", "roll", "rollno",
    "regno", "fathername", "mothername", "mobile", "phone", "total", "tot", "grandtotal", "maxtotal",
    "maxmarks", "percent", "percentage", "pct", "avg", "average", "result", "status", "pass", "grade",
    "rank", "attendance", "remarks", "updatedat", "createdat", "id", "sno", "slno", "uno", "udise"
  ]);
  const termSubMeta = (termObj && (termObj.subjects || termObj.subjectList || termObj.subjectNames)) || null;
  const termMaxMarks = Number((termObj && (termObj.maxMark || termObj.maxMarks || termObj.subjectMax)) || 100) || 100;
  const subNameLookup = {};
  const subMaxLookup = {};
  if (Array.isArray(termSubMeta)) {
    termSubMeta.forEach((sm, idx) => {
      if (typeof sm === "string") {
        subNameLookup["s" + (idx + 1)] = sm;
        subNameLookup[sm.toLowerCase().replace(/[^a-z0-9]/g, "")] = sm;
      } else if (sm && typeof sm === "object") {
        const k = String(sm.key || sm.code || sm.id || ("s" + (idx + 1))).toLowerCase().replace(/[^a-z0-9]/g, "");
        const nm = String(sm.nameTa || sm.name || sm.label || sm.title || k).trim();
        subNameLookup[k] = nm;
        subNameLookup["s" + (idx + 1)] = nm;
        if (sm.max || sm.maxMark || sm.maxMarks) {
          subMaxLookup[k] = Number(sm.max || sm.maxMark || sm.maxMarks);
          subMaxLookup["s" + (idx + 1)] = Number(sm.max || sm.maxMark || sm.maxMarks);
        }
      }
    });
  } else if (termSubMeta && typeof termSubMeta === "object") {
    for (const [k, v] of Object.entries(termSubMeta)) {
      const ck = k.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (typeof v === "string") subNameLookup[ck] = v;
      else if (v && typeof v === "object") {
        subNameLookup[ck] = String(v.nameTa || v.name || v.label || k);
        if (v.max || v.maxMark) subMaxLookup[ck] = Number(v.max || v.maxMark);
      }
    }
  }

  function pushSubject(rawKey, rawVal, explicitMax) {
    if (rawVal === null || rawVal === undefined || rawVal === "") return;
    const ck = String(rawKey || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!ck || skipKeys.has(ck)) return;
    const isAbsent = typeof rawVal === "string" && /^(ab|abs|absent|a|-)$/i.test(rawVal.trim());
    const numVal = isAbsent ? null : Number(rawVal);
    if (!isAbsent && (Number.isNaN(numVal) || numVal < 0 || numVal > 200)) return;
    const label = subNameLookup[ck] || PORTAL_SUBJ_LABEL_MAP[ck] || String(rawKey).trim().toUpperCase();
    const maxM = Number(explicitMax || subMaxLookup[ck] || termMaxMarks || 100);
    subjects.push({ key: ck, label, mark: isAbsent ? null : numVal, absent: isAbsent, max: maxM });
  }

  const marksSrc = stuObj.marks || stuObj.scores || stuObj.subjectMarks || stuObj.subjects;
  if (Array.isArray(marksSrc)) {
    marksSrc.forEach((item, idx) => {
      if (item && typeof item === "object") {
        pushSubject(item.code || item.subject || item.name || ("s" + (idx + 1)), item.mark ?? item.score ?? item.marks ?? item.obtained, item.max ?? item.maxMark);
      } else {
        pushSubject("s" + (idx + 1), item);
      }
    });
  } else if (marksSrc && typeof marksSrc === "object") {
    for (const [k, v] of Object.entries(marksSrc)) {
      if (v && typeof v === "object") {
        pushSubject(k, v.mark ?? v.score ?? v.marks ?? v.obtained ?? v.total, v.max ?? v.maxMark);
      } else {
        pushSubject(k, v);
      }
    }
  }

  if (!subjects.length) {
    for (const [k, v] of Object.entries(stuObj)) {
      const ck = k.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (PORTAL_SUBJ_LABEL_MAP[ck] || /^s[1-6]$/.test(ck) || /^sub[1-6]$/.test(ck)) {
        pushSubject(k, v);
      }
    }
  }

  const validMarks = subjects.filter((s) => typeof s.mark === "number");
  const computedTotal = validMarks.reduce((a, s) => a + s.mark, 0);
  const computedMax = subjects.reduce((a, s) => a + (s.max || 100), 0) || (subjects.length * 100);
  const total = Number.isFinite(Number(stuObj.total ?? stuObj.tot ?? stuObj.grandTotal)) && Number(stuObj.total ?? stuObj.tot ?? stuObj.grandTotal) > 0
    ? Number(stuObj.total ?? stuObj.tot ?? stuObj.grandTotal)
    : computedTotal;
  const maxTotal = Number(stuObj.maxTotal ?? stuObj.maxMarks) || computedMax || (subjects.length ? subjects.length * 100 : 500);
  const pct = maxTotal > 0 ? Math.round((total / maxTotal) * 1000) / 10 : 0;

  return { subjects, total: Math.round(total * 10) / 10, max_total: maxTotal, pct };
}

async function fetchStudentPortalProfileAndMarks(portalDb, db, targetEmis, schoolUdise = "") {
  const cleanEmis = String(targetEmis || "").replace(/\D/g, "");
  if (!portalDb || !cleanEmis) return null;

  let schoolUno = "";
  let schoolName = "";
  let blockName = "";
  let resolvedUdise = String(schoolUdise || "").trim();

  if (db && resolvedUdise) {
    const scRow = await db.prepare("SELECT uno, udise, school_name_en, block_name FROM schools WHERE udise = ? LIMIT 1").bind(resolvedUdise).first().catch(() => null);
    if (scRow) {
      schoolUno = String(scRow.uno || "").trim();
      schoolName = String(scRow.school_name_en || "").trim();
      blockName = String(scRow.block_name || "").trim();
    }
  }

  async function loadSchoolPackets(uNo) {
    const cleanUno = String(uNo || "").trim();
    if (!cleanUno) return { cm10: null, cm12: null, terms: [] };
    const nodeKey = "ceosvg_live/exam_result_analysis_by_uno/" + cleanUno;
    const nodeRow = await portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind(nodeKey).first().catch(() => null);
    let cm10 = null, cm12 = null;
    const terms = [];
    if (nodeRow && typeof nodeRow.v === "string" && nodeRow.v.length > 0) {
      if (nodeRow.v.charCodeAt(0) === 123 && nodeRow.v.indexOf("__ceosvgSplit") !== -1) {
        const splitPref = "ceosvg_live/ra_split/" + cleanUno + "/";
        const sres = await portalDb.prepare(
          "SELECT k, v FROM portal_kv_store WHERE k >= ? AND k < ? AND k NOT LIKE '%#__chunk_%'"
        ).bind(splitPref, portalD1PrefixEnd(splitPref)).all().catch(() => ({ results: [] }));
        for (const r of ((sres && sres.results) || [])) {
          const sub = String(r.k || "").slice(splitPref.length);
          const fullVal = await resolvePortalChunkedVal(portalDb, r.k, r.v);
          let parsed = null;
          try { parsed = JSON.parse(fullVal); } catch {}
          if (!parsed || typeof parsed !== "object") continue;
          if (sub === "cm10") cm10 = parsed;
          else if (sub === "cm12") cm12 = parsed;
          else if (sub.startsWith("term/")) terms.push({ key: sub.slice(5), obj: parsed });
        }
      } else {
        const fullVal = await resolvePortalChunkedVal(portalDb, nodeKey, nodeRow.v);
        let pkt = null;
        try { pkt = JSON.parse(fullVal); } catch {}
        if (pkt && typeof pkt === "object") {
          cm10 = pkt.cm10 || pkt.classMaster10 || null;
          cm12 = pkt.cm12 || pkt.classMaster12 || null;
          const tmap = (pkt.terms && typeof pkt.terms === "object") ? pkt.terms : {};
          for (const tk of Object.keys(tmap)) {
            if (tmap[tk] && typeof tmap[tk] === "object") terms.push({ key: tk, obj: tmap[tk] });
          }
        }
      }
    }
    return { cm10, cm12, terms };
  }

  let pkt = schoolUno ? await loadSchoolPackets(schoolUno) : { cm10: null, cm12: null, terms: [] };

  // Fallback: discover uNo directly from PORTAL_DB by searching EMIS
  let hasAnyHit = false;
  if (pkt.cm10 && findEmisInStudentCollection(pkt.cm10.students || pkt.cm10.roster || pkt.cm10.list, cleanEmis)) hasAnyHit = true;
  if (!hasAnyHit && pkt.cm12 && findEmisInStudentCollection(pkt.cm12.students || pkt.cm12.roster || pkt.cm12.list, cleanEmis)) hasAnyHit = true;
  if (!hasAnyHit) {
    for (const t of pkt.terms) {
      if (findEmisInStudentCollection(t.obj.students, cleanEmis)) { hasAnyHit = true; break; }
    }
  }

  if (!hasAnyHit) {
    const likePat = "%" + cleanEmis + "%";
    const [splitHits, raHits] = await Promise.all([
      portalDb.prepare("SELECT k FROM portal_kv_store WHERE k >= ? AND k < ? AND v LIKE ? LIMIT 8")
        .bind("ceosvg_live/ra_split/", "ceosvg_live/ra_split0", likePat).all().catch(() => ({ results: [] })),
      portalDb.prepare("SELECT k FROM portal_kv_store WHERE k >= ? AND k < ? AND v LIKE ? LIMIT 4")
        .bind("ceosvg_live/exam_result_analysis_by_uno/", "ceosvg_live/exam_result_analysis_by_uno0", likePat).all().catch(() => ({ results: [] }))
    ]);
    let discoveredUno = "";
    for (const r of ((splitHits && splitHits.results) || [])) {
      const m = String(r.k || "").match(/^ceosvg_live\/ra_split\/([^/#]+)\//);
      if (m && m[1]) { discoveredUno = m[1]; break; }
    }
    if (!discoveredUno) {
      for (const r of ((raHits && raHits.results) || [])) {
        const m = String(r.k || "").match(/^ceosvg_live\/exam_result_analysis_by_uno\/([^/#]+)/);
        if (m && m[1]) { discoveredUno = m[1]; break; }
      }
    }
    if (discoveredUno) {
      schoolUno = discoveredUno;
      pkt = await loadSchoolPackets(schoolUno);
      if (db) {
        const scRow2 = await db.prepare("SELECT uno, udise, school_name_en, block_name FROM schools WHERE uno = ? LIMIT 1").bind(schoolUno).first().catch(() => null);
        if (scRow2) {
          resolvedUdise = resolvedUdise || String(scRow2.udise || "").trim();
          schoolName = schoolName || String(scRow2.school_name_en || "").trim();
          blockName = blockName || String(scRow2.block_name || "").trim();
        }
      }
    }
  }

  const gmRow = await portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind("ceosvg_live/stores/CEOSVG_HSS_GROUP_MASTER_V1").first().catch(() => null);
  let groupMaster = null;
  if (gmRow && gmRow.v) { try { groupMaster = JSON.parse(gmRow.v); } catch {} }

  const profileCandidates = [];
  if (pkt.cm12) {
    const h = findEmisInStudentCollection(pkt.cm12.students || pkt.cm12.roster || pkt.cm12.list, cleanEmis);
    if (h) profileCandidates.push({ std: "12", cm: pkt.cm12, obj: h });
  }
  if (pkt.cm10) {
    const h = findEmisInStudentCollection(pkt.cm10.students || pkt.cm10.roster || pkt.cm10.list, cleanEmis);
    if (h) profileCandidates.push({ std: "10", cm: pkt.cm10, obj: h });
  }

  const termResultsBySlot = new Map();
  for (const t of pkt.terms) {
    const hit = findEmisInStudentCollection(t.obj.students, cleanEmis);
    if (!hit) continue;
    const stdGuess = (String(t.key).includes("10") || String(t.obj.std || t.obj.className || "").includes("10")) ? "10" : "12";
    profileCandidates.push({ std: stdGuess, cm: stdGuess === "10" ? pkt.cm10 : pkt.cm12, obj: hit });
    const cls = classifyPortalTermKey(t.key, t.obj);
    const mInfo = extractMarksFromPortalStudent(hit, t.obj);
    if (!mInfo.subjects.length && !mInfo.total) continue;
    const prev = termResultsBySlot.get(cls.slot);
    if (!prev || mInfo.subjects.length >= prev.subjects.length) {
      termResultsBySlot.set(cls.slot, {
        slot: cls.slot,
        order: cls.order,
        term_key: t.key,
        label_ta: cls.label_ta,
        label_en: cls.label_en,
        total: mInfo.total,
        max_total: mInfo.max_total,
        pct: mInfo.pct,
        subjects: mInfo.subjects,
        updated_at: String(t.obj.updatedAt || "")
      });
    }
  }

  if (!profileCandidates.length) return null;

  // Merge profile fields across all records (prefer non-empty DOB, name, etc.)
  let nameEn = "", nameTa = "", dobRaw = "", gender = "", section = "", groupRaw = "", medium = "", fatherName = "", std = "10";
  let cmRef = null;
  for (const c of profileCandidates) {
    const o = c.obj;
    if (!nameEn) nameEn = String(o.nameEn ?? o.name ?? o.studentName ?? "").trim();
    if (!nameTa) nameTa = String(o.nameTa ?? o.studentNameTa ?? "").trim();
    if (!dobRaw) dobRaw = o.dob ?? o.DOB ?? o.dateOfBirth ?? o.date_of_birth ?? o.birthDate ?? o.birth_date ?? o.stuDob ?? o.studentDob ?? "";
    if (!gender) gender = String(o.gender ?? o.sex ?? "").trim();
    if (!section) section = String(o.section ?? o.sec ?? o.secId ?? "").trim();
    if (!groupRaw) groupRaw = String(o.groupName ?? o.group ?? o.groupCode ?? o.stream ?? o.classGroup ?? "").trim();
    if (!medium) medium = String(o.medium ?? o.med ?? "").trim();
    if (!fatherName) fatherName = String(o.fatherName ?? o.father_name ?? o.parentName ?? "").trim();
    if (c.std) std = c.std;
    if (!cmRef && c.cm) cmRef = c.cm;
  }

  const birthYear = extractDobYearFromValue(dobRaw);
  const dobDisplay = formatDobDisplayValue(dobRaw);
  const classGroup = buildGroupLabelFromMaster(groupRaw, section, cmRef, groupMaster, std);
  const termsSorted = Array.from(termResultsBySlot.values()).sort((a, b) => a.order - b.order);

  return {
    emis_id: cleanEmis,
    name: (nameEn || nameTa || "Student").slice(0, 100),
    name_ta: nameTa,
    dob: dobDisplay,
    birth_year: birthYear,
    gender,
    std,
    section,
    class_group: classGroup,
    medium,
    father_name: fatherName,
    school_uno: schoolUno,
    school_udise: resolvedUdise,
    school_name: schoolName,
    block_name: blockName,
    terms: termsSorted
  };
}

async function lookup12thStudentInPortalDb(portalDb, uNo, targetEmis) {
  const cleanUno = String(uNo || "").trim();
  if (!portalDb || !cleanUno) return null;

  const nodeKey = "ceosvg_live/exam_result_analysis_by_uno/" + cleanUno;
  const [nodeRow, gmRow] = await Promise.all([
    portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind(nodeKey).first().catch(() => null),
    portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind("ceosvg_live/stores/CEOSVG_HSS_GROUP_MASTER_V1").first().catch(() => null)
  ]);

  let groupMaster = null;
  if (gmRow && gmRow.v) {
    try { groupMaster = JSON.parse(gmRow.v); } catch {}
  }

  let cm12Obj = null;
  const candidateTerms = []; // { priority, key, obj }

  if (nodeRow && typeof nodeRow.v === "string" && nodeRow.v.length > 0) {
    if (nodeRow.v.charCodeAt(0) === 123 && nodeRow.v.indexOf("__ceosvgSplit") !== -1) {
      // Split RA format: ceosvg_live/ra_split/{uNo}/cm12 and /term/*
      const splitPref = "ceosvg_live/ra_split/" + cleanUno + "/";
      const sres = await portalDb.prepare(
        "SELECT k, v FROM portal_kv_store WHERE k >= ? AND k < ? AND k NOT LIKE '%#__chunk_%'"
      ).bind(splitPref, portalD1PrefixEnd(splitPref)).all().catch(() => ({ results: [] }));
      for (const r of ((sres && sres.results) || [])) {
        const sub = String(r.k || "").slice(splitPref.length);
        if (sub === "cm10") continue;
        const fullVal = await resolvePortalChunkedVal(portalDb, r.k, r.v);
        let parsed = null;
        try { parsed = JSON.parse(fullVal); } catch {}
        if (!parsed || typeof parsed !== "object") continue;
        if (sub === "cm12") {
          cm12Obj = parsed;
        } else if (sub.startsWith("term/")) {
          const tk = sub.slice(5);
          const is12 = tk.includes("12") || String(parsed.std || parsed.className || "").includes("12");
          candidateTerms.push({ priority: is12 ? 1 : 2, key: tk, obj: parsed });
        }
      }
    } else {
      // Legacy non-split RA packet
      const fullVal = await resolvePortalChunkedVal(portalDb, nodeKey, nodeRow.v);
      let pkt = null;
      try { pkt = JSON.parse(fullVal); } catch {}
      if (pkt && typeof pkt === "object") {
        cm12Obj = pkt.cm12 || pkt.classMaster12 || null;
        const terms = (pkt.terms && typeof pkt.terms === "object") ? pkt.terms : {};
        for (const tk of Object.keys(terms)) {
          const tObj = terms[tk];
          if (!tObj || typeof tObj !== "object") continue;
          const is12 = tk.includes("12") || String(tObj.std || tObj.className || "").includes("12");
          candidateTerms.push({ priority: is12 ? 1 : 2, key: tk, obj: tObj });
        }
      }
    }
  }

  // Sort: 12th terms first, newest updatedAt first
  candidateTerms.sort((a, b) => (a.priority - b.priority) || String(b.obj.updatedAt || "").localeCompare(String(a.obj.updatedAt || "")));

  let foundStu = null;
  let foundTermKey = "";

  // 1) Search 12th terms first
  for (const t of candidateTerms) {
    if (t.priority !== 1) continue;
    const hit = findEmisInStudentCollection(t.obj.students, targetEmis);
    if (hit) { foundStu = hit; foundTermKey = t.key; break; }
  }
  // 2) Search cm12 student roster if present
  if (!foundStu && cm12Obj) {
    foundStu = findEmisInStudentCollection(cm12Obj.students || cm12Obj.roster || cm12Obj.list, targetEmis);
    if (foundStu) foundTermKey = "cm12";
  }
  // 3) Fallback to any remaining terms (in case termKey didn't contain "12")
  if (!foundStu) {
    for (const t of candidateTerms) {
      if (t.priority === 1) continue;
      const hit = findEmisInStudentCollection(t.obj.students, targetEmis);
      if (hit) { foundStu = hit; foundTermKey = t.key; break; }
    }
  }

  if (!foundStu) return null;

  const nameEn = String(foundStu.nameEn ?? foundStu.name ?? foundStu.studentName ?? "").trim();
  const nameTa = String(foundStu.nameTa ?? foundStu.studentNameTa ?? "").trim();
  const displayName = (nameEn || nameTa).slice(0, 100);
  const section = String(foundStu.section ?? foundStu.sec ?? foundStu.secId ?? "").trim();
  const groupRaw = foundStu.groupName ?? foundStu.group ?? foundStu.groupCode ?? foundStu.stream ?? foundStu.classGroup ?? "";
  const classGroup = buildGroupLabelFromMaster(groupRaw, section, cm12Obj, groupMaster);

  return {
    emis_id: targetEmis,
    name: displayName,
    name_ta: nameTa,
    section,
    class_group: classGroup,
    source_term: foundTermKey
  };
}

function detectTermStd(termKey, termObj, fallbackStd) {
  const tk = String(termKey || "").toLowerCase();
  const s = String((termObj && (termObj.std || termObj.className || termObj.class)) || "").trim();
  const m = s.match(/\b(12|11|10|9)\b/) || tk.match(/(?:^|[^0-9])(12|11|10|9)(?:[^0-9]|$)/);
  return m ? m[1] : fallbackStd;
}

async function listAll12thStudentsInPortalDb(portalDb, uNo, schoolLevel = "", requestedStd = "") {
  const cleanUno = String(uNo || "").trim();
  if (!portalDb || !cleanUno) return { students: [], primaryStd: "12" };

  const lvl = String(schoolLevel || "").trim().toUpperCase();
  const isHighOrMid = (lvl === "HS" || lvl === "MS");
  const defaultStd = isHighOrMid ? "10" : "12";

  const nodeKey = "ceosvg_live/exam_result_analysis_by_uno/" + cleanUno;
  const [nodeRow, gmRow] = await Promise.all([
    portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind(nodeKey).first().catch(() => null),
    portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind("ceosvg_live/stores/CEOSVG_HSS_GROUP_MASTER_V1").first().catch(() => null)
  ]);

  let groupMaster = null;
  if (gmRow && gmRow.v) {
    try { groupMaster = JSON.parse(gmRow.v); } catch {}
  }

  let cm12Obj = null;
  let cm10Obj = null;
  const term12List = [];
  const term11List = [];
  const term10List = [];
  const term9List = [];
  const otherTermList = [];

  function pushTerm(tk, parsed) {
    const std = detectTermStd(tk, parsed, defaultStd);
    if (std === "12") term12List.push({ key: tk, obj: parsed, std: "12" });
    else if (std === "11") term11List.push({ key: tk, obj: parsed, std: "11" });
    else if (std === "10") term10List.push({ key: tk, obj: parsed, std: "10" });
    else if (std === "9") term9List.push({ key: tk, obj: parsed, std: "9" });
    else otherTermList.push({ key: tk, obj: parsed, std: defaultStd });
  }

  if (nodeRow && typeof nodeRow.v === "string" && nodeRow.v.length > 0) {
    if (nodeRow.v.charCodeAt(0) === 123 && nodeRow.v.indexOf("__ceosvgSplit") !== -1) {
      const splitPref = "ceosvg_live/ra_split/" + cleanUno + "/";
      const sres = await portalDb.prepare(
        "SELECT k, v FROM portal_kv_store WHERE k >= ? AND k < ? AND k NOT LIKE '%#__chunk_%'"
      ).bind(splitPref, portalD1PrefixEnd(splitPref)).all().catch(() => ({ results: [] }));
      for (const r of ((sres && sres.results) || [])) {
        const sub = String(r.k || "").slice(splitPref.length);
        const fullVal = await resolvePortalChunkedVal(portalDb, r.k, r.v);
        let parsed = null;
        try { parsed = JSON.parse(fullVal); } catch {}
        if (!parsed || typeof parsed !== "object") continue;
        if (sub === "cm12") cm12Obj = parsed;
        else if (sub === "cm10") cm10Obj = parsed;
        else if (sub.startsWith("term/")) pushTerm(sub.slice(5), parsed);
      }
    } else {
      const fullVal = await resolvePortalChunkedVal(portalDb, nodeKey, nodeRow.v);
      let pkt = null;
      try { pkt = JSON.parse(fullVal); } catch {}
      if (pkt && typeof pkt === "object") {
        cm12Obj = pkt.cm12 || pkt.classMaster12 || null;
        cm10Obj = pkt.cm10 || pkt.classMaster || null;
        const terms = (pkt.terms && typeof pkt.terms === "object") ? pkt.terms : {};
        for (const tk of Object.keys(terms)) {
          const tObj = terms[tk];
          if (tObj && typeof tObj === "object") pushTerm(tk, tObj);
        }
      }
    }
  }

  const sortByUpdated = (a, b) => String(b.obj.updatedAt || "").localeCompare(String(a.obj.updatedAt || ""));
  term12List.sort(sortByUpdated);
  term11List.sort(sortByUpdated);
  term10List.sort(sortByUpdated);
  term9List.sort(sortByUpdated);

  const byEmis = new Map();
  let detectedPrimaryStd = defaultStd;

  function ingestStudents(col, stdVal, cmObj) {
    if (!col) return;
    const arr = Array.isArray(col) ? col : (typeof col === "object" ? Object.values(col) : []);
    for (const s of arr) {
      if (!s || typeof s !== "object") continue;
      const emis = String(s.emisId ?? s.emis ?? s.emis_id ?? s.EMIS_ID ?? s.studentEmis ?? "").replace(/\D/g, "");
      if (!EMIS_RE.test(emis) || byEmis.has(emis)) continue;
      const nameEn = String(s.nameEn ?? s.name ?? s.studentName ?? "").trim();
      const nameTa = String(s.nameTa ?? s.studentNameTa ?? "").trim();
      const displayName = (nameEn || nameTa).slice(0, 100);
      if (!displayName) continue;
      const section = String(s.section ?? s.sec ?? s.secId ?? "").trim();
      const groupRaw = s.groupName ?? s.group ?? s.groupCode ?? s.stream ?? s.classGroup ?? "";
      const classGroup = buildGroupLabelFromMaster(groupRaw, section, cmObj, groupMaster, stdVal);
      byEmis.set(emis, { emis_id: emis, name: displayName, name_ta: nameTa, section, std: stdVal, class_group: classGroup });
    }
  }

  const reqStd = String(requestedStd || "").trim().toLowerCase();
  if (reqStd === "10") {
    for (const t of term10List) ingestStudents(t.obj.students, "10", cm10Obj);
    if (cm10Obj) ingestStudents(cm10Obj.students || cm10Obj.roster || cm10Obj.list, "10", cm10Obj);
    detectedPrimaryStd = "10";
  } else if (reqStd === "11") {
    for (const t of term11List) ingestStudents(t.obj.students, "11", cm12Obj);
    detectedPrimaryStd = "11";
  } else if (reqStd === "12") {
    for (const t of term12List) ingestStudents(t.obj.students, "12", cm12Obj);
    if (cm12Obj) ingestStudents(cm12Obj.students || cm12Obj.roster || cm12Obj.list, "12", cm12Obj);
    detectedPrimaryStd = "12";
  } else if (reqStd === "all") {
    for (const t of term10List) ingestStudents(t.obj.students, "10", cm10Obj);
    if (cm10Obj) ingestStudents(cm10Obj.students || cm10Obj.roster || cm10Obj.list, "10", cm10Obj);
    for (const t of term11List) ingestStudents(t.obj.students, "11", cm12Obj);
    for (const t of term12List) ingestStudents(t.obj.students, "12", cm12Obj);
    if (cm12Obj) ingestStudents(cm12Obj.students || cm12Obj.roster || cm12Obj.list, "12", cm12Obj);
    detectedPrimaryStd = "10-12";
  } else if (isHighOrMid) {
    for (const t of term10List) ingestStudents(t.obj.students, "10", cm10Obj);
    if (cm10Obj) ingestStudents(cm10Obj.students || cm10Obj.roster || cm10Obj.list, "10", cm10Obj);
    for (const t of term9List) ingestStudents(t.obj.students, "9", cm10Obj);
    if (byEmis.size === 0) {
      for (const t of otherTermList) ingestStudents(t.obj.students, "10", cm10Obj);
    }
    detectedPrimaryStd = "10";
  } else {
    for (const t of term12List) ingestStudents(t.obj.students, "12", cm12Obj);
    if (cm12Obj) ingestStudents(cm12Obj.students || cm12Obj.roster || cm12Obj.list, "12", cm12Obj);
    if (byEmis.size === 0 && term11List.length) {
      for (const t of term11List) ingestStudents(t.obj.students, "11", cm12Obj);
      detectedPrimaryStd = "11";
    }
    if (byEmis.size === 0 && (term10List.length || cm10Obj)) {
      for (const t of term10List) ingestStudents(t.obj.students, "10", cm10Obj);
      if (cm10Obj) ingestStudents(cm10Obj.students || cm10Obj.roster || cm10Obj.list, "10", cm10Obj);
      detectedPrimaryStd = "10";
    }
    if (byEmis.size === 0) {
      for (const t of otherTermList) ingestStudents(t.obj.students, defaultStd, cm12Obj || cm10Obj);
    }
  }

  return {
    students: Array.from(byEmis.values()).sort((a, b) => a.name.localeCompare(b.name)),
    primaryStd: detectedPrimaryStd,
    cm10: cm10Obj,
    cm12: cm12Obj
  };
}

async function handleSchoolPortalStudentsList(request, env) {
  if (request.method !== "GET") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || session.role !== "school" || !session.udise) {
    return jsonResponse({ ok: false, error: "Unauthorized school session." }, 401);
  }

  const scRow = await env.DB.prepare("SELECT uno, school_name_en, level FROM schools WHERE udise = ?").bind(session.udise).first();
  const schoolUno = String((scRow && scRow.uno) || session.uno || "").trim();
  const schoolLevel = String((scRow && scRow.level) || (session.level) || "").trim().toUpperCase();
  const fallbackStd = (schoolLevel === "HS" || schoolLevel === "MS") ? "10" : "12";

  if (!env.PORTAL_DB || !schoolUno) {
    return jsonResponse({
      ok: true,
      portal_db_bound: !!env.PORTAL_DB,
      school_uno: schoolUno,
      school_level: schoolLevel,
      primary_std: fallbackStd,
      count: 0,
      students: []
    });
  }

  const [portalRes, existingRes] = await Promise.all([
    listAll12thStudentsInPortalDb(env.PORTAL_DB, schoolUno, schoolLevel, String(new URL(request.url).searchParams.get("std") || "").trim()),
    env.DB.prepare("SELECT id, COALESCE(NULLIF(emis_id,''), mobile) AS emis_id, name, class_group FROM students WHERE school_udise = ?").bind(session.udise).all()
  ]);

  const regMap = new Map();
  for (const ex of ((existingRes && existingRes.results) || [])) {
    regMap.set(String(ex.emis_id || ""), ex);
  }

  const portalList = (portalRes && portalRes.students) || [];
  const enriched = portalList.map((st) => {
    const ex = regMap.get(st.emis_id);
    return {
      emis_id: st.emis_id,
      name: st.name,
      class_group: st.class_group,
      section: st.section,
      std: st.std || fallbackStd,
      already_registered: !!ex,
      existing_student_id: ex ? ex.id : 0
    };
  });

  return jsonResponse({
    ok: true,
    portal_db_bound: true,
    school_uno: schoolUno,
    school_level: schoolLevel,
    primary_std: (portalRes && portalRes.primaryStd) || fallbackStd,
    count: enriched.length,
    students: enriched
  });
}

async function handleSchoolPortalStudentLookup(request, env) {
  if (request.method !== "GET") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || session.role !== "school" || !session.udise) {
    return jsonResponse({ ok: false, error: "Unauthorized school session." }, 401);
  }

  const url = new URL(request.url);
  const emis = String(url.searchParams.get("emis") || "").replace(/\D/g, "").trim();
  if (!EMIS_RE.test(emis)) {
    return jsonResponse({ ok: false, error: "சரியான 10-இலக்க மாணவர் EMIS ID-ஐ உள்ளிடவும் (10-digit EMIS ID required)." }, 400);
  }

  // 1) Check if already registered in cg_ceosvg_db (prevent duplicates!)
  const existing = await env.DB.prepare(
    "SELECT id, COALESCE(NULLIF(emis_id,''), mobile) AS emis_id, name, class_group, school_udise, school_name, login_count FROM students WHERE emis_id = ? OR mobile = ? LIMIT 1"
  ).bind(emis, emis).first();

  if (existing) {
    const ownedBySchool = String(existing.school_udise || "") === String(session.udise || "");
    return jsonResponse({
      ok: true,
      already_registered: true,
      owned_by_school: ownedBySchool,
      existing_student: ownedBySchool
        ? {
            id: existing.id,
            emis_id: existing.emis_id,
            name: existing.name,
            class_group: existing.class_group || "",
            login_count: Number(existing.login_count || 0)
          }
        : {
            emis_id: existing.emis_id,
            name: existing.name,
            school_name: existing.school_name || "Another School"
          }
    });
  }

  // 2) Resolve school's U.No strictly from env.DB for this authenticated UDISE
  const scRow = await env.DB.prepare("SELECT uno, school_name_en, block_name FROM schools WHERE udise = ?").bind(session.udise).first();
  const schoolUno = String((scRow && scRow.uno) || session.uno || "").trim();

  if (!env.PORTAL_DB) {
    return jsonResponse({
      ok: true,
      already_registered: false,
      portal_db_bound: false,
      found: false,
      school_uno: schoolUno,
      message: "PORTAL_DB (ceosvg-portal-db) இணைக்கப்படவில்லை. மாணவர் பெயரை நேரடியாக உள்ளிட்டு கணக்கு உருவாக்கலாம்."
    });
  }

  if (!schoolUno) {
    return jsonResponse({
      ok: true,
      already_registered: false,
      portal_db_bound: true,
      found: false,
      school_uno: "",
      message: "இந்தப் பள்ளியின் U.No பதிவாகவில்லை. மாணவர் பெயரை நேரடியாக உள்ளிட்டு கணக்கு உருவாக்கலாம்."
    });
  }

  // 3) Strict school-scoped lookup in ceosvg-portal-db (only this school's uNo!)
  const match = await lookup12thStudentInPortalDb(env.PORTAL_DB, schoolUno, emis);
  return jsonResponse({
    ok: true,
    already_registered: false,
    portal_db_bound: true,
    school_uno: schoolUno,
    found: !!match,
    student: match || null
  });
}

async function handleSchoolCreateStudent(request, env) {
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || session.role !== "school" || !session.udise) {
    return jsonResponse({ ok: false, error: "Unauthorized school session." }, 401);
  }

  let body;
  try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON." }, 400); }

  const emis = String(body.emis_id || body.emis || "").replace(/\D/g, "").trim();
  const name = String(body.name || "").trim().slice(0, 100);
  const classGroup = String(body.class_group || "12th Std").trim().slice(0, 60);
  let pin = String(body.pin || "").trim();

  if (!EMIS_RE.test(emis)) {
    return jsonResponse({ ok: false, error: "சரியான 10-இலக்க EMIS ID தேவை (10-digit EMIS ID required)." }, 400);
  }
  if (name.length < 2) {
    return jsonResponse({ ok: false, error: "மாணவர் பெயரை உள்ளிடவும் (Student name required)." }, 400);
  }
  if (!pin) {
    pin = generateRandomDigits(4);
  } else if (!PIN_RE.test(pin)) {
    return jsonResponse({ ok: false, error: "PIN 4-இலக்க எண்ணாக இருக்க வேண்டும் (4-digit numeric PIN required)." }, 400);
  }

  // Duplicate guard
  const existing = await env.DB.prepare(
    "SELECT id, COALESCE(NULLIF(emis_id,''), mobile) AS emis_id, name, class_group, school_udise FROM students WHERE emis_id = ? OR mobile = ? LIMIT 1"
  ).bind(emis, emis).first();
  if (existing) {
    const ownedBySchool = String(existing.school_udise || "") === String(session.udise || "");
    return jsonResponse({
      ok: false,
      already_registered: true,
      owned_by_school: ownedBySchool,
      existing_student: ownedBySchool
        ? { id: existing.id, emis_id: existing.emis_id, name: existing.name, class_group: existing.class_group || "" }
        : { emis_id: existing.emis_id, name: existing.name },
      error: ownedBySchool
        ? "இந்த மாணவர் ஏற்கனவே பதிவு செய்யப்பட்டுள்ளார். 🔑 Reset PIN பயன்படுத்தவும்."
        : "இந்த EMIS ID வேறொரு பள்ளியில் ஏற்கனவே பதிவு செய்யப்பட்டுள்ளது."
    }, 409);
  }

  const scRow = await env.DB.prepare("SELECT uno, school_name_en, block_name FROM schools WHERE udise = ?").bind(session.udise).first();
  const schoolName = (scRow && scRow.school_name_en) || session.school_name || "";
  const blockName = (scRow && scRow.block_name) || session.block_name || "";
  const schoolUno = String((scRow && scRow.uno) || session.uno || "").trim();

  let assignedTeacherName = String(body.assigned_teacher_name || "").trim().slice(0, 80);
  let assignedTeacherMobile = String(body.assigned_teacher_mobile || "").replace(/\D/g, "").slice(-10);
  let assignedTeacherSubject = String(body.assigned_teacher_subject || "").trim().slice(0, 80);

  if (!assignedTeacherName) {
    try {
      const portalTeachers = env.PORTAL_DB && schoolUno ? await extractTeachersFromPortalDb(env.PORTAL_DB, schoolUno) : [];
      const regRes = await env.DB.prepare(
        "SELECT display_name AS name, username AS mobile, subject FROM portal_users WHERE role = 'teacher' AND school_udise = ? AND active = 1"
      ).bind(session.udise).all();
      const matched = autoMatchTeacherForStudent({ class_group: classGroup }, portalTeachers, (regRes && regRes.results) || []);
      if (matched) {
        assignedTeacherName = matched.name || "";
        assignedTeacherMobile = matched.mobile || "";
        assignedTeacherSubject = matched.subject || "";
      }
    } catch {}
  }

  const salt = generateSaltHex(16);
  const hash = await hashPin(pin, salt);

  const ins = await env.DB.prepare(
    `INSERT INTO students (mobile, emis_id, name, class_group, school_udise, school_name, block_name, assigned_teacher_name, assigned_teacher_mobile, assigned_teacher_subject, pin_hash, pin_salt, login_count, created_at, last_login_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, datetime('now'), datetime('now'))`
  ).bind(emis, emis, name, classGroup, session.udise, schoolName, blockName, assignedTeacherName, assignedTeacherMobile, assignedTeacherSubject, hash, salt).run();

  const newId = Number((ins && ins.meta && ins.meta.last_row_id) || 0);
  if (newId) {
    await env.DB.prepare("INSERT INTO login_logs (student_id, device_type, action) VALUES (?, ?, 'created_by_school')")
      .bind(newId, detectDeviceType(request)).run().catch(() => {});
  }

  return jsonResponse({
    ok: true,
    student_id: newId,
    student_name: name,
    emis_id: emis,
    class_group: classGroup,
    school_name: schoolName,
    assigned_teacher: assignedTeacherName ? { name: assignedTeacherName, mobile: assignedTeacherMobile, subject: assignedTeacherSubject } : null,
    new_pin: pin
  });
}



// =========================================================================
// v5.05: EXACT PORTAL_DB TEACHERS + WHATSAPP EXTRACTOR (emis_staff_by_uno + school_extra/staffProfiles + cm10/cm12)
function clean10Digits(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  if (d.length === 10 && /^[6-9]/.test(d)) return d;
  if (d.length === 12 && d.startsWith("91") && /^[6-9]/.test(d.slice(2))) return d.slice(2);
  if (d.length > 10 && /^[6-9]/.test(d.slice(-10))) return d.slice(-10);
  return d.length === 10 ? d : "";
}

async function extractTeachersFromPortalDb(portalDb, uNo) {
  const cleanUno = String(uNo || "").trim();
  if (!portalDb || !cleanUno) return [];
  const byKey = new Map();
  const bySid = new Map();

  function upsertTeacher(rec) {
    const name = String(rec.name || "").replace(/\s+/g, " ").trim().slice(0, 90);
    if (!name || name.length < 2 || /^(select|none|nil|n\/a|-+|\d+)$/i.test(name)) return null;
    const staffId = String(rec.staff_id || "").trim().slice(0, 32);
    const mob = clean10Digits(rec.whatsapp || rec.mobile || "");
    const altMob = clean10Digits(rec.alt_mobile || "");
    let existing = (staffId && bySid.get(staffId)) || byKey.get(name.toLowerCase());
    if (!existing) {
      existing = {
        staff_id: staffId,
        name,
        name_ta: String(rec.name_ta || "").trim().slice(0, 90),
        desig: String(rec.desig || "").trim().slice(0, 60),
        subject: String(rec.subject || "").trim().slice(0, 60) || "Subject Teacher",
        class_taught: String(rec.class_taught || "").trim().slice(0, 40),
        std: String(rec.std || "").trim().slice(0, 20),
        section: String(rec.section || "").trim().slice(0, 15),
        mobile: mob,
        whatsapp: mob,
        alt_mobile: altMob,
        email: String(rec.email || "").trim().slice(0, 100),
        is_teaching: rec.is_teaching !== false
      };
      byKey.set(name.toLowerCase(), existing);
      if (staffId) bySid.set(staffId, existing);
    } else {
      if (staffId && !existing.staff_id) { existing.staff_id = staffId; bySid.set(staffId, existing); }
      if (rec.name_ta && !existing.name_ta) existing.name_ta = String(rec.name_ta).trim().slice(0, 90);
      if (rec.desig && (!existing.desig || existing.desig === "Subject Teacher")) existing.desig = String(rec.desig).trim().slice(0, 60);
      if (rec.subject && (!existing.subject || existing.subject === "Subject Teacher" || existing.subject === "-" || existing.subject === "General")) existing.subject = String(rec.subject).trim().slice(0, 60);
      if (rec.class_taught && (!existing.class_taught || existing.class_taught === "-")) existing.class_taught = String(rec.class_taught).trim().slice(0, 40);
      if (rec.std && !existing.std) existing.std = String(rec.std).trim().slice(0, 20);
      if (rec.section) {
        const sNew = String(rec.section).trim().toUpperCase();
        if (sNew) {
          const curList = String(existing.section || "").split(",").map(x => x.trim().toUpperCase()).filter(Boolean);
          if (!curList.includes(sNew)) { curList.push(sNew); existing.section = curList.join(",").slice(0, 60); }
        }
      }
      if (mob) { existing.whatsapp = mob; existing.mobile = mob; }
      if (altMob && !existing.alt_mobile) existing.alt_mobile = altMob;
      if (rec.email && !existing.email) existing.email = String(rec.email).trim().slice(0, 100);
      if (rec.is_teaching === true) existing.is_teaching = true;
    }
    return existing;
  }

  try {
    // 1) Parallel load exact portal.ceosvg.in keys (matches ceosvg_fb_cache_worker schema)
    const [metaRow, staffRow, staticStaffRow, extraRow, cm10Row, cm12Row] = await Promise.all([
      portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind("ceosvg_live/emis_staff_meta").first().catch(() => null),
      portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind("ceosvg_live/emis_staff_by_uno/" + cleanUno).first().catch(() => null),
      portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind("ceosvg_live/static_master/emis_staff_by_uno/" + cleanUno).first().catch(() => null),
      portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind("ceosvg_live/school_extra/" + cleanUno).first().catch(() => null),
      portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind("ceosvg_live/ra_split/" + cleanUno + "/cm10").first().catch(() => null),
      portalDb.prepare("SELECT v FROM portal_kv_store WHERE k = ?").bind("ceosvg_live/ra_split/" + cleanUno + "/cm12").first().catch(() => null)
    ]);

    let pool = [];
    if (metaRow && metaRow.v) {
      try {
        const metaObj = JSON.parse(await resolvePortalChunkedVal(portalDb, "ceosvg_live/emis_staff_meta", metaRow.v));
        if (Array.isArray(metaObj.pool)) pool = metaObj.pool;
      } catch {}
    }

    // Parse school_extra first to get removedStaffIds & staffProfiles (which contain school-updated WhatsApp numbers!)
    let removedSet = new Set();
    let staffProfiles = {};
    let extraObj = null;
    if (extraRow && extraRow.v) {
      try {
        const fullExtra = await resolvePortalChunkedVal(portalDb, "ceosvg_live/school_extra/" + cleanUno, extraRow.v);
        extraObj = JSON.parse(fullExtra);
        if (extraObj && extraObj.ebs2026) {
          if (Array.isArray(extraObj.ebs2026.removedStaffIds)) {
            removedSet = new Set(extraObj.ebs2026.removedStaffIds.map(x => String(x || "").trim()).filter(Boolean));
          }
          if (extraObj.ebs2026.staffProfiles && typeof extraObj.ebs2026.staffProfiles === "object") {
            staffProfiles = extraObj.ebs2026.staffProfiles;
          }
        }
      } catch {}
    }

    const pickProfilePhone = (p) => {
      if (!p || typeof p !== "object") return "";
      return clean10Digits(p.whatsapp || p.whatsappNo || p.whatsappNumber || p.wa || p.mobile || p.mobileNo || p.phone || p.contact || p.altMobile || "");
    };

    const parseCompactRows = (rawV, keyName) => {
      if (!rawV) return;
      let arr = [];
      try { arr = JSON.parse(rawV); } catch { return; }
      if (!Array.isArray(arr)) return;
      for (const r of arr) {
        if (!Array.isArray(r)) continue;
        const sid = String(r[1] || "").trim();
        if (sid && removedSet.has(sid)) continue;
        const isTeach = r[0] === 1;
        const desig = String(pool[r[3]] || (isTeach ? "BT ASSISTANT" : "NON-TEACHING")).trim();
        const subject = String(pool[r[7]] || (isTeach ? "General" : "-")).trim();
        const classTaught = String(pool[r[8]] || "").trim();
        // Keep teaching staff + HM / PG / BT / SG / PET
        const teachLike = isTeach || /teacher|assistant|master|headmaster|hm|pg|bt|sg|pet|lecturer|instructor/i.test(desig);
        if (!teachLike) continue;
        const prof = (sid && staffProfiles[sid]) ? staffProfiles[sid] : null;
        const profMob = pickProfilePhone(prof);
        const baseMob = clean10Digits(r[17] || r[18] || "");
        const stdHint = /11|12|higher|pg/i.test(classTaught + " " + desig) ? "11/12" : (/10|9|high|bt/i.test(classTaught + " " + desig) ? "10" : "10/12");
        upsertTeacher({
          staff_id: sid,
          name: (prof && prof.name) || r[2] || "",
          name_ta: (prof && prof.nameTa) || r[13] || "",
          desig: (prof && prof.desig) || desig,
          subject: (prof && prof.subject) || subject,
          class_taught: (prof && prof.classTaught) || classTaught,
          std: stdHint,
          mobile: profMob || baseMob,
          whatsapp: profMob || baseMob,
          alt_mobile: clean10Digits((prof && prof.altMobile) || r[18] || ""),
          email: (prof && prof.email) || r[16] || "",
          is_teaching: true
        });
      }
    };

    if (staffRow && staffRow.v) {
      parseCompactRows(await resolvePortalChunkedVal(portalDb, "ceosvg_live/emis_staff_by_uno/" + cleanUno, staffRow.v), "emis_staff_by_uno");
    }
    if (staticStaffRow && staticStaffRow.v) {
      parseCompactRows(await resolvePortalChunkedVal(portalDb, "ceosvg_live/static_master/emis_staff_by_uno/" + cleanUno, staticStaffRow.v), "static_master");
    }

    // 2) Merge school_extra staffProfiles (for any staff not in compact array) + addedStaff + ext.staff
    if (extraObj && typeof extraObj === "object") {
      const addedArr = [
        ...(Array.isArray(extraObj.ebs2026 && extraObj.ebs2026.addedStaff) ? extraObj.ebs2026.addedStaff : []),
        ...(Array.isArray(extraObj.staff) ? extraObj.staff : [])
      ];
      for (const st of addedArr) {
        if (!st || typeof st !== "object") continue;
        const sid = String(st.staffId || st.emisId || st.id || "").trim();
        if (sid && removedSet.has(sid)) continue;
        const desig = String(st.desig || st.designation || "").trim();
        const teachLike = st.isTeaching !== false && (!desig || !/watchman|sweeper|scavenger|night|record clerk|office assistant|oa\b|junior assistant|ja\b/i.test(desig));
        if (!teachLike) continue;
        const prof = (sid && staffProfiles[sid]) ? staffProfiles[sid] : null;
        const mob = pickProfilePhone(prof) || pickProfilePhone(st);
        const ct = String((prof && prof.classTaught) || st.classTaught || "").trim();
        const stdHint = /11|12|higher|pg/i.test(ct + " " + desig) ? "11/12" : (/10|9|high|bt/i.test(ct + " " + desig) ? "10" : "10/12");
        upsertTeacher({
          staff_id: sid,
          name: (prof && prof.name) || st.name || st.staffName || "",
          name_ta: (prof && prof.nameTa) || st.nameTa || "",
          desig: (prof && prof.desig) || desig || "Subject Teacher",
          subject: (prof && prof.subject) || st.subject || "Subject Teacher",
          class_taught: ct,
          std: stdHint,
          mobile: mob,
          whatsapp: mob,
          alt_mobile: clean10Digits((prof && prof.altMobile) || st.altMobile || ""),
          email: (prof && prof.email) || st.email || "",
          is_teaching: true
        });
      }
      // Overlay any remaining staffProfiles that have a name & mobile/whatsapp
      for (const [sid, prof] of Object.entries(staffProfiles)) {
        if (!prof || typeof prof !== "object" || removedSet.has(sid)) continue;
        const existing = bySid.get(sid);
        const mob = pickProfilePhone(prof);
        if (existing) {
          if (mob) { existing.whatsapp = mob; existing.mobile = mob; }
          if (prof.nameTa && !existing.name_ta) existing.name_ta = String(prof.nameTa).trim();
          if (prof.subject && existing.subject === "General") existing.subject = String(prof.subject).trim();
        } else if (prof.name && String(prof.name).trim().length >= 2) {
          const desig = String(prof.desig || prof.designation || "").trim();
          if (prof.isTeaching !== false && (!desig || !/watchman|sweeper|scavenger|office assistant|junior assistant/i.test(desig))) {
            upsertTeacher({
              staff_id: sid,
              name: prof.name,
              name_ta: prof.nameTa || "",
              desig: desig || "Subject Teacher",
              subject: prof.subject || "Subject Teacher",
              class_taught: prof.classTaught || "",
              std: /11|12|pg/i.test((prof.classTaught || "") + " " + desig) ? "11/12" : "10/12",
              mobile: mob,
              whatsapp: mob,
              email: prof.email || "",
              is_teaching: true
            });
          }
        }
      }
    }

    // 3) Enrich with Class/Section teacher assignments from cm10 / cm12
    const scanCm = (rawObj, defStd) => {
      if (!rawObj || typeof rawObj !== "object") return;
      const walk = (node, secHint, depth) => {
        if (!node || typeof node !== "object" || depth > 5) return;
        if (Array.isArray(node)) { for (const x of node) walk(x, secHint, depth + 1); return; }
        const curSec = String(node.section || node.secId || node.sec || secHint || "").trim();
        const tName = node.classTeacher || node.class_teacher || node.teacherName || node.teacher_name || "";
        if (typeof tName === "string" && tName.trim().length >= 2) {
          upsertTeacher({
            name: tName,
            subject: node.subject || "Class Teacher",
            std: defStd,
            section: curSec,
            mobile: node.teacherMobile || node.mobile || node.whatsapp || ""
          });
        }
        if (node.subjectTeachers && typeof node.subjectTeachers === "object") {
          for (const [subj, val] of Object.entries(node.subjectTeachers)) {
            if (typeof val === "string" && val.trim().length >= 2) {
              upsertTeacher({ name: val, subject: subj, std: defStd, section: curSec });
            } else if (val && typeof val === "object" && (val.name || val.teacherName)) {
              upsertTeacher({ name: val.name || val.teacherName, subject: subj, std: defStd, section: curSec, mobile: val.mobile || val.whatsapp || "" });
            }
          }
        }
        for (const [k, v] of Object.entries(node)) {
          if (!v || typeof v !== "object") continue;
          const kl = k.toLowerCase();
          if (kl === "students" || kl === "marks" || kl === "scores") continue;
          const nextSec = /^[A-Z]$/i.test(k) ? k.toUpperCase() : curSec;
          walk(v, nextSec, depth + 1);
        }
      };
      walk(rawObj, "", 0);
    };
    if (cm10Row && cm10Row.v) {
      try { scanCm(JSON.parse(await resolvePortalChunkedVal(portalDb, "ceosvg_live/ra_split/" + cleanUno + "/cm10", cm10Row.v)), "10"); } catch {}
    }
    if (cm12Row && cm12Row.v) {
      try { scanCm(JSON.parse(await resolvePortalChunkedVal(portalDb, "ceosvg_live/ra_split/" + cleanUno + "/cm12", cm12Row.v)), "12"); } catch {}
    }
  } catch (e) {}

  return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function autoMatchTeacherForStudent(student, portalTeachers = [], registeredTeachers = []) {
  const cg = String((student && student.class_group) || "").trim();
  const stdMatch = cg.match(/\b(9|10|11|12)\b/);
  const stuStd = stdMatch ? stdMatch[1] : "10";
  const secMatch = cg.match(/sec(?:tion)?\s*[-:.]?\s*([A-Z])/i) || cg.match(/-\s*([A-Z])\b/i);
  const stuSec = secMatch ? secMatch[1].toUpperCase() : "";
  const cgLow = cg.toLowerCase();

  // Merge registered + portal teachers into candidate pool
  const pool = [];
  const seen = new Set();
  for (const rt of (registeredTeachers || [])) {
    const mob = clean10Digits(rt.mobile || "");
    const key = (rt.name || "").trim().toLowerCase();
    if (!key) continue;
    seen.add(key);
    pool.push({
      name: rt.name,
      mobile: mob,
      subject: rt.subject || "Subject Teacher",
      desig: "",
      std: "",
      section: "",
      class_taught: "",
      is_registered: true
    });
  }
  for (const pt of (portalTeachers || [])) {
    const key = (pt.name || "").trim().toLowerCase();
    if (!key) continue;
    if (seen.has(key)) {
      const ex = pool.find(x => x.name.toLowerCase() === key);
      if (ex) {
        if (!ex.mobile && (pt.whatsapp || pt.mobile)) ex.mobile = clean10Digits(pt.whatsapp || pt.mobile);
        if (!ex.desig && pt.desig) ex.desig = pt.desig;
        if (!ex.section && pt.section) ex.section = pt.section;
        if (!ex.std && pt.std) ex.std = pt.std;
        if (!ex.class_taught && pt.class_taught) ex.class_taught = pt.class_taught;
      }
      continue;
    }
    seen.add(key);
    pool.push({
      name: pt.name,
      mobile: clean10Digits(pt.whatsapp || pt.mobile || ""),
      subject: pt.subject || "Subject Teacher",
      desig: pt.desig || "",
      std: pt.std || "",
      section: pt.section || "",
      class_taught: pt.class_taught || "",
      is_registered: false
    });
  }
  if (!pool.length) return null;

  let best = null;
  let bestScore = -1;
  for (const t of pool) {
    let sc = 0;
    const tBlob = `${t.subject} ${t.desig} ${t.class_taught} ${t.std}`.toLowerCase();
    if (stuSec && t.section && t.section.toUpperCase() === stuSec && (!t.std || t.std.includes(stuStd))) sc += 100;
    if (t.std && t.std.includes(stuStd)) sc += 45;
    if (t.class_taught && t.class_taught.includes(stuStd)) sc += 45;
    if ((stuStd === "10" || stuStd === "9") && /\bbt\b|graduate|10th|class 10|high/i.test(tBlob)) sc += 35;
    if ((stuStd === "11" || stuStd === "12") && /\bpg\b|post graduate|11th|12th|higher/i.test(tBlob)) sc += 35;
    if (stuStd === "10" && /math|கணிதம்/i.test(tBlob)) sc += 28;
    if ((stuStd === "11" || stuStd === "12")) {
      if (/bio|botany|zoology/i.test(cgLow) && /bio|botany|zoology|chem|phys/i.test(tBlob)) sc += 25;
      else if (/comp|cs\b/i.test(cgLow) && /comp|math|phys/i.test(tBlob)) sc += 25;
      else if (/comm|acc/i.test(cgLow) && /comm|acc|econ/i.test(tBlob)) sc += 25;
      else if (/math/i.test(cgLow) && /math/i.test(tBlob)) sc += 25;
    }
    if (t.mobile) sc += 15;
    if (t.is_registered) sc += 12;
    if (sc > bestScore) { bestScore = sc; best = t; }
  }
  return best;
}

async function handleSchoolPortalTeachersList(request, env) {
  if (request.method !== "GET") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || session.role !== "school" || !session.udise) {
    return jsonResponse({ ok: false, error: "Unauthorized school session." }, 401);
  }
  const scRow = await env.DB.prepare("SELECT uno, school_name_en, block_name FROM schools WHERE udise = ?").bind(session.udise).first();
  const schoolUno = String((scRow && scRow.uno) || session.uno || "").trim();

  const portalTeachers = env.PORTAL_DB && schoolUno ? await extractTeachersFromPortalDb(env.PORTAL_DB, schoolUno) : [];
  const regRes = await env.DB.prepare(
    "SELECT id, username AS mobile, display_name AS name, subject, active, login_count FROM portal_users WHERE role = 'teacher' AND school_udise = ? ORDER BY display_name ASC"
  ).bind(session.udise).all();
  const registered = (regRes && regRes.results) || [];

  return jsonResponse({
    ok: true,
    school_udise: session.udise,
    school_uno: schoolUno,
    portal_teachers: portalTeachers,
    registered_teachers: registered
  });
}

async function handleSchoolCreateTeacher(request, env) {
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || session.role !== "school" || !session.udise) {
    return jsonResponse({ ok: false, error: "Unauthorized school session." }, 401);
  }
  let body = {};
  try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON." }, 400); }
  const name = String(body.name || "").trim().slice(0, 80);
  const mobile = String(body.mobile || "").replace(/\D/g, "");
  const subject = String(body.subject || "Mathematics (Class 10)").trim().slice(0, 80);
  const pin = String(body.pin || "").trim();
  if (name.length < 2) return jsonResponse({ ok: false, error: "ஆசிரியர் பெயர் அவசியம்." }, 400);
  if (!MOBILE_RE.test(mobile)) return jsonResponse({ ok: false, error: "சரியான 10 இலக்க மொபைல் எண்ணை உள்ளிடவும்." }, 400);
  if (!PIN_RE.test(pin)) return jsonResponse({ ok: false, error: "4 இலக்க எண் PIN உள்ளிடவும்." }, 400);

  const scRow = await env.DB.prepare("SELECT school_name_en, block_name FROM schools WHERE udise = ?").bind(session.udise).first();
  const schoolName = String((scRow && scRow.school_name_en) || session.school_name || "").trim();
  const blockName = String((scRow && scRow.block_name) || "").trim();

  const salt = generateSaltHex(16);
  const pinHash = await hashPin(pin, salt);
  const existing = await env.DB.prepare("SELECT id FROM portal_users WHERE role = 'teacher' AND username = ?").bind(mobile).first();

  if (existing) {
    await env.DB.prepare(
      "UPDATE portal_users SET display_name = ?, school_udise = ?, school_name = ?, block_name = ?, subject = ?, pin_hash = ?, pin_salt = ?, active = 1 WHERE id = ?"
    ).bind(name, session.udise, schoolName, blockName, subject, pinHash, salt, existing.id).run();
    return jsonResponse({ ok: true, updated: true, teacher: { id: existing.id, name, mobile, subject, school_udise: session.udise } });
  }

  const ins = await env.DB.prepare(
    `INSERT INTO portal_users (role, username, display_name, email, school_udise, block_name, district, school_name, subject, pin_hash, pin_salt, must_change_password, active, login_count)
     VALUES ('teacher', ?, ?, '', ?, ?, 'Sivagangai', ?, ?, ?, ?, 0, 1, 0)`
  ).bind(mobile, name, session.udise, blockName, schoolName, subject, pinHash, salt).run();
  return jsonResponse({ ok: true, created: true, teacher: { id: ins.meta.last_row_id, name, mobile, subject, school_udise: session.udise } }, 201);
}


function normalizeSecKey(raw) {
  let s = String(raw || "").trim().toUpperCase();
  if (!s) return "";
  s = s.replace(/^(?:CLASS|STD)?\s*10(?:TH)?\s*[-:\/()]?\s*/i, "");
  s = s.replace(/^SEC(?:TION)?\s*[-:.]?\s*/i, "");
  s = s.replace(/[()]/g, "").trim();
  return s;
}

function extractStudentSectionKey(student) {
  const direct = normalizeSecKey((student && student.section) || "");
  if (direct) return direct;
  const cg = String((student && student.class_group) || "").trim();
  if (!cg) return "";
  const m1 = cg.match(/sec(?:tion)?\s*[-:.]?\s*([A-Za-z0-9]+(?:-[A-Za-z0-9]+)?)/i);
  if (m1 && m1[1]) return normalizeSecKey(m1[1]);
  const m2 = cg.match(/\(([A-Za-z0-9]{1,6})\)/);
  if (m2 && m2[1]) return normalizeSecKey(m2[1]);
  const m3 = cg.match(/\b10(?:th)?\s*[-–]\s*([A-Za-z0-9]{1,6})\b/i);
  if (m3 && m3[1]) return normalizeSecKey(m3[1]);
  return "";
}

function detectSubjectCodeFromKey(keyOrLabel) {
  const s = String(keyOrLabel || "").trim().toLowerCase();
  if (!s) return "";
  if (/^(?:soc|ss|s\.s|social|social_?science|sub_?soc\w*|social_?teacher)$/.test(s) || /\bsocial\b|சமூக/.test(s)) return "SOC";
  if (/^(?:sci|sc|science|sub_?sci\w*|science_?teacher|phy|physics|chem|chemistry|bio|biology)$/.test(s) || /\b(?:science|physics|chemistry|biology|botany|zoology)\b|அறிவியல்/.test(s)) return "SCI";
  if (/^(?:m|mat|math|maths|mathematics|sub_?mat\w*|maths_?teacher|math_?teacher)$/.test(s) || /\b(?:math|maths|mathematics)\b|கணித/.test(s)) return "MAT";
  if (/^(?:tam|ta|tamil|sub_?tam\w*|tamil_?teacher)$/.test(s) || /\btamil\b|தமிழ்/.test(s)) return "TAM";
  if (/^(?:eng|en|english|sub_?eng\w*|english_?teacher)$/.test(s) || /\benglish\b|ஆங்கில/.test(s)) return "ENG";
  return "";
}

function detectExamSubjectCode(examId) {
  const e = String(examId || "").toUpperCase();
  if (e.includes("_SOC_") || e.includes("SOCIAL")) return "SOC";
  if (e.includes("_SCI_") || e.includes("SCIENCE")) return "SCI";
  if (e.includes("_TAM_") || e.includes("TAMIL")) return "TAM";
  if (e.includes("_ENG_") || e.includes("ENGLISH")) return "ENG";
  return "MAT";
}

function isMathsSubjectKey(keyOrLabel) {
  const s = String(keyOrLabel || "").trim().toLowerCase();
  if (!s) return false;
  return /^(?:m|mat|math|maths|mathematics|sub_?mat\w*|maths_?teacher|math_?teacher)$/.test(s) || /\b(?:math|maths|mathematics)\b|கணித/.test(s);
}

function extractSectionMathsMapFromCm10(cm10Obj, portalTeachers = []) {
  const mathsBySec = new Map();
  const classTeacherBySec = new Map();
  const subjectBySec = new Map();
  if (!cm10Obj || typeof cm10Obj !== "object") return { mathsBySec, classTeacherBySec, subjectBySec };

  const bySid = new Map();
  const byNameLow = new Map();
  for (const pt of (portalTeachers || [])) {
    if (!pt || !pt.name) continue;
    const mob = clean10Digits(pt.whatsapp || pt.mobile || "");
    const rec = {
      name: String(pt.name).replace(/\s+/g, " ").trim().slice(0, 80),
      mobile: mob,
      subject: String(pt.subject || "Mathematics").trim()
    };
    const sid = String(pt.staff_id || "").trim();
    if (sid) bySid.set(sid, rec);
    byNameLow.set(rec.name.toLowerCase(), rec);
  }

  function resolveTeacherRef(val, fallbackMob = "") {
    if (val == null) return null;
    if (typeof val === "string" || typeof val === "number") {
      const raw = String(val).replace(/\s+/g, " ").trim();
      if (!raw || raw.length < 2 || /^(select|none|nil|n\/a|-+|null|undefined)$/i.test(raw)) return null;
      if (bySid.has(raw)) {
        const hit = bySid.get(raw);
        return { name: hit.name, mobile: hit.mobile || clean10Digits(fallbackMob), subject: "Mathematics" };
      }
      const low = raw.toLowerCase();
      if (byNameLow.has(low)) {
        const hit = byNameLow.get(low);
        return { name: hit.name, mobile: hit.mobile || clean10Digits(fallbackMob), subject: "Mathematics" };
      }
      if (/^\d+$/.test(raw)) return null;
      let matchedMob = clean10Digits(fallbackMob);
      if (!matchedMob) {
        for (const [k, v] of byNameLow.entries()) {
          if (k.includes(low) || low.includes(k)) { matchedMob = v.mobile; break; }
        }
      }
      return { name: raw.slice(0, 80), mobile: matchedMob, subject: "Mathematics" };
    }
    if (typeof val === "object") {
      const sid = String(val.staffId ?? val.staff_id ?? val.emisId ?? val.emis_id ?? val.teacherId ?? val.teacher_id ?? "").trim();
      const rawName = String(val.name ?? val.nameEn ?? val.teacherName ?? val.teacher_name ?? val.staffName ?? val.staff_name ?? val.teacher ?? val.fullName ?? "").replace(/\s+/g, " ").trim();
      const rawMob = clean10Digits(val.whatsapp ?? val.whatsappNo ?? val.mobile ?? val.teacherMobile ?? val.phone ?? fallbackMob ?? "");
      if (sid && bySid.has(sid)) {
        const hit = bySid.get(sid);
        return { name: rawName.length >= 2 ? rawName.slice(0, 80) : hit.name, mobile: rawMob || hit.mobile, subject: "Mathematics" };
      }
      if (rawName && rawName.length >= 2 && !/^(select|none|nil|n\/a|-+|\d+)$/i.test(rawName)) {
        const low = rawName.toLowerCase();
        const hit = byNameLow.get(low);
        return { name: rawName.slice(0, 80), mobile: rawMob || (hit ? hit.mobile : ""), subject: "Mathematics" };
      }
    }
    return null;
  }

  function recordSec(mapObj, secRaw, teacherObj) {
    if (!teacherObj || !teacherObj.name) return;
    const norm = normalizeSecKey(secRaw);
    const rawUp = String(secRaw || "").trim().toUpperCase();
    if (norm && !mapObj.has(norm)) mapObj.set(norm, teacherObj);
    if (rawUp && !mapObj.has(rawUp)) mapObj.set(rawUp, teacherObj);
  }

  function recordSubjectSec(secRaw, subjCode, teacherObj) {
    if (!subjCode || !teacherObj || !teacherObj.name) return;
    const norm = normalizeSecKey(secRaw) || String(secRaw || "").trim().toUpperCase();
    if (!norm) return;
    const key = `${norm}::${subjCode}`;
    if (!subjectBySec.has(key)) {
      subjectBySec.set(key, {
        section: norm,
        subject_code: subjCode,
        name: teacherObj.name,
        mobile: teacherObj.mobile || "",
        staff_id: teacherObj.staff_id || ""
      });
    }
    if (subjCode === "MAT") recordSec(mathsBySec, secRaw, teacherObj);
  }

  function extractFromSubjectContainer(container, secKey) {
    if (!container || typeof container !== "object") return;
    if (Array.isArray(container)) {
      for (const item of container) {
        if (!item || typeof item !== "object") continue;
        const sLbl = item.subject ?? item.subjectName ?? item.subName ?? item.sub ?? item.code ?? item.name ?? "";
        const sCode = detectSubjectCodeFromKey(sLbl);
        if (sCode) {
          const ref = resolveTeacherRef(item.teacher ?? item.staff ?? item.teacherObj ?? item);
          if (ref) recordSubjectSec(secKey, sCode, ref);
        }
      }
      return;
    }
    for (const [k, v] of Object.entries(container)) {
      const kCode = detectSubjectCodeFromKey(k);
      if (kCode) {
        const ref = resolveTeacherRef(v);
        if (ref) recordSubjectSec(secKey, kCode, ref);
      } else if (v && typeof v === "object") {
        const sLbl = v.subject ?? v.subjectName ?? v.subName ?? v.code ?? "";
        const vCode = detectSubjectCodeFromKey(sLbl);
        if (vCode) {
          const ref = resolveTeacherRef(v.teacher ?? v.staff ?? v);
          if (ref) recordSubjectSec(secKey, vCode, ref);
        }
      }
    }
  }

  function scanNode(node, secHint, depth) {
    if (!node || typeof node !== "object" || depth > 6) return;
    if (Array.isArray(node)) {
      for (const item of node) scanNode(item, secHint, depth + 1);
      return;
    }

    const ownSec = String(
      node.secId ?? node.sectionId ?? node.section ?? node.sec ?? node.sectionName ?? node.secName ?? ""
    ).trim();
    const curSec = ownSec || secHint || "";

    if (curSec) {
      for (const ck of ["subjectTeachers", "subject_teachers", "subjectTeacherMap", "teachers", "subjects", "subjectMap", "staffMap", "subjectStaff", "subTeachers"]) {
        if (node[ck] && typeof node[ck] === "object") {
          extractFromSubjectContainer(node[ck], curSec);
        }
      }

      const flatSubjectSpecs = [
        { code: "MAT", mob: node.mathsTeacherMobile ?? node.mathTeacherMobile ?? node.mathsMobile ?? node.matTeacherMobile ?? "", keys: ["mathsTeacher", "mathTeacher", "maths_teacher", "math_teacher", "mathsTeacherName", "mathTeacherName", "matTeacher", "mathematicsTeacher", "mathsStaff", "mathStaff", "mathsStaffId", "mathStaffId", "mathsTeacherId", "mathsEmisId", "maths", "math"] },
        { code: "SCI", mob: node.scienceTeacherMobile ?? node.sciTeacherMobile ?? node.scienceMobile ?? "", keys: ["scienceTeacher", "sciTeacher", "science_teacher", "sci_teacher", "scienceTeacherName", "sciTeacherName", "scienceStaff", "sciStaff", "scienceStaffId", "sciStaffId", "science", "sci"] },
        { code: "SOC", mob: node.socialTeacherMobile ?? node.socTeacherMobile ?? node.socialMobile ?? "", keys: ["socialTeacher", "socTeacher", "social_teacher", "soc_teacher", "socialScienceTeacher", "socialTeacherName", "socTeacherName", "socialStaff", "socStaff", "socialStaffId", "socStaffId", "social", "socialScience", "soc"] },
        { code: "TAM", mob: node.tamilTeacherMobile ?? node.tamTeacherMobile ?? "", keys: ["tamilTeacher", "tamTeacher", "tamil_teacher", "tamilTeacherName", "tamilStaff", "tamilStaffId", "tamil", "tam"] },
        { code: "ENG", mob: node.englishTeacherMobile ?? node.engTeacherMobile ?? "", keys: ["englishTeacher", "engTeacher", "english_teacher", "englishTeacherName", "englishStaff", "englishStaffId", "english", "eng"] }
      ];
      for (const spec of flatSubjectSpecs) {
        for (const fk of spec.keys) {
          if (node[fk] != null) {
            const ref = resolveTeacherRef(node[fk], spec.mob);
            if (ref) { recordSubjectSec(curSec, spec.code, ref); break; }
          }
        }
      }

      const ctMob = node.classTeacherMobile ?? node.teacherMobile ?? node.ctMobile ?? node.mobile ?? node.whatsapp ?? "";
      for (const ctk of ["classTeacher", "class_teacher", "classTeacherName", "ctName", "classTeacherStaffId", "classTeacherEmisId", "ctStaffId", "teacherName", "teacher_name"]) {
        if (node[ctk] != null) {
          const ref = resolveTeacherRef(node[ctk], ctMob);
          if (ref) {
            recordSec(classTeacherBySec, curSec, { name: ref.name, mobile: ref.mobile, subject: "Class 10 Teacher" });
            break;
          }
        }
      }
    }

    for (const [k, v] of Object.entries(node)) {
      if (!v || typeof v !== "object") continue;
      const kl = k.toLowerCase();
      if (kl === "students" || kl === "roster" || kl === "marks" || kl === "scores" || kl === "exammarks") continue;
      if (/^math(?:s|ematics)?teachers?$/i.test(k) && !Array.isArray(v)) {
        for (const [sk, sv] of Object.entries(v)) {
          const ref = resolveTeacherRef(sv);
          if (ref) recordSec(mathsBySec, sk, ref);
        }
        continue;
      }
      let nextSec = curSec;
      if (!nextSec && (/^(?:[A-Z]|[A-Z][0-9]|[0-9]|[A-Z]{2}|(?:10|X)[-_ ]?[A-Z0-9]{1,3}|SEC[-_ ]?[A-Z0-9]{1,3})$/i.test(k))) {
        nextSec = k;
      }
      scanNode(v, nextSec, depth + 1);
    }
  }

  scanNode(cm10Obj, "", 0);
  return { mathsBySec, classTeacherBySec, subjectBySec };
}

function matchClass10MathsTeacher(student, portalTeachers = [], cm10Maps = null) {
  const stuSecKey = extractStudentSectionKey(student);
  const stuSecRaw = String((student && student.section) || "").trim().toUpperCase();

  // TIER 1: Exact Section-wise Maths Teacher from portal.ceosvg.in Result Analysis Class Master (cm10)
  if (cm10Maps && cm10Maps.mathsBySec && cm10Maps.mathsBySec.size > 0) {
    const exactMaths = (stuSecKey && cm10Maps.mathsBySec.get(stuSecKey))
      || (stuSecRaw && cm10Maps.mathsBySec.get(stuSecRaw))
      || null;
    if (exactMaths && exactMaths.name) {
      return {
        name: exactMaths.name,
        mobile: exactMaths.mobile || "",
        subject: "Mathematics",
        matched_as_maths: true,
        matched_by_section: true
      };
    }
  }

  // TIER 2: Score portalTeachers (strongly preferring exact section match for Maths)
  let best = null;
  let bestScore = -1;

  for (const pt of (portalTeachers || [])) {
    if (!pt || !pt.name) continue;
    const subj = String(pt.subject || "").trim();
    const desig = String(pt.desig || "").trim();
    const ct = String(pt.class_taught || "").trim();
    const std = String(pt.std || "").trim();
    const tSecList = String(pt.section || "").split(",").map(normalizeSecKey).filter(Boolean);
    const secHit = Boolean(stuSecKey && tSecList.includes(stuSecKey));
    const mob = clean10Digits(pt.whatsapp || pt.mobile || "");

    const isMaths = /\bmath|maths|mathematics|கணித/i.test(subj + " " + desig);
    const isBtOr10 = /\b10\b|bt\b|b\.?t\.?|high|9\/10/i.test(std + " " + ct + " " + desig);
    const isPgOnly = /\bpg\b|p\.?g\.?|post\s*grad|11\/12/i.test(desig + " " + std) && !/\b10\b/.test(std + " " + ct);
    const isClass10Teacher = /\b10\b/.test(std) && /class\s*teacher|வகுப்பாசிரியர்/i.test(desig + " " + subj);

    let score = 0;
    if (isMaths) {
      score += 100;
      if (secHit) score += 200;
      if (isBtOr10) score += 30;
      if (isPgOnly) score -= 20;
    } else if (isClass10Teacher) {
      score += 35;
      if (secHit) score += 50;
    } else {
      continue;
    }
    if (mob) score += 15;

    if (score > bestScore) {
      bestScore = score;
      best = {
        name: String(pt.name).trim().slice(0, 80),
        mobile: mob,
        subject: isMaths ? (subj && subj !== "Subject Teacher" ? subj : "Mathematics") : (subj || "Class 10 Teacher"),
        matched_as_maths: isMaths,
        matched_by_section: secHit
      };
    }
  }

  // TIER 3: Fallback to Section Class Teacher from Class Master if no Maths teacher found
  if (!best && cm10Maps && cm10Maps.classTeacherBySec && cm10Maps.classTeacherBySec.size > 0) {
    const ctHit = (stuSecKey && cm10Maps.classTeacherBySec.get(stuSecKey))
      || (stuSecRaw && cm10Maps.classTeacherBySec.get(stuSecRaw))
      || null;
    if (ctHit && ctHit.name) {
      return {
        name: ctHit.name,
        mobile: ctHit.mobile || "",
        subject: "Class 10 Teacher",
        matched_as_maths: false,
        matched_by_section: true
      };
    }
  }

  return best;
}

async function syncClass10StudentsForSchool(env, schoolRow, overwriteTeacher = true) {
  const uno = String((schoolRow && schoolRow.uno) || "").trim();
  const udise = String((schoolRow && schoolRow.udise) || "").trim();
  const schoolName = String((schoolRow && schoolRow.school_name_en) || "").trim();
  const blockName = String((schoolRow && schoolRow.block_name) || "").trim();
  const level = String((schoolRow && schoolRow.level) || "HS").trim().toUpperCase();

  if (!env.PORTAL_DB || !uno || !udise) {
    return { uno, udise, school_name: schoolName, found: 0, inserted: 0, updated: 0, maths_linked: 0, section_maths_linked: 0, fallback_linked: 0, no_teacher: 0 };
  }

  const [stuRes, portalTeachers, existingRes] = await Promise.all([
    listAll12thStudentsInPortalDb(env.PORTAL_DB, uno, level, "10"),
    extractTeachersFromPortalDb(env.PORTAL_DB, uno),
    env.DB.prepare("SELECT id, COALESCE(NULLIF(emis_id,''), mobile) AS emis_id, assigned_teacher_name, school_udise FROM students WHERE school_udise = ?").bind(udise).all().catch(() => ({ results: [] }))
  ]);

  const cm10Maps = extractSectionMathsMapFromCm10(stuRes && stuRes.cm10, portalTeachers);

  const rawStudents = (stuRes && Array.isArray(stuRes.students)) ? stuRes.students : [];
  const class10Students = rawStudents.filter((st) => {
    const cg = String(st.class_group || "").trim();
    const std = String(st.std || "").trim();
    if (std === "10") return true;
    if (/^\s*10\b/.test(cg)) return true;
    if (/\b(11|12|9)\b/.test(std) || /^\s*(11|12|9)\b/.test(cg)) return false;
    return String(stuRes.primaryStd || "") === "10";
  });

  if (!class10Students.length) {
    return { uno, udise, school_name: schoolName, found: 0, inserted: 0, updated: 0, maths_linked: 0, section_maths_linked: 0, fallback_linked: 0, no_teacher: 0 };
  }

  const existingByEmis = new Map();
  for (const r of ((existingRes && existingRes.results) || [])) {
    const ek = String(r.emis_id || "").replace(/\D/g, "");
    if (ek) existingByEmis.set(ek, r);
  }

  const defaultSalt = generateSaltHex(12);
  const defaultHash = await hashPin("2026", defaultSalt);

  let inserted = 0, updated = 0, mathsLinked = 0, sectionMathsLinked = 0, fallbackLinked = 0, noTeacher = 0;
  const stmts = [];

  for (const st of class10Students) {
    const emis = String(st.emis_id || "").replace(/\D/g, "");
    if (!EMIS_RE.test(emis)) continue;
    const stuName = String(st.name || "Student").trim().slice(0, 80);
    const classGroup = String(st.class_group || (st.section ? `10 - Sec ${st.section}` : "10th Std")).trim().slice(0, 60);
    const tMatch = matchClass10MathsTeacher(st, portalTeachers, cm10Maps);

    const tName = tMatch ? tMatch.name : "";
    const tMob = tMatch ? tMatch.mobile : "";
    const tSubj = tMatch ? tMatch.subject : "";
    if (tMatch && tMatch.matched_as_maths) {
      mathsLinked++;
      if (tMatch.matched_by_section) sectionMathsLinked++;
    } else if (tMatch) {
      fallbackLinked++;
    } else {
      noTeacher++;
    }

    const ex = existingByEmis.get(emis);
    if (ex) {
      if (overwriteTeacher || !ex.assigned_teacher_name) {
        stmts.push(
          env.DB.prepare(
            "UPDATE students SET name = COALESCE(NULLIF(name,''), ?), class_group = ?, school_udise = ?, school_name = ?, block_name = ?, assigned_teacher_name = CASE WHEN ? != '' THEN ? ELSE assigned_teacher_name END, assigned_teacher_mobile = CASE WHEN ? != '' THEN ? ELSE assigned_teacher_mobile END, assigned_teacher_subject = CASE WHEN ? != '' THEN ? ELSE assigned_teacher_subject END WHERE id = ?"
          ).bind(stuName, classGroup, udise, schoolName, blockName, tName, tName, tName, tMob, tName, tSubj, ex.id)
        );
        updated++;
      }
    } else {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO students (mobile, emis_id, name, class_group, school_udise, school_name, block_name, district, assigned_teacher_name, assigned_teacher_mobile, assigned_teacher_subject, pin_hash, pin_salt, login_count, created_at, last_login_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'Sivagangai', ?, ?, ?, ?, ?, 0, datetime('now'), datetime('now'))
           ON CONFLICT(mobile) DO UPDATE SET
             emis_id = excluded.emis_id,
             class_group = excluded.class_group,
             school_udise = excluded.school_udise,
             school_name = excluded.school_name,
             block_name = excluded.block_name,
             assigned_teacher_name = CASE WHEN excluded.assigned_teacher_name != '' THEN excluded.assigned_teacher_name ELSE students.assigned_teacher_name END,
             assigned_teacher_mobile = CASE WHEN excluded.assigned_teacher_name != '' THEN excluded.assigned_teacher_mobile ELSE students.assigned_teacher_mobile END,
             assigned_teacher_subject = CASE WHEN excluded.assigned_teacher_name != '' THEN excluded.assigned_teacher_subject ELSE students.assigned_teacher_subject END`
        ).bind(emis, emis, stuName, classGroup, udise, schoolName, blockName, tName, tMob, tSubj, defaultHash, defaultSalt)
      );
      inserted++;
    }
  }

  // v5.33: Persist multi-subject section-to-teacher mapping (MAT, SCI, SOC, TAM, ENG)
  const sstMapToSave = new Map();
  if (cm10Maps && cm10Maps.subjectBySec) {
    for (const [k, rec] of cm10Maps.subjectBySec.entries()) {
      sstMapToSave.set(k, rec);
    }
  }
  const discoveredSecs = new Set();
  for (const st of class10Students) {
    const sk = extractStudentSectionKey(st);
    if (sk) discoveredSecs.add(sk);
  }
  if (!discoveredSecs.size) discoveredSecs.add("A");
  for (const secKey of discoveredSecs) {
    for (const sCode of ["MAT", "SCI", "SOC", "TAM", "ENG"]) {
      const mk = `${secKey}::${sCode}`;
      if (sstMapToSave.has(mk)) continue;
      let bestPt = null, bestPtScore = -1;
      for (const pt of (portalTeachers || [])) {
        if (!pt || !pt.name) continue;
        const ptCode = detectSubjectCodeFromKey((pt.subject || "") + " " + (pt.desig || ""));
        if (ptCode !== sCode) continue;
        const tSecs = String(pt.section || "").split(",").map(normalizeSecKey).filter(Boolean);
        let sc = 100;
        if (tSecs.includes(secKey)) sc += 200;
        if (/\b10\b|bt\b|b\.?t\.?/i.test((pt.std || "") + " " + (pt.class_taught || "") + " " + (pt.desig || ""))) sc += 30;
        if (clean10Digits(pt.whatsapp || pt.mobile || "")) sc += 15;
        if (sc > bestPtScore) {
          bestPtScore = sc;
          bestPt = {
            section: secKey,
            subject_code: sCode,
            name: String(pt.name).trim().slice(0, 80),
            mobile: clean10Digits(pt.whatsapp || pt.mobile || ""),
            staff_id: String(pt.staff_id || "").trim()
          };
        }
      }
      if (bestPt) sstMapToSave.set(mk, bestPt);
    }
  }
  let subjectLinksSaved = 0;
  for (const rec of sstMapToSave.values()) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO section_subject_teachers (school_udise, std, section, subject_code, teacher_name, teacher_mobile, staff_id, updated_at)
         VALUES (?, '10', ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(school_udise, std, section, subject_code) DO UPDATE SET
           teacher_name = CASE WHEN excluded.teacher_name != '' THEN excluded.teacher_name ELSE section_subject_teachers.teacher_name END,
           teacher_mobile = CASE WHEN excluded.teacher_mobile != '' THEN excluded.teacher_mobile ELSE section_subject_teachers.teacher_mobile END,
           staff_id = CASE WHEN excluded.staff_id != '' THEN excluded.staff_id ELSE section_subject_teachers.staff_id END,
           updated_at = datetime('now')`
      ).bind(udise, rec.section, rec.subject_code, rec.name, rec.mobile || "", rec.staff_id || "")
    );
    subjectLinksSaved++;
  }

  for (let i = 0; i < stmts.length; i += 40) {
    await env.DB.batch(stmts.slice(i, i + 40));
  }

  return {
    uno,
    udise,
    school_name: schoolName,
    found: class10Students.length,
    inserted,
    updated,
    subject_links_saved: subjectLinksSaved,
    maths_linked: mathsLinked,
    section_maths_linked: sectionMathsLinked,
    fallback_linked: fallbackLinked,
    no_teacher: noTeacher,
    cm10_sections_mapped: cm10Maps.mathsBySec.size
  };
}

async function handleSchoolSyncClass10Students(request, env) {
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  if (!env.DB || !env.PORTAL_DB) return jsonResponse({ ok: false, error: "DB / PORTAL_DB இணைக்கப்படவில்லை." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || session.role !== "school" || !session.udise) {
    return jsonResponse({ ok: false, error: "Unauthorized school session." }, 401);
  }
  const scRow = await env.DB.prepare("SELECT uno, udise, school_name_en, block_name, level FROM schools WHERE udise = ? LIMIT 1").bind(session.udise).first();
  if (!scRow || !scRow.uno) {
    return jsonResponse({ ok: false, error: "இப்பள்ளிக்கு portal.ceosvg.in U.No இணைப்பு கிடைக்கவில்லை." }, 404);
  }
  const res = await syncClass10StudentsForSchool(env, scRow, true);
  return jsonResponse({ ok: true, ...res });
}

async function handleCeoSyncClass10PortalStudents(request, env) {
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  if (!env.DB || !env.PORTAL_DB) return jsonResponse({ ok: false, error: "DB / PORTAL_DB இணைக்கப்படவில்லை." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  const rRole = String((session && session.role) || "").toLowerCase();
  if (!session || (rRole !== "ceo" && rRole !== "admin")) {
    return jsonResponse({ ok: false, error: "Unauthorized CEO/Admin session." }, 401);
  }

  let body = {};
  try { body = await request.json(); } catch {}
  const offset = Math.max(0, Number(body.offset || 0) || 0);
  const limit = Math.min(15, Math.max(1, Number(body.limit || 8) || 8));
  const overwriteTeacher = body.overwrite_teacher !== false;

  const totalRow = await env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM schools WHERE UPPER(COALESCE(level,'')) IN ('HS','HSS') AND TRIM(COALESCE(uno,'')) != ''"
  ).first();
  const totalSchools = Number((totalRow && totalRow.cnt) || 0);

  const batchRes = await env.DB.prepare(
    "SELECT uno, udise, school_name_en, block_name, level FROM schools WHERE UPPER(COALESCE(level,'')) IN ('HS','HSS') AND TRIM(COALESCE(uno,'')) != '' ORDER BY uno ASC LIMIT ? OFFSET ?"
  ).bind(limit, offset).all();
  const schools = (batchRes && batchRes.results) || [];

  let batchFound = 0, batchInserted = 0, batchUpdated = 0, batchMathsLinked = 0, batchFallbackLinked = 0, batchNoTeacher = 0;
  const schoolLogs = [];

  for (const sc of schools) {
    try {
      const r = await syncClass10StudentsForSchool(env, sc, overwriteTeacher);
      batchFound += r.found;
      batchInserted += r.inserted;
      batchUpdated += r.updated;
      batchMathsLinked += r.maths_linked;
      batchFallbackLinked += r.fallback_linked;
      batchNoTeacher += r.no_teacher;
      if (r.found > 0) schoolLogs.push(r);
    } catch (err) {
      schoolLogs.push({ uno: sc.uno, school_name: sc.school_name_en, error: String(err && err.message || err) });
    }
  }

  const nextOffset = offset + schools.length;
  const done = nextOffset >= totalSchools || schools.length === 0;

  return jsonResponse({
    ok: true,
    total_schools: totalSchools,
    processed_so_far: Math.min(totalSchools, nextOffset),
    next_offset: nextOffset,
    done,
    batch_found: batchFound,
    batch_inserted: batchInserted,
    batch_updated: batchUpdated,
    batch_maths_linked: batchMathsLinked,
    batch_fallback_linked: batchFallbackLinked,
    batch_no_teacher: batchNoTeacher,
    school_logs: schoolLogs
  });
}


async function syncClass12StudentsForSchool(env, schoolRow) {
  const uno = String((schoolRow && schoolRow.uno) || "").trim();
  const udise = String((schoolRow && schoolRow.udise) || "").trim();
  const schoolName = String((schoolRow && schoolRow.school_name_en) || "").trim();
  const blockName = String((schoolRow && schoolRow.block_name) || "").trim();

  if (!env.PORTAL_DB || !uno || !udise) {
    return { uno, udise, school_name: schoolName, found: 0, inserted: 0, updated: 0 };
  }

  const [stuRes, existingRes] = await Promise.all([
    listAll12thStudentsInPortalDb(env.PORTAL_DB, uno, "HSS", "12"),
    env.DB.prepare("SELECT id, COALESCE(NULLIF(emis_id,''), mobile) AS emis_id FROM students WHERE school_udise = ?").bind(udise).all().catch(() => ({ results: [] }))
  ]);

  const rawStudents = (stuRes && Array.isArray(stuRes.students)) ? stuRes.students : [];
  const class12Students = rawStudents.filter((st) => {
    const cg = String(st.class_group || "").trim();
    const std = String(st.std || "").trim();
    if (std === "12") return true;
    if (/^\s*12\b/.test(cg)) return true;
    if (/\b(11|10|9)\b/.test(std) || /^\s*(11|10|9)\b/.test(cg)) return false;
    return String(stuRes.primaryStd || "") === "12";
  });

  if (!class12Students.length) {
    return { uno, udise, school_name: schoolName, found: 0, inserted: 0, updated: 0 };
  }

  const existingByEmis = new Map();
  for (const r of ((existingRes && existingRes.results) || [])) {
    const ek = String(r.emis_id || "").replace(/\D/g, "");
    if (ek) existingByEmis.set(ek, r);
  }

  const defaultSalt = generateSaltHex(12);
  const defaultHash = await hashPin("2026", defaultSalt);

  let inserted = 0, updated = 0;
  const stmts = [];

  for (const st of class12Students) {
    const emis = String(st.emis_id || "").replace(/\D/g, "");
    if (!EMIS_RE.test(emis)) continue;
    const stuName = String(st.name || "Student").trim().slice(0, 80);
    const classGroup = String(st.class_group || (st.section ? `12 - Sec ${st.section}` : "12th Std")).trim().slice(0, 60);

    const ex = existingByEmis.get(emis);
    if (ex) {
      stmts.push(
        env.DB.prepare(
          "UPDATE students SET name = COALESCE(NULLIF(name,''), ?), class_group = ?, school_udise = ?, school_name = ?, block_name = ? WHERE id = ?"
        ).bind(stuName, classGroup, udise, schoolName, blockName, ex.id)
      );
      updated++;
    } else {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO students (mobile, emis_id, name, class_group, school_udise, school_name, block_name, district, pin_hash, pin_salt, login_count, created_at, last_login_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'Sivagangai', ?, ?, 0, datetime('now'), datetime('now'))
           ON CONFLICT(mobile) DO UPDATE SET
             emis_id = excluded.emis_id,
             class_group = excluded.class_group,
             school_udise = excluded.school_udise,
             school_name = excluded.school_name,
             block_name = excluded.block_name`
        ).bind(emis, emis, stuName, classGroup, udise, schoolName, blockName, defaultHash, defaultSalt)
      );
      inserted++;
    }
  }

  for (let i = 0; i < stmts.length; i += 40) {
    await env.DB.batch(stmts.slice(i, i + 40));
  }

  return { uno, udise, school_name: schoolName, found: class12Students.length, inserted, updated };
}

async function handleCeoSyncClass12PortalStudents(request, env) {
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  if (!env.DB || !env.PORTAL_DB) return jsonResponse({ ok: false, error: "DB / PORTAL_DB இணைக்கப்படவில்லை." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  const rRole = String((session && session.role) || "").toLowerCase();
  if (!session || (rRole !== "ceo" && rRole !== "admin")) {
    return jsonResponse({ ok: false, error: "Unauthorized CEO/Admin session." }, 401);
  }

  let body = {};
  try { body = await request.json(); } catch {}
  const offset = Math.max(0, Number(body.offset || 0) || 0);
  const limit = Math.min(15, Math.max(1, Number(body.limit || 8) || 8));

  const totalRow = await env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM schools WHERE UPPER(COALESCE(level,'')) = 'HSS' AND TRIM(COALESCE(uno,'')) != ''"
  ).first();
  const totalSchools = Number((totalRow && totalRow.cnt) || 0);

  const batchRes = await env.DB.prepare(
    "SELECT uno, udise, school_name_en, block_name, level FROM schools WHERE UPPER(COALESCE(level,'')) = 'HSS' AND TRIM(COALESCE(uno,'')) != '' ORDER BY uno ASC LIMIT ? OFFSET ?"
  ).bind(limit, offset).all();
  const schools = (batchRes && batchRes.results) || [];

  let batchFound = 0, batchInserted = 0, batchUpdated = 0;
  for (const sc of schools) {
    try {
      const r = await syncClass12StudentsForSchool(env, sc);
      batchFound += r.found;
      batchInserted += r.inserted;
      batchUpdated += r.updated;
    } catch {}
  }

  const nextOffset = offset + schools.length;
  const done = nextOffset >= totalSchools || schools.length === 0;

  return jsonResponse({
    ok: true,
    total_schools: totalSchools,
    processed_so_far: Math.min(totalSchools, nextOffset),
    next_offset: nextOffset,
    done,
    batch_found: batchFound,
    batch_inserted: batchInserted,
    batch_updated: batchUpdated
  });
}

async function handleSchoolMapStudentTeacher(request, env) {
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || session.role !== "school" || !session.udise) {
    return jsonResponse({ ok: false, error: "Unauthorized school session." }, 401);
  }
  let body = {};
  try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON." }, 400); }

  const action = String(body.action || "manual").trim().toLowerCase();
  const scRow = await env.DB.prepare("SELECT uno, school_name_en, block_name FROM schools WHERE udise = ?").bind(session.udise).first();
  const schoolUno = String((scRow && scRow.uno) || session.uno || "").trim();

  if (action === "auto_map_all") {
    const overwrite = !!body.overwrite;
    const portalTeachers = env.PORTAL_DB && schoolUno ? await extractTeachersFromPortalDb(env.PORTAL_DB, schoolUno) : [];
    const regRes = await env.DB.prepare(
      "SELECT display_name AS name, username AS mobile, subject FROM portal_users WHERE role = 'teacher' AND school_udise = ? AND active = 1"
    ).bind(session.udise).all();
    const registeredTeachers = (regRes && regRes.results) || [];
    if (!portalTeachers.length && !registeredTeachers.length) {
      return jsonResponse({ ok: false, error: "இப்பள்ளிக்கு ஆசிரியர் விவரம் கிடைக்கவில்லை." }, 404);
    }
    const stuRes = await env.DB.prepare(
      "SELECT id, name, class_group, COALESCE(assigned_teacher_name, '') AS assigned_teacher_name FROM students WHERE school_udise = ?"
    ).bind(session.udise).all();
    const stus = (stuRes && stuRes.results) || [];
    let mappedCount = 0;
    for (const st of stus) {
      if (!overwrite && st.assigned_teacher_name && st.assigned_teacher_name.trim()) continue;
      const m = autoMatchTeacherForStudent(st, portalTeachers, registeredTeachers);
      if (m && m.name) {
        await env.DB.prepare(
          "UPDATE students SET assigned_teacher_name = ?, assigned_teacher_mobile = ?, assigned_teacher_subject = ? WHERE id = ? AND school_udise = ?"
        ).bind(m.name, m.mobile || "", m.subject || "", st.id, session.udise).run();
        mappedCount++;
      }
    }
    return jsonResponse({ ok: true, mapped_count: mappedCount, total_students: stus.length });
  }

  const studentIds = Array.isArray(body.student_ids)
    ? body.student_ids.map(Number).filter(n => Number.isFinite(n) && n > 0)
    : (Number(body.student_id) > 0 ? [Number(body.student_id)] : []);
  if (!studentIds.length) {
    return jsonResponse({ ok: false, error: "குறைந்தது ஒரு மாணவரையாவது தேர்ந்தெடுக்கவும்." }, 400);
  }
  const tName = String(body.teacher_name || "").trim().slice(0, 80);
  const tMobile = clean10Digits(body.teacher_mobile || "");
  const tSubject = String(body.teacher_subject || "").trim().slice(0, 80);
  if (!tName) {
    return jsonResponse({ ok: false, error: "ஆசிரியர் பெயரைத் தேர்ந்தெடுக்கவும்." }, 400);
  }

  let updated = 0;
  for (const sid of studentIds) {
    const r = await env.DB.prepare(
      "UPDATE students SET assigned_teacher_name = ?, assigned_teacher_mobile = ?, assigned_teacher_subject = ? WHERE id = ? AND school_udise = ?"
    ).bind(tName, tMobile, tSubject, sid, session.udise).run();
    if (r && r.meta && r.meta.changes > 0) updated++;
  }

  // Optional: auto-create teacher login if valid 10-digit WhatsApp/mobile and requested
  let teacherLoginCreated = false;
  if (body.auto_create_teacher_login && MOBILE_RE.test(tMobile)) {
    const exT = await env.DB.prepare("SELECT id FROM portal_users WHERE role = 'teacher' AND username = ?").bind(tMobile).first();
    if (!exT) {
      const salt = generateSaltHex(16);
      const pinHash = await hashPin("2026", salt);
      await env.DB.prepare(
        `INSERT INTO portal_users (role, username, display_name, email, school_udise, block_name, district, school_name, subject, pin_hash, pin_salt, must_change_password, active, login_count)
         VALUES ('teacher', ?, ?, '', ?, ?, 'Sivagangai', ?, ?, ?, ?, 0, 1, 0)`
      ).bind(tMobile, tName, session.udise, (scRow && scRow.block_name) || "", (scRow && scRow.school_name_en) || "", tSubject || "Subject Teacher", pinHash, salt).run().catch(() => {});
      teacherLoginCreated = true;
    }
  }

  return jsonResponse({ ok: true, mapped_count: updated, teacher_name: tName, teacher_mobile: tMobile, teacher_login_created: teacherLoginCreated });
}

async function handleSchoolProfile(request, env) {
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || session.role !== "school" || !session.udise) {
    return jsonResponse({ ok: false, error: "Unauthorized school session." }, 401);
  }
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON." }, 400); }

  const schoolEmail = String(body.school_email || "").trim().toLowerCase().slice(0, 120);
  const hmName = String(body.hm_name || "").trim().slice(0, 100);
  const hmWhatsapp = String(body.hm_whatsapp || "").replace(/\D/g, "");
  const newPassword = String(body.new_password || "").trim();

  if (!EMAIL_RE.test(schoolEmail)) {
    return jsonResponse({ ok: false, error: "சரியான பள்ளி மின்னஞ்சல் முகவரியை உள்ளிடவும் (Valid school email required)." }, 400);
  }
  if (!MOBILE_RE.test(hmWhatsapp)) {
    return jsonResponse({ ok: false, error: "சரியான 10-இலக்க தலைமையாசிரியர் WhatsApp எண்ணை உள்ளிடவும் (Valid 10-digit WhatsApp required)." }, 400);
  }
  if (hmName.length < 2) {
    return jsonResponse({ ok: false, error: "தலைமையாசிரியர் பெயரை உள்ளிடவும் (Enter Headmaster name)." }, 400);
  }

  const userRow = await env.DB.prepare("SELECT must_change_password FROM portal_users WHERE id = ?").bind(session.user_id).first();
  if (userRow && userRow.must_change_password && newPassword.length < 6) {
    return jsonResponse({ ok: false, error: "முதல் உள்நுழைவில் புதிய கடவுச்சொல் (குறைந்தது 6 எழுத்துகள்) அவசியம் (Minimum 6-char new password required)." }, 400);
  }
  if (newPassword && newPassword.length < 6) {
    return jsonResponse({ ok: false, error: "புதிய கடவுச்சொல் குறைந்தது 6 எழுத்துகள் இருக்க வேண்டும் (Min 6 characters)." }, 400);
  }

  const existingSchool = await env.DB.prepare("SELECT udise FROM schools WHERE udise = ?").bind(session.udise).first();
  if (existingSchool) {
    await env.DB.prepare(
      "UPDATE schools SET school_email = ?, hm_name = ?, hm_whatsapp = ?, profile_updated_at = datetime('now') WHERE udise = ?"
    ).bind(schoolEmail, hmName, hmWhatsapp, session.udise).run();
  } else {
    await env.DB.prepare(
      "INSERT INTO schools (udise, block_name, school_name_en, school_email, hm_name, hm_whatsapp, profile_updated_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))"
    ).bind(session.udise, session.block_name || "", session.school_name || session.udise, schoolEmail, hmName, hmWhatsapp).run();
  }

  let passwordUpdated = false;
  if (newPassword) {
    const salt = generateSaltHex(16);
    const hash = await hashPin(newPassword, salt);
    await env.DB.prepare(
      "UPDATE portal_users SET pin_hash = ?, pin_salt = ?, must_change_password = 0 WHERE id = ? AND role = 'school'"
    ).bind(hash, salt, session.user_id).run();
    passwordUpdated = true;
  }

  return jsonResponse({
    ok: true,
    school_email: schoolEmail,
    hm_name: hmName,
    hm_whatsapp: hmWhatsapp,
    password_updated: passwordUpdated,
    message: "பள்ளி மின்னஞ்சல் & தலைமையாசிரியர் WhatsApp விவரங்கள் வெற்றிகரமாகப் பதிவு செய்யப்பட்டன!"
  });
}

// ============================================================================
// 4. CEO LOGIN (READ-ONLY EXECUTIVE DASHBOARD)
// ============================================================================
async function handleCeoAuth(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);

  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON." }, 400); }
  const action = String(body.action || "login").trim().toLowerCase();

  if (action === "login") {
    const password = String(body.password || "").trim();
    if (!password) {
      return jsonResponse({ ok: false, error: "CEO கடவுச்சொல்லை உள்ளிடவும் (CEO Password required)." }, 400);
    }

    const ceoUsersRes = await env.DB.prepare(
      "SELECT id, username, display_name, pin_hash, pin_salt, active FROM portal_users WHERE role = 'ceo' AND active = 1"
    ).all();
    const ceoUsers = ceoUsersRes.results || [];
    for (const user of ceoUsers) {
      const checkHash = await hashPin(password, user.pin_salt);
      if (safeEqual(checkHash, user.pin_hash)) {
        await env.DB.prepare("UPDATE portal_users SET last_login_at = datetime('now'), login_count = login_count + 1 WHERE id = ?").bind(user.id).run();
        const token = await createSessionToken({ role: "ceo", user_id: user.id, username: user.username, display_name: user.display_name || "முதன்மைக் கல்வி அலுவலர், சிவகங்கை" }, secret, 60 * 60 * 24 * 7);
        return jsonResponse({ ok: true, role: "ceo", token, ceo: { username: user.username, display_name: user.display_name || "முதன்மைக் கல்வி அலுவலர், சிவகங்கை" } });
      }
    }

    if (env.CEO_PASSWORD && safeEqual(password, env.CEO_PASSWORD)) {
      const token = await createSessionToken({ role: "ceo", user_id: 0, username: "ceo_svg", display_name: "முதன்மைக் கல்வி அலுவலர், சிவகங்கை" }, secret, 60 * 60 * 24 * 7);
      return jsonResponse({ ok: true, role: "ceo", token, ceo: { username: "ceo_svg", display_name: "முதன்மைக் கல்வி அலுவலர், சிவகங்கை" } });
    }

    return jsonResponse({ ok: false, error: "தவறான CEO கடவுச்சொல் (Invalid CEO Password — அல்லது Admin பலகையில் CEO கடவுச்சொல் அமைக்கவும்)." }, 401);
  }

  if (action === "change_password") {
    const session = await verifySessionToken(getBearerToken(request), secret);
    if (!session || session.role !== "ceo" || !session.user_id) {
      return jsonResponse({ ok: false, error: "Unauthorized CEO session." }, 401);
    }
    const newPassword = String(body.new_password || "").trim();
    if (newPassword.length < 6) {
      return jsonResponse({ ok: false, error: "புதிய கடவுச்சொல் குறைந்தது 6 எழுத்துகள் இருக்க வேண்டும்." }, 400);
    }
    const salt = generateSaltHex(16);
    const hash = await hashPin(newPassword, salt);
    await env.DB.prepare("UPDATE portal_users SET pin_hash = ?, pin_salt = ?, must_change_password = 0 WHERE id = ? AND role = 'ceo'")
      .bind(hash, salt, session.user_id).run();
    return jsonResponse({ ok: true, message: "CEO கடவுச்சொல் வெற்றிகரமாக மாற்றப்பட்டது!" });
  }

  return jsonResponse({ ok: false, error: "Unsupported action." }, 400);
}

async function buildDistrictAnalytics(db, opts = {}) {
  const stateBoardHssOnly = !!(opts && opts.stateBoardHssOnly);
  const stateBoardOnly = !!(opts && opts.stateBoardOnly);
  const [studentsRes, schoolsRes, mcqRes, publicCntRes] = await Promise.all([
    db.prepare("SELECT id, school_udise, school_name, block_name, class_group, login_count, last_login_at FROM students").all(),
    db.prepare("SELECT udise, uno, block_name, assembly, school_name_en, school_name_ta, management, level FROM schools ORDER BY block_name ASC, school_name_en ASC").all(),
    db.prepare(`SELECT m.student_id, s.school_udise, s.school_name, s.block_name, m.class_name, m.subject, m.pct
                FROM mcq_scores m JOIN students s ON m.student_id = s.id`).all(),
    db.prepare("SELECT COUNT(*) AS cnt FROM portal_users WHERE role = 'public' AND active = 1").first()
  ]);

  const allSchools = schoolsRes.results || [];
  const schools = stateBoardHssOnly
    ? allSchools.filter(isStateBoardHss)
    : (stateBoardOnly ? allSchools.filter(isStateBoardSchool) : allSchools);
  const listedSet = new Set(schools.map((s) => String(s.udise || "").trim()).filter(Boolean));
  const students = (studentsRes.results || []).filter((st) => {
    const u = String(st.school_udise || "").trim();
    return u && listedSet.has(u);
  });
  const mcqScores = (mcqRes.results || []).filter((m) => {
    const u = String(m.school_udise || "").trim();
    return u && listedSet.has(u);
  });

  const statMap = new Map();
  const blockMap = new Map();
  const asmMap = new Map();
  const subjMap = new Map();

  function ensureBlock(b) {
    const key = b || "குறிப்பிடப்படவில்லை";
    if (!blockMap.has(key)) {
      blockMap.set(key, { block_name: key, total_schools: 0, active_schools: 0, registered_students: 0, mcq_participants: 0, total_attempts: 0, pct_sum: 0 });
    }
    return blockMap.get(key);
  }
  function ensureAsm(a) {
    const key = a || "குறிப்பிடப்படவில்லை";
    if (!asmMap.has(key)) {
      asmMap.set(key, { assembly: key, total_schools: 0, active_schools: 0, registered_students: 0, total_attempts: 0, pct_sum: 0 });
    }
    return asmMap.get(key);
  }

  for (const sc of schools) {
    statMap.set(sc.udise, {
      udise: sc.udise,
      uno: sc.uno || "",
      block_name: sc.block_name || "",
      assembly: sc.assembly || "",
      school_name_en: sc.school_name_en || "",
      school_name_ta: sc.school_name_ta || "",
      level: sc.level || "",
      management: sc.management || "",
      registered_students: 0,
      mcq_student_ids: new Set(),
      total_attempts: 0,
      pct_sum: 0,
      best_pct: 0
    });
    ensureBlock(sc.block_name).total_schools++;
    ensureAsm(sc.assembly).total_schools++;
  }

  for (const st of students) {
    const key = String(st.school_udise || "").trim();
    if (!key || !statMap.has(key)) continue;
    statMap.get(key).registered_students++;
  }

  for (const m of mcqScores) {
    const key = String(m.school_udise || "").trim();
    const rec = key ? statMap.get(key) : null;
    if (rec) {
      rec.mcq_student_ids.add(m.student_id);
      rec.total_attempts++;
      rec.pct_sum += Number(m.pct || 0);
      if (Number(m.pct || 0) > rec.best_pct) rec.best_pct = Number(m.pct || 0);
    }
    const sk = `${m.class_name || "12"}|${m.subject || "General"}`;
    if (!subjMap.has(sk)) subjMap.set(sk, { class_name: m.class_name || "-", subject: m.subject || "General", attempts: 0, pct_sum: 0, students: new Set() });
    const sr = subjMap.get(sk);
    sr.attempts++;
    sr.pct_sum += Number(m.pct || 0);
    sr.students.add(m.student_id);
  }

  const schoolStats = Array.from(statMap.values()).map((r) => {
    const bRec = ensureBlock(r.block_name);
    if (r.registered_students > 0) bRec.active_schools++;
    bRec.registered_students += r.registered_students;
    bRec.mcq_participants += r.mcq_student_ids.size;
    bRec.total_attempts += r.total_attempts;
    bRec.pct_sum += r.pct_sum;

    if (r.assembly) {
      const aRec = ensureAsm(r.assembly);
      if (r.registered_students > 0) aRec.active_schools++;
      aRec.registered_students += r.registered_students;
      aRec.total_attempts += r.total_attempts;
      aRec.pct_sum += r.pct_sum;
    }

    return {
      udise: r.udise,
      uno: r.uno || "",
      block_name: r.block_name,
      assembly: r.assembly,
      school_name_en: r.school_name_en,
      school_name_ta: r.school_name_ta,
      level: r.level,
      management: r.management,
      registered_students: r.registered_students,
      mcq_students: r.mcq_student_ids.size,
      total_attempts: r.total_attempts,
      avg_pct: r.total_attempts ? Math.round((r.pct_sum / r.total_attempts) * 10) / 10 : 0,
      best_pct: r.best_pct
    };
  }).sort(compareByUno);

  const blockStats = Array.from(blockMap.values()).map((b) => ({
    block_name: b.block_name,
    total_schools: b.total_schools,
    active_schools: b.active_schools,
    registered_students: b.registered_students,
    mcq_participants: b.mcq_participants,
    total_attempts: b.total_attempts,
    avg_pct: b.total_attempts ? Math.round((b.pct_sum / b.total_attempts) * 10) / 10 : 0
  })).sort((a, b) => b.registered_students - a.registered_students || a.block_name.localeCompare(b.block_name));

  const assemblyStats = Array.from(asmMap.values()).map((a) => ({
    assembly: a.assembly,
    total_schools: a.total_schools,
    active_schools: a.active_schools,
    registered_students: a.registered_students,
    total_attempts: a.total_attempts,
    avg_pct: a.total_attempts ? Math.round((a.pct_sum / a.total_attempts) * 10) / 10 : 0
  })).sort((a, b) => b.registered_students - a.registered_students);

  const subjectStats = Array.from(subjMap.values()).map((s) => ({
    class_name: s.class_name,
    subject: s.subject,
    unique_students: s.students.size,
    attempts: s.attempts,
    avg_pct: s.attempts ? Math.round((s.pct_sum / s.attempts) * 10) / 10 : 0
  })).sort((a, b) => b.attempts - a.attempts);

  const avgMcqPct = mcqScores.length
    ? Math.round((mcqScores.reduce((a, m) => a + Number(m.pct || 0), 0) / mcqScores.length) * 10) / 10
    : 0;
  const activeSchools = schoolStats.filter((s) => s.registered_students > 0).length;
  const todayUtc = new Date().toISOString().slice(0, 10);
  const activeToday = students.filter((st) => String(st.last_login_at || "").slice(0, 10) === todayUtc).length;

  return {
    stats: {
      total_schools: schools.length,
      active_schools: activeSchools,
      zero_schools: Math.max(0, schools.length - activeSchools),
      total_students: students.length,
      active_today: activeToday,
      total_mcq_attempts: mcqScores.length,
      avg_mcq_pct: avgMcqPct,
      public_users: Number(publicCntRes && publicCntRes.cnt ? publicCntRes.cnt : 0)
    },
    block_stats: blockStats,
    assembly_stats: assemblyStats,
    subject_stats: subjectStats,
    school_stats: schoolStats
  };
}

async function handleCeoData(request, env) {
  if (request.method !== "GET") return jsonResponse({ ok: false, error: "Read-only CEO endpoint (GET only)." }, 405);
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || session.role !== "ceo") {
    return jsonResponse({ ok: false, error: "Unauthorized CEO session." }, 401);
  }
  const data = await buildDistrictAnalytics(env.DB, { stateBoardHssOnly: true });
  return jsonResponse({ ok: true, state_board_hss_only: true, ceo: { username: session.username, display_name: session.display_name }, ...data });
}

async function handleCeoExport(request, env) {
  if (request.method !== "GET") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || session.role !== "ceo") {
    return jsonResponse({ ok: false, error: "Unauthorized CEO session." }, 401);
  }
  const data = await buildDistrictAnalytics(env.DB, { stateBoardHssOnly: true });
  const type = (new URL(request.url).searchParams.get("type") || "school_stats").toLowerCase();
  if (type === "block_summary") {
    return toCsvResponse(data.block_stats, "ceo_sivagangai_block_summary.csv");
  }
  return toCsvResponse(data.school_stats, "ceo_sivagangai_school_report.csv");
}

// ============================================================================
// MCQ SCORES (STUDENT) & BOOKMARKS (STUDENT + PUBLIC)
// ============================================================================
async function handleMcqScore(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session || !session.student_id) return jsonResponse({ ok: false, error: "Unauthorized session." }, 401);

  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON." }, 400); }
    const chapterId = String(body.chapter_id || "").trim().slice(0, 60);
    const className = String(body.class_name || "").trim().slice(0, 10);
    const subject = String(body.subject || "").trim().slice(0, 30);
    const chapterTitle = String(body.chapter_title || "").trim().slice(0, 140);
    const score = Number(body.score);
    const total = Number(body.total);
    const mode = String(body.mode || "Quiz").trim().slice(0, 30);
    if (!chapterId || !Number.isFinite(score) || !Number.isFinite(total) || total < 1 || score < 0 || score > total) {
      return jsonResponse({ ok: false, error: "Invalid score payload." }, 400);
    }
    const pct = Math.round((score * 100) / total);
    await env.DB.prepare(
      `INSERT INTO mcq_scores (student_id, chapter_id, class_name, subject, chapter_title, score, total, pct, mode)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(session.student_id, chapterId, className, subject, chapterTitle, Math.round(score), Math.round(total), pct, mode).run();
    return jsonResponse({ ok: true, pct }, 201);
  }

  if (request.method === "GET") {
    const res = await env.DB.prepare(
      "SELECT chapter_id, class_name, subject, chapter_title, score, total, pct, mode, submitted_at FROM mcq_scores WHERE student_id = ? ORDER BY submitted_at DESC LIMIT 200"
    ).bind(session.student_id).all();
    return jsonResponse({ ok: true, scores: res.results || [] });
  }

  return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
}

async function handleBookmarks(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  await ensureExtendedSchema(env.DB);
  const secret = getAuthSecret(env);
  const session = await verifySessionToken(getBearerToken(request), secret);
  if (!session) return jsonResponse({ ok: false, error: "Unauthorized session." }, 401);

  const isPublic = session.role === "public" && session.user_id;
  const isStudent = !!session.student_id;
  if (!isPublic && !isStudent) return jsonResponse({ ok: false, error: "Unauthorized session." }, 401);

  const table = isPublic ? "public_bookmarks" : "bookmarks";
  const ownerCol = isPublic ? "user_id" : "student_id";
  const ownerId = isPublic ? session.user_id : session.student_id;

  if (request.method === "GET") {
    const bm = await env.DB.prepare(
      `SELECT page_url, course_title, category, saved_at FROM ${table} WHERE ${ownerCol} = ? ORDER BY saved_at DESC`
    ).bind(ownerId).all();
    return jsonResponse({ ok: true, bookmarks: bm.results || [] });
  }

  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON payload." }, 400); }
    const items = Array.isArray(body.items) ? body.items : [body];
    const validItems = items
      .map((it) => ({
        page_url: String(it.page_url || "").trim().slice(0, 200),
        course_title: String(it.course_title || "").trim().slice(0, 180),
        category: String(it.category || "").trim().slice(0, 80)
      }))
      .filter((it) => it.page_url && it.course_title)
      .slice(0, 60);

    if (!validItems.length) return jsonResponse({ ok: false, error: "No valid bookmark items provided." }, 400);

    const stmts = validItems.map((it) =>
      env.DB.prepare(
        `INSERT INTO ${table} (${ownerCol}, page_url, course_title, category, saved_at)
         VALUES (?, ?, ?, ?, datetime('now'))
         ON CONFLICT(${ownerCol}, page_url) DO UPDATE SET
           course_title = excluded.course_title,
           category = excluded.category,
           saved_at = datetime('now')`
      ).bind(ownerId, it.page_url, it.course_title, it.category)
    );
    if (isStudent && Array.isArray(body.items)) {
      stmts.push(
        env.DB.prepare("INSERT INTO login_logs (student_id, device_type, action) VALUES (?, ?, 'sync')")
          .bind(ownerId, detectDeviceType(request))
      );
    }
    await env.DB.batch(stmts);

    const bm = await env.DB.prepare(
      `SELECT page_url, course_title, category, saved_at FROM ${table} WHERE ${ownerCol} = ? ORDER BY saved_at DESC`
    ).bind(ownerId).all();
    return jsonResponse({ ok: true, bookmarks: bm.results || [] });
  }

  if (request.method === "DELETE") {
    let pageUrl = new URL(request.url).searchParams.get("page_url") || "";
    if (!pageUrl) {
      try { pageUrl = String((await request.json()).page_url || "").trim(); } catch {}
    }
    if (!pageUrl) return jsonResponse({ ok: false, error: "page_url is required." }, 400);
    await env.DB.prepare(`DELETE FROM ${table} WHERE ${ownerCol} = ? AND page_url = ?`).bind(ownerId, pageUrl).run();
    const bm = await env.DB.prepare(
      `SELECT page_url, course_title, category, saved_at FROM ${table} WHERE ${ownerCol} = ? ORDER BY saved_at DESC`
    ).bind(ownerId).all();
    return jsonResponse({ ok: true, bookmarks: bm.results || [] });
  }

  return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
}

// ============================================================================
// 5. ADMIN ENDPOINTS (SCHOOLS MASTER, BULK PASSWORD MANAGER, CEO, PUBLIC, EXPORTS)
// ============================================================================
async function handleAdminAccounts(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  const auth = checkAdminKey(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  await ensureExtendedSchema(env.DB);

  if (request.method === "GET") {
    const [schoolsRes, usersRes] = await Promise.all([
      env.DB.prepare("SELECT udise, uno, block_name, school_name_en, school_name_ta, management, level, school_email, hm_name, hm_whatsapp, profile_updated_at, COALESCE(login_enabled, 1) AS login_enabled FROM schools ORDER BY block_name ASC, school_name_en ASC").all(),
      env.DB.prepare("SELECT id, role, username, display_name, school_udise, block_name, must_change_password, active, login_count, created_at, last_login_at FROM portal_users ORDER BY role ASC, last_login_at DESC").all()
    ]);
    const users = usersRes.results || [];
    const schoolUserMap = new Map(users.filter((u) => u.role === "school").map((u) => [u.username, u]));
    const schoolAccounts = (schoolsRes.results || []).map((sc) => {
      const u = schoolUserMap.get(sc.udise);
      return {
        udise: sc.udise,
        uno: sc.uno || "",
        block_name: sc.block_name || "",
        school_name_en: sc.school_name_en || "",
        school_name_ta: sc.school_name_ta || "",
        management: sc.management || "",
        mgmt_group: normalizeMgmtGroup(sc.management),
        level: sc.level || "",
        school_email: sc.school_email || "",
        hm_name: sc.hm_name || "",
        hm_whatsapp: sc.hm_whatsapp || "",
        profile_updated_at: sc.profile_updated_at || "",
        login_enabled: Number(sc.login_enabled) !== 0 && (!u || !!u.active),
        is_state_board: isStateBoardSchool(sc),
        is_state_board_hss: isStateBoardHss(sc),
        has_account: !!u,
        must_change_password: u ? !!u.must_change_password : false,
        login_count: u ? u.login_count : 0,
        last_login_at: u ? u.last_login_at : ""
      };
    });
    schoolAccounts.sort(compareByUno);
    const mailTransport = env.GAS_MAIL_WEBHOOK_URL ? "apps_script" : (env.RESEND_API_KEY ? "resend" : "none");
    return jsonResponse({
      ok: true,
      portal_db_bound: !!env.PORTAL_DB,
      mail_transport: mailTransport,
      school_accounts: schoolAccounts,
      ceo_accounts: users.filter((u) => u.role === "ceo"),
      public_users: users.filter((u) => u.role === "public")
    });
  }

  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON." }, 400); }
    const action = String(body.action || "").trim().toLowerCase();

    if (action === "bulk_generate_schools") {
      const mode = String(body.mode || "missing_only").toLowerCase();
      const filterLevel = String(body.level || "").trim().toUpperCase();
      const filterMgmt = String(body.mgmt_group || "").trim().toLowerCase();
      const filterBlock = String(body.block_name || "").trim();

      const [schoolsRes, existingRes] = await Promise.all([
        env.DB.prepare("SELECT udise, block_name, school_name_en, school_name_ta, management, level, school_email, hm_name, hm_whatsapp FROM schools ORDER BY block_name ASC, school_name_en ASC").all(),
        env.DB.prepare("SELECT username FROM portal_users WHERE role = 'school'").all()
      ]);
      const existingSet = new Set((existingRes.results || []).map((r) => r.username));
      const targets = (schoolsRes.results || []).filter((sc) => {
        if (filterLevel && String(sc.level || "").toUpperCase() !== filterLevel) return false;
        if (filterMgmt && normalizeMgmtGroup(sc.management) !== filterMgmt) return false;
        if (filterBlock && String(sc.block_name || "") !== filterBlock) return false;
        return mode === "reset_all" || !existingSet.has(sc.udise);
      });

      if (!targets.length) {
        return jsonResponse({ ok: true, generated: 0, credentials: [], message: "தேர்ந்தெடுக்கப்பட்ட பிரிவில் புதிய பள்ளிகள் எதுவும் இல்லை." });
      }

      const credentials = [];
      const stmts = [];
      for (const sc of targets) {
        const pwd = generateRandomDigits(6);
        const salt = generateSaltHex(16);
        const hash = await hashPin(pwd, salt);
        const name = sc.school_name_en || sc.school_name_ta || sc.udise;
        credentials.push({
          udise: sc.udise,
          block_name: sc.block_name || "",
          level: sc.level || "",
          management: sc.management || "",
          mgmt_group: normalizeMgmtGroup(sc.management),
          school_name: name,
          school_email: sc.school_email || "",
          hm_whatsapp: sc.hm_whatsapp || "",
          temp_password: pwd
        });
        stmts.push(
          env.DB.prepare(
            `INSERT INTO portal_users (role, username, display_name, school_udise, block_name, pin_hash, pin_salt, must_change_password, active)
             VALUES ('school', ?, ?, ?, ?, ?, ?, 1, 1)
             ON CONFLICT(role, username) DO UPDATE SET
               display_name = excluded.display_name,
               block_name = excluded.block_name,
               pin_hash = excluded.pin_hash,
               pin_salt = excluded.pin_salt,
               must_change_password = 1,
               active = 1`
          ).bind(sc.udise, name, sc.udise, sc.block_name || "", hash, salt)
        );
      }

      const BATCH = 40;
      for (let i = 0; i < stmts.length; i += BATCH) {
        await env.DB.batch(stmts.slice(i, i + BATCH));
      }

      return jsonResponse({ ok: true, generated: credentials.length, credentials });
    }

    if (action === "reset_school_password") {
      const udise = String(body.udise || "").replace(/\D/g, "");
      if (!UDISE_RE.test(udise)) return jsonResponse({ ok: false, error: "11-digit UDISE required." }, 400);
      const pwd = String(body.password || "").trim() || generateRandomDigits(6);
      const sc = await env.DB.prepare("SELECT udise, block_name, school_name_en, school_name_ta, level, management, school_email, hm_whatsapp FROM schools WHERE udise = ?").bind(udise).first();
      const name = (sc && (sc.school_name_en || sc.school_name_ta)) || udise;
      const block = (sc && sc.block_name) || "";
      const salt = generateSaltHex(16);
      const hash = await hashPin(pwd, salt);
      await env.DB.prepare(
        `INSERT INTO portal_users (role, username, display_name, school_udise, block_name, pin_hash, pin_salt, must_change_password, active)
         VALUES ('school', ?, ?, ?, ?, ?, ?, 1, 1)
         ON CONFLICT(role, username) DO UPDATE SET
           display_name = excluded.display_name, block_name = excluded.block_name,
           pin_hash = excluded.pin_hash, pin_salt = excluded.pin_salt,
           must_change_password = 1, active = 1`
      ).bind(udise, name, udise, block, hash, salt).run();
      return jsonResponse({ ok: true, udise, school_name: name, block_name: block, level: (sc && sc.level) || "", management: (sc && sc.management) || "", school_email: (sc && sc.school_email) || "", hm_whatsapp: (sc && sc.hm_whatsapp) || "", temp_password: pwd });
    }

    if (action === "update_school_contact" || action === "update_school_details") {
      const udise = String(body.udise || "").replace(/\D/g, "");
      if (!UDISE_RE.test(udise)) return jsonResponse({ ok: false, error: "11-digit UDISE required." }, 400);
      const existing = await env.DB.prepare("SELECT udise, uno, school_name_en, school_name_ta, block_name, level, management FROM schools WHERE udise = ?").bind(udise).first();
      if (!existing) return jsonResponse({ ok: false, error: "School not found for UDISE " + udise }, 404);

      const uno = body.uno !== undefined ? String(body.uno || "").trim().slice(0, 20) : (existing.uno || "");
      const schoolNameEn = body.school_name_en !== undefined ? String(body.school_name_en || "").trim().slice(0, 160) : (existing.school_name_en || "");
      const schoolNameTa = body.school_name_ta !== undefined ? String(body.school_name_ta || "").trim().slice(0, 160) : (existing.school_name_ta || "");
      const blockName = body.block_name !== undefined ? String(body.block_name || "").trim().slice(0, 80) : (existing.block_name || "");
      const level = body.level !== undefined ? String(body.level || "").trim().toUpperCase().slice(0, 16) : (existing.level || "");
      const management = body.management !== undefined ? String(body.management || "").trim().toUpperCase().slice(0, 24) : (existing.management || "");
      const schoolEmail = String(body.school_email || "").trim().toLowerCase().slice(0, 120);
      const hmName = String(body.hm_name || "").trim().slice(0, 100);
      const hmWhatsapp = String(body.hm_whatsapp || "").replace(/\D/g, "").slice(0, 10);

      if (!schoolNameEn) return jsonResponse({ ok: false, error: "School Name is required." }, 400);
      if (schoolEmail && !EMAIL_RE.test(schoolEmail)) return jsonResponse({ ok: false, error: "Invalid email format." }, 400);
      if (hmWhatsapp && !MOBILE_RE.test(hmWhatsapp)) return jsonResponse({ ok: false, error: "Invalid 10-digit WhatsApp number." }, 400);

      await env.DB.prepare(
        `UPDATE schools
         SET uno = ?, school_name_en = ?, school_name_ta = ?, block_name = ?, level = ?, management = ?,
             school_email = ?, hm_name = ?, hm_whatsapp = ?, profile_updated_at = datetime('now'), updated_at = datetime('now')
         WHERE udise = ?`
      ).bind(uno, schoolNameEn, schoolNameTa, blockName, level, management, schoolEmail, hmName, hmWhatsapp, udise).run();

      await env.DB.prepare(
        "UPDATE portal_users SET display_name = ?, block_name = ? WHERE role = 'school' AND username = ?"
      ).bind(schoolNameEn, blockName, udise).run();

      return jsonResponse({
        ok: true, udise, uno,
        school_name_en: schoolNameEn, school_name_ta: schoolNameTa,
        block_name: blockName, level, management, mgmt_group: normalizeMgmtGroup(management),
        school_email: schoolEmail, hm_name: hmName, hm_whatsapp: hmWhatsapp
      });
    }

    if (action === "delete_school") {
      const udise = String(body.udise || "").trim();
      if (!udise) return jsonResponse({ ok: false, error: "udise is required." }, 400);
      await env.DB.batch([
        env.DB.prepare("DELETE FROM portal_users WHERE role = 'school' AND username = ?").bind(udise),
        env.DB.prepare("DELETE FROM schools WHERE udise = ?").bind(udise)
      ]);
      return jsonResponse({ ok: true, deleted_udise: udise });
    }

    if (action === "toggle_school_login") {
      const udise = String(body.udise || "").trim();
      const enabled = body.enabled ? 1 : 0;
      if (!udise) return jsonResponse({ ok: false, error: "udise is required." }, 400);
      await env.DB.batch([
        env.DB.prepare("UPDATE schools SET login_enabled = ?, updated_at = datetime('now') WHERE udise = ?").bind(enabled, udise),
        env.DB.prepare("UPDATE portal_users SET active = ? WHERE role = 'school' AND username = ?").bind(enabled, udise)
      ]);
      return jsonResponse({ ok: true, udise, login_enabled: !!enabled });
    }

    if (action === "bulk_set_school_login") {
      const mode = String(body.mode || "").trim().toLowerCase();
      if (mode === "stateboard_hss_only") {
        const allRes = await env.DB.prepare("SELECT udise, management, level, school_name_en FROM schools").all();
        const stmts = [];
        let activeCount = 0;
        let suspendedCount = 0;
        for (const sc of (allRes.results || [])) {
          const en = isStateBoardHss(sc) ? 1 : 0;
          if (en) activeCount++; else suspendedCount++;
          stmts.push(env.DB.prepare("UPDATE schools SET login_enabled = ?, updated_at = datetime('now') WHERE udise = ?").bind(en, sc.udise));
          stmts.push(env.DB.prepare("UPDATE portal_users SET active = ? WHERE role = 'school' AND username = ?").bind(en, sc.udise));
        }
        for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
        return jsonResponse({ ok: true, mode, active_count: activeCount, suspended_count: suspendedCount });
      }
      if (mode === "suspend_filtered" || mode === "activate_filtered") {
        const udises = Array.isArray(body.udises) ? body.udises.map((u) => String(u || "").trim()).filter(Boolean) : [];
        if (!udises.length) return jsonResponse({ ok: false, error: "No schools selected." }, 400);
        const en = mode === "activate_filtered" ? 1 : 0;
        const stmts = [];
        for (const u of udises) {
          stmts.push(env.DB.prepare("UPDATE schools SET login_enabled = ?, updated_at = datetime('now') WHERE udise = ?").bind(en, u));
          stmts.push(env.DB.prepare("UPDATE portal_users SET active = ? WHERE role = 'school' AND username = ?").bind(en, u));
        }
        for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
        return jsonResponse({ ok: true, mode, updated: udises.length, login_enabled: !!en });
      }
      return jsonResponse({ ok: false, error: "Invalid mode." }, 400);
    }

    if (action === "sync_from_portal_db") {
      if (!env.PORTAL_DB) {
        return jsonResponse({ ok: false, error: "PORTAL_DB (ceosvg-portal-db) is not bound in Cloudflare Worker settings yet." }, 503);
      }
      const { schools: portalSchools, latestUpdatedAt } = await readAllSchoolsFromPortalDb(env.PORTAL_DB);
      if (!portalSchools.length) {
        return jsonResponse({
          ok: false,
          error: "ceosvg-portal-db (portal_kv_store) இல் பள்ளிகள் தரவு எதுவும் கிடைக்கவில்லை (CEOSVG_MASTER_SCHOOLS / master_schools_by_uno)."
        }, 404);
      }

      const existingRes = await env.DB.prepare("SELECT udise FROM schools").all();
      const existingSet = new Set((existingRes.results || []).map((r) => String(r.udise || "").trim()));
      let updatedExisting = 0;
      let insertedNew = 0;

      const stmts = portalSchools.map((s) => {
        if (existingSet.has(s.udise)) updatedExisting++;
        else insertedNew++;
        return env.DB.prepare(
          `INSERT INTO schools (udise, uno, dge_no, block_name, assembly, school_name_en, school_name_ta, management, level, school_email, hm_name, hm_whatsapp, profile_updated_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
           ON CONFLICT(udise) DO UPDATE SET
             uno = COALESCE(NULLIF(excluded.uno, ''), schools.uno),
             dge_no = COALESCE(NULLIF(excluded.dge_no, ''), schools.dge_no),
             block_name = COALESCE(NULLIF(excluded.block_name, ''), schools.block_name),
             assembly = COALESCE(NULLIF(excluded.assembly, ''), schools.assembly),
             school_name_en = COALESCE(NULLIF(excluded.school_name_en, ''), schools.school_name_en),
             school_name_ta = COALESCE(NULLIF(excluded.school_name_ta, ''), schools.school_name_ta),
             management = COALESCE(NULLIF(excluded.management, ''), schools.management),
             level = COALESCE(NULLIF(excluded.level, ''), schools.level),
             school_email = COALESCE(NULLIF(excluded.school_email, ''), schools.school_email),
             hm_name = COALESCE(NULLIF(excluded.hm_name, ''), schools.hm_name),
             hm_whatsapp = COALESCE(NULLIF(excluded.hm_whatsapp, ''), schools.hm_whatsapp),
             updated_at = datetime('now')`
        ).bind(
          s.udise, s.uno, s.dge_no, s.block_name, s.assembly,
          s.school_name_en, s.school_name_ta, s.management, s.level,
          s.school_email, s.hm_name, s.hm_whatsapp
        );
      });

      for (let i = 0; i < stmts.length; i += 50) {
        await env.DB.batch(stmts.slice(i, i + 50));
      }

      return jsonResponse({
        ok: true,
        portal_db_bound: true,
        source_count: portalSchools.length,
        updated_existing: updatedExisting,
        inserted_new: insertedNew,
        portal_updated_at: latestUpdatedAt
      });
    }

    if (action === "bulk_upload_school_contacts") {
      const rows = Array.isArray(body.rows) ? body.rows : [];
      if (!rows.length) return jsonResponse({ ok: false, error: "No rows provided." }, 400);
      const existingRes = await env.DB.prepare("SELECT udise FROM schools").all();
      const existingSet = new Set((existingRes.results || []).map((r) => String(r.udise || "").trim()));

      let updated = 0;
      let notFound = 0;
      const warnings = [];
      const stmts = [];

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i] || {};
        const udise = String(r.udise || "").replace(/\D/g, "").slice(0, 11);
        if (!UDISE_RE.test(udise)) {
          warnings.push(`Row ${i + 2}: Invalid UDISE (${r.udise || ""})`);
          continue;
        }
        if (!existingSet.has(udise)) {
          notFound++;
          if (warnings.length < 25) warnings.push(`UDISE ${udise}: Not found in D1 schools master`);
          continue;
        }
        const uno = String(r.uno || r.unique_no || "").trim().slice(0, 20);
        const hmName = String(r.hm_name || "").trim().slice(0, 100);
        const rawEmail = String(r.school_email || "").trim().toLowerCase().slice(0, 120);
        const rawMob = String(r.hm_whatsapp || "").replace(/\D/g, "");
        const mob10 = rawMob.length >= 10 ? rawMob.slice(-10) : rawMob;

        let validEmail = "";
        if (rawEmail) {
          if (EMAIL_RE.test(rawEmail)) validEmail = rawEmail;
          else if (warnings.length < 25) warnings.push(`UDISE ${udise}: Invalid email (${rawEmail})`);
        }
        let validMob = "";
        if (rawMob) {
          if (MOBILE_RE.test(mob10)) validMob = mob10;
          else if (warnings.length < 25) warnings.push(`UDISE ${udise}: Invalid 10-digit WhatsApp (${rawMob})`);
        }

        stmts.push(
          env.DB.prepare(
            `UPDATE schools
             SET uno = COALESCE(NULLIF(?, ''), uno),
                 school_email = COALESCE(NULLIF(?, ''), school_email),
                 hm_name = COALESCE(NULLIF(?, ''), hm_name),
                 hm_whatsapp = COALESCE(NULLIF(?, ''), hm_whatsapp),
                 profile_updated_at = datetime('now'),
                 updated_at = datetime('now')
             WHERE udise = ?`
          ).bind(uno, validEmail, hmName, validMob, udise)
        );
        updated++;
      }

      for (let i = 0; i < stmts.length; i += 50) {
        await env.DB.batch(stmts.slice(i, i + 50));
      }

      return jsonResponse({
        ok: true,
        total_received: rows.length,
        updated,
        not_found: notFound,
        warnings
      });
    }

    if (action === "mail_quota") {
      if (env.GAS_MAIL_WEBHOOK_URL) {
        const qr = await callGasMailer(env, { action: "quota" });
        if (qr.ok) {
          return jsonResponse({ ok: true, transport: "apps_script", remaining_quota: qr.remaining_quota });
        }
        return jsonResponse({ ok: false, transport: "apps_script", error: qr.error || "Apps Script quota check failed." }, 200);
      }
      if (env.RESEND_API_KEY) {
        return jsonResponse({ ok: true, transport: "resend", remaining_quota: null });
      }
      return jsonResponse({ ok: true, transport: "none", remaining_quota: null });
    }

    if (action === "send_school_email") {
      const toEmail = String(body.to_email || "").trim().toLowerCase();
      const udise = String(body.udise || "").trim();
      const schoolName = String(body.school_name || udise).trim();
      const tempPwd = String(body.temp_password || "").trim();
      if (!EMAIL_RE.test(toEmail)) return jsonResponse({ ok: false, error: "Valid recipient email required." }, 400);
      const subject = String(body.subject || `cg.ceosvg.in School Login Credentials — ${schoolName} (UDISE: ${udise})`).trim();
      const textBody = String(body.body || [
        `Dear Headmaster / Principal (${schoolName}),`,
        ``,
        `Your School Login credentials for Sivagangai District Higher Education & Career Guidance Portal (https://cg.ceosvg.in/school-dashboard.html) are ready:`,
        ``,
        `11-Digit UDISE Code: ${udise}`,
        `Temporary Password: ${tempPwd}`,
        `Portal Link: https://cg.ceosvg.in/school-dashboard.html`,
        ``,
        `On your first login, please register your School Official Email ID, Headmaster WhatsApp Number, and set a new password.`,
        ``,
        `Chief Educational Office, Sivagangai District.`
      ].join("\n"));
      const htmlBody = buildSchoolEmailHtml(subject, textBody, udise, schoolName, tempPwd);
      const resMail = await sendViaConfiguredTransport(env, { to: toEmail, subject, textBody, htmlBody, udise, schoolName });
      await logMailAttempt(env.DB, toEmail, udise, schoolName, subject, resMail.sent_via || "none", resMail.ok ? "sent" : "failed", resMail.error || "");
      return jsonResponse(resMail, 200);
    }

    if (action === "send_bulk_school_mail") {
      const recipients = Array.isArray(body.recipients) ? body.recipients.slice(0, 15) : [];
      const subjectTpl = String(body.subject || "").trim().slice(0, 200);
      const msgTpl = String(body.message_template || "").trim().slice(0, 6000);
      if (!recipients.length) return jsonResponse({ ok: false, error: "No recipients provided." }, 400);
      if (!subjectTpl || !msgTpl) return jsonResponse({ ok: false, error: "Subject and message are required." }, 400);

      const renderTpl = (tpl, rec) => tpl
        .replace(/\{\{school_name\}\}/gi, String(rec.school_name || rec.udise || ""))
        .replace(/\{\{udise\}\}/gi, String(rec.udise || ""))
        .replace(/\{\{block_name\}\}/gi, String(rec.block_name || ""))
        .replace(/\{\{hm_name\}\}/gi, String(rec.hm_name || "Headmaster / Principal"))
        .replace(/\{\{temp_password\}\}/gi, String(rec.temp_password || ""));

      const prepared = [];
      for (const rec of recipients) {
        const to = String(rec.to_email || "").trim().toLowerCase();
        if (!EMAIL_RE.test(to)) continue;
        const sub = renderTpl(subjectTpl, rec);
        const txt = renderTpl(msgTpl, rec);
        const htm = buildSchoolEmailHtml(sub, txt, rec.udise || "", rec.school_name || "", rec.temp_password || "");
        prepared.push({ to, subject: sub, body: txt, htmlBody: htm, udise: rec.udise || "", school_name: rec.school_name || "" });
      }
      if (!prepared.length) return jsonResponse({ ok: false, error: "No valid recipient email addresses in this batch." }, 400);

      if (env.GAS_MAIL_WEBHOOK_URL) {
        const gasRes = await callGasMailer(env, { action: "send_batch", messages: prepared });
        if (!gasRes.ok) {
          return jsonResponse({ ok: false, fallback_mailto: true, error: gasRes.error || "Apps Script batch send failed." }, 200);
        }
        const results = Array.isArray(gasRes.results) ? gasRes.results : [];
        for (const r of results) {
          const item = prepared.find((m) => m.to === r.to && m.udise === r.udise) || prepared[0];
          await logMailAttempt(env.DB, r.to || "", r.udise || "", item ? item.school_name : "", item ? item.subject : subjectTpl, "apps_script", r.ok ? "sent" : "failed", r.error || "");
        }
        return jsonResponse({
          ok: true,
          sent_via: "apps_script",
          sent_count: gasRes.sent_count || 0,
          failed_count: gasRes.failed_count || 0,
          remaining_quota: gasRes.remaining_quota,
          results
        });
      }

      if (env.RESEND_API_KEY) {
        let sentCount = 0, failedCount = 0;
        const results = [];
        for (const m of prepared) {
          const r = await sendViaResend(env, m.to, m.subject, m.body, m.htmlBody);
          if (r.ok) sentCount++; else failedCount++;
          results.push({ udise: m.udise, to: m.to, ok: r.ok, error: r.error || "" });
          await logMailAttempt(env.DB, m.to, m.udise, m.school_name, m.subject, "resend", r.ok ? "sent" : "failed", r.error || "");
        }
        return jsonResponse({ ok: true, sent_via: "resend", sent_count: sentCount, failed_count: failedCount, remaining_quota: null, results });
      }

      return jsonResponse({
        ok: false,
        fallback_mailto: true,
        error: "GAS_MAIL_WEBHOOK_URL (Google Apps Script) or RESEND_API_KEY is not configured in Cloudflare Secrets."
      }, 200);
    }

    if (action === "upsert_ceo") {
      const username = String(body.username || "ceo_svg").trim().toLowerCase().slice(0, 40);
      const displayName = String(body.display_name || "முதன்மைக் கல்வி அலுவலர், சிவகங்கை").trim().slice(0, 100);
      const pwd = String(body.password || "").trim();
      if (!username || pwd.length < 6) {
        return jsonResponse({ ok: false, error: "CEO பயனர் பெயர் மற்றும் குறைந்தது 6-எழுத்து கடவுச்சொல் தேவை." }, 400);
      }
      const salt = generateSaltHex(16);
      const hash = await hashPin(pwd, salt);
      await env.DB.prepare(
        `INSERT INTO portal_users (role, username, display_name, pin_hash, pin_salt, must_change_password, active)
         VALUES ('ceo', ?, ?, ?, ?, 0, 1)
         ON CONFLICT(role, username) DO UPDATE SET
           display_name = excluded.display_name, pin_hash = excluded.pin_hash, pin_salt = excluded.pin_salt, active = 1`
      ).bind(username, displayName, hash, salt).run();
      return jsonResponse({ ok: true, username, display_name: displayName });
    }

    if (action === "reset_student_pin") {
      const studentId = Number(body.student_id || 0);
      const newPin = String(body.new_pin || "").trim() || generateRandomDigits(4);
      if (!studentId || !PIN_RE.test(newPin)) return jsonResponse({ ok: false, error: "Valid student_id and 4-digit PIN required." }, 400);
      const st = await env.DB.prepare("SELECT id, name, COALESCE(NULLIF(emis_id,''), mobile) AS emis_id FROM students WHERE id = ?").bind(studentId).first();
      if (!st) return jsonResponse({ ok: false, error: "Student not found." }, 404);
      const salt = generateSaltHex(16);
      const hash = await hashPin(newPin, salt);
      await env.DB.prepare("UPDATE students SET pin_hash = ?, pin_salt = ? WHERE id = ?").bind(hash, salt, st.id).run();
      return jsonResponse({ ok: true, student_id: st.id, student_name: st.name, emis_id: st.emis_id, new_pin: newPin });
    }

    if (action === "delete_public_user") {
      const uid = Number(body.user_id || 0);
      if (!uid) return jsonResponse({ ok: false, error: "user_id required." }, 400);
      await env.DB.prepare("DELETE FROM portal_users WHERE id = ? AND role = 'public'").bind(uid).run();
      return jsonResponse({ ok: true, deleted_id: uid });
    }

    return jsonResponse({ ok: false, error: "Unsupported action." }, 400);
  }

  return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
}

async function handleAdminSchoolsUpload(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  const auth = checkAdminKey(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  await ensureExtendedSchema(env.DB);

  if (request.method === "DELETE") {
    const udise = (new URL(request.url).searchParams.get("udise") || "").trim();
    if (!udise) return jsonResponse({ ok: false, error: "udise is required." }, 400);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM portal_users WHERE role = 'school' AND username = ?").bind(udise),
      env.DB.prepare("DELETE FROM schools WHERE udise = ?").bind(udise)
    ]);
    return jsonResponse({ ok: true, deleted_udise: udise });
  }

  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON." }, 400); }
  const rows = Array.isArray(body.schools) ? body.schools : [];
  if (!rows.length) return jsonResponse({ ok: false, error: "No school records provided." }, 400);

  if (body.replace_all === true) {
    await env.DB.prepare("DELETE FROM schools").run();
  }

  const valid = rows
    .map((r) => ({
      udise: String(r.udise || "").trim().slice(0, 30),
      uno: String(r.uno || "").trim().slice(0, 20),
      dge_no: String(r.dge_no || "").trim().slice(0, 30),
      block_name: String(r.block_name || "").trim().slice(0, 80),
      assembly: String(r.assembly || "").trim().slice(0, 80),
      school_name_en: String(r.school_name_en || "").trim().slice(0, 180),
      school_name_ta: String(r.school_name_ta || "").trim().slice(0, 180),
      management: String(r.management || "").trim().slice(0, 30),
      level: String(r.level || "").trim().slice(0, 20)
    }))
    .filter((r) => r.udise && (r.school_name_en || r.school_name_ta));

  const BATCH_SIZE = 50;
  for (let i = 0; i < valid.length; i += BATCH_SIZE) {
    const slice = valid.slice(i, i + BATCH_SIZE);
    const stmts = slice.map((s) =>
      env.DB.prepare(
        `INSERT INTO schools (udise, uno, dge_no, block_name, assembly, school_name_en, school_name_ta, management, level, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(udise) DO UPDATE SET
           uno = excluded.uno, dge_no = excluded.dge_no, block_name = excluded.block_name,
           assembly = excluded.assembly, school_name_en = excluded.school_name_en,
           school_name_ta = excluded.school_name_ta, management = excluded.management,
           level = excluded.level, updated_at = datetime('now')`
      ).bind(s.udise, s.uno, s.dge_no, s.block_name, s.assembly, s.school_name_en, s.school_name_ta, s.management, s.level)
    );
    await env.DB.batch(stmts);
  }

  return jsonResponse({ ok: true, upserted: valid.length });
}

async function handleAdminExport(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  const auth = checkAdminKey(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  await ensureExtendedSchema(env.DB);

  const url = new URL(request.url);
  const type = (url.searchParams.get("type") || "students").toLowerCase();
  let query, filename;
  if (type === "teachers") {
    query = `SELECT id, display_name AS name, username AS mobile, COALESCE(email,'') AS email,
                    COALESCE(NULLIF(district,''),'Sivagangai') AS district, COALESCE(school_name,'') AS school_name,
                    COALESCE(block_name,'') AS block_name, COALESCE(subject,'') AS subject,
                    login_count, created_at, last_login_at
             FROM portal_users WHERE role = 'teacher' ORDER BY id DESC`;
    filename = "cg_ceosvg_teachers.csv";
  } else if (type === "bookmarks") {
    query = `SELECT b.id, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.name, s.block_name, s.school_name, s.class_group, b.course_title, b.page_url, b.category, b.saved_at
             FROM bookmarks b JOIN students s ON b.student_id = s.id ORDER BY b.saved_at DESC`;
    filename = "cg_ceosvg_bookmarks.csv";
  } else if (type === "logs") {
    query = `SELECT l.id, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.name, s.school_name, l.device_type, l.action, l.logged_at
             FROM login_logs l JOIN students s ON l.student_id = s.id ORDER BY l.logged_at DESC LIMIT 5000`;
    filename = "cg_ceosvg_login_logs.csv";
  } else if (type === "schools") {
    query = `SELECT udise, uno, dge_no, block_name, assembly, school_name_en, school_name_ta, management, level, school_email, hm_name, hm_whatsapp, profile_updated_at, updated_at
             FROM schools ORDER BY block_name ASC, school_name_en ASC`;
    filename = "cg_ceosvg_schools_master.csv";
  } else if (type === "mcq_scores") {
    query = `SELECT m.id, s.name AS student_name, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.block_name, s.school_udise, s.school_name, s.class_group,
                    m.class_name, m.subject, m.chapter_title, m.score, m.total, m.pct, m.mode, m.submitted_at
             FROM mcq_scores m JOIN students s ON m.student_id = s.id ORDER BY m.submitted_at DESC LIMIT 5000`;
    filename = "cg_ceosvg_mcq_scores.csv";
  } else if (type === "school_stats") {
    query = `SELECT
               COALESCE(NULLIF(s.block_name,''), sc.block_name, 'Not Specified') AS block_name,
               COALESCE(NULLIF(s.school_udise,''), sc.udise, '') AS school_udise,
               COALESCE(NULLIF(s.school_name,''), sc.school_name_en, 'Not Specified') AS school_name,
               COUNT(DISTINCT s.id) AS registered_students,
               COUNT(DISTINCT m.student_id) AS mcq_participants,
               COUNT(m.id) AS total_mcq_attempts,
               COALESCE(ROUND(AVG(m.pct), 1), 0) AS avg_mcq_pct,
               COALESCE(MAX(m.pct), 0) AS best_mcq_pct
             FROM students s
             LEFT JOIN schools sc ON s.school_udise = sc.udise
             LEFT JOIN mcq_scores m ON m.student_id = s.id
             GROUP BY block_name, school_udise, school_name
             ORDER BY registered_students DESC, avg_mcq_pct DESC`;
    filename = "cg_ceosvg_school_wise_report.csv";
  } else if (type === "public_users") {
    query = `SELECT id, username AS mobile, display_name AS name, block_name AS location, login_count, created_at, last_login_at
             FROM portal_users WHERE role = 'public' ORDER BY last_login_at DESC`;
    filename = "cg_ceosvg_public_users.csv";
  } else {
    query = `SELECT id, COALESCE(NULLIF(emis_id,''), mobile) AS emis_id, name, block_name, school_udise, school_name, class_group, login_count, created_at, last_login_at
             FROM students ORDER BY last_login_at DESC`;
    filename = "cg_ceosvg_students.csv";
  }

  const { results } = await env.DB.prepare(query).all();
  return toCsvResponse(results || [], filename);
}

async function handleAdminData(request, env) {
  if (!env.DB) return jsonResponse({ ok: false, error: "D1 database (DB) is not bound yet." }, 503);
  const auth = checkAdminKey(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  await ensureExtendedSchema(env.DB);

  if (request.method === "DELETE") {
    const url = new URL(request.url);
    const tid = Number(url.searchParams.get("teacher_id") || 0);
    if (tid) {
      await env.DB.prepare("DELETE FROM portal_users WHERE id = ? AND role = 'teacher'").bind(tid).run();
      return jsonResponse({ ok: true, deleted_teacher_id: tid });
    }
    const sid = Number(url.searchParams.get("student_id") || 0);
    if (!sid) return jsonResponse({ ok: false, error: "student_id or teacher_id required." }, 400);
    await env.DB.prepare("DELETE FROM students WHERE id = ?").bind(sid).run();
    return jsonResponse({ ok: true, deleted_id: sid });
  }

  if (request.method !== "GET") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);

  const [studentsRes, bookmarksRes, logsRes, todayRes, schoolsRes, mcqRes, publicCntRes, teachersRes] = await Promise.all([
    env.DB.prepare(`SELECT s.id, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS emis_id, s.mobile, s.name, s.class_group,
                           s.school_udise, s.school_name, s.block_name, s.login_count, s.created_at, s.last_login_at,
                           COUNT(m.id) AS mcq_attempts, COALESCE(ROUND(AVG(m.pct), 1), 0) AS avg_mcq_pct
                    FROM students s LEFT JOIN mcq_scores m ON m.student_id = s.id
                    GROUP BY s.id ORDER BY s.last_login_at DESC LIMIT 1000`).all(),
    env.DB.prepare("SELECT b.id, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS mobile, s.name, s.class_group, b.course_title, b.page_url, b.category, b.saved_at FROM bookmarks b JOIN students s ON b.student_id = s.id ORDER BY b.saved_at DESC LIMIT 500").all(),
    env.DB.prepare("SELECT l.id, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS mobile, s.name, l.device_type, l.action, l.logged_at FROM login_logs l JOIN students s ON l.student_id = s.id ORDER BY l.logged_at DESC LIMIT 300").all(),
    env.DB.prepare("SELECT COUNT(*) AS cnt FROM students WHERE date(last_login_at) = date('now')").first(),
    env.DB.prepare("SELECT udise, uno, dge_no, block_name, assembly, school_name_en, school_name_ta, management, level FROM schools ORDER BY block_name ASC, school_name_en ASC").all(),
    env.DB.prepare(`SELECT m.id, m.student_id, s.name AS student_name, COALESCE(NULLIF(s.emis_id,''), s.mobile) AS mobile,
                           s.block_name, s.school_udise, s.school_name, s.class_group, m.chapter_id, m.class_name,
                           m.subject, m.chapter_title, m.score, m.total, m.pct, m.mode, m.submitted_at
                    FROM mcq_scores m JOIN students s ON m.student_id = s.id
                    ORDER BY m.submitted_at DESC LIMIT 1000`).all(),
    env.DB.prepare("SELECT COUNT(*) AS cnt FROM portal_users WHERE role = 'public' AND active = 1").first(),
    env.DB.prepare(`SELECT id, username AS mobile, display_name AS name, COALESCE(email,'') AS email,
                           COALESCE(NULLIF(district,''),'Sivagangai') AS district, COALESCE(school_name,'') AS school_name,
                           COALESCE(block_name,'') AS block_name, COALESCE(subject,'') AS subject,
                           active, login_count, created_at, last_login_at
                    FROM portal_users WHERE role = 'teacher' ORDER BY id DESC LIMIT 1000`).all()
  ]);

  const schools = schoolsRes.results || [];
  const listedUdiseSet = new Set(schools.map((s) => String(s.udise || "").trim()).filter(Boolean));
  const students = (studentsRes.results || []).filter((st) => {
    const u = String(st.school_udise || "").trim();
    return u && listedUdiseSet.has(u);
  });
  const bookmarks = bookmarksRes.results || [];
  const logs = logsRes.results || [];
  const mcqScores = (mcqRes.results || []).filter((m) => {
    const u = String(m.school_udise || "").trim();
    return u && listedUdiseSet.has(u);
  });
  const teachers = (teachersRes && teachersRes.results) || [];

  const statMap = new Map();
  for (const sc of schools) {
    statMap.set(sc.udise, {
      udise: sc.udise,
      block_name: sc.block_name || "",
      school_name_en: sc.school_name_en || "",
      school_name_ta: sc.school_name_ta || "",
      level: sc.level || "",
      management: sc.management || "",
      registered_students: 0,
      mcq_student_ids: new Set(),
      total_attempts: 0,
      pct_sum: 0,
      best_pct: 0
    });
  }
  for (const st of students) {
    const key = String(st.school_udise || "").trim();
    if (!key || !statMap.has(key)) continue;
    statMap.get(key).registered_students++;
  }
  for (const m of mcqScores) {
    const key = String(m.school_udise || "").trim();
    const rec = key ? statMap.get(key) : null;
    if (rec) {
      rec.mcq_student_ids.add(m.student_id);
      rec.total_attempts++;
      rec.pct_sum += Number(m.pct || 0);
      if (Number(m.pct || 0) > rec.best_pct) rec.best_pct = Number(m.pct || 0);
    }
  }
  const schoolStats = Array.from(statMap.values()).map((r) => ({
    udise: r.udise,
    block_name: r.block_name,
    school_name_en: r.school_name_en,
    school_name_ta: r.school_name_ta,
    level: r.level,
    management: r.management,
    registered_students: r.registered_students,
    mcq_students: r.mcq_student_ids.size,
    total_attempts: r.total_attempts,
    avg_pct: r.total_attempts ? Math.round((r.pct_sum / r.total_attempts) * 10) / 10 : 0,
    best_pct: r.best_pct
  })).sort((a, b) => (b.registered_students - a.registered_students) || (b.total_attempts - a.total_attempts) || a.block_name.localeCompare(b.block_name));

  const totalLogins = students.reduce((acc, s) => acc + (Number(s.login_count) || 0), 0);
  const avgMcqPct = mcqScores.length ? Math.round((mcqScores.reduce((a, m) => a + Number(m.pct || 0), 0) / mcqScores.length) * 10) / 10 : 0;
  const activeSchools = schoolStats.filter((s) => s.registered_students > 0).length;
  const todayUtc = new Date().toISOString().slice(0, 10);
  const activeToday = students.filter((st) => String(st.last_login_at || "").slice(0, 10) === todayUtc).length;

  return jsonResponse({
    ok: true,
    stats: {
      total_students: students.length,
      total_bookmarks: bookmarks.length,
      total_logins: totalLogins,
      active_today: activeToday,
      total_schools: schools.length,
      active_schools: activeSchools,
      total_mcq_attempts: mcqScores.length,
      avg_mcq_pct: avgMcqPct,
      public_users: Number(publicCntRes && publicCntRes.cnt ? publicCntRes.cnt : 0),
      total_teachers: teachers.length
    },
    students,
    teachers,
    schools,
    school_stats: schoolStats,
    mcq_scores: mcqScores,
    bookmarks,
    logs
  });
}

function escapeHtmlSimple(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildSchoolEmailHtml(subject, textBody, udise, schoolName, tempPwd) {
  const safeBody = escapeHtmlSimple(textBody).replace(/\n/g, "<br>");
  const credBox = tempPwd ? `
    <div style="margin:14px 0;padding:12px 14px;background:#f0fdfa;border:1.5px solid #5eead4;border-radius:10px;font-family:Arial,sans-serif;">
      <div style="font-size:13px;color:#0f766e;font-weight:700;margin-bottom:6px;">🏫 School Login Details (cg.ceosvg.in)</div>
      <div style="font-size:14px;color:#0f172a;"><strong>11-Digit UDISE:</strong> ${escapeHtmlSimple(udise)}</div>
      <div style="font-size:15px;color:#0f766e;margin-top:4px;"><strong>Temporary Password:</strong> <code style="background:#fff;padding:2px 8px;border-radius:6px;border:1px solid #99f6e4;">${escapeHtmlSimple(tempPwd)}</code></div>
      <div style="margin-top:10px;"><a href="https://cg.ceosvg.in/school-dashboard.html" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;padding:8px 16px;border-radius:8px;font-weight:700;font-size:13px;">Open School Dashboard →</a></div>
    </div>` : "";
  return `
  <div style="max-width:620px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#0f172a;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#0f172a;color:#ffffff;padding:16px 20px;">
      <div style="font-size:12px;color:#93c5fd;font-weight:700;">SIVAGANGAI DISTRICT • SCHOOL EDUCATION DEPARTMENT</div>
      <div style="font-size:17px;font-weight:800;margin-top:4px;">${escapeHtmlSimple(subject)}</div>
    </div>
    <div style="padding:18px 20px;font-size:14px;line-height:1.6;background:#ffffff;">
      ${safeBody}
      ${credBox}
    </div>
    <div style="background:#f8fafc;padding:12px 20px;font-size:12px;color:#64748b;border-top:1px solid #e2e8f0;">
      Chief Educational Office, Sivagangai District • <a href="https://cg.ceosvg.in" style="color:#1d4ed8;">https://cg.ceosvg.in</a>
    </div>
  </div>`;
}

async function callGasMailer(env, payload) {
  const url = String(env.GAS_MAIL_WEBHOOK_URL || "").trim();
  if (!url) return { ok: false, error: "GAS_MAIL_WEBHOOK_URL not configured." };
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ ...payload, secret: String(env.GAS_MAIL_SECRET || "").trim() }),
      redirect: "follow"
    });
    const txt = await r.text();
    let d;
    try { d = JSON.parse(txt); } catch {
      return { ok: false, error: "Apps Script non-JSON response (check Web App access='Anyone'): " + txt.slice(0, 120) };
    }
    return d;
  } catch (err) {
    return { ok: false, error: "Apps Script network error: " + String(err && err.message ? err.message : err) };
  }
}

async function sendViaResend(env, toEmail, subject, textBody, htmlBody) {
  if (!env.RESEND_API_KEY) return { ok: false, error: "RESEND_API_KEY not configured." };
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM || "CG Sivagangai <onboarding@resend.dev>",
      to: [toEmail],
      subject,
      text: textBody,
      html: htmlBody || undefined
    })
  });
  if (!r.ok) {
    const errTxt = await r.text();
    return { ok: false, error: "Resend API error: " + errTxt.slice(0, 140) };
  }
  return { ok: true, sent_via: "resend", to: toEmail };
}

async function sendViaConfiguredTransport(env, { to, subject, textBody, htmlBody, udise, schoolName }) {
  if (env.GAS_MAIL_WEBHOOK_URL) {
    const g = await callGasMailer(env, { action: "send_single", to, subject, body: textBody, htmlBody, udise, school_name: schoolName });
    if (g.ok) return { ok: true, sent_via: "apps_script", to, remaining_quota: g.remaining_quota };
    return { ok: false, fallback_mailto: true, sent_via: "apps_script", error: g.error || "Apps Script send failed." };
  }
  if (env.RESEND_API_KEY) {
    const r = await sendViaResend(env, to, subject, textBody, htmlBody);
    if (r.ok) return r;
    return { ok: false, fallback_mailto: true, sent_via: "resend", error: r.error };
  }
  return { ok: false, fallback_mailto: true, sent_via: "none", error: "GAS_MAIL_WEBHOOK_URL not configured; use Gmail Compose." };
}

async function logMailAttempt(db, toEmail, udise, schoolName, subject, transport, status, errorMsg) {
  try {
    await db.prepare(
      "INSERT INTO mail_logs (recipient_email, school_udise, school_name, subject, transport, status, error_msg) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      String(toEmail || "").slice(0, 120),
      String(udise || "").slice(0, 20),
      String(schoolName || "").slice(0, 140),
      String(subject || "").slice(0, 200),
      String(transport || "none").slice(0, 30),
      String(status || "sent").slice(0, 20),
      String(errorMsg || "").slice(0, 200)
    ).run();
  } catch {}
}

async function handlePublicNotifications(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "GET") return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  await ensureExtendedSchema(env.DB);
  const url = new URL(request.url);
  const role = String(url.searchParams.get("role") || "all").trim().toLowerCase();
  const udise = String(url.searchParams.get("udise") || "").replace(/\D/g, "");
  let level = String(url.searchParams.get("level") || "").trim().toUpperCase();
  let mgmtGroup = String(url.searchParams.get("mgmt") || "").trim().toLowerCase();
  let block = String(url.searchParams.get("block") || "").trim();

  if (role === "school" && udise && (!level || !mgmtGroup || !block)) {
    const sc = await env.DB.prepare("SELECT level, management, block_name FROM schools WHERE udise = ?").bind(udise).first();
    if (sc) {
      if (!level) level = String(sc.level || "").toUpperCase();
      if (!mgmtGroup) mgmtGroup = normalizeMgmtGroup(sc.management);
      if (!block) block = String(sc.block_name || "");
    }
  }

  const res = await env.DB.prepare(
    `SELECT id, title, message, target_audience, filter_level, filter_mgmt, filter_block, target_udise, priority, action_url, created_at, expires_at
     FROM portal_notifications
     WHERE active = 1 AND (expires_at = '' OR expires_at >= date('now'))
     ORDER BY CASE priority WHEN 'urgent' THEN 1 WHEN 'important' THEN 2 ELSE 3 END, id DESC
     LIMIT 40`
  ).all();

  const rows = (res.results || []).filter((n) => {
    const aud = String(n.target_audience || "all").toLowerCase();
    if (role === "ceo") return true;
    if (aud === "all") return true;
    if (role === "student") {
      if (aud === "students") return true;
      if (aud === "specific_school" && udise && n.target_udise === udise) return true;
      return false;
    }
    if (role === "public") return aud === "public";
    if (role === "school") {
      if (aud === "schools") return true;
      if (aud === "specific_school") return !!udise && n.target_udise === udise;
      if (aud === "school_category") {
        if (n.filter_level && String(n.filter_level).toUpperCase() !== level) return false;
        if (n.filter_mgmt && String(n.filter_mgmt).toLowerCase() !== mgmtGroup) return false;
        if (n.filter_block && String(n.filter_block) !== block) return false;
        return true;
      }
      return false;
    }
    return false;
  });

  return jsonResponse({ ok: true, notifications: rows });
}

async function handleAdminNotifications(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (!verifyAdminKey(request, env)) return jsonResponse({ ok: false, error: "Admin authorization required." }, 401);
  await ensureExtendedSchema(env.DB);

  if (request.method === "GET") {
    const [notifRes, mailRes] = await Promise.all([
      env.DB.prepare("SELECT * FROM portal_notifications ORDER BY id DESC LIMIT 100").all(),
      env.DB.prepare("SELECT * FROM mail_logs ORDER BY id DESC LIMIT 60").all()
    ]);
    return jsonResponse({
      ok: true,
      mail_transport: env.GAS_MAIL_WEBHOOK_URL ? "apps_script" : (env.RESEND_API_KEY ? "resend" : "none"),
      notifications: notifRes.results || [],
      mail_logs: mailRes.results || []
    });
  }

  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON." }, 400); }
    const action = String(body.action || "").trim().toLowerCase();

    if (action === "create") {
      const title = String(body.title || "").trim().slice(0, 160);
      const message = String(body.message || "").trim().slice(0, 2000);
      const targetAudience = String(body.target_audience || "all").trim().toLowerCase();
      const filterLevel = String(body.filter_level || "").trim().toUpperCase().slice(0, 16);
      const filterMgmt = String(body.filter_mgmt || "").trim().toLowerCase().slice(0, 16);
      const filterBlock = String(body.filter_block || "").trim().slice(0, 80);
      const targetUdise = String(body.target_udise || "").replace(/\D/g, "").slice(0, 11);
      const priority = ["normal", "important", "urgent"].includes(String(body.priority || "").toLowerCase())
        ? String(body.priority).toLowerCase() : "normal";
      const actionUrl = String(body.action_url || "").trim().slice(0, 300);
      const expiresAt = String(body.expires_at || "").trim().slice(0, 20);

      if (!title || !message) return jsonResponse({ ok: false, error: "Title and message are required." }, 400);
      if (targetAudience === "specific_school" && !UDISE_RE.test(targetUdise)) {
        return jsonResponse({ ok: false, error: "Valid 11-digit UDISE required for Specific School notification." }, 400);
      }

      const ins = await env.DB.prepare(
        `INSERT INTO portal_notifications (title, message, target_audience, filter_level, filter_mgmt, filter_block, target_udise, priority, action_url, active, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      ).bind(title, message, targetAudience, filterLevel, filterMgmt, filterBlock, targetUdise, priority, actionUrl, expiresAt).run();

      return jsonResponse({ ok: true, id: ins.meta ? ins.meta.last_row_id : null });
    }

    if (action === "toggle") {
      const id = Number(body.id || 0);
      const active = body.active ? 1 : 0;
      if (!id) return jsonResponse({ ok: false, error: "Notification id required." }, 400);
      await env.DB.prepare("UPDATE portal_notifications SET active = ? WHERE id = ?").bind(active, id).run();
      return jsonResponse({ ok: true, id, active });
    }

    if (action === "delete") {
      const id = Number(body.id || 0);
      if (!id) return jsonResponse({ ok: false, error: "Notification id required." }, 400);
      await env.DB.prepare("DELETE FROM portal_notifications WHERE id = ?").bind(id).run();
      return jsonResponse({ ok: true, deleted_id: id });
    }

    return jsonResponse({ ok: false, error: "Unsupported notification action." }, 400);
  }

  return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
}


async function handleTranslateTa(request) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "Method not allowed." }, 405);
  }
  let body = {};
  try {
    body = await request.json();
  } catch (e) {
    return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
  }
  const text = String(body.text || "").trim().slice(0, 3500);
  if (!text) return jsonResponse({ ok: false, error: "Text is required." }, 400);

  try {
    const gUrl = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ta&dt=t&q=" + encodeURIComponent(text);
    const resp = await fetch(gUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (resp.ok) {
      const data = await resp.json();
      const ta = Array.isArray(data) && Array.isArray(data[0])
        ? data[0].map(seg => (Array.isArray(seg) && seg[0] ? String(seg[0]) : "")).join("").trim()
        : "";
      if (ta) return jsonResponse({ ok: true, ta, provider: "google" }, 200, "public, max-age=86400");
    }
  } catch (e) {}

  try {
    const clean = text.replace(/\s+/g, " ").trim().slice(0, 480);
    const mUrl = "https://api.mymemory.translated.net/get?q=" + encodeURIComponent(clean) + "&langpair=en|ta";
    const resp2 = await fetch(mUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (resp2.ok) {
      const data2 = await resp2.json();
      const ta2 = data2 && data2.responseData && data2.responseData.translatedText
        ? String(data2.responseData.translatedText).trim() : "";
      if (ta2 && !ta2.toUpperCase().includes("MYMEMORY WARNING")) {
        return jsonResponse({ ok: true, ta: ta2, provider: "mymemory" }, 200, "public, max-age=86400");
      }
    }
  } catch (e) {}

  return jsonResponse({ ok: false, error: "Translation temporarily unavailable." }, 502);
}


// =========================================================================
// v5.00: SIVAGANGAI E-DESCRIPTIVE (PHASE 1 PRODUCTION — R2 + D1 + GEMINI 3.8 FLASH)
// =========================================================================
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
      max_score REAL NOT NULL DEFAULT 84,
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
    `INSERT OR IGNORE INTO edesc_exams (exam_id, title_ta, title_en, class_level, subject_code, status) VALUES ('SVG_10_MATH_PILOT_01', '10-ஆம் வகுப்பு கணிதம் முன்னோட்டத் தேர்வு', 'Class 10 Maths Pilot Exam', 10, 'MATH', 'ACTIVE')`,
    `INSERT OR IGNORE INTO edesc_questions (question_id, exam_id, q_no, section, q_type, max_marks, question_ta, question_en) VALUES ('Q01','SVG_10_MATH_PILOT_01',1,'A','MCQ',1,'Q01','Q01'),('Q02','SVG_10_MATH_PILOT_01',2,'A','MCQ',1,'Q02','Q02'),('Q03','SVG_10_MATH_PILOT_01',3,'A','MCQ',1,'Q03','Q03'),('Q04','SVG_10_MATH_PILOT_01',4,'A','MCQ',1,'Q04','Q04'),('Q05','SVG_10_MATH_PILOT_01',5,'A','MCQ',1,'Q05','Q05'),('Q06','SVG_10_MATH_PILOT_01',6,'A','MCQ',1,'Q06','Q06'),('Q07','SVG_10_MATH_PILOT_01',7,'A','MCQ',1,'Q07','Q07'),('Q08','SVG_10_MATH_PILOT_01',8,'A','MCQ',1,'Q08','Q08'),('Q09','SVG_10_MATH_PILOT_01',9,'A','MCQ',1,'Q09','Q09'),('Q10','SVG_10_MATH_PILOT_01',10,'A','MCQ',1,'Q10','Q10'),('Q11','SVG_10_MATH_PILOT_01',11,'A','MCQ',1,'Q11','Q11'),('Q12','SVG_10_MATH_PILOT_01',12,'A','MCQ',1,'Q12','Q12'),('Q13','SVG_10_MATH_PILOT_01',13,'A','MCQ',1,'Q13','Q13'),('Q14','SVG_10_MATH_PILOT_01',14,'A','MCQ',1,'Q14','Q14'),('Q15','SVG_10_MATH_PILOT_01',15,'B','SHORT',2,'Q15','Q15'),('Q16','SVG_10_MATH_PILOT_01',16,'B','SHORT',2,'Q16','Q16'),('Q17','SVG_10_MATH_PILOT_01',17,'B','SHORT',2,'Q17','Q17'),('Q18','SVG_10_MATH_PILOT_01',18,'B','SHORT',2,'Q18','Q18'),('Q19','SVG_10_MATH_PILOT_01',19,'B','SHORT',2,'Q19','Q19'),('Q20','SVG_10_MATH_PILOT_01',20,'B','SHORT',2,'Q20','Q20'),('Q21','SVG_10_MATH_PILOT_01',21,'B','SHORT',2,'Q21','Q21'),('Q22','SVG_10_MATH_PILOT_01',22,'B','SHORT',2,'Q22','Q22'),('Q23','SVG_10_MATH_PILOT_01',23,'B','SHORT',2,'Q23','Q23'),('Q24','SVG_10_MATH_PILOT_01',24,'B','SHORT',2,'Q24','Q24'),('Q25','SVG_10_MATH_PILOT_01',25,'C','LONG',5,'Q25','Q25'),('Q26','SVG_10_MATH_PILOT_01',26,'C','LONG',5,'Q26','Q26'),('Q27','SVG_10_MATH_PILOT_01',27,'C','LONG',5,'Q27','Q27'),('Q28','SVG_10_MATH_PILOT_01',28,'C','LONG',5,'Q28','Q28'),('Q29','SVG_10_MATH_PILOT_01',29,'C','LONG',5,'Q29','Q29'),('Q30','SVG_10_MATH_PILOT_01',30,'C','LONG',5,'Q30','Q30'),('Q31','SVG_10_MATH_PILOT_01',31,'C','LONG',5,'Q31','Q31'),('Q32','SVG_10_MATH_PILOT_01',32,'C','LONG',5,'Q32','Q32'),('Q33','SVG_10_MATH_PILOT_01',33,'C','LONG',5,'Q33','Q33'),('Q34','SVG_10_MATH_PILOT_01',34,'C','LONG',5,'Q34','Q34')`
  ];
  for (const ss of seedStmts) { try { await db.prepare(ss).run(); } catch (e) {} }
  for (const colSql of [
    "ALTER TABLE edesc_attempts ADD COLUMN school_name TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE edesc_attempts ADD COLUMN published_at TEXT DEFAULT ''",
    "ALTER TABLE edesc_attempts ADD COLUMN verified_at TEXT DEFAULT ''",
    "ALTER TABLE edesc_attempts ADD COLUMN verified_by TEXT DEFAULT ''",
    "ALTER TABLE edesc_attempts ADD COLUMN time_taken_sec INTEGER NOT NULL DEFAULT 0",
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

async function handleEdescApi(request, env, path) {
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
      version: "v5.06",
      r2_connected: Boolean(env.EDESC_R2),
      d1_connected: Boolean(env.DB),
      gemini_configured: Boolean(env.GEMINI_API_KEY),
      stored_files_count: r2Count
    });
  }

  // 1) POST /api/edesc/upload-file — Store anonymized compressed WebP in Private R2 (edesc-scripts) + D1 metadata
  if (path === "/api/edesc/upload-file" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {
      return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
    }
    const examId = String(body.exam_id || "SVG_10_MATH_PILOT_01").replace(/[^A-Za-z0-9_-]/g, "");
    const attemptId = String(body.attempt_id || ("ATT_" + Date.now().toString(36).toUpperCase())).replace(/[^A-Za-z0-9_-]/g, "");
    const questionId = String(body.question_id || "Q15").replace(/[^A-Za-z0-9_-]/g, "");
    const pageOrder = Math.max(1, Number(body.page_order || 1));
    const rot = Number(body.rotation_deg || 0);
    const dataUrl = String(body.image_data_url || "");
    const m = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!m) return jsonResponse({ ok: false, error: "Valid image_data_url required." }, 400);

    const mimeType = m[1];
    const ext = mimeType.includes("webp") ? "webp" : (mimeType.includes("png") ? "png" : "jpg");
    const bytes = base64ToUint8Array(m[2]);
    if (bytes.byteLength > 2 * 1024 * 1024) {
      return jsonResponse({ ok: false, error: "Image exceeds 2 MB limit after compression." }, 413);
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

    // Ensure parent attempt row exists before FK insert
    await env.DB.prepare(
      `INSERT OR IGNORE INTO edesc_attempts (attempt_id, exam_id, student_emis, student_name, school_udise, block_name, status)
       VALUES (?, ?, ?, ?, ?, ?, 'IN_PROGRESS')`
    ).bind(
      attemptId, examId,
      String(body.student_emis || "PILOT_STU").trim(),
      String(body.student_name || "").trim(),
      String(body.school_udise || "").trim(),
      String(body.block_name || "").trim()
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

  // 3) POST /api/edesc/submit — Save student attempt & auto-graded MCQ responses in D1
  if (path === "/api/edesc/submit" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {
      return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
    }
    const examId = String(body.exam_id || "SVG_10_MATH_PILOT_01").trim();
    const attemptId = String(body.attempt_id || ("ATT_" + Date.now().toString(36).toUpperCase() + "_" + Math.random().toString(36).slice(2, 6).toUpperCase())).trim();
    const emis = String(body.student_emis || "").trim() || ("ANON_" + Date.now());
    const name = String(body.student_name || "").trim();
    const udise = String(body.school_udise || "").trim();
    const block = String(body.block_name || "").trim();
    const mcqScore = Number(body.mcq_score || 0);
    const mcqMap = body.mcq && typeof body.mcq === "object" ? body.mcq : {};
    const mcqKey = body.mcq_key && typeof body.mcq_key === "object" ? body.mcq_key : {};

    await env.DB.prepare(
      `INSERT INTO edesc_attempts (attempt_id, exam_id, student_emis, student_name, school_udise, block_name, mcq_score, total_score, status, submitted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SUBMITTED', datetime('now'))
       ON CONFLICT(attempt_id) DO UPDATE SET
         student_emis=excluded.student_emis,
         student_name=excluded.student_name,
         school_udise=excluded.school_udise,
         block_name=excluded.block_name,
         mcq_score=excluded.mcq_score,
         status='SUBMITTED',
         submitted_at=datetime('now')`
    ).bind(attemptId, examId, emis, name, udise, block, mcqScore, mcqScore).run();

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

    return jsonResponse({ ok: true, attempt_id: attemptId, mcq_score: mcqScore, status: "SUBMITTED" });
  }

  // 4) POST /api/edesc/evaluate-ai — Zero-PII Gemini 3.8 Flash Vision + Auto-Persist to D1
  if (path === "/api/edesc/evaluate-ai" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch (e) {
      return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400);
    }
    const apiKey = env.GEMINI_API_KEY || "";
    if (!apiKey) {
      return jsonResponse({
        ok: false,
        configured: false,
        error: "GEMINI_API_KEY secret is not configured yet."
      }, 200);
    }
    const primaryModel = env.GEMINI_MODEL || "gemini-3.8-flash";
    const candidateModels = [primaryModel, "gemini-3.5-flash-lite", "gemini-3.5-flash"].filter((v, i, a) => a.indexOf(v) === i);
    const attemptId = String(body.attempt_id || "").trim();
    const questionId = String(body.question_id || "Q15").trim();
    const questionText = String(body.question_text || "").slice(0, 1500);
    const maxMarks = Number(body.max_marks || 2);
    const rubric = Array.isArray(body.rubric) ? body.rubric : [];
    const dataUrl = String(body.image_data_url || "");
    const m = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!m) return jsonResponse({ ok: false, error: "Valid base64 image_data_url required." }, 400);

    const prompt = [
      "You are an experienced Tamil Nadu State Board Class 10 Mathematics examiner.",
      "Evaluate ONLY the handwritten mathematical solution in the attached anonymized image against the marking scheme.",
      "Read both Tamil and English mathematical handwriting carefully.",
      "Award step marks fairly even if an alternate valid mathematical method is used.",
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
          { inline_data: { mime_type: m[1], data: m[2] } }
        ]
      }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json"
      }
    });

    let lastErr = "No Gemini model succeeded.";
    for (const mdl of candidateModels) {
      const gUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      let gResp;
      try {
        gResp = await fetch(gUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: reqPayload,
          signal: AbortSignal.timeout(22000)
        });
      } catch (tErr) {
        lastErr = `${mdl} timeout/network: ${tErr && tErr.message ? tErr.message : String(tErr)}`;
        continue;
      }
      if (gResp.ok) {
        const gJson = await gResp.json();
        const rawText = gJson?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
        let parsed = {};
        try { parsed = JSON.parse(rawText); } catch (e) { parsed = { raw: rawText }; }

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

            const sumRow = await env.DB.prepare(
              `SELECT COALESCE(SUM(ai_suggested_marks), 0) AS s FROM edesc_ai_evaluations WHERE attempt_id = ?`
            ).bind(attemptId).first();
            const descAi = sumRow ? Number(sumRow.s || 0) : aiMarks;
            await env.DB.prepare(
              `UPDATE edesc_attempts SET descriptive_ai_score = ?, status = CASE WHEN status IN ('IN_PROGRESS','SUBMITTED') THEN 'AI_EVALUATED' ELSE status END WHERE attempt_id = ?`
            ).bind(descAi, attemptId).run();

            await env.DB.prepare(
              `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, new_val_json)
               VALUES ('SYSTEM_AI', ?, 'AI_EVAL', 'QUESTION', ?, ?)`
            ).bind(mdl, `${attemptId}:${questionId}`, JSON.stringify({ ai_marks: aiMarks, conf })).run();
            savedToD1 = true;
          } catch (dbErr) {}
        }
        return jsonResponse({ ok: true, model: mdl, saved_to_d1: savedToD1, evaluation: parsed });
      }
      const errTxt = await gResp.text();
      lastErr = `${mdl} (${gResp.status}): ${errTxt.slice(0, 220)}`;
      if (gResp.status === 429) {
        return jsonResponse({ ok: false, error: "Gemini Rate Limit (429): 15 வினாடிகள் கழித்து மீண்டும் முயலவும். " + lastErr }, 200);
      }
    }
    return jsonResponse({ ok: false, error: "Gemini API error: " + lastErr }, 200);
  }

  // 5) POST /api/edesc/teacher-verify — Save mandatory teacher approval, override & immutable D1 audit log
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
      const aiMarks = Number(body.ai_marks || 0);
      const finalMarks = Number(body.final_marks ?? aiMarks);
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

    const finSum = await env.DB.prepare(
      `SELECT COALESCE(SUM(final_marks), 0) AS s FROM edesc_teacher_approvals WHERE attempt_id = ?`
    ).bind(attemptId).first();
    const descFinal = finSum ? Number(finSum.s || 0) : 0;

    if (publishNow) {
      await env.DB.prepare(
        `UPDATE edesc_attempts SET descriptive_final_score = ?, total_score = mcq_score + ?, status = 'PUBLISHED', verified_by = ?, verified_at = datetime('now'), published_at = datetime('now') WHERE attempt_id = ?`
      ).bind(descFinal, descFinal, teacherId, attemptId).run();
      await env.DB.prepare(
        `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, new_val_json)
         VALUES ('TEACHER', ?, 'PUBLISH_RESULT', 'ATTEMPT', ?, ?)`
      ).bind(teacherId, attemptId, JSON.stringify({ descriptive_final_score: descFinal })).run();
    } else {
      await env.DB.prepare(
        `UPDATE edesc_attempts SET descriptive_final_score = ?, total_score = mcq_score + ?, status = 'TEACHER_VERIFIED', verified_by = ?, verified_at = datetime('now') WHERE attempt_id = ?`
      ).bind(descFinal, descFinal, teacherId, attemptId).run();
    }

    return jsonResponse({ ok: true, attempt_id: attemptId, descriptive_final_score: descFinal, published: publishNow });
  }

  // 6) GET /api/edesc/attempts — Filtered by school_udise (Teacher) or published_only (CEO)
  if (path === "/api/edesc/attempts" && request.method === "GET") {
    const schoolUdise = String(url.searchParams.get("school_udise") || "").trim();
    const publishedOnly = url.searchParams.get("published_only") === "1";
    let sql = `SELECT a.*, (SELECT COUNT(*) FROM edesc_answer_files f WHERE f.attempt_id = a.attempt_id) AS file_count FROM edesc_attempts a WHERE 1=1`;
    const binds = [];
    if (schoolUdise) { sql += ` AND a.school_udise = ?`; binds.push(schoolUdise); }
    if (publishedOnly) { sql += ` AND a.status IN ('TEACHER_VERIFIED','PUBLISHED')`; }
    sql += ` ORDER BY a.rowid DESC LIMIT 100`;
    const stmt = env.DB.prepare(sql);
    const res = binds.length ? await stmt.bind(...binds).all() : await stmt.all();
    return jsonResponse({ ok: true, attempts: res.results || [] });
  }

  // 7) GET /api/edesc/attempt-detail?attempt_id=... — Full R2 files + MCQ responses + AI evals + Teacher approvals + Audit logs
  if (path === "/api/edesc/attempt-detail" && request.method === "GET") {
    const attemptId = String(url.searchParams.get("attempt_id") || "").trim();
    if (!attemptId) return jsonResponse({ ok: false, error: "attempt_id required." }, 400);
    const attempt = await env.DB.prepare(`SELECT * FROM edesc_attempts WHERE attempt_id = ?`).bind(attemptId).first();
    const responses = await env.DB.prepare(`SELECT * FROM edesc_responses WHERE attempt_id = ? ORDER BY question_id ASC`).bind(attemptId).all().catch(() => ({ results: [] }));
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
      audit_logs: logs.results || []
    });
  }

  // 7b) POST /api/edesc/request-retake — Student requests a 2nd attempt (Max 2 attempts total)
  if (path === "/api/edesc/request-retake" && request.method === "POST") {
    const secret = getAuthSecret(env);
    const session = await verifySessionToken(getBearerToken(request), secret);
    if (!session || String(session.role || "").toLowerCase() !== "student") {
      return jsonResponse({ ok: false, error: "மாணவர் உள்நுழைவு அவசியம்." }, 401);
    }
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const attemptId = String(body.attempt_id || "").trim();
    const reason = String(body.reason || "மதிப்பெண்ணை மேம்படுத்த 2-ஆம் முயற்சி விருப்பம்").trim().slice(0, 200);
    if (!attemptId) return jsonResponse({ ok: false, error: "attempt_id required." }, 400);
    const att = await env.DB.prepare(`SELECT * FROM edesc_attempts WHERE attempt_id = ? LIMIT 1`).bind(attemptId).first();
    if (!att) return jsonResponse({ ok: false, error: "தேர்வு பதிவு கிடைக்கவில்லை." }, 404);
    if (att.status !== "PUBLISHED") {
      return jsonResponse({ ok: false, error: "முதல் முயற்சி முடிவு வெளியிடப்பட்ட பின்னரே 2-ஆம் முயற்சிக்கு விண்ணப்பிக்க முடியும்." }, 400);
    }
    if (Number(att.attempt_no || 1) >= 2) {
      return jsonResponse({ ok: false, error: "அதிகபட்சம் 2 முயற்சிகள் மட்டுமே அனுமதிக்கப்படும்." }, 400);
    }
    const cnt = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM edesc_attempts WHERE exam_id = ? AND TRIM(student_emis) = ? AND status IN ('SUBMITTED','AI_EVALUATED','TEACHER_VERIFIED','PUBLISHED')`
    ).bind(att.exam_id, String(att.student_emis || "").trim()).first();
    if (Number(cnt?.c || 0) >= 2) {
      return jsonResponse({ ok: false, error: "நீங்கள் ஏற்கனவே 2 முயற்சிகளையும் நிறைவு செய்துவிட்டீர்கள்." }, 400);
    }
    await env.DB.prepare(
      `UPDATE edesc_attempts SET retake_status = 'REQUESTED', retake_reason = ? WHERE attempt_id = ?`
    ).bind(reason, attemptId).run();
    await env.DB.prepare(
      `INSERT INTO edesc_audit_logs (actor_role, actor_id, action, target_type, target_id, new_val_json)
       VALUES ('STUDENT', ?, 'RETAKE_REQUESTED', 'ATTEMPT', ?, ?)`
    ).bind(String(att.student_emis || "STUDENT"), attemptId, JSON.stringify({ reason })).run().catch(() => {});
    return jsonResponse({ ok: true, attempt_id: attemptId, retake_status: "REQUESTED" });
  }

  // 7c) POST /api/edesc/decide-retake — Teacher approves or rejects a 2nd-attempt request from cg.ceosvg.in/teacher-dashboard.html
  if (path === "/api/edesc/decide-retake" && request.method === "POST") {
    const secret = getAuthSecret(env);
    const session = await verifySessionToken(getBearerToken(request), secret);
    if (!session || !["teacher", "school", "admin", "ceo"].includes(String(session.role || "").toLowerCase())) {
      return jsonResponse({ ok: false, error: "ஆசிரியர் உள்நுழைவு அவசியம்." }, 401);
    }
    let body = {};
    try { body = await request.json(); } catch (e) {}
    const attemptId = String(body.attempt_id || "").trim();
    const decision = String(body.decision || "APPROVED").trim().toUpperCase();
    const teacherName = String(body.teacher_name || session.display_name || session.username || "TEACHER").trim();
    if (!attemptId || !["APPROVED", "REJECTED"].includes(decision)) {
      return jsonResponse({ ok: false, error: "attempt_id & decision (APPROVED/REJECTED) required." }, 400);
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

  // 8) GET /api/edesc/analytics — Live District / Block / R2 Stats from D1
  if (path === "/api/edesc/analytics" && request.method === "GET") {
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
    const examId = String(url.searchParams.get("exam_id") || "SVG_10_MATH_PILOT_01").trim();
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
    const examId = String(body.exam_id || "SVG_10_MATH_PILOT_01").trim();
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

      const stu = await env.DB.prepare(
        "SELECT id, emis_id, name, school_udise, school_name, block_name, class_group, pin_hash, pin_salt FROM students WHERE emis_id = ?"
      ).bind(emis).first().catch(() => null);

      if (stu) {
        if (pin && stu.pin_hash && stu.pin_salt) {
          const chk = await hashPin(pin, stu.pin_salt);
          if (!safeEqual(chk, stu.pin_hash)) {
            return jsonResponse({ ok: false, error: "தவறான மாணவர் 4-இலக்க PIN." }, 401);
          }
        }
        const token = await createSessionToken({ role: "STUDENT", emis: stu.emis_id, name: stu.name, udise: stu.school_udise || "", block: stu.block_name || "" }, secret);
        return jsonResponse({
          ok: true, role: "STUDENT", verified_from_d1: true,
          display_name: stu.name, emis: stu.emis_id,
          school_udise: stu.school_udise || "", school_name: stu.school_name || "", block_name: stu.block_name || "",
          token
        });
      }
      const name = String(body.student_name || "").trim();
      if (!name) return jsonResponse({ ok: false, error: "இந்த EMIS எண் பள்ளியில் பதிவு செய்யப்படவில்லை. பள்ளி உள்நுழைவில் மாணவரைச் சேர்க்கவும் அல்லது பெயரையும் உள்ளிடவும்." }, 404);
      const token = await createSessionToken({ role: "STUDENT", emis, name, udise: String(body.school_udise || ""), block: String(body.block_name || "") }, secret);
      return jsonResponse({ ok: true, role: "STUDENT", verified_from_d1: false, display_name: name, emis, school_udise: String(body.school_udise || ""), block_name: String(body.block_name || ""), token });
    }

    if (role === "SCHOOL") {
      const rawSid = String(body.school_id || body.uNo || body.udise || "").trim();
      const pwd = String(body.passcode || body.password || "").trim();
      if (!rawSid || !pwd) return jsonResponse({ ok: false, error: "பள்ளி U.No / UDISE மற்றும் கடவுச்சொல் அவசியம்." }, 400);
      const portalOk = await verifySchoolViaDirectPortalDb(env.PORTAL_DB, env.DB, rawSid, pwd).catch(() => null);
      if (portalOk && portalOk.ok) {
        const sc = portalOk.school || {};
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
          const token = await createSessionToken({ role: "TEACHER", user_id: tch.id, name: tch.display_name, udise: tch.school_udise || "", subject: tch.subject || "" }, secret);
          return jsonResponse({
            ok: true, role: "TEACHER", verified_from_d1: true,
            display_name: tch.display_name, mobile: tch.username,
            school_udise: tch.school_udise || "", school_name: tch.school_name || "", block_name: tch.block_name || "", subject: tch.subject || "",
            token
          });
        }
      }

      const expectedPin = env.EDESC_TEACHER_PIN || "SVG2026";
      const adminKey = env.ADMIN_KEY || "";
      if (pin !== expectedPin && (!adminKey || pin !== adminKey)) {
        return jsonResponse({ ok: false, error: "தவறான ஆசிரியர் மொபைல் / PIN. பள்ளி உள்நுழைவில் உருவாக்கிய மொபைல் & 4-இலக்க PIN உள்ளிடவும்." }, 401);
      }
      const tName = String(body.teacher_name || "Class 10 Maths Teacher").trim();
      const token = await createSessionToken({ role: "TEACHER", name: tName, udise: String(body.school_udise || "") }, secret);
      return jsonResponse({ ok: true, role: "TEACHER", verified_from_d1: false, display_name: tName, school_udise: String(body.school_udise || ""), token });
    }

    if (role === "CEO") {
      const pass = String(body.passcode || "").trim();
      const adminKey = env.ADMIN_KEY || "";
      const ceoPass = env.CEO_PASSWORD || "CEOSVG2026";
      if (!pass || (pass !== ceoPass && (!adminKey || pass !== adminKey))) {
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();
    const p = url.pathname;
    const corsHdrs = buildDynamicCeosvgCors(request);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHdrs });
    }
    if (p.startsWith("/api/")) {
      const apiResp = await (async () => {
      try {
        if (p === "/api/schools") return await handleSchoolsPublic(request, env);    
    if (p === "/api/auth") return await handleAuth(request, env);    
    if (p === "/api/public-auth") return await handlePublicAuth(request, env);
        if (p === "/api/teacher-auth") return await handleTeacherAuth(request, env);
        if (p === "/api/auth/forgot-pin") return await handleForgotPinOtp(request, env);    
    if (p === "/api/school-auth") return await handleSchoolAuth(request, env);    
    if (p === "/api/school-data") return await handleSchoolData(request, env);
    if (p === "/api/student-dashboard") return await handleStudentDashboard(request, env);
      if (p === "/api/teacher-dashboard") return await handleTeacherDashboard(request, env);    
    if (p === "/api/school-export") return await handleSchoolExport(request, env);    
    if (p === "/api/school-profile") return await handleSchoolProfile(request, env);    
    if (p === "/api/school/reset-student-pin") return await handleSchoolResetStudentPin(request, env);
        if (p === "/api/school/portal-students") return await handleSchoolPortalStudentsList(request, env);
        if (p === "/api/school/portal-student-lookup") return await handleSchoolPortalStudentLookup(request, env);
        if (p === "/api/school/create-student") return await handleSchoolCreateStudent(request, env);
        if (p === "/api/school/portal-teachers") return await handleSchoolPortalTeachersList(request, env);
        if (p === "/api/school/create-teacher") return await handleSchoolCreateTeacher(request, env);
        if (p === "/api/school/map-student-teacher") return await handleSchoolMapStudentTeacher(request, env);
        if (p === "/api/school/sync-class10-students") return await handleSchoolSyncClass10Students(request, env);
        if (p === "/api/ceo/sync-class10-portal-students") return await handleCeoSyncClass10PortalStudents(request, env);
        if (p === "/api/ceo/sync-class12-portal-students") return await handleCeoSyncClass12PortalStudents(request, env);    
    if (p === "/api/ceo-auth") return await handleCeoAuth(request, env);    
    if (p === "/api/ceo-data") return await handleCeoData(request, env);    
    if (p === "/api/ceo-export") return await handleCeoExport(request, env);    
    if (p === "/api/mcq-score") return await handleMcqScore(request, env);    
    if (p === "/api/bookmarks") return await handleBookmarks(request, env);    
    if (p === "/api/admin-export") return await handleAdminExport(request, env);    
    if (p === "/api/admin-data") return await handleAdminData(request, env);    
    if (p === "/api/admin/accounts") return await handleAdminAccounts(request, env);
    if (p === "/api/admin/edesc-cleanup") return await handleAdminEdescCleanup(request, env);    
    if (p === "/api/notifications") return await handlePublicNotifications(request, env);    
    if (p === "/api/admin/notifications") return await handleAdminNotifications(request, env);
        if (p === "/api/admin/schools-upload" || p === "/api/admin/school") return await handleAdminSchoolsUpload(request, env);
        if (p === "/api/translate-ta") return await handleTranslateTa(request);
        if (p === "/api/sso/exam-handoff") return await handleExamSsoHandoff(request, env);
        if (p === "/api/sso/exam-exchange") return await handleExamSsoExchange(request, env);
        if (p.startsWith("/api/edesc/")) return await handleEdescApi(request, env, p);
        return jsonResponse({ ok: false, error: "API endpoint not found: " + p }, 404);
      } catch (err) {
        return jsonResponse({
          ok: false,
          error: "Server error (" + p + "): " + (err && err.message ? err.message : String(err))
        }, 500);
      }
      })();
      return withCeosvgCors(apiResp, corsHdrs);
    }
    // v5.06: exam.ceosvg.in Custom Domain Routing (serves E-Descriptive Exam directly at "/" — no separate landing page)
    if (host === "exam.ceosvg.in" && (p === "/" || p === "/index.html")) {
      const rewritten = new URL("/e-descriptive/index.html" + url.search, url.origin);
      if (env.ASSETS) return env.ASSETS.fetch(new Request(rewritten.toString(), request));
    }
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not Found", { status: 404 });
  }
};
