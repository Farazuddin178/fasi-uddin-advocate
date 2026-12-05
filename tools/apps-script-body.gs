/* ---------------------------------------------------------------------------
 * Form receiver for the chamber website (Google Apps Script web app).
 *
 * Receives the inquiry form and the awards guest registration, checks them,
 * saves each one as a row in this Google Sheet and emails it to the chamber.
 * Runs on Google's servers: free, and it never sleeps.
 *
 * Setup (signed in to the chamber's Google account):
 *   1. Create a Google Sheet, e.g. "Website form submissions".
 *   2. Extensions -> Apps Script. Delete the sample code, paste this whole file, Save.
 *   3. Deploy -> New deployment -> type "Web app".
 *        Execute as: Me      Who has access: Anyone
 *      Click Deploy and allow the permissions it asks for.
 *   4. Copy the Web app URL (ends in /exec) and put it in site.config.json -> api.base,
 *      then rebuild and publish the site.
 * After editing this code later: Deploy -> Manage deployments -> edit -> Version: New version,
 * so the same URL keeps working.
 * ------------------------------------------------------------------------- */

var EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
var PHONE_RE = /^[0-9+()\-\s]{7,20}$/;
var CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function doGet() {
  return json({ ok: true, service: CONFIG.siteName + ' form receiver' });
}

function doPost(e) {
  try {
    var body = parseBody(e);
    var kind = (e && e.parameter && e.parameter.form) || body.form;
    if (kind !== 'contact' && kind !== 'award') return json({ ok: false, error: 'Unknown form.' });

    // Spam: answer like a success so automated senders learn nothing.
    if (spamReason(body)) return json({ ok: true, message: 'Thank you. Your submission has been received.' });

    var result = kind === 'contact' ? validateContact(body) : validateAward(body);
    if (!result.ok) return json({ ok: false, error: 'Some fields need your attention.', errors: result.errors });

    if (!withinLimits(kind, result.data.email)) {
      return json({ ok: false, error: 'Too many submissions were made just now. Please wait a few minutes and try again.' });
    }

    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { saveRow(kind, result.data); } finally { lock.releaseLock(); }

    var mailed = sendMail(kind, result.data);
    return json({
      ok: true,
      message: kind === 'contact'
        ? 'Thank you. Your inquiry has been sent to the chamber. Please note that this does not create an advocate-client relationship.'
        : 'Thank you. Your registration has been received. A confirmation will follow by email.',
      mailed: mailed
    });
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: 'The message could not be sent right now. Please try again later.' });
  }
}

/* ------------------------------------------------------------ helpers */

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function parseBody(e) {
  if (!e) return {};
  var raw = e.postData && e.postData.contents;
  var type = (e.postData && e.postData.type) || '';
  if (raw && type.indexOf('application/x-www-form-urlencoded') === -1) {
    try { var o = JSON.parse(raw); if (o && typeof o === 'object') return o; } catch (err) { /* fall through */ }
  }
  return e.parameter || {};
}

function clean(value, multiline) {
  if (typeof value !== 'string') return '';
  var s = value.replace(/\r\n?/g, '\n').replace(CONTROL_RE, '').trim();
  if (!multiline) s = s.replace(/\s+/g, ' ');
  return s;
}

function truthy(v) { return v === true || v === 'true' || v === 'on' || v === 'yes' || v === '1'; }

function checkText(errors, name, value, label, required, min, max) {
  if (!value) { if (required) errors[name] = 'Please enter ' + label + '.'; return; }
  if (min && value.length < min) errors[name] = 'Please enter at least ' + min + ' characters.';
  else if (max && value.length > max) errors[name] = 'Please keep this under ' + max + ' characters.';
}

function checkEmail(errors, value) {
  if (!value) errors.email = 'Please enter your email address.';
  else if (value.length > 254 || !EMAIL_RE.test(value)) errors.email = 'Please enter a valid email address.';
}

function checkPhone(errors, value, required) {
  if (!value) { if (required) errors.phone = 'Please enter your phone number.'; return; }
  if (!PHONE_RE.test(value) || value.replace(/\D/g, '').length < 7) errors.phone = 'Please enter a valid phone number.';
}

function validateContact(b) {
  var d = {
    name: clean(b.name),
    email: clean(b.email).toLowerCase(),
    phone: clean(b.phone),
    practiceArea: clean(b.practiceArea),
    message: clean(b.message, true),
    acknowledgement: truthy(b.acknowledgement)
  };
  var errors = {};
  checkText(errors, 'name', d.name, 'your name', true, 2, 100);
  checkEmail(errors, d.email);
  checkPhone(errors, d.phone, false);
  if (!CONFIG.practiceAreas[d.practiceArea]) errors.practiceArea = 'Please choose a subject.';
  checkText(errors, 'message', d.message, 'a message', true, 10, 5000);
  if (!d.acknowledgement) errors.acknowledgement = 'Please confirm that you understand no advocate-client relationship is created.';
  return { ok: Object.keys(errors).length === 0, data: d, errors: errors };
}

function validateAward(b) {
  var d = {
    fullName: clean(b.fullName),
    email: clean(b.email).toLowerCase(),
    phone: clean(b.phone),
    organisation: clean(b.organisation),
    enrolmentNo: clean(b.enrolmentNo).toUpperCase(),
    consent: truthy(b.consent)
  };
  var errors = {};
  checkText(errors, 'fullName', d.fullName, 'your full name', true, 2, 100);
  checkEmail(errors, d.email);
  checkPhone(errors, d.phone, true);
  checkText(errors, 'organisation', d.organisation, 'your organisation', false, 0, 150);
  if (d.enrolmentNo && (d.enrolmentNo.length > 40 || !/^[A-Z0-9\/.\- ]+$/.test(d.enrolmentNo))) {
    errors.enrolmentNo = 'Please enter the enrolment number as issued, e.g. TS/1234/2015.';
  }
  if (!d.consent) errors.consent = 'Please confirm the information and your consent.';
  return { ok: Object.keys(errors).length === 0, data: d, errors: errors };
}

function spamReason(b) {
  if (typeof b.website === 'string' && b.website.trim() !== '') return 'honeypot';
  var started = Number(b.startedAt);
  if (isFinite(started) && started > 0) {
    var elapsed = Date.now() - started;
    if (elapsed >= 0 && elapsed < CONFIG.minFillMs) return 'too-fast';
  }
  var text = typeof b.message === 'string' ? b.message : '';
  if ((text.match(/https?:\/\//gi) || []).length > 3) return 'links';
  return '';
}

/** Simple abuse limits (Apps Script cannot see the visitor's IP address). */
function withinLimits(kind, email) {
  var cache = CacheService.getScriptCache();
  var keys = ['all:' + kind, 'email:' + kind + ':' + email];
  var limits = [CONFIG.maxPerTenMinutes, CONFIG.maxPerEmailPerHour];
  var ttl = [600, 3600];
  for (var i = 0; i < keys.length; i++) {
    var n = Number(cache.get(keys[i]) || 0);
    if (n >= limits[i]) return false;
  }
  for (var j = 0; j < keys.length; j++) {
    cache.put(keys[j], String(Number(cache.get(keys[j]) || 0) + 1), ttl[j]);
  }
  return true;
}

/** Stops a submitted value from being run as a spreadsheet formula. */
function safeCell(v) {
  var s = String(v == null ? '' : v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

function saveRow(kind, d) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var name = kind === 'contact' ? 'Contact inquiries' : 'Awards registrations';
  var headers = kind === 'contact'
    ? ['Received', 'Name', 'Email', 'Phone', 'Subject', 'Message']
    : ['Received', 'Full name', 'Email', 'Phone', 'Chamber / organisation', 'Enrolment No.'];
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }
  var row = kind === 'contact'
    ? [new Date(), d.name, d.email, d.phone, CONFIG.practiceAreas[d.practiceArea], d.message]
    : [new Date(), d.fullName, d.email, d.phone, d.organisation, d.enrolmentNo];
  sheet.appendRow(row.map(function (v, i) { return i === 0 ? v : safeCell(v); }));
}

function sendMail(kind, d) {
  if (MailApp.getRemainingDailyQuota() < 1) return false; // still saved in the Sheet
  var rows, subject, to;
  if (kind === 'contact') {
    to = CONFIG.mailTo;
    subject = 'Website inquiry: ' + CONFIG.practiceAreas[d.practiceArea] + ' (' + d.name + ')';
    rows = [['Name', d.name], ['Email', d.email], ['Phone', d.phone], ['Subject', CONFIG.practiceAreas[d.practiceArea]], ['Message', d.message],
      ['Acknowledgement', 'Confirmed that no advocate-client relationship is created by submitting the form.']];
  } else {
    to = CONFIG.mailToAwards;
    subject = CONFIG.awardsName + ': guest registration (' + d.fullName + ')';
    rows = [['Full name', d.fullName], ['Email', d.email], ['Phone', d.phone], ['Chamber / organisation', d.organisation], ['Enrolment No.', d.enrolmentNo],
      ['Consent', 'Confirmed accuracy and consent to processing.']];
  }
  var text = rows.filter(function (r) { return r[1]; }).map(function (r) { return r[0] + ':\n' + r[1]; }).join('\n\n')
    + '\n\n--\nSent from the form on ' + CONFIG.siteUrl + '. Reply to this email to answer the sender directly.'
    + '\nAll submissions are also saved in the Google Sheet: ' + SpreadsheetApp.getActiveSpreadsheet().getUrl();
  MailApp.sendEmail({ to: to, subject: subject.replace(/[\r\n]+/g, ' ').slice(0, 200), body: text, replyTo: d.email, name: CONFIG.siteName + ' website' });
  return true;
}
