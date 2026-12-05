/* Google Analytics 4, loaded only after the visitor opts in.
 * Included by tools/build.mjs only when analytics.ga4MeasurementId is set in site.config.json.
 * Nothing is requested from Google until "Allow" is chosen; the choice is kept in localStorage
 * and can be changed from the "Cookie settings" link in the footer. */
(function () {
  'use strict';

  var cfg = (window.SITE_CONFIG && window.SITE_CONFIG.analytics) || {};
  var id = cfg.ga4MeasurementId;
  if (!id || !/^G-[A-Z0-9]+$/.test(id)) return;

  var KEY = 'analyticsConsent';
  var banner = document.getElementById('consent');
  var get = function () { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
  var set = function (v) { try { localStorage.setItem(KEY, v); } catch (e) { /* ask again next visit */ } };
  var loaded = false;

  function load() {
    if (loaded) return;
    loaded = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', id, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false
    });
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id);
    document.head.appendChild(s);
  }

  function clearCookies() {
    document.cookie.split(';').forEach(function (c) {
      var name = c.split('=')[0].trim();
      if (/^_ga/.test(name)) {
        var host = location.hostname.replace(/^www\./, '');
        ['', '.' + host, host].forEach(function (d) {
          document.cookie = name + '=; Max-Age=0; path=/' + (d ? '; domain=' + d : '');
        });
      }
    });
  }

  function show() {
    if (!banner) return;
    banner.hidden = false;
    requestAnimationFrame(function () { banner.classList.add('is-visible'); });
  }
  function hide() {
    if (!banner) return;
    banner.classList.remove('is-visible');
    setTimeout(function () { banner.hidden = true; }, 350);
  }

  if (banner) {
    banner.querySelector('[data-consent-allow]').addEventListener('click', function () { set('granted'); hide(); load(); });
    banner.querySelector('[data-consent-deny]').addEventListener('click', function () {
      var wasLoaded = loaded;
      set('denied'); hide(); clearCookies();
      if (wasLoaded) location.reload();
    });
  }
  document.querySelectorAll('[data-consent-open]').forEach(function (a) {
    a.hidden = false;
    a.addEventListener('click', function (e) { e.preventDefault(); show(); });
  });

  var choice = get();
  if (choice === 'granted') { load(); return; }
  if (choice === 'denied') return;

  // Ask only after the Bar Council disclaimer has been accepted, so the two never overlap.
  var bciAccepted = function () { try { return sessionStorage.getItem('bciDisclaimerAccepted') === '1'; } catch (e) { return true; } };
  if (bciAccepted() || !document.getElementById('bci-disclaimer')) setTimeout(show, 900);
  else document.addEventListener('bci:accepted', function () { setTimeout(show, 600); }, { once: true });
})();
