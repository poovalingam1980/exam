/**
 * =========================================================================
 * cg.ceosvg.in — Automated School Password & Bulk Mailer (Google Apps Script)
 * Chief Educational Office, Sivagangai District (v4.71)
 * =========================================================================
 *
 * SETUP STEPS (2 Minutes):
 * 1. Open https://script.google.com -> New Project -> Name: "CEOSVG_School_Mailer"
 * 2. Paste this entire code into Code.gs and Save (Ctrl+S).
 * 3. Change DEFAULT_SECRET below to your own strong secret phrase (OR set Script
 *    Property "GAS_MAIL_SECRET" in Project Settings -> Script Properties).
 * 4. Optional: Set LOG_SHEET_ID to a Google Sheet ID to keep an automatic audit
 *    log in a tab named "Mail_Audit_Log".
 * 5. Click Deploy -> New deployment -> Type: Web app
 *    - Execute as: Me (your Gmail / Google Workspace account)
 *    - Who has access: Anyone
 * 6. Authorize MailApp permissions when prompted, then copy the Web App URL
 *    (ends with /exec).
 * 7. In Cloudflare Workers (svgnext) -> Settings -> Variables & Secrets:
 *    - GAS_MAIL_WEBHOOK_URL = <paste the /exec URL>
 *    - GAS_MAIL_SECRET      = <exact same secret phrase>
 * =========================================================================
 */

const DEFAULT_SECRET = "CEOSVG_MAIL_2026_SECRET"; // <-- Change this & match Cloudflare Secret GAS_MAIL_SECRET
const SENDER_NAME = "Chief Educational Office, Sivagangai (cg.ceosvg.in)";
const REPLY_TO_EMAIL = ""; // Optional: e.g. "ceosvg@gmail.com"
const LOG_SHEET_ID = "";   // Optional: Paste a Google Sheet ID to auto-log every sent email

function getActiveSecret_() {
  try {
    const prop = PropertiesService.getScriptProperties().getProperty("GAS_MAIL_SECRET");
    if (prop && prop.trim()) return prop.trim();
  } catch (e) {}
  return DEFAULT_SECRET;
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function logMailRow_(udise, schoolName, toEmail, subject, status, errMsg) {
  if (!LOG_SHEET_ID) return;
  try {
    const ss = SpreadsheetApp.openById(LOG_SHEET_ID);
    let sh = ss.getSheetByName("Mail_Audit_Log");
    if (!sh) {
      sh = ss.insertSheet("Mail_Audit_Log");
      sh.appendRow(["Timestamp", "UDISE", "School Name", "Recipient Email", "Subject", "Status", "Error"]);
    }
    sh.appendRow([new Date(), udise || "", schoolName || "", toEmail || "", subject || "", status || "", errMsg || ""]);
  } catch (e) {
    // Non-fatal logging error
  }
}

function doGet(e) {
  return jsonOut_({
    ok: true,
    service: "cg.ceosvg.in Google Apps Script Mailer (v4.71)",
    remaining_quota: MailApp.getRemainingDailyQuota()
  });
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    const data = JSON.parse(raw);
    const expectedSecret = getActiveSecret_();

    if (!data || String(data.secret || "").trim() !== expectedSecret) {
      return jsonOut_({ ok: false, error: "Unauthorized: Invalid GAS_MAIL_SECRET." });
    }

    const action = String(data.action || "send_single").trim();

    if (action === "quota") {
      return jsonOut_({
        ok: true,
        remaining_quota: MailApp.getRemainingDailyQuota()
      });
    }

    if (action === "send_single") {
      const to = String(data.to || "").trim();
      const subject = String(data.subject || "").trim();
      const body = String(data.body || "").trim();
      const htmlBody = String(data.htmlBody || "").trim();
      if (!to || !subject || (!body && !htmlBody)) {
        return jsonOut_({ ok: false, error: "Missing to, subject, or body." });
      }
      const quota = MailApp.getRemainingDailyQuota();
      if (quota <= 0) {
        return jsonOut_({ ok: false, error: "Daily Gmail/Apps Script quota exhausted (0 remaining).", remaining_quota: 0 });
      }
      const opts = {
        to: to,
        subject: subject,
        body: body || htmlBody.replace(/<[^>]+>/g, " "),
        name: SENDER_NAME
      };
      if (htmlBody) opts.htmlBody = htmlBody;
      if (REPLY_TO_EMAIL) opts.replyTo = REPLY_TO_EMAIL;
      MailApp.sendEmail(opts);
      logMailRow_(data.udise, data.school_name, to, subject, "SENT", "");
      return jsonOut_({
        ok: true,
        to: to,
        remaining_quota: MailApp.getRemainingDailyQuota()
      });
    }

    if (action === "send_batch") {
      const messages = Array.isArray(data.messages) ? data.messages.slice(0, 15) : [];
      if (!messages.length) {
        return jsonOut_({ ok: false, error: "No messages in batch." });
      }
      const results = [];
      let sentCount = 0;
      let failedCount = 0;

      for (let i = 0; i < messages.length; i++) {
        const m = messages[i] || {};
        const to = String(m.to || "").trim();
        const subject = String(m.subject || "").trim();
        const body = String(m.body || "").trim();
        const htmlBody = String(m.htmlBody || "").trim();

        if (MailApp.getRemainingDailyQuota() <= 0) {
          failedCount++;
          results.push({ udise: m.udise || "", to: to, ok: false, error: "Daily quota reached" });
          logMailRow_(m.udise, m.school_name, to, subject, "FAILED", "Daily quota reached");
          continue;
        }
        if (!to || !subject) {
          failedCount++;
          results.push({ udise: m.udise || "", to: to, ok: false, error: "Missing email or subject" });
          continue;
        }
        try {
          const opts = {
            to: to,
            subject: subject,
            body: body || htmlBody.replace(/<[^>]+>/g, " "),
            name: SENDER_NAME
          };
          if (htmlBody) opts.htmlBody = htmlBody;
          if (REPLY_TO_EMAIL) opts.replyTo = REPLY_TO_EMAIL;
          MailApp.sendEmail(opts);
          sentCount++;
          results.push({ udise: m.udise || "", to: to, ok: true });
          logMailRow_(m.udise, m.school_name, to, subject, "SENT", "");
          if (i < messages.length - 1) Utilities.sleep(250);
        } catch (err) {
          failedCount++;
          const msg = String(err && err.message ? err.message : err).slice(0, 140);
          results.push({ udise: m.udise || "", to: to, ok: false, error: msg });
          logMailRow_(m.udise, m.school_name, to, subject, "FAILED", msg);
        }
      }

      return jsonOut_({
        ok: true,
        sent_count: sentCount,
        failed_count: failedCount,
        remaining_quota: MailApp.getRemainingDailyQuota(),
        results: results
      });
    }

    return jsonOut_({ ok: false, error: "Unsupported action: " + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
