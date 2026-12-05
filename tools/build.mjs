#!/usr/bin/env node
/**
 * Static site builder. No dependencies: `node tools/build.mjs`.
 *
 * Reads site.config.json and src/pages/*.html, wraps each page in the shared
 * layout (head, header, footer, BCI disclaimer dialog, JSON-LD), and writes:
 *   *.html at the repository root, about.html / services.html redirects,
 *   sitemap.xml, robots.txt, llms.txt and assets/js/config.js.
 *
 * Page sources start with a meta block:
 *   <!--meta { "title": "...", "description": "...", "path": "x.html", ... } -->
 * Tokens in page sources:
 *   {{a.b}}    escaped text (placeholders are highlighted with <mark>)
 *   {{=a.b}}   escaped text, never marked (use inside attributes)
 *   {{{a.b}}}  raw HTML (computed fragments under `html.`)
 */
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const write = (p, s) => { writeFileSync(join(ROOT, p), s, 'utf8'); written.push(p); };
const written = [];

const cfg = JSON.parse(read('site.config.json'));
const SITE = cfg.siteUrl.replace(/\/+$/, '');
const A = cfg.advocate;
const C = cfg.contact;
const AW = cfg.awards;
const TODAY = new Date().toISOString().slice(0, 10);
const YEAR = TODAY.slice(0, 4);

/* ---------------------------------------------------------------- helpers */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const isPlaceholder = (v) => typeof v === 'string' && (/\[[^\]]+\]/.test(v) || /X{2,}/.test(v) || /DD\/MM\/YYYY/.test(v));
const real = (v) => (v === null || v === undefined || v === '' || isPlaceholder(v) ? undefined : v);
const text = (v) => (isPlaceholder(v)
  ? `<mark class="placeholder" title="Placeholder: replace in site.config.json">${esc(v)}</mark>`
  : esc(v));
const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
const stripTags = (h) => h.replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&middot;/g, '·').replace(/&ndash;/g, '–').replace(/&mdash;/g, '—')
  .replace(/\s+/g, ' ').trim();
const roman = (n) => ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'][n] ?? String(n + 1);
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 10);
/** Remove undefined values (and empty arrays/objects they leave behind) from JSON-LD. */
function prune(v) {
  if (Array.isArray(v)) { const a = v.map(prune).filter((x) => x !== undefined); return a.length ? a : undefined; }
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) { const p = prune(x); if (p !== undefined) o[k] = p; }
    const keys = Object.keys(o).filter((k) => k !== '@type');
    return keys.length ? o : undefined;
  }
  return v;
}
const ldScript = (obj) => `<script type="application/ld+json">${JSON.stringify(prune(obj), null, 2).replace(/</g, '\\u003c')}</script>`;

function render(tpl, ctx, file) {
  const miss = (p) => { throw new Error(`${file}: unknown token "${p}"`); };
  return tpl
    .replace(/\{\{\{\s*([\w.]+)\s*\}\}\}/g, (_, p) => { const v = get(ctx, p); return v === undefined ? miss(p) : String(v); })
    .replace(/\{\{\s*(=?)\s*([\w.]+)\s*\}\}/g, (_, plain, p) => { const v = get(ctx, p); if (v === undefined) miss(p); return plain ? esc(v) : text(v); });
}

/* ---------------------------------------------------------- derived values */

const addressLines = [C.streetAddress, `${C.locality}, ${C.region} ${C.postalCode}`, C.countryName];
const fullAddress = addressLines.join(', ');
const api = cfg.api || {};
const apiBase = (api.base || '').replace(/\/+$/, '');
const APPS_SCRIPT = api.backend === 'appsscript';
const APPS_SCRIPT_URL = APPS_SCRIPT && /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(apiBase) ? apiBase : '';
const endpoints = APPS_SCRIPT
  ? (APPS_SCRIPT_URL ? { contact: `${APPS_SCRIPT_URL}?form=contact`, award: `${APPS_SCRIPT_URL}?form=award` } : { contact: '/api/contact', award: '/api/award-registration' })
  : api.backend === 'php'
  ? { contact: `${apiBase || ''}${apiBase ? '/' : ''}send-mail.php?form=contact`, award: `${apiBase || ''}${apiBase ? '/' : ''}send-mail.php?form=award` }
  : { contact: `${apiBase}/api/contact`, award: `${apiBase}/api/award-registration` };
const registrationUrl = real(AW.nominationPortalUrl) || `${SITE}/awards.html#register`;
const slug = (s) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const apiOrigin = APPS_SCRIPT
  ? (APPS_SCRIPT_URL ? 'https://script.google.com https://script.googleusercontent.com' : '')
  : (() => { try { return apiBase ? new URL(apiBase).origin : ''; } catch { return ''; } })();
const NOSCRIPT_CSS = '.nav__burger{display:none!important}@media (max-width:1120px){.nav{position:static;height:auto}.nav__inner{flex-wrap:wrap;padding-block:.75rem}.nav__primary{order:3;width:100%}.nav__links{display:flex!important;flex-wrap:wrap;gap:.5rem 1.25rem}}';
const cspHash = (css) => `'sha256-${createHash('sha256').update(css).digest('base64')}'`;
const GA_ID = /^G-[A-Z0-9]+$/.test((cfg.analytics || {}).ga4MeasurementId || '') ? cfg.analytics.ga4MeasurementId : '';
const VERIFY = cfg.verification || {};
const GA_SCRIPT = GA_ID ? ' https://www.googletagmanager.com' : '';
const GA_CONNECT = GA_ID ? ' https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com' : '';
const GA_IMG = GA_ID ? ' https://*.google-analytics.com https://www.googletagmanager.com' : '';
/** Content-Security-Policy for GitHub Pages / any static host (sent as a <meta> tag). */
const CSP = [
  "default-src 'self'",
  `script-src 'self'${GA_SCRIPT}`,
  `style-src 'self' ${cspHash(NOSCRIPT_CSS)}`,
  "font-src 'self'",
  `img-src 'self' data:${GA_IMG}`,
  `connect-src 'self'${apiOrigin ? ` ${apiOrigin}` : ''}${GA_CONNECT}`,
  `form-action 'self'${apiOrigin ? ` ${apiOrigin}` : ''}`,
  'frame-src https://maps.google.com https://www.google.com',
  "base-uri 'self'",
  "object-src 'none'",
].join('; ');

const assetVersion = hash(['assets/css/site.css', 'assets/js/boot.js', 'assets/js/site.js', 'assets/js/forms.js', 'assets/js/awards.js', 'assets/js/hero3d.js', 'assets/js/analytics.js', 'assets/vendor/qrcode.min.js']
  .map((p) => { try { return read(p); } catch { return ''; } }).join('|') + JSON.stringify(cfg));

/* ------------------------------------------------------- computed HTML bits */

/* Bento order and photography for the practice-area cards (ids from site.config.json). */
const PRACTICE_ORDER = ['criminal-law', 'civil-litigation', 'family-law', 'corporate-advisory', 'property-revenue', 'constitutional-writs'];
const PRACTICE_LOOK = {
  'criminal-law': { img: 'criminal.webp', w: 1024, h: 683, pos: 'criminal', icon: 'shield-check', variant: 'feature', tilt: 4 },
  'civil-litigation': { img: 'civil.webp', w: 1024, h: 768, pos: 'civil', icon: 'gavel', variant: 'wide', tilt: 3 },
  'family-law': { img: 'family.webp', w: 1024, h: 724, pos: 'family', icon: 'users-three', tilt: 5 },
  'corporate-advisory': { img: 'corporate.webp', w: 1200, h: 900, pos: 'corporate', icon: 'buildings', tilt: 5 },
  'property-revenue': { img: 'high-court.webp', w: 1000, h: 1250, pos: 'court', icon: 'map-trifold', tilt: 5 },
  'constitutional-writs': { img: 'constitution.webp', w: 1100, h: 1100, pos: 'constitution', icon: 'scroll', variant: 'wide', tilt: 3 },
};

const html = {
  address: addressLines.map(text).join('<br>'),
  addressInline: addressLines.map(text).join(', '),
  qualifications: A.qualifications.map((q) => `<li>${text(q)}</li>`).join(''),
  memberships: A.memberships.map((m) => `<li>${text(m)}</li>`).join(''),
  experienceCount: parseInt(A.experienceDisplay, 10) || 0,
  privacyTechnical: APPS_SCRIPT
    ? '<li><strong>Technical data:</strong> forms are received by a Google Apps Script service in the chamber&rsquo;s Google account. Google processes your IP address to deliver the request; the chamber does not see or keep it.</li>'
    : '<li><strong>Technical data:</strong> the server that receives a form temporarily records your IP address to prevent spam and abuse (rate limiting). It is not used to identify you.</li>',
  privacyDelivery: APPS_SCRIPT
    ? '<p>Form submissions are sent over an encrypted connection to a Google Apps Script service in the chamber&rsquo;s Google account. Each submission is saved as a row in a Google Sheet that only the chamber can open, and is delivered to the chamber by email. Submissions and emails are kept only as long as needed for the purpose they were sent for, or as required by law, and are then deleted.</p>'
    : '<p>Form submissions are sent over an encrypted connection to the chamber&rsquo;s mail server and delivered by email to the chamber. The website does not keep a separate database of submissions. Emails are kept only as long as needed for the purpose they were sent for, or as required by law, and are then deleted.</p>',
  privacyProcessor: APPS_SCRIPT
    ? '<li><strong>Google</strong> (Apps Script, Google Sheets and Gmail, in the chamber&rsquo;s own account) receives, stores and delivers form submissions.</li>'
    : '<li>The chamber&rsquo;s <strong>email and hosting providers</strong> process form submissions in order to deliver them.</li>',
  cookiePolicy: GA_ID
    ? '<p id="analytics"><strong>Visitor statistics.</strong> If, and only if, you choose <em>Allow</em> in the visitor statistics notice, this website loads Google Analytics, which sets cookies (named <code>_ga</code>) to count visits and see which pages are read. Google signals and advertising features are switched off. If you choose <em>No thanks</em>, nothing is loaded from Google. Your choice is saved in your browser&rsquo;s local storage, and you can change it at any time from the <em>Cookie settings</em> link at the foot of every page. Google&rsquo;s handling of this data is described in its privacy policy at policies.google.com/privacy.</p>'
    : '<p id="analytics">This website does not use advertising or analytics cookies.</p>',
  practiceGrid: PRACTICE_ORDER.map((id) => {
    const p = cfg.practiceAreas.find((x) => x.id === id);
    const v = PRACTICE_LOOK[id];
    if (!p || !v) return '';
    return `
          <article class="p-card p-card--photo${v.variant ? ` p-card--${v.variant}` : ''}" id="${esc(p.id)}" data-tilt="${v.tilt}">
            <div class="p-card__bg" aria-hidden="true"><img class="pos-${v.pos}" src="assets/img/${v.img}" alt="" width="${v.w}" height="${v.h}" loading="lazy" data-parallax="5"></div>
            <div class="p-card__top"><span class="p-card__icon"><i class="ph-light ph-${v.icon}" aria-hidden="true"></i></span></div>
            <div><h3 class="h3">${esc(p.name)}</h3><p>${esc(p.summary)}</p><ul class="tags">${p.matters.slice(0, 3).map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>
          </article>`;
  }).join(''),
  practiceCount: String(cfg.practiceAreas.length),
  awardMarquee: (() => {
    const items = AW.groups.flatMap((g) => g.categories).map((c) => `<span class="marquee__item">${esc(c)}<i class="ph-light ph-medal" aria-hidden="true"></i></span>`).join('');
    return `<div class="marquee__group">${items}</div><div class="marquee__group" aria-hidden="true">${items}</div>`;
  })(),
  courtCount: String(cfg.courts.length),
  marquee: (() => {
    const items = cfg.practiceAreas.map((p) => `<span class="marquee__item">${esc(p.name)}<i class="ph-light ph-scales" aria-hidden="true"></i></span>`).join('');
    return `<div class="marquee__group">${items}</div><div class="marquee__group" aria-hidden="true">${items}</div>`;
  })(),
  practiceOptions: cfg.practiceAreas.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')
    + '<option value="other">Other / general inquiry</option>',
  practiceList: cfg.practiceAreas.map((p) => `<li><a href="index.html#${esc(p.id)}">${esc(p.name)}</a></li>`).join(''),
  courts: cfg.courts.map((c, i) => `
          <article class="pillar"><i class="ph-light ph-${['bank', 'scroll', 'gavel'][i % 3]}" aria-hidden="true"></i><span class="pillar__place">${esc(c.locality)}</span><h3>${esc(c.name)}</h3><p>${esc(c.work)}</p></article>`).join(''),
  awardStats: AW.stats.map((s) => `<div class="stat"><dt>${esc(s.label)}</dt><dd data-count="${esc(s.value)}">${esc(s.value)}</dd></div>`).join(''),
  awardPillars: AW.pillars.map((p, i) => `<article class="pillar"><i class="ph-light ph-${['scales', 'graduation-cap', 'hand-heart'][i % 3]}" aria-hidden="true"></i><h3>${esc(p.name)}</h3><p>${esc(p.text)}</p></article>`).join(''),
  awardGroups: (() => {
    let n = 0;
    return AW.groups.map((g, gi) => `
          <section class="award-group" id="${esc(g.id)}" aria-labelledby="${esc(g.id)}-title">
            <header class="award-group__head">
              <p class="award-group__num">Group ${String(gi + 1).padStart(2, '0')}</p>
              <h3 id="${esc(g.id)}-title">${esc(g.name)}</h3>
              <p>${esc(g.text)}</p>
            </header>
            <ol class="award-list" start="${n + 1}">${g.categories.map((c) => { n += 1; return `
              <li><span class="award-list__num" aria-hidden="true">${String(n).padStart(2, '0')}</span><span class="award-list__name">${esc(c)}</span><span class="award-list__mw" title="One award for a man and one for a woman advocate"><span aria-hidden="true">M &middot; W</span><span class="visually-hidden">(awarded to one man and one woman advocate)</span></span></li>`; }).join('')}
            </ol>
          </section>`).join('');
  })(),
  criteria: AW.criteria.map((c) => `
            <li class="criteria-chart__row">
              <span class="criteria-chart__label">${esc(c.label)}</span>
              <svg class="criteria-chart__track" aria-hidden="true" width="100%" height="10"><rect class="criteria-chart__bar" x="0" y="0" width="${(100 * Number(c.points) / Math.max(...AW.criteria.map((k) => Number(k.points)))).toFixed(1)}%" height="10" rx="4"/></svg>
              <span class="criteria-chart__value">${esc(c.points)}<span class="visually-hidden"> points</span></span>
            </li>`).join(''),
  nominationSteps: AW.nominationSteps.map((s) => `<li><strong>${esc(s.name)}</strong><span>${esc(s.text)}</span></li>`).join(''),
  nominationNotes: AW.nominationNotes.map((s) => `<li>${esc(s)}</li>`).join(''),
  organisers: AW.organisers.map((o) => `<li><span class="org__role">Organised by</span><strong>${esc(o)}</strong></li>`).join('')
    + `<li><span class="org__role">Event managed by</span><strong>${esc(AW.managedBy)}</strong></li>`,
  categoryOptions: AW.groups.map((g) => `<optgroup label="${esc(g.name)}">${g.categories.map((c) => `<option value="${esc(slug(c))}">${esc(c)}</option>`).join('')}</optgroup>`).join(''),
  schedule: AW.schedule.map((s) => `<li><time>${esc(s.time)}</time><span>${esc(s.item)}</span></li>`).join(''),
  portalButton: `<a class="btn" href="${esc(registrationUrl)}" target="_blank" rel="noopener" data-nominate data-magnetic>Nominate on the Official Portal <span class="visually-hidden">(opens in a new tab)</span><span class="btn__icon"><i class="ph ph-arrow-up-right" aria-hidden="true"></i></span></a>`,
  awardsEmail: esc(AW.contactEmail).replace("@", "<wbr>@"),
  hoursRows: C.hours.map((h) => `<li><span>${esc(h.days.length > 1 ? `${h.days[0]} to ${h.days[h.days.length - 1]}` : h.days[0])}</span><span>${esc(fmtTime(h.opens))} to ${esc(fmtTime(h.closes))}</span></li>`).join(''),
};

function fmtTime(t) {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const ctx = {
  site: cfg, advocate: A, contact: C, awards: AW, html,
  build: { date: TODAY, year: YEAR, dateDisplay: new Date(TODAY).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) },
  urls: { site: SITE, registration: registrationUrl, contactEndpoint: endpoints.contact, awardEndpoint: endpoints.award, mapQuery: encodeURIComponent(C.mapQuery) },
};

/* ------------------------------------------------------------ structured data */

const ID = { site: `${SITE}/#website`, chamber: `${SITE}/#chamber`, attorney: `${SITE}/#attorney`, person: `${SITE}/#advocate` };

const postalAddress = {
  '@type': 'PostalAddress',
  streetAddress: real(C.streetAddress),
  addressLocality: C.locality,
  addressRegion: C.region,
  postalCode: real(C.postalCode),
  addressCountry: C.country,
};
const areaServed = [
  { '@type': 'City', name: 'Hyderabad', containedInPlace: { '@type': 'State', name: 'Telangana' } },
  { '@type': 'State', name: 'Telangana', containedInPlace: { '@type': 'Country', name: 'India' } },
];
const courthouses = cfg.courts.map((c) => ({
  '@type': 'Courthouse', name: c.name,
  address: { '@type': 'PostalAddress', addressLocality: c.locality, addressRegion: C.region, addressCountry: C.country },
}));
const hoursSpec = C.hours.map((h) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: h.days, opens: h.opens, closes: h.closes }));
const geo = C.geo && C.geo.latitude != null && C.geo.longitude != null
  ? { '@type': 'GeoCoordinates', latitude: C.geo.latitude, longitude: C.geo.longitude } : undefined;
const knowsAbout = [...cfg.practiceAreas.map((p) => p.name), 'Telangana High Court procedure', 'Bharatiya Nagarik Suraksha Sanhita, 2023', 'Property registration in Telangana'];
const credential = real(A.enrolmentNo) ? {
  '@type': 'EducationalOccupationalCredential',
  credentialCategory: 'Enrolment as an Advocate',
  name: `Enrolment No. ${A.enrolmentNo}`,
  recognizedBy: { '@type': 'Organization', name: A.barCouncil },
  dateCreated: real(A.enrolmentDate) ? A.enrolmentDate.split('/').reverse().join('-') : undefined,
  identifier: A.enrolmentNo,
} : undefined;

const common = {
  telephone: C.phoneE164,
  email: C.email,
  url: `${SITE}/`,
  image: `${SITE}/assets/img/high-court.webp`,
  logo: `${SITE}/assets/img/apple-touch-icon.png`,
  address: postalAddress,
  geo,
  hasMap: C.googleMapsUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(real(C.streetAddress) ? fullAddress : C.mapQuery)}`,
  sameAs: (A.profiles || []).filter(real),
  contactPoint: [
    { '@type': 'ContactPoint', contactType: 'customer service', telephone: C.phoneE164, email: C.email, areaServed: 'IN' },
    ...(C.uk ? [{ '@type': 'ContactPoint', contactType: 'customer service', name: C.uk.label, telephone: C.uk.phoneE164, email: C.uk.email, areaServed: 'GB' }] : []),
  ],
  areaServed,
  openingHoursSpecification: hoursSpec,
};

const graph = [
  { '@type': 'WebSite', '@id': ID.site, url: `${SITE}/`, name: cfg.siteName, inLanguage: 'en-IN', publisher: { '@id': ID.chamber } },
  {
    '@type': 'LegalService', '@id': ID.chamber, name: A.chamberName, ...common,
    description: A.chamberDescription || `Chamber of ${A.name}, Advocate, enrolled with the ${A.barCouncil}, practising before the courts at Hyderabad, Telangana.`,
    founder: { '@id': ID.person },
    employee: { '@id': ID.person },
    knowsAbout: [...knowsAbout, ...courthouses],
  },
  {
    '@type': 'Attorney', '@id': ID.attorney, name: `${A.name}, Advocate`, ...common,
    ...(A.photo ? { image: `${SITE}/${A.photo}` } : {}),
    parentOrganization: { '@id': ID.chamber },
    employee: { '@id': ID.person },
    knowsAbout: [...knowsAbout, ...courthouses],
  },
  {
    '@type': 'Person', '@id': ID.person, name: A.name, alternateName: A.alternateNames, jobTitle: 'Advocate',
    worksFor: { '@id': ID.chamber },
    image: A.photo ? `${SITE}/${A.photo}` : undefined,
    sameAs: (A.profiles || []).filter(real),
    telephone: C.phoneE164, email: C.email, url: `${SITE}/`,
    address: postalAddress,
    hasCredential: [credential, ...A.qualifications.filter(real).map((q) => ({ '@type': 'EducationalOccupationalCredential', credentialCategory: 'degree', name: q }))].filter(Boolean),
    memberOf: [{ '@type': 'Organization', name: A.barCouncil }, ...A.memberships.filter(real).map((m) => ({ '@type': 'Organization', name: m }))],
    knowsAbout,
  },
];

function breadcrumb(page) {
  if (page.key === 'home') return undefined;
  return {
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: page.crumb, item: `${SITE}/${page.path}` },
    ],
  };
}

function insightsSchema(body, page) {
  const out = [];
  const artRe = /<article\b[^>]*\bid="([^"]+)"[^>]*data-article[^>]*data-published="([^"]+)"[^>]*data-modified="([^"]+)"[^>]*>([\s\S]*?)<\/article>/g;
  let m;
  while ((m = artRe.exec(body))) {
    const [, id, published, modified, inner] = m;
    const headline = stripTags((inner.match(/<h2[^>]*>([\s\S]*?)<\/h2>/) || [])[1] || '');
    const summary = stripTags((inner.match(/<p class="article__summary"[^>]*>([\s\S]*?)<\/p>/) || [])[1] || '');
    out.push({
      '@type': 'Article', '@id': `${SITE}/${page.path}#${id}`, headline, description: summary,
      datePublished: published, dateModified: modified, inLanguage: 'en-IN',
      author: { '@id': ID.person }, publisher: { '@id': ID.chamber },
      mainEntityOfPage: `${SITE}/${page.path}#${id}`, isAccessibleForFree: true,
      image: `${SITE}/assets/img/constitution.webp`,
      spatialCoverage: { '@type': 'State', name: 'Telangana' },
    });
  }
  const faq = [];
  const qaRe = /<h3[^>]*\bdata-q\b[^>]*>([\s\S]*?)<\/h3>\s*<div[^>]*\bdata-a\b[^>]*>([\s\S]*?)<\/div>/g;
  while ((m = qaRe.exec(body))) {
    faq.push({ '@type': 'Question', name: stripTags(m[1]), acceptedAnswer: { '@type': 'Answer', text: stripTags(m[2]) } });
  }
  if (faq.length) out.push({ '@type': 'FAQPage', '@id': `${SITE}/${page.path}#faq`, mainEntity: faq });
  return out;
}

function awardsSchema() {
  if (!real(AW.startDateISO)) return [];
  return [{
    '@type': 'Event', '@id': `${SITE}/awards.html#event`, name: AW.name,
    startDate: AW.startDateISO, endDate: real(AW.endDateISO),
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type': 'Place', name: real(AW.venueName),
      address: { '@type': 'PostalAddress', streetAddress: real(AW.venueStreet), addressLocality: AW.venueLocality, addressRegion: C.region, addressCountry: C.country },
    },
    organizer: AW.organisers.map((o) => (o === A.chamberName ? { '@id': ID.chamber } : { '@type': 'Organization', name: o })),
    isAccessibleForFree: true,
    url: `${SITE}/awards.html`,
    image: `${SITE}/assets/img/justice.webp`,
    description: `${AW.name}, ${AW.venueName}, ${AW.venueStreet}, ${AW.venueLocality}: ${AW.stats[0].value} awards for advocates in Telangana across ${AW.groups.length} groups.`,
  }];
}

/* ------------------------------------------------------------------ layout */

const NAV = [
  { key: 'home', href: 'index.html', label: 'Home' },
  { key: 'practice', href: 'index.html#practice', label: 'Practice Areas' },
  { key: 'insights', href: 'insights.html', label: 'Legal Insights' },
  { key: 'awards', href: 'awards.html', label: 'Excellence Awards' },
  { key: 'contact', href: 'contact.html', label: 'Contact' },
];

/* Phosphor icon font (self-hosted). Decorative: hidden from assistive tech. */
const ph = (name, light = true) => `<i class="${light ? 'ph-light' : 'ph'} ph-${name}" aria-hidden="true"></i>`;
const ICON = {
  phone: ph('phone'), mail: ph('envelope-simple'), pin: ph('map-pin'), clock: ph('clock'),
  scales: ph('scales'), calendar: ph('calendar-blank'), whatsapp: ph('whatsapp-logo'), seal: ph('seal-check'), youtube: ph('youtube-logo'), globe: ph('globe-hemisphere-west'), map: ph('map-trifold'),
  arrow: ph('arrow-right', false), arrowUR: ph('arrow-up-right', false), arrowDown: ph('arrow-down', false),
};
ctx.icon = ICON;

function layout(page, body, schemas) {
  const P = page.prefix || '';
  const url = page.key === 'home' ? `${SITE}/` : `${SITE}/${page.path}`;
  const current = (n) => (n.key === page.key ? ' aria-current="page"' : '');
  const geoMeta = geo ? `\n  <meta name="geo.position" content="${geo.latitude};${geo.longitude}">\n  <meta name="ICBM" content="${geo.latitude}, ${geo.longitude}">` : '';
  const ld = { '@context': 'https://schema.org', '@graph': [...graph, ...(schemas || []), breadcrumb(page)].filter(Boolean) };
  const scripts = (page.scripts || []).map((s) => `<script src="${P}${s}?v=${assetVersion}" defer></script>`).join('\n  ');
  const ogImage = page.ogImage || 'assets/img/high-court-sunset.webp';

  return `<!DOCTYPE html>
<html lang="en-IN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${CSP}">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <title>${esc(page.title)}</title>
  <meta name="description" content="${esc(page.description)}">
  <meta name="robots" content="${page.robots || 'index, follow, max-snippet:-1, max-image-preview:large'}">
  <link rel="canonical" href="${url}">
  <meta name="author" content="${esc(A.name)}">${VERIFY.google ? `\n  <meta name="google-site-verification" content="${esc(VERIFY.google)}">` : ''}${VERIFY.bing ? `\n  <meta name="msvalidate.01" content="${esc(VERIFY.bing)}">` : ''}
  <meta name="geo.region" content="${esc(C.regionCode)}">
  <meta name="geo.placename" content="${esc(C.locality)}">${geoMeta}
  <meta property="og:type" content="${page.ogType || 'website'}">
  <meta property="og:site_name" content="${esc(cfg.siteName)}">
  <meta property="og:locale" content="en_IN">
  <meta property="og:title" content="${esc(page.ogTitle || page.title)}">
  <meta property="og:description" content="${esc(page.description)}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${SITE}/${ogImage}">
  <meta property="og:image:alt" content="The High Court for the State of Telangana, Hyderabad">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="theme-color" content="#f5f3ee" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#0e141e" media="(prefers-color-scheme: dark)">
  <link rel="icon" href="${P}assets/img/favicon.png" type="image/png">
  <link rel="apple-touch-icon" href="${P}assets/img/apple-touch-icon.png">
  <link rel="sitemap" type="application/xml" href="${P}sitemap.xml">
  <script src="${P}assets/js/boot.js?v=${assetVersion}"></script>
  <link rel="preload" href="${P}assets/fonts/manrope-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="${P}assets/fonts/cormorant-garamond-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="${P}assets/css/site.css?v=${assetVersion}">
  <noscript><style>${NOSCRIPT_CSS}</style></noscript>${page.preload ? `\n  <link rel="preload" as="image" href="${P}${page.preload}" fetchpriority="high">` : ''}
  ${ldScript(ld)}
</head>
<body class="page-${page.key}">
  <a class="skip-link" href="#main">Skip to content</a>
  <div class="curtain" aria-hidden="true">
    <div class="curtain__mark"><img src="${P}assets/img/favicon.png" alt="" width="44" height="44">${esc(A.name)}</div>
  </div>

  <header class="nav">
    <div class="container nav__inner">
      <a class="brand" href="${P}index.html" aria-label="${esc(A.name)}, Advocate. Home">
        <img src="${P}assets/img/favicon.png" alt="" width="36" height="36">
        <span><span class="brand__name">${esc(A.name)}</span><span class="brand__role">Advocate &middot; Hyderabad</span></span>
      </a>
      <nav class="nav__primary" aria-label="Primary">
        <ul class="nav__links">
          ${NAV.map((n) => `<li><a href="${P}${n.href}"${current(n)}>${esc(n.label)}</a></li>`).join('\n          ')}
        </ul>
      </nav>
      <div class="nav__actions">
        <button class="icon-btn theme-toggle" type="button" data-theme-toggle aria-label="Switch theme"><i class="ph ph-moon" aria-hidden="true"></i><i class="ph ph-sun" aria-hidden="true"></i></button>
        <a class="btn btn--sm btn--plain nav__cta" href="${P}contact.html#inquiry">Submit an Inquiry</a>
        <button class="icon-btn nav__burger" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="mmenu"><i class="ph ph-list" aria-hidden="true"></i></button>
      </div>
    </div>
  </header>

  <div class="mmenu" id="mmenu" aria-hidden="true" inert>
    <button class="icon-btn mmenu__close" type="button" aria-label="Close menu"><i class="ph ph-x" aria-hidden="true"></i></button>
    <ul>
      ${NAV.map((n) => `<li><a href="${P}${n.href}"${current(n)}>${esc(n.label)} <i class="ph ph-arrow-up-right" aria-hidden="true"></i></a></li>`).join('\n      ')}
    </ul>
    <div class="mmenu__foot">
      <a class="btn mmenu__cta" href="${P}contact.html#inquiry">Submit an Inquiry <span class="btn__icon">${ICON.arrow}</span></a>
      <a href="tel:${esc(C.phoneE164)}">${esc(C.phoneDisplay)}</a>
      <a href="mailto:${esc(C.email)}">${esc(C.email)}</a>
    </div>
  </div>

  <main id="main" tabindex="-1">
${body.trim()}
  </main>

  <footer class="footer on-band">
    <div class="container">
      <div class="footer__top">
        <div class="footer__brand">
          <a class="brand" href="${P}index.html">
            <img src="${P}assets/img/favicon.png" alt="" width="36" height="36">
            <span><span class="brand__name">${esc(A.name)}</span><span class="brand__role">Advocate &middot; Hyderabad</span></span>
          </a>
          <dl class="footer__particulars">
            <div><dt>Enrolled with</dt><dd>${esc(A.barCouncil)}</dd></div>
            <div><dt>Enrolment No.</dt><dd>${text(A.enrolmentNo)}</dd></div>
            <div><dt>${String(A.enrolmentDate).includes('/') ? 'Date' : 'Year'} of enrolment</dt><dd>${text(A.enrolmentDate)}</dd></div>
          </dl>${(A.social || []).length ? `
          <ul class="footer__social" aria-label="Social profiles">
            ${A.social.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer me" aria-label="${esc(s.name)} (opens in a new tab)" title="${esc(s.name)}"><i class="ph ph-${esc(s.icon)}" aria-hidden="true"></i></a></li>`).join('\n            ')}
          </ul>` : ''}
        </div>
        <div>
          <h2>Areas of Practice</h2>
          <ul>
            ${cfg.practiceAreas.map((p) => `<li><a href="${P}index.html#${esc(p.id)}">${esc(p.name)}</a></li>`).join('\n            ')}
          </ul>
        </div>
        <div>
          <h2>Pages</h2>
          <ul>
            <li><a href="${P}index.html">Chamber Profile</a></li>
            <li><a href="${P}insights.html">Legal Insights</a></li>
            <li><a href="${P}awards.html">${esc(AW.name)}</a></li>
            <li><a href="${P}contact.html">Contact &amp; Inquiry</a></li>
            <li><a href="${esc(cfg.analyticsPortalUrl)}" target="_blank" rel="noopener noreferrer">Case Analytics Portal</a></li>
          </ul>
        </div>
        <div>
          <h2>Chamber</h2>
          <ul class="footer__contact">
            <li>${ICON.pin}<span>${addressLines.map(text).join('<br>')}</span></li>
            <li>${ICON.phone}<a href="tel:${esc(C.phoneE164)}">${esc(C.phoneDisplay)}</a></li>
            <li>${ICON.mail}<a href="mailto:${esc(C.email)}">${esc(C.email)}</a></li>
            <li>${ICON.clock}<span>${esc(C.hoursDisplay)}</span></li>${C.uk ? `
            <li>${ICON.globe}<span>UK: <a href="tel:${esc(C.uk.phoneE164)}">${esc(C.uk.phoneDisplay)}</a><br><a href="mailto:${esc(C.uk.email)}">${esc(C.uk.email)}</a></span></li>` : ''}${C.googleMapsUrl ? `
            <li>${ICON.map}<a href="${esc(C.googleMapsUrl)}" target="_blank" rel="noopener noreferrer">Directions on Google Maps</a></li>` : ''}
          </ul>
        </div>
      </div>
      <p class="footer__mark" aria-hidden="true">Fasi Uddin <em>Advocate</em></p>
      <p class="footer__disclaimer">As per the rules of the Bar Council of India, advocates are not permitted to solicit work or advertise. This website provides information only, at the visitor's own request. Nothing on it is legal advice, and using it, or contacting the chamber through it, does not create an advocate-client relationship. <a href="${P}disclaimer.html">Read the full disclaimer</a>.</p>
      <div class="footer__bottom">
        <span>&copy; ${YEAR} ${esc(A.name)}, Advocate. Hyderabad, Telangana.</span>
        <ul>
          <li><a href="${P}disclaimer.html">Disclaimer</a></li>
          <li><a href="${P}privacy.html">Privacy Notice</a></li>
          <li><a href="${P}credits.html">Photo Credits</a></li>${GA_ID ? `\n          <li><a href="#" data-consent-open hidden>Cookie settings</a></li>` : ''}
          <li><a href="#main">Back to top <i class="ph ph-arrow-up" aria-hidden="true"></i></a></li>
        </ul>
      </div>
    </div>
  </footer>
${page.modal === false ? '' : `
  <dialog class="modal bci-modal" id="bci-disclaimer" aria-labelledby="bci-title" aria-describedby="bci-desc" data-lenis-prevent>
    <div class="modal__inner">
      <span class="eyebrow">Bar Council of India Rules</span>
      <h2 class="modal__title" id="bci-title">Disclaimer</h2>
      <div id="bci-desc">
        <p>The Bar Council of India does not permit advocates to solicit work or advertise in any form or manner. By clicking <strong>&ldquo;I Agree&rdquo;</strong>, you acknowledge and confirm that:</p>
        <ul>
          <li>you are seeking information about ${esc(A.name)}, Advocate, of your own accord, for your own information and use;</li>
          <li>there has been no advertisement, personal communication, solicitation, invitation or inducement of any sort from the advocate or anyone on the advocate's behalf to solicit work through this website;</li>
          <li>the information on this website is not legal advice, and no advocate-client relationship is created by accessing this website or by contacting the chamber through it; and</li>
          <li>the advocate is not liable for any consequence of any action taken by relying on material on this website.</li>
        </ul>
      </div>
      <div class="bci-modal__actions">
        <button class="btn" type="button" data-bci-accept>I Agree <span class="btn__icon">${ICON.arrow}</span></button>
        <button class="btn btn--ghost btn--plain" type="button" data-bci-exit>Exit Website</button>
      </div>
      <p class="bci-modal__more"><a href="${P}disclaimer.html">Read the full disclaimer</a> &middot; <a href="${P}privacy.html">Privacy notice</a></p>
    </div>
  </dialog>`}

${GA_ID ? `
  <aside class="consent" id="consent" aria-labelledby="consent-title" hidden>
    <p class="consent__title" id="consent-title">Visitor statistics</p>
    <p class="consent__text">May we use Google Analytics cookies to count visits and see which pages are read? It is off unless you allow it. <a href="${P}privacy.html#analytics">Privacy notice</a></p>
    <div class="consent__actions">
      <button class="btn btn--sm" type="button" data-consent-allow>Allow</button>
      <button class="btn btn--sm btn--ghost btn--plain" type="button" data-consent-deny>No thanks</button>
    </div>
  </aside>
` : ''}  <script src="${P}assets/js/config.js?v=${assetVersion}" defer></script>
  <script src="${P}assets/vendor/gsap.min.js" defer></script>
  <script src="${P}assets/vendor/ScrollTrigger.min.js" defer></script>
  <script src="${P}assets/vendor/lenis.min.js" defer></script>
  <script src="${P}assets/js/site.js?v=${assetVersion}" defer></script>${GA_ID ? `\n  <script src="${P}assets/js/analytics.js?v=${assetVersion}" defer></script>` : ''}
  ${scripts}${page.hero3d ? `\n  <script type="module" src="${P}assets/js/hero3d.js?v=${assetVersion}"></script>` : ''}
</body>
</html>
`;
}

/* ------------------------------------------------------------------- pages */

const pages = [];
for (const file of readdirSync(join(ROOT, 'src/pages')).filter((f) => f.endsWith('.html')).sort()) {
  const src = read(`src/pages/${file}`);
  const m = src.match(/^<!--meta\s*([\s\S]*?)-->\s*/);
  if (!m) throw new Error(`src/pages/${file}: missing <!--meta ... --> block`);
  const meta = JSON.parse(render(m[1], ctx, file).replace(/<mark[^>]*>|<\/mark>/g, ''));
  const page = { path: file, key: file.replace(/\.html$/, ''), crumb: meta.title, ...meta };
  if (page.key === 'index') page.key = 'home';
  const body = render(src.slice(m[0].length), ctx, file);
  let schemas = [];
  if (page.key === 'insights') schemas = insightsSchema(body, page);
  if (page.key === 'awards') schemas = awardsSchema();
  write(page.path, layout(page, body, schemas));
  pages.push(page);
}

/* --------------------------------------------------------------- redirects */

const redirects = { 'about.html': 'index.html#profile', 'services.html': 'index.html#practice' };
for (const [from, to] of Object.entries(redirects)) {
  write(from, `<!DOCTYPE html>
<html lang="en-IN">
<head>
  <meta charset="utf-8">
  <title>Moved: ${esc(cfg.siteName)}</title>
  <meta name="robots" content="noindex, follow">
  <link rel="canonical" href="${SITE}/${to.split('#')[0]}">
  <meta http-equiv="refresh" content="0; url=${to}">
</head>
<body>
  <p>This page has moved. <a href="${to}">Continue to the chamber profile</a>.</p>
</body>
</html>
`);
}

/* ------------------------------------------- sitemap, robots, llms, config */

const sitemapPages = pages.filter((p) => p.sitemap !== false);
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapPages.map((p) => `  <url>
    <loc>${p.key === 'home' ? `${SITE}/` : `${SITE}/${p.path}`}</loc>
    <lastmod>${TODAY}</lastmod>
    <changefreq>${p.changefreq || 'monthly'}</changefreq>
    <priority>${(p.priority ?? 0.5).toFixed(1)}</priority>
  </url>`).join('\n')}
</urlset>
`);

const disallow = ['/server/', '/src/', '/tools/', '/send-mail.php'];
const bots = ['Googlebot', 'Bingbot', 'GPTBot', 'ChatGPT-User', 'OAI-SearchBot', 'PerplexityBot', 'Google-Extended', 'ClaudeBot', 'Applebot'];
write('robots.txt', `# robots.txt for ${SITE}
# Search engines and AI answer engines are explicitly welcome to crawl and cite this site.

${bots.map((b) => `User-agent: ${b}\nAllow: /\n${disallow.map((d) => `Disallow: ${d}`).join('\n')}`).join('\n\n')}

User-agent: *
Allow: /
${disallow.map((d) => `Disallow: ${d}`).join('\n')}

Sitemap: ${SITE}/sitemap.xml
`);

const insightsSrc = read('src/pages/insights.html');
const articleTitles = [...insightsSrc.matchAll(/<article\b[^>]*\bid="([^"]+)"[\s\S]*?<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => [m[1], stripTags(m[2])]);
write('llms.txt', `# ${cfg.siteName}

> ${A.name} is an Advocate enrolled with the ${A.barCouncil} (Enrolment No. ${real(A.enrolmentNo) || 'to be published'}), with a chamber in ${C.locality}, ${C.region}, India. The site provides factual chamber particulars and general legal information on Telangana procedure. It complies with Rule 36 of the Bar Council of India Rules: it does not solicit work, and nothing on it is legal advice.

## Chamber particulars
- Name: ${A.name}, Advocate
- Chamber: ${A.chamberName}
- Qualifications: ${A.qualifications.filter(real).join(', ')}
- In practice since: ${A.enrolmentDate}
- Address: ${real(C.streetAddress) ? fullAddress : `${C.locality}, ${C.region}, ${C.countryName}`}
- Telephone: ${C.phoneE164}
- Email: ${C.email}
${C.uk ? `- ${C.uk.label}: ${C.uk.phoneE164}, ${C.uk.email}\n` : ''}- Courts: ${cfg.courts.map((c) => c.name).join('; ')}
- Areas of practice: ${cfg.practiceAreas.map((p) => p.name).join('; ')}

## Pages
- [Chamber profile](${SITE}/): enrolment particulars, areas of practice, courts and chamber location
- [Legal insights](${SITE}/insights.html): general legal information in question-and-answer form
${articleTitles.map(([id, t]) => `  - [${t}](${SITE}/insights.html#${id})`).join('\n')}
- [${AW.name}](${SITE}/awards.html): ${AW.date}, ${AW.time}, ${AW.venueName}, ${AW.venueStreet}, ${AW.venueLocality}. Organised by ${AW.organisers.join(' and ')}; managed by ${AW.managedBy}. ${AW.stats[0].value} awards (${AW.stats[0].label}) in ${AW.groups.length} groups: ${AW.groups.map((g) => g.name).join(', ')}. Nominations close ${AW.nominationDeadline}. Queries: ${AW.contactPhoneE164}, ${AW.contactEmail}
- [Contact](${SITE}/contact.html): chamber address, hours and inquiry form
- [Disclaimer](${SITE}/disclaimer.html)
- [Privacy notice](${SITE}/privacy.html)
`);

write('assets/js/config.js', `/* Generated by tools/build.mjs from site.config.json. Do not edit by hand. */
window.SITE_CONFIG = ${JSON.stringify({
  backend: api.backend || 'node',
  endpoints,
  registrationUrl,
  contact: { phone: C.phoneDisplay, phoneE164: C.phoneE164, email: C.email },
  analytics: { ga4MeasurementId: GA_ID },
  awards: {
    nominationDeadline: AW.nominationDeadlineISO || '',
    contact: { phone: AW.contactPhoneDisplay, phoneE164: AW.contactPhoneE164, email: AW.contactEmail },
  },
}, null, 2)};
`);

// Google Apps Script form receiver: constants from the config + shared logic.
if (APPS_SCRIPT) {
  mkdirSync(join(ROOT, 'apps-script'), { recursive: true });
  const asConfig = {
    siteName: cfg.siteName,
    siteUrl: SITE,
    awardsName: AW.name,
    mailTo: api.mailTo || C.email,
    mailToAwards: api.mailToAwards || AW.contactEmail || C.email,
    minFillMs: 3000,
    maxPerTenMinutes: 30,
    maxPerEmailPerHour: 3,
    practiceAreas: Object.fromEntries([...cfg.practiceAreas.map((p) => [p.id, p.name]), ['other', 'Other / general inquiry']]),
  };
  write('apps-script/Code.gs', `/* Generated by tools/build.mjs from site.config.json and tools/apps-script-body.gs.
 * Paste this whole file into the Apps Script editor of the chamber's Google Sheet. */

var CONFIG = ${JSON.stringify(asConfig, null, 2)};

${read('tools/apps-script-body.gs')}`);
}

// RFC 9116 security contact. Expires one year after the build.
mkdirSync(join(ROOT, '.well-known'), { recursive: true });
const expires = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
write('.well-known/security.txt', `Contact: mailto:${C.email}
Expires: ${expires}
Preferred-Languages: en
Canonical: ${SITE}/.well-known/security.txt
`);

/* ------------------------------------------------------------------ report */

const placeholders = [];
(function walk(v, path) {
  if (path.endsWith('$comment')) return;
  if (typeof v === 'string' && isPlaceholder(v)) placeholders.push(`${path} = ${v}`);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
})(cfg, '');
if (!real(AW.startDateISO)) placeholders.push('awards.startDateISO is empty (Event structured data is skipped until it is set)');

console.log(`Built ${written.length} files: ${written.join(', ')}`);
if (placeholders.length) {
  console.log(`\n${placeholders.length} placeholder value(s) still to fill in site.config.json:`);
  for (const p of placeholders) console.log(`  - ${p}`);
}
