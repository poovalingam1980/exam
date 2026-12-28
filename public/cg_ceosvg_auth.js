/**
 * ============================================================================
 * CEOSVG Unified School Auth & One-Click SSO Client for https://cg.ceosvg.in/
 * Compatible with Cloudflare Worker: ceosvg-fb-cache (v10.45+)
 *
 * Features:
 *   1. Direct Login with School U.No OR 11-digit UDISE + Password / 6-digit PIN
 *   2. Automatic One-Click SSO from portal.ceosvg.in (?sso_code=...)
 *   3. Server-Side Session Verification (/__auth/verify)
 *   4. Sanitized School Profile (nameTa, nameEn, uNo, udiseNo, block, hmName, etc.)
 *   5. Authenticated fetch helper & clean Logout
 *
 * Usage in https://cg.ceosvg.in/index.html:
 *   <script src="cg-ceosvg-auth.js"></script>
 *   <script>
 *     CeosvgCgAuth.init({
 *       onAuthenticated: (session) => {
 *         // session = { token, exp, role, uNo, school: { uNo, udiseNo, nameTa, nameEn, block, ... } }
 *         console.log("Logged in school:", session.school);
 *       },
 *       onLoggedOut: (reason) => {
 *         // Show your login form
 *       }
 *     });
 *   </script>
 * ============================================================================
 */
(function (global) {
  "use strict";

  const WORKER_BASE = "https://ceosvg-fb-cache.poovalingam1980.workers.dev";
  const STORAGE_KEY = "CG_CEOSVG_AUTH_SESSION_V1";
  const PORTAL_RESET_URL = "https://portal.ceosvg.in/";

  function readSavedSession() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || !obj.token || !obj.exp) return null;
      if (Date.now() > Number(obj.exp)) {
        localStorage.removeItem(STORAGE_KEY);
        return null;
      }
      return obj;
    } catch (e) {
      return null;
    }
  }

  function saveSession(data) {
    const session = {
      token: String(data.token || ""),
      exp: Number(data.exp || (Date.now() + 12 * 60 * 60 * 1000)),
      role: String(data.role || "school"),
      uNo: String(data.uNo || ""),
      school: data.school || null,
      sso: Boolean(data.sso),
      savedAt: Date.now()
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    } catch (e) {}
    return session;
  }

  function clearSession() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e) {}
  }

  /**
   * 1) Direct School Login using U.No OR 11-digit UDISE + Password / 6-digit PIN
   * @param {string} loginId  - School U.No (e.g. "206") or 11-digit UDISE No
   * @param {string} password - Portal Password or 6-digit PIN
   * @returns {Promise<Object>} session object with { token, exp, role, uNo, school }
   */
  async function login(loginId, password) {
    const cleanId = String(loginId || "").trim();
    const cleanPass = String(password || "").trim();
    if (!cleanId) throw new Error("பள்ளி U.No அல்லது 11-இலக்க UDISE எண்ணை உள்ளிடவும்.");
    if (!cleanPass) throw new Error("கடவுச்சொல் அல்லது 6-இலக்க PIN-ஐ உள்ளிடவும்.");

    const res = await fetch(`${WORKER_BASE}/__auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        role: "school",
        loginId: cleanId,
        password: cleanPass,
        aud: "cg.ceosvg.in"
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok || !data.verified || !data.token) {
      throw new Error(
        data.error === "Invalid credentials"
          ? "தவறான U.No / UDISE எண் அல்லது கடவுச்சொல். portal.ceosvg.in உள்நுழைவு விவரங்களைச் சரிபார்க்கவும்."
          : (data.error || "உள்நுழைவு தோல்வியடைந்தது. மீண்டும் முயற்சிக்கவும்.")
      );
    }
    return saveSession(data);
  }

  /**
   * 2) Exchange One-Click SSO Code (?sso_code=...) from portal.ceosvg.in
   * @param {string} ssoCode
   * @returns {Promise<Object>} session object
   */
  async function exchangeSsoCode(ssoCode) {
    const cleanCode = String(ssoCode || "").trim();
    if (!cleanCode) throw new Error("SSO code missing");

    const res = await fetch(`${WORKER_BASE}/__auth/sso-exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: cleanCode })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok || !data.verified || !data.token) {
      throw new Error(data.error || "SSO இணைப்பு காலாவதியாகிவிட்டது. மீண்டும் உள்நுழையவும்.");
    }
    return saveSession(data);
  }

  /**
   * 3) Verify current saved token live against Cloudflare Worker (/__auth/verify)
   * @returns {Promise<Object|null>} verified session or null
   */
  async function verifySession() {
    const saved = readSavedSession();
    if (!saved) return null;

    try {
      const res = await fetch(`${WORKER_BASE}/__auth/verify`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${saved.token}`
        },
        body: JSON.stringify({ token: saved.token })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.valid) {
        clearSession();
        return null;
      }
      // Refresh sanitized school profile if returned
      if (data.school) {
        saved.school = data.school;
        saveSession(saved);
      }
      return saved;
    } catch (networkErr) {
      // Offline / transient network error: trust non-expired local session temporarily
      return saved;
    }
  }

  /**
   * 4) Auto-Initialize on Page Load:
   *    - First checks URL for ?sso_code=... (One-Click SSO from portal.ceosvg.in)
   *    - Otherwise verifies existing localStorage session
   * @param {Object} callbacks - { onAuthenticated(session), onLoggedOut(reason), onSsoError(err) }
   */
  async function init(callbacks) {
    const cb = callbacks || {};
    try {
      const url = new URL(window.location.href);
      const ssoCode = (url.searchParams.get("sso_code") || "").trim();

      if (ssoCode) {
        // Immediately clean ?sso_code from address bar for security
        url.searchParams.delete("sso_code");
        window.history.replaceState({}, document.title, url.pathname + (url.search || "") + (url.hash || ""));
        try {
          const session = await exchangeSsoCode(ssoCode);
          if (typeof cb.onAuthenticated === "function") cb.onAuthenticated(session);
          return session;
        } catch (ssoErr) {
          if (typeof cb.onSsoError === "function") cb.onSsoError(ssoErr);
          if (typeof cb.onLoggedOut === "function") cb.onLoggedOut(ssoErr.message || "SSO failed");
          return null;
        }
      }

      const verified = await verifySession();
      if (verified) {
        if (typeof cb.onAuthenticated === "function") cb.onAuthenticated(verified);
        return verified;
      }

      if (typeof cb.onLoggedOut === "function") cb.onLoggedOut("not_logged_in");
      return null;
    } catch (e) {
      if (typeof cb.onLoggedOut === "function") cb.onLoggedOut("init_error");
      return null;
    }
  }

  /**
   * 5) Authenticated fetch helper (attaches Authorization: Bearer <token>)
   */
  async function authFetch(targetUrl, options) {
    const session = readSavedSession();
    const opts = Object.assign({}, options || {});
    opts.headers = Object.assign({}, opts.headers || {});
    if (session && session.token) {
      opts.headers["Authorization"] = `Bearer ${session.token}`;
    }
    return fetch(targetUrl, opts);
  }

  /**
   * 6) Logout
   */
  function logout(onDone) {
    clearSession();
    if (typeof onDone === "function") onDone();
  }

  global.CeosvgCgAuth = {
    WORKER_BASE,
    PORTAL_RESET_URL,
    init,
    login,
    exchangeSsoCode,
    verifySession,
    getSession: readSavedSession,
    authFetch,
    logout
  };
})(window);