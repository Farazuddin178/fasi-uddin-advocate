/* Inquiry and awards forms: client-side validation, then fetch() to the
   backend (Google Apps Script web app, Node /api/* or PHP send-mail.php; see site.config.json -> api).
   Without JavaScript the forms still post to the same endpoint. */
(function () {
  'use strict';

  var CFG = window.SITE_CONFIG || {};
  var ENDPOINTS = CFG.endpoints || {};
  var CONTACT = CFG.contact || {};
  var TIMEOUT_MS = 20000;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var PHONE_RE = /^[0-9+()\-\s]{7,20}$/;

  function fieldOf(el) { return el.closest('.field') || el.parentElement; }
  function errorEl(el) { return document.getElementById(el.id + '-error'); }

  function setError(el, message) {
    var err = errorEl(el);
    if (!err) return;
    var describedBy = (el.getAttribute('aria-describedby') || '').split(' ').filter(function (id) { return id && id !== err.id; });
    if (message) {
      err.textContent = message;
      err.hidden = false;
      el.setAttribute('aria-invalid', 'true');
      describedBy.push(err.id);
    } else {
      err.textContent = '';
      err.hidden = true;
      el.removeAttribute('aria-invalid');
    }
    if (describedBy.length) el.setAttribute('aria-describedby', describedBy.join(' '));
    else el.removeAttribute('aria-describedby');
  }

  function isActive(el) {
    var f = fieldOf(el);
    return !(f && f.hidden) && !el.disabled;
  }

  function validateField(el) {
    if (!isActive(el) || el.type === 'hidden' || el.name === 'website') return '';
    var v = el.type === 'checkbox' ? el.checked : (el.value || '').trim();

    if (el.required && (el.type === 'checkbox' ? !v : v === '')) {
      if (el.type === 'checkbox') return 'Please tick this box to continue.';
      if (el.tagName === 'SELECT') return 'Please choose an option.';
      return 'This field is required.';
    }
    if (el.type === 'checkbox' || v === '') return '';
    if (el.type === 'email' && (!EMAIL_RE.test(v) || v.length > 254)) return 'Please enter a valid email address, such as name@example.com.';
    if (el.getAttribute('data-validate') === 'phone' && !PHONE_RE.test(v)) return 'Please enter a valid phone number (digits, spaces, +, - or brackets).';
    var min = parseInt(el.getAttribute('minlength'), 10);
    var max = parseInt(el.getAttribute('maxlength'), 10);
    if (min && v.length < min) return 'Please enter at least ' + min + ' characters (currently ' + v.length + ').';
    if (max && v.length > max) return 'Please keep this under ' + max + ' characters.';
    return '';
  }

  function controls(form) {
    return Array.prototype.filter.call(form.elements, function (el) {
      return el.name && ['INPUT', 'SELECT', 'TEXTAREA'].indexOf(el.tagName) !== -1 && el.type !== 'radio';
    });
  }

  function showStatus(form, type, html) {
    var box = form.querySelector('.form-status');
    box.className = 'form-status is-' + type;
    box.innerHTML = html;
    box.hidden = false;
    box.focus({ preventScroll: true });
    box.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
  }

  function fallbackContact() {
    var parts = [];
    if (CONTACT.email) parts.push('email <a href="mailto:' + CONTACT.email + '">' + CONTACT.email + '</a>');
    if (CONTACT.phone) parts.push('call <a href="tel:' + (CONTACT.phoneE164 || CONTACT.phone) + '">' + CONTACT.phone + '</a>');
    return parts.length ? ' You can also ' + parts.join(' or ') + '.' : '';
  }

  function serialise(form) {
    var data = {};
    controls(form).forEach(function (el) {
      if (!isActive(el)) return;
      data[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim();
    });
    var radio = form.querySelector('input[type="radio"]:checked');
    if (radio) data[radio.name] = radio.value;
    return data;
  }

  /* ------------------------------------------- awards: conditional fields */
  function syncAwardFields(form) {
    var type = (form.querySelector('input[name="registrationType"]:checked') || {}).value;
    var nomination = type === 'nomination';
    form.querySelectorAll('[data-when="nomination"]').forEach(function (f) {
      f.hidden = !nomination;
      f.querySelectorAll('input, select, textarea').forEach(function (el) {
        el.disabled = !nomination;
        if (!nomination) setError(el, '');
      });
    });
    var label = form.querySelector('button[type="submit"] .btn__label');
    if (label) label.textContent = nomination ? 'Submit Nomination' : 'Register to Attend';
  }

  /* ------------------------------------------------------------- wiring */
  document.querySelectorAll('form[data-form]').forEach(function (form) {
    var kind = form.getAttribute('data-form');
    var endpoint = ENDPOINTS[kind] || form.getAttribute('action');
    var submit = form.querySelector('button[type="submit"]');
    var label = submit.querySelector('.btn__label');
    var started = form.querySelector('input[name="startedAt"]');
    if (started) started.value = String(Date.now());

    if (kind === 'award') {
      form.addEventListener('change', function (e) { if (e.target.name === 'registrationType') syncAwardFields(form); });
      syncAwardFields(form);
    }

    controls(form).forEach(function (el) {
      el.addEventListener('blur', function () { if (el.value || el.getAttribute('aria-invalid')) setError(el, validateField(el)); });
      el.addEventListener('input', function () { if (el.getAttribute('aria-invalid')) setError(el, validateField(el)); });
      el.addEventListener('change', function () { if (el.type === 'checkbox' || el.tagName === 'SELECT') setError(el, validateField(el)); });
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (submit.getAttribute('aria-busy') === 'true') return;

      var firstInvalid = null;
      controls(form).forEach(function (el) {
        var msg = validateField(el);
        setError(el, msg);
        if (msg && !firstInvalid) firstInvalid = el;
      });
      if (firstInvalid) {
        showStatus(form, 'error', '<strong>Please check the form.</strong>Some fields need your attention.');
        firstInvalid.focus();
        return;
      }

      var originalLabel = label.textContent;
      submit.setAttribute('aria-busy', 'true');
      submit.disabled = true;
      label.textContent = 'Sending';
      var box = form.querySelector('.form-status');
      box.hidden = true;

      var controller = 'AbortController' in window ? new AbortController() : null;
      var timer = setTimeout(function () { if (controller) controller.abort(); }, TIMEOUT_MS);

      var payload = serialise(form);
      var appsScript = CFG.backend === 'appsscript';
      if (appsScript) payload.form = kind;
      fetch(endpoint, {
        method: 'POST',
        // Apps Script cannot answer a CORS preflight, so it gets a "simple" text/plain request.
        headers: appsScript ? { 'Content-Type': 'text/plain;charset=utf-8' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
        redirect: 'follow',
        signal: controller ? controller.signal : undefined,
        credentials: 'omit',
      })
        .then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (body) { return { res: res, body: body }; });
        })
        .then(function (r) {
          if (r.res.ok && r.body.ok) {
            var msg = r.body.message || 'Thank you. Your submission has been sent to the chamber.';
            showStatus(form, 'success', '<strong>Sent.</strong>' + escapeHtml(msg));
            form.reset();
            if (started) started.value = String(Date.now());
            if (kind === 'award') syncAwardFields(form);
            return;
          }
          if (r.body && r.body.errors) {
            var first = null;
            Object.keys(r.body.errors).forEach(function (name) {
              var el = form.elements[name];
              if (el && el.id) { setError(el, r.body.errors[name]); if (!first) first = el; }
            });
            showStatus(form, 'error', '<strong>Please check the form.</strong>' + escapeHtml(r.body.error || 'Some fields need your attention.'));
            if (first) first.focus();
            return;
          }
          var reason = r.res.status === 429
            ? 'Too many submissions were made from your connection. Please wait a few minutes and try again.'
            : (r.body && r.body.error) || 'The message could not be sent right now.';
          showStatus(form, 'error', '<strong>Not sent.</strong>' + escapeHtml(reason) + fallbackContact());
        })
        .catch(function (err) {
          var reason = err && err.name === 'AbortError'
            ? 'The request timed out. Please check your connection and try again.'
            : 'The form could not reach the server. Please check your connection and try again.';
          showStatus(form, 'error', '<strong>Not sent.</strong>' + reason + fallbackContact());
        })
        .then(function () {
          clearTimeout(timer);
          submit.removeAttribute('aria-busy');
          submit.disabled = false;
          label.textContent = kind === 'award'
            ? ((form.querySelector('input[name="registrationType"]:checked') || {}).value === 'attendance' ? 'Register to Attend' : 'Submit Nomination')
            : originalLabel;
        });
    });
  });

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
})();
