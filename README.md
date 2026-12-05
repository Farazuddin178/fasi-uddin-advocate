# Website of Mohammed Fasi Uddin, Advocate, Hyderabad

Static, multi-page chamber website, written to comply with Rule 36 of the Bar Council of India Rules. It includes structured data for search engines and AI answer engines, an awards event page with a QR code, and form handlers for Node.js (Express + Nodemailer) or PHP (cPanel).

## Folder structure

```
.
├── site.config.json          ← single source of truth: particulars, address, practice areas, courts, awards, API
├── tools/build.mjs           ← zero-dependency builder: `node tools/build.mjs`
├── src/pages/*.html          ← page bodies (index, insights, awards, contact, disclaimer, privacy, credits, 404)
│
├── index.html  insights.html  awards.html  contact.html     ← GENERATED (do not edit by hand)
├── disclaimer.html  privacy.html  credits.html  404.html     ← GENERATED
├── about.html  services.html                                 ← GENERATED redirects from the old URLs
├── sitemap.xml  robots.txt  llms.txt                         ← GENERATED
├── .well-known/security.txt                                  ← GENERATED (RFC 9116 security contact)
│
├── assets/
│   ├── css/site.css          ← design system (navy #1a2332 + gold #c9a96e, light/dark themes)
│   ├── js/config.js          ← GENERATED: API endpoints, awards deadline and contacts
│   ├── js/boot.js            ← runs in <head>: saved theme + motion flags (no flash)
│   ├── js/site.js            ← theme toggle, Lenis smooth scroll, curtain, GSAP reveals, tilt, BCI dialog, map
│   ├── js/hero3d.js          ← the 3D scales of justice on the home page (three.js)
│   ├── js/forms.js           ← validation + fetch() with loading / success / error states
│   ├── js/awards.js          ← nomination QR code + PNG download; closes nominations after the deadline
│   ├── fonts/                ← self-hosted Cormorant Garamond + Manrope (OFL, see LICENSE.txt)
│   ├── vendor/               ← self-hosted three.js 0.169, GSAP 3.12.5 + ScrollTrigger, Lenis 1.1.13, Phosphor icons, qrcodejs
│   └── img/                  ← photographs (see credits.html) and icons
│
├── server/                   ← Node.js backend
│   ├── server.js             ← Express app: /api/contact, /api/award-registration, /api/health, static hosting
│   ├── validation.js         ← input validation + spam heuristics
│   ├── package.json
│   └── .env.example          ← copy to server/.env
│
├── send-mail.php             ← PHP alternative for shared cPanel hosting (no Composer needed)
├── mail-config.sample.php    ← copy to mail-config.php, ABOVE public_html
├── .htaccess                 ← Apache hardening (blocks config/source files, forces HTTPS)
└── CNAME  .nojekyll          ← GitHub Pages
```

## 1. Fill in the particulars

Edit `site.config.json`, then rebuild:

```bash
node tools/build.mjs
```

The build lists every value that is still a placeholder. A placeholder is any value containing `[square brackets]`, `XXXX` or `DD/MM/YYYY`. Placeholders are highlighted on the page and **left out of the JSON-LD** until they are replaced, so the structured data never carries dummy values. To fill in:

| Key | What to enter |
|---|---|
| `advocate.enrolmentNo`, `advocate.enrolmentDate` | As on the Bar Council of Telangana certificate: a full date (`DD/MM/YYYY`) or just the year (`2015`) |
| `advocate.photo`, `advocate.profiles`, `advocate.youtube` | Portrait used on the home page and in structured data; official profile URLs (Google Maps listing, YouTube, LinkedIn…) emitted as `sameAs` |
| `contact.googleMapsUrl` | The chamber's Google Business Profile / Maps link, used for `hasMap` and the footer directions link |
| `verification.google`, `verification.bing` | Optional HTML-tag codes for Google Search Console and Bing Webmaster Tools (not needed when the domain is verified by DNS TXT record) |
| `analytics.ga4MeasurementId` | Optional GA4 ID (`G-…`). Empty = no analytics at all. When set, the build adds a consent notice, the `analytics.js` loader, a footer "Cookie settings" link, the CSP origins and the privacy-notice paragraph; Google loads only after the visitor chooses Allow |
| `advocate.qualifications`, `advocate.memberships` | One string per entry |
| `contact.streetAddress`, `contact.postalCode` | Chamber address. Optionally set `contact.geo` and `contact.mapQuery` |
| `awards.*` | Date, time, venue, organisers, media partners, host, contacts, categories, criteria and schedule. Set `awards.startDateISO` (e.g. `2026-12-19T18:00:00+05:30`) once the exact date is fixed, to turn on Event structured data |
| `awards.nominationPortalUrl` | The official nomination portal (currently the Google Apps Script web app). The "Open the Nomination Portal" buttons and the QR code point here |
| `awards.nominationDeadlineISO` | After this moment the site replaces the nomination buttons with "Nominations closed" and hides the QR code |
| `awards.guestRegistrationUrl` | Optional external guest-registration link. Leave empty to use the on-site guest registration form |
| `practiceAreas`, `courts`, `awards.groups`, `awards.schedule` | Edit freely. The Node server reads the same lists. **For PHP, update the arrays at the top of `send-mail.php` to match** |

Article text lives in `src/pages/insights.html`. Update the `data-published` / `data-modified` attributes and the visible dates when an article is revised. Article and FAQPage JSON-LD are generated from that markup.

## 2. BCI Rule 36 notes

* Entry dialog on every page except the disclaimer, privacy and credits pages. It uses a native `<dialog>`, so it is keyboard accessible and keeps focus inside. It needs an explicit "I Agree" or "Exit"; Escape does not dismiss it. Acceptance is stored in `sessionStorage`, and the page content stays in the DOM so crawlers can index it.
* Copy is limited to permitted particulars. There are no superlatives, testimonials, ratings, case counts, fees or "hire now" style CTAs. Before publishing anything new, check it against the same rules.
* JSON-LD has no `aggregateRating` or `review`.

## 3. Hosting options

### Current setup: GitHub Pages + Google Apps Script forms (free, never sleeps)

`"api": { "backend": "appsscript", "base": "<web app URL ending in /exec>", "mailTo": "...", "mailToAwards": "..." }`

The build writes `apps-script/Code.gs` (constants from the config + `tools/apps-script-body.gs`). It validates both forms, applies the honeypot / timing / link checks and simple rate limits, saves every submission to a Google Sheet (tabs "Contact inquiries" and "Awards registrations", formula-injection safe) and emails it with Reply-To set to the sender. One-time setup, signed in to the chamber's Google account:

1. Create a Google Sheet → **Extensions → Apps Script** → paste the whole of `apps-script/Code.gs` → Save.
2. **Deploy → New deployment → Web app**, *Execute as: Me*, *Who has access: Anyone* → Deploy → allow the permissions.
3. Put the Web app URL in `api.base`, run `node tools/build.mjs` and push. The build adds `script.google.com` and `script.googleusercontent.com` to the CSP automatically.

If the practice areas or inboxes change, rebuild, paste the new `Code.gs` and use **Deploy → Manage deployments → Edit → New version** so the URL stays the same. Consumer Gmail allows about 100 Apps Script emails a day; beyond that submissions are still saved to the Sheet.

### A. Node.js host (Render, Railway, a VPS…): pages and API on one origin

```bash
cd server
cp .env.example .env        # fill in SMTP_*, MAIL_TO and MAIL_TO_AWARDS
npm install
npm start                   # http://localhost:3000
```

`SERVE_STATIC=true` (the default) serves the website from the repository root. Source, tooling and config files are blocked (404). Keep `"api": { "backend": "node", "base": "" }` in `site.config.json`.

For local testing without a mail server, set `MAIL_DRY_RUN=true` in `.env`. Emails are then printed to the console instead of being sent.

### B. GitHub Pages + Node API elsewhere

GitHub Pages cannot run server code. Deploy `server/` to a Node host (e.g. Render, with root directory `server`, start command `npm start`). On that host set `ALLOWED_ORIGINS=https://fasiuddinadvocate.com` and `TRUST_PROXY=1`, then:

```json
"api": { "backend": "node", "base": "https://your-api.onrender.com" }
```

Rebuild and push. Until this is done, the forms on GitHub Pages show an error message with the chamber's email and phone as a fallback.

### C. Shared cPanel hosting (PHP)

1. Set `"api": { "backend": "php", "base": "" }` and rebuild.
2. Upload the site files to `public_html` (the `server/`, `src/` and `tools/` folders are not needed).
3. Copy `mail-config.sample.php` to `/home/<user>/mail-config.php`, **above** `public_html`, and fill in the SMTP details from cPanel → Email Accounts → Connect Devices.

## 4. Spam and security

* Honeypot field, a minimum fill time (3 s) and a link-count check. Suspected spam receives a normal "thank you" and is not sent.
* Rate limit: 5 submissions per IP per 15 minutes (configurable). Uses `express-rate-limit` in Node and a file-based limiter in PHP.
* SMTP credentials live only in `server/.env` or `mail-config.php`, never in front-end code. Both files are in `.gitignore`.
* Reply-To is set to the submitter, so the chamber can reply directly. No automatic emails are sent to submitters, so the forms cannot be used to relay mail to third parties.
* Every page carries a strict Content-Security-Policy `<meta>` (scripts, styles and fonts from this site only; no inline script). The Node server also sends CSP, HSTS, `frame-ancestors 'none'`, Referrer-Policy and Permissions-Policy headers via Helmet. If you add a third-party script or embed, update both `tools/build.mjs` and `server/server.js`.
* Fonts and the QR library are self-hosted, so browsing the site makes **no third-party requests** (Google Maps loads only when a visitor clicks "Show map").
* Guest registrations go to `MAIL_TO_AWARDS`; chamber inquiries go to `MAIL_TO`.
* Keep dependencies patched: `cd server && npm audit` (nodemailer 10, Express 5, Helmet 8; 0 known vulnerabilities at the time of writing).
* GitHub Pages cannot send response headers. To get HSTS and clickjacking protection there, put the domain behind Cloudflare (free plan) and add the same headers as a Transform Rule, or host on the Node server.

## 5. SEO and AI-search checklist after launch

* Submit `https://fasiuddinadvocate.com/sitemap.xml` in Google Search Console and Bing Webmaster Tools.
* Create or claim a Google Business Profile with **exactly** the same name, address and phone as `site.config.json` (NAP consistency).
* Validate the pages with Google's Rich Results Test and the Schema.org validator.
* `robots.txt` explicitly allows Googlebot, Bingbot, GPTBot, ChatGPT-User, OAI-SearchBot, PerplexityBot, Google-Extended, ClaudeBot and Applebot. `llms.txt` gives AI crawlers a plain-text summary.
