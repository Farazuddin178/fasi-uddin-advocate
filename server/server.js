/**
 * Chamber website backend: Express + Nodemailer.
 *
 *   POST /api/contact              inquiry form   -> email to the chamber
 *   POST /api/award-registration   awards form    -> email to the chamber
 *   GET  /api/health               liveness check
 *
 * SMTP credentials are read from server/.env and never reach the browser.
 * The server can also serve the static site (SERVE_STATIC=true), so the
 * pages and API share one origin and need no CORS.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import nodemailer from 'nodemailer';
import {
  validateContact, validateAward, spamReason,
  PRACTICE_AREAS, AWARD_CATEGORIES, REGISTRATION_TYPES,
} from './validation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_ROOT = path.resolve(__dirname, '..');
const GA_ENABLED = (() => {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(SITE_ROOT, 'site.config.json'), 'utf8'));
    return /^G-[A-Z0-9]+$/.test((c.analytics || {}).ga4MeasurementId || '');
  } catch { return false; }
})();

/* ------------------------------------------------------------------ config */

const env = process.env;
const PORT = Number(env.PORT) || 3000;
const SERVE_STATIC = (env.SERVE_STATIC ?? 'true') !== 'false';
const DRY_RUN = env.MAIL_DRY_RUN === 'true';
const ALLOWED_ORIGINS = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
const MAIL_TO = env.MAIL_TO || env.SMTP_USER;
const MAIL_TO_AWARDS = env.MAIL_TO_AWARDS || MAIL_TO; // awards registrations can go to a separate inbox
const MAIL_FROM = env.MAIL_FROM || env.SMTP_USER;
const MAIL_FROM_NAME = env.MAIL_FROM_NAME || 'Chamber Website';
const RATE_WINDOW_MIN = Number(env.RATE_LIMIT_WINDOW_MINUTES) || 15;
const RATE_MAX = Number(env.RATE_LIMIT_MAX) || 5;

if (!DRY_RUN) {
  const missing = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'].filter((k) => !env[k]);
  if (missing.length) {
    console.error(`Missing required environment variables: ${missing.join(', ')}. Copy server/.env.example to server/.env and fill it in, or set MAIL_DRY_RUN=true for local testing.`);
    process.exit(1);
  }
  if (!MAIL_TO) { console.error('Set MAIL_TO (the chamber inbox that receives submissions).'); process.exit(1); }
}

/* -------------------------------------------------------------- transport */

const smtpPort = Number(env.SMTP_PORT) || 587;
const transporter = DRY_RUN
  ? nodemailer.createTransport({ jsonTransport: true })
  : nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: smtpPort,
    secure: env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : smtpPort === 465, // 465 = implicit TLS; 587 = STARTTLS
    requireTLS: smtpPort !== 465 && env.SMTP_REQUIRE_TLS !== 'false',
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: env.SMTP_TLS_REJECT_UNAUTHORIZED !== 'false' },
  });

/* -------------------------------------------------------------------- app */

const app = express();
app.disable('x-powered-by');
if (env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY);

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'", ...(GA_ENABLED ? ['https://www.googletagmanager.com'] : [])],
      // Pages also carry a stricter <meta> CSP; the browser enforces both.
      'style-src': ["'self'", "'unsafe-inline'"],
      'font-src': ["'self'"],
      'img-src': ["'self'", 'data:', ...(GA_ENABLED ? ['https://*.google-analytics.com', 'https://www.googletagmanager.com'] : [])],
      'frame-src': ['https://maps.google.com', 'https://www.google.com'],
      'connect-src': ["'self'", ...(GA_ENABLED ? ['https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.googletagmanager.com'] : [])],
      'form-action': ["'self'"],
      'frame-ancestors': ["'none'"],
      'upgrade-insecure-requests': env.NODE_ENV === 'production' ? [] : null,
    },
  },
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}));
app.use((req, res, next) => { res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()'); next(); });

const corsMiddleware = cors({
  origin(origin, cb) {
    if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    return cb(null, false);
  },
  methods: ['POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Accept'],
  maxAge: 600,
});

const limiter = rateLimit({
  windowMs: RATE_WINDOW_MIN * 60 * 1000,
  limit: RATE_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) => respond(req, res, 429, {
    ok: false,
    error: `Too many submissions. Please wait ${RATE_WINDOW_MIN} minutes and try again.`,
  }),
});

app.use('/api', corsMiddleware); // also answers CORS preflight (OPTIONS) requests
app.use('/api', express.json({ limit: '20kb' }), express.urlencoded({ extended: false, limit: '20kb' }));

/* --------------------------------------------------------------- helpers */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const oneLine = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').slice(0, 150);

function wantsJson(req) {
  return req.is('application/json') || req.accepts(['html', 'json']) === 'json';
}

/** JSON for fetch(); a minimal HTML page for no-JavaScript form posts. */
function respond(req, res, status, payload) {
  if (wantsJson(req)) return res.status(status).json(payload);
  const ok = payload.ok;
  const back = req.get('referer') && ALLOWED_ORIGINS.concat(`${req.protocol}://${req.get('host')}`).some((o) => req.get('referer').startsWith(`${o}/`))
    ? req.get('referer') : '/';
  const list = payload.errors ? `<ul>${Object.values(payload.errors).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : '';
  return res.status(status).type('html').send(`<!DOCTYPE html><html lang="en-IN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${ok ? 'Sent' : 'Not sent'}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#FAF8F5;color:#23272E;font:16px/1.6 system-ui,sans-serif}main{max-width:560px;margin:2rem;padding:2.5rem;background:#fff;border-top:4px solid #B49248;box-shadow:0 8px 24px rgba(15,30,54,.08)}h1{margin:0 0 .75rem;font-family:Georgia,serif;color:#0F1E36}a{color:#0F1E36}</style></head>
<body><main><h1>${ok ? 'Thank you' : 'Your submission was not sent'}</h1><p>${esc(payload.message || payload.error || '')}</p>${list}<p><a href="${esc(back)}">Return to the website</a></p></main></body></html>`);
}

function table(rows) {
  const tr = rows.filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `
      <tr><th style="text-align:left;vertical-align:top;padding:8px 16px 8px 0;color:#7D6227;font:600 12px/1.4 Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;white-space:nowrap">${esc(k)}</th>
      <td style="padding:8px 0;font:15px/1.6 Arial,sans-serif;color:#23272E;white-space:pre-wrap">${esc(v)}</td></tr>`).join('');
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="border-collapse:collapse;width:100%">${tr}</table>`;
}

function emailHtml(title, rows, meta) {
  return `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#FAF8F5">
  <div style="max-width:640px;margin:0 auto;background:#fff;border-top:4px solid #B49248;padding:28px">
    <h1 style="margin:0 0 20px;font:600 22px/1.3 Georgia,serif;color:#0F1E36">${esc(title)}</h1>
    ${table(rows)}
    <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #eee;font:12px/1.5 Arial,sans-serif;color:#777">${esc(meta)}</p>
  </div></body></html>`;
}

function emailText(title, rows, meta) {
  return `${title}\n${'='.repeat(title.length)}\n\n${rows.filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}:\n${v}\n`).join('\n')}\n--\n${meta}\n`;
}

function stamp(req) {
  const when = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  return `Submitted ${when} IST via the website form. Reply to this email to respond to the sender. Submitting the form does not create an advocate-client relationship.`;
}

async function send({ subject, title, rows, replyTo, replyName, to, req }) {
  const meta = stamp(req);
  const info = await transporter.sendMail({
    from: { name: MAIL_FROM_NAME, address: MAIL_FROM || 'no-reply@localhost' },
    to: to || MAIL_TO || 'chamber@localhost',
    replyTo: { name: oneLine(replyName), address: replyTo },
    subject: oneLine(subject),
    text: emailText(title, rows, meta),
    html: emailHtml(title, rows, meta),
    headers: { 'X-Form-Source': 'chamber-website' },
  });
  if (DRY_RUN) console.log('[dry-run] email that would be sent:\n', JSON.parse(info.message).text);
  return info;
}

function handler(validate, build) {
  return async (req, res) => {
    const body = req.body || {};
    const spam = spamReason(body, Number(env.MIN_FILL_MS) || 3000);
    if (spam) {
      // Answer exactly like a success so automated senders learn nothing.
      console.warn(`[spam] ${req.path} rejected (${spam}) from ${req.ip}`);
      return respond(req, res, 200, { ok: true, message: 'Thank you. Your submission has been received.' });
    }
    const { ok, data, errors } = validate(body);
    if (!ok) return respond(req, res, 422, { ok: false, error: 'Some fields need your attention.', errors });
    const mail = build(data);
    try {
      await send({ ...mail, req });
      return respond(req, res, 200, { ok: true, ...mail.success });
    } catch (err) {
      console.error(`[mail] ${req.path} failed:`, err && err.message);
      return respond(req, res, 502, { ok: false, error: 'The message could not be sent right now. Please try again later.' });
    }
  };
}

/* ---------------------------------------------------------------- routes */

app.get('/api/health', (req, res) => res.json({ ok: true, mail: DRY_RUN ? 'dry-run' : 'smtp' }));

app.post('/api/contact', limiter, handler(validateContact, (d) => ({
  subject: `Website inquiry: ${PRACTICE_AREAS[d.practiceArea]} (${d.name})`,
  title: 'New inquiry from the website',
  replyTo: d.email,
  replyName: d.name,
  rows: [
    ['Name', d.name],
    ['Email', d.email],
    ['Phone', d.phone],
    ['Subject', PRACTICE_AREAS[d.practiceArea]],
    ['Message', d.message],
    ['Acknowledgement', 'Confirmed that no advocate-client relationship is created by submitting the form.'],
  ],
  success: { message: 'Thank you. Your inquiry has been sent to the chamber. Please note that this does not create an advocate-client relationship.' },
})));

app.post('/api/award-registration', limiter, handler(validateAward, (d) => {
  const nomination = d.registrationType === 'nomination';
  return {
    subject: nomination
      ? `Awards nomination: ${AWARD_CATEGORIES[d.category]} (${d.nomineeName || d.fullName})`
      : `Awards guest registration (${d.fullName})`,
    title: nomination ? 'New award nomination' : 'New guest registration',
    to: MAIL_TO_AWARDS,
    replyTo: d.email,
    replyName: d.fullName,
    rows: [
      ['Type', REGISTRATION_TYPES[d.registrationType]],
      ['Submitted by', d.fullName],
      ['Email', d.email],
      ['Phone', d.phone],
      ['Chamber / organisation', d.organisation],
      ...(nomination ? [
        ['Nominee', d.nomineeName || `${d.fullName} (self-nomination)`],
        ['Enrolment No.', d.enrolmentNo],
        ['Category', AWARD_CATEGORIES[d.category]],
        ['Statement', d.statement],
      ] : [
        ['Enrolment No.', d.enrolmentNo],
      ]),
      ['Consent', 'Confirmed accuracy and consent to processing.'],
    ],
    success: {
      message: nomination
        ? 'Thank you. Your nomination has been received. The organising committee will contact you by email.'
        : 'Thank you. Your registration has been received. A confirmation will follow by email.',
    },
  };
}));

app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'Not found.' }));

/* ---------------------------------------------------------- static site */

if (SERVE_STATIC) {
  const ALLOWED_EXT = new Set(['', '.html', '.css', '.js', '.webp', '.png', '.jpg', '.jpeg', '.svg', '.ico', '.xml', '.txt', '.webmanifest', '.woff2']);
  const BLOCKED = /^\/(server|src|tools|node_modules|\.(?!well-known\/))/i;
  app.use((req, res, next) => {
    let p;
    try { p = decodeURIComponent(req.path); } catch { return res.status(400).end(); }
    if (BLOCKED.test(p) || !ALLOWED_EXT.has(path.extname(p).toLowerCase())) return res.status(404).sendFile(path.join(SITE_ROOT, '404.html'));
    return next();
  });
  app.use('/.well-known', express.static(path.join(SITE_ROOT, '.well-known')));
  app.use(express.static(SITE_ROOT, {
    extensions: ['html'],
    dotfiles: 'ignore',
    index: 'index.html',
    setHeaders(res, file) {
      if (/\.(webp|png|jpe?g|svg|ico|woff2)$/.test(file)) res.setHeader('Cache-Control', 'public, max-age=2592000');
      else if (/\.(css|js)$/.test(file)) res.setHeader('Cache-Control', 'public, max-age=604800');
      else res.setHeader('Cache-Control', 'public, max-age=300');
    },
  }));
  app.use((req, res) => res.status(404).sendFile(path.join(SITE_ROOT, '404.html')));
}

// Last-resort error handler (malformed JSON, oversized body, ...).
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error('[error]', err);
  respond(req, res, status, { ok: false, error: status === 413 ? 'The submission is too large.' : status < 500 ? 'The request could not be read.' : 'Something went wrong on the server.' });
});

app.listen(PORT, () => {
  console.log(`Chamber website backend on http://localhost:${PORT} (${DRY_RUN ? 'MAIL_DRY_RUN: emails are logged, not sent' : `SMTP ${env.SMTP_HOST}:${smtpPort}`})`);
  if (!DRY_RUN) {
    transporter.verify().then(
      () => console.log('SMTP connection verified.'),
      (err) => console.error('SMTP verification failed (forms will return an error until fixed):', err.message),
    );
  }
});
