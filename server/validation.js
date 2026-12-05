/**
 * Input validation for the inquiry and awards forms.
 * Allowed practice areas and award categories come from site.config.json, so
 * the server always accepts exactly the options the pages offer.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cfg = JSON.parse(readFileSync(fileURLToPath(new URL('../site.config.json', import.meta.url)), 'utf8'));

export const PRACTICE_AREAS = Object.fromEntries([
  ...cfg.practiceAreas.map((p) => [p.id, p.name]),
  ['other', 'Other / general inquiry'],
]);
// Same slug rule as tools/build.mjs, so option values match.
const slug = (s) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const AWARD_CATEGORIES = Object.fromEntries(cfg.awards.groups.flatMap((g) => g.categories).map((c) => [slug(c), c]));
export const REGISTRATION_TYPES = { nomination: 'Nomination', attendance: 'Guest registration' };

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
const PHONE_RE = /^[0-9+()\-\s]{7,20}$/;
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Trim, normalise newlines and strip control characters. Non-strings become ''. */
function clean(value, { multiline = false } = {}) {
  if (typeof value !== 'string') return '';
  let s = value.replace(/\r\n?/g, '\n').replace(CONTROL_RE, '').trim();
  if (!multiline) s = s.replace(/\s+/g, ' ');
  return s;
}

const truthy = (v) => v === true || v === 'true' || v === 'on' || v === 'yes' || v === '1';

function checkText(errors, name, value, { label, required = false, min = 0, max }) {
  if (!value) { if (required) errors[name] = `Please enter ${label}.`; return; }
  if (value.length < min) errors[name] = `Please enter at least ${min} characters.`;
  else if (max && value.length > max) errors[name] = `Please keep this under ${max} characters.`;
}

function checkEmail(errors, value) {
  if (!value) errors.email = 'Please enter your email address.';
  else if (value.length > 254 || !EMAIL_RE.test(value)) errors.email = 'Please enter a valid email address.';
}

function checkPhone(errors, value, required) {
  if (!value) { if (required) errors.phone = 'Please enter your phone number.'; return; }
  if (!PHONE_RE.test(value) || value.replace(/\D/g, '').length < 7) errors.phone = 'Please enter a valid phone number.';
}

export function validateContact(body = {}) {
  const data = {
    name: clean(body.name),
    email: clean(body.email).toLowerCase(),
    phone: clean(body.phone),
    practiceArea: clean(body.practiceArea),
    message: clean(body.message, { multiline: true }),
    acknowledgement: truthy(body.acknowledgement),
  };
  const errors = {};
  checkText(errors, 'name', data.name, { label: 'your name', required: true, min: 2, max: 100 });
  checkEmail(errors, data.email);
  checkPhone(errors, data.phone, false);
  if (!PRACTICE_AREAS[data.practiceArea]) errors.practiceArea = 'Please choose a subject.';
  checkText(errors, 'message', data.message, { label: 'a message', required: true, min: 10, max: 5000 });
  if (!data.acknowledgement) errors.acknowledgement = 'Please confirm that you understand no advocate-client relationship is created.';
  return { data, errors, ok: Object.keys(errors).length === 0 };
}

export function validateAward(body = {}) {
  const data = {
    registrationType: clean(body.registrationType),
    fullName: clean(body.fullName),
    email: clean(body.email).toLowerCase(),
    phone: clean(body.phone),
    organisation: clean(body.organisation),
    nomineeName: clean(body.nomineeName),
    enrolmentNo: clean(body.enrolmentNo).toUpperCase(),
    category: clean(body.category),
    statement: clean(body.statement, { multiline: true }),
    consent: truthy(body.consent),
  };
  const errors = {};
  if (!REGISTRATION_TYPES[data.registrationType]) errors.registrationType = 'Please choose nomination or attendance.';
  checkText(errors, 'fullName', data.fullName, { label: 'your full name', required: true, min: 2, max: 100 });
  checkEmail(errors, data.email);
  checkPhone(errors, data.phone, true);
  checkText(errors, 'organisation', data.organisation, { label: 'your organisation', max: 150 });

  const badEnrolment = (v) => v.length > 40 || !/^[A-Z0-9/.\- ]+$/.test(v);
  if (data.registrationType === 'nomination') {
    checkText(errors, 'nomineeName', data.nomineeName, { label: "the nominee's name", max: 100 });
    if (!data.enrolmentNo) errors.enrolmentNo = "Please enter the nominee's enrolment number.";
    else if (badEnrolment(data.enrolmentNo)) errors.enrolmentNo = 'Please enter the enrolment number as issued, e.g. TS/1234/2015.';
    if (!AWARD_CATEGORIES[data.category]) errors.category = 'Please choose an award category.';
    checkText(errors, 'statement', data.statement, { label: 'a statement in support', required: true, min: 30, max: 3000 });
  } else {
    // Guest registrations: enrolment number is optional; no nomination details.
    if (data.enrolmentNo && badEnrolment(data.enrolmentNo)) errors.enrolmentNo = 'Please enter the enrolment number as issued, e.g. TS/1234/2015.';
    data.nomineeName = ''; data.category = ''; data.statement = '';
  }
  if (!data.consent) errors.consent = 'Please confirm the information and your consent.';
  return { data, errors, ok: Object.keys(errors).length === 0 };
}

/**
 * Spam heuristics shared by both forms. Returns a reason string if the
 * submission looks automated, or '' if it looks genuine.
 */
export function spamReason(body = {}, minFillMs = 3000) {
  if (typeof body.website === 'string' && body.website.trim() !== '') return 'honeypot';
  const started = Number(body.startedAt);
  if (Number.isFinite(started) && started > 0) {
    const elapsed = Date.now() - started;
    if (elapsed >= 0 && elapsed < minFillMs) return 'too-fast';
  }
  const text = [body.message, body.statement].filter((v) => typeof v === 'string').join(' ');
  if ((text.match(/https?:\/\//gi) || []).length > 3) return 'links';
  return '';
}
