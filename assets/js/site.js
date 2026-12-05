/* Shared runtime for every page: theme, smooth scroll, navigation, page
   curtain, reveals, parallax, counters, 3D tilt, magnetic buttons, copy
   buttons, the BCI Rule 36 disclaimer dialog and the click-to-load map.
   GSAP, ScrollTrigger and Lenis are self-hosted (assets/vendor). */
(function () {
  'use strict';

  var root = document.documentElement;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  var hasGsap = !!(window.gsap && window.ScrollTrigger);
  var lenis = null;

  if (hasGsap) gsap.registerPlugin(ScrollTrigger);

  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function store(key, value) {
    try {
      if (value === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, value);
    } catch (e) { return null; }
  }

  /* ---------- Theme ---------- */
  function currentTheme() {
    return root.dataset.theme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  }
  function initTheme() {
    $$('[data-theme-toggle]').forEach(function (btn) {
      var sync = function () {
        btn.setAttribute('aria-label', currentTheme() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
      };
      sync();
      btn.addEventListener('click', function () {
        var next = currentTheme() === 'dark' ? 'light' : 'dark';
        root.dataset.theme = next;
        store('theme', next);
        sync();
        window.dispatchEvent(new CustomEvent('themechange', { detail: next }));
      });
    });
  }

  /* ---------- Smooth scroll (Lenis) ---------- */
  function initSmoothScroll() {
    if (reduce || !window.Lenis) return;
    lenis = new Lenis({ lerp: 0.085, smoothWheel: true, wheelMultiplier: 1 });
    if (hasGsap) {
      lenis.on('scroll', ScrollTrigger.update);
      gsap.ticker.add(function (t) { lenis.raf(t * 1000); });
      gsap.ticker.lagSmoothing(0);
    } else {
      var raf = function (t) { lenis.raf(t); requestAnimationFrame(raf); };
      requestAnimationFrame(raf);
    }
  }
  function scrollToTarget(target) {
    var offset = -(parseInt(getComputedStyle(root).getPropertyValue('--nav-h'), 10) || 72) - 16;
    if (lenis) lenis.scrollTo(target, { offset: offset, duration: 1.4 });
    else {
      var y = target.getBoundingClientRect().top + window.scrollY + offset;
      window.scrollTo({ top: y, behavior: reduce ? 'auto' : 'smooth' });
    }
  }
  function initAnchors() {
    document.addEventListener('click', function (e) {
      var a = e.target.closest('a[href^="#"]');
      if (!a || e.defaultPrevented) return;
      var id = a.getAttribute('href');
      if (id.length < 2) return;
      var target = document.getElementById(id.slice(1));
      if (!target) return;
      e.preventDefault();
      scrollToTarget(target);
      history.replaceState(null, '', id);
      if (target.hasAttribute('tabindex')) target.focus({ preventScroll: true });
    });
    if (location.hash) {
      var t = document.getElementById(location.hash.slice(1));
      if (t) setTimeout(function () { scrollToTarget(t); }, 700);
    }
  }

  /* ---------- Navigation ---------- */
  function initNav() {
    var nav = $('.nav');
    if (!nav) return;
    var sentinel = document.createElement('div');
    sentinel.className = 'nav-sentinel';
    sentinel.setAttribute('aria-hidden', 'true');
    document.body.prepend(sentinel);
    new IntersectionObserver(function (entries) {
      nav.classList.toggle('is-scrolled', !entries[0].isIntersecting);
    }).observe(sentinel);

    if (lenis) {
      var lastY = 0;
      lenis.on('scroll', function (l) {
        var y = l.scroll;
        if (Math.abs(y - lastY) < 6) return;
        nav.classList.toggle('is-hidden', y > lastY && y > 420 && !document.body.classList.contains('menu-open'));
        lastY = y;
      });
    }
  }

  function initMobileMenu() {
    var menu = $('.mmenu');
    var openBtn = $('.nav__burger');
    if (!menu || !openBtn) return;
    var closeBtn = $('.mmenu__close', menu);
    var setOpen = function (open) {
      menu.classList.toggle('is-open', open);
      menu.setAttribute('aria-hidden', String(!open));
      menu.inert = !open;
      openBtn.setAttribute('aria-expanded', String(open));
      document.body.classList.toggle('menu-open', open);
      if (lenis) { if (open) lenis.stop(); else lenis.start(); }
      if (open) setTimeout(function () { closeBtn.focus(); }, 300);
      else openBtn.focus({ preventScroll: true });
    };
    openBtn.addEventListener('click', function () { setOpen(true); });
    closeBtn.addEventListener('click', function () { setOpen(false); });
    menu.addEventListener('click', function (e) { if (e.target.closest('a')) setOpen(false); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && menu.classList.contains('is-open')) setOpen(false);
    });
  }

  /* ---------- Curtain + page transitions ---------- */
  function initCurtain() {
    if (!root.classList.contains('motion')) return;
    var lift = function () { requestAnimationFrame(function () { root.classList.add('is-loaded'); }); };
    if (document.fonts && document.fonts.ready) {
      Promise.race([document.fonts.ready, new Promise(function (r) { setTimeout(r, 900); })]).then(function () { setTimeout(lift, 250); });
    } else setTimeout(lift, 400);

    window.addEventListener('pageshow', function (e) { if (e.persisted) root.classList.remove('is-leaving'); });

    document.addEventListener('click', function (e) {
      var a = e.target.closest('a[href]');
      if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      if (a.target === '_blank' || a.hasAttribute('download')) return;
      var url = new URL(a.href, location.href);
      if (url.origin !== location.origin || !/\.html$|\/$/.test(url.pathname)) return;
      if (url.pathname === location.pathname && url.hash) return;
      e.preventDefault();
      root.classList.add('is-leaving');
      setTimeout(function () { location.href = url.href; }, 520);
    });
  }

  /* ---------- Word splitting ---------- */
  function splitWords(el) {
    var walk = function (node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (child) {
        if (child.nodeType === 3) {
          var frag = document.createDocumentFragment();
          child.textContent.split(/(\s+)/).forEach(function (part) {
            if (!part) return;
            if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(' ')); return; }
            var outer = document.createElement('span');
            outer.className = 'w';
            var inner = document.createElement('span');
            inner.className = 'w__i';
            inner.textContent = part;
            outer.appendChild(inner);
            frag.appendChild(outer);
          });
          child.replaceWith(frag);
        } else if (child.nodeType === 1 && child.tagName !== 'BR' && !child.classList.contains('placeholder')) walk(child);
      });
    };
    walk(el);
    return $$('.w__i', el);
  }

  /* ---------- Reveals ---------- */
  function initReveals() {
    if (!hasGsap || !root.classList.contains('motion')) {
      root.classList.add('motion-ready');
      return;
    }
    var introDelay = 0.75; // matches the curtain lift

    $$('[data-split]').forEach(function (el) {
      var words = splitWords(el);
      gsap.set(el, { visibility: 'visible' });
      gsap.set(words, { yPercent: 115 });
      var inHero = !!el.closest('.hero, .page-hero');
      gsap.to(words, {
        yPercent: 0, duration: 1.2, ease: 'expo.out', stagger: 0.055,
        delay: inHero ? introDelay : 0,
        scrollTrigger: inHero ? null : { trigger: el, start: 'top 88%', once: true }
      });
    });

    $$('[data-reveal]').forEach(function (el) {
      var inHero = !!el.closest('.hero, .page-hero');
      var delay = parseFloat(el.dataset.delay || 0) + (inHero ? introDelay + 0.35 : 0);
      if (el.dataset.reveal === 'image') {
        var img = $('img', el);
        gsap.set(el, { opacity: 1, clipPath: 'inset(100% 0% 0% 0% round 28px)' });
        var tl = gsap.timeline({ delay: delay, scrollTrigger: inHero ? null : { trigger: el, start: 'top 85%', once: true } });
        tl.to(el, { clipPath: 'inset(0% 0% 0% 0% round 28px)', duration: 1.4, ease: 'expo.inOut' });
        if (img) tl.from(img, { scale: 1.25, duration: 1.8, ease: 'expo.out' }, 0.15);
        tl.add(function () { el.style.clipPath = ''; });
        return;
      }
      gsap.fromTo(el, { autoAlpha: 0, y: 40 }, {
        autoAlpha: 1, y: 0, duration: 1.2, ease: 'expo.out', delay: delay, clearProps: 'transform',
        scrollTrigger: inHero ? null : { trigger: el, start: 'top 90%', once: true }
      });
    });

    $$('[data-reveal-group]').forEach(function (group) {
      var inHero = !!group.closest('.hero, .page-hero');
      gsap.fromTo(group.children, { autoAlpha: 0, y: 48 }, {
        autoAlpha: 1, y: 0, duration: 1.2, ease: 'expo.out', stagger: 0.09, clearProps: 'transform',
        delay: inHero ? introDelay + 0.45 : 0,
        scrollTrigger: inHero ? null : { trigger: group, start: 'top 85%', once: true }
      });
    });

    root.classList.add('motion-ready');
  }

  /* ---------- Scroll-linked depth ---------- */
  function initParallax() {
    if (!hasGsap || reduce) return;
    $$('[data-parallax]').forEach(function (el) {
      var amount = parseFloat(el.dataset.parallax) || 8;
      gsap.fromTo(el, { yPercent: -amount }, {
        yPercent: amount, ease: 'none',
        scrollTrigger: { trigger: el.parentElement, start: 'top bottom', end: 'bottom top', scrub: true }
      });
    });
    $$('[data-drift]').forEach(function (el) {
      var amount = parseFloat(el.dataset.drift) || 10;
      gsap.to(el, {
        xPercent: amount, ease: 'none',
        scrollTrigger: { trigger: el.closest('section') || el, start: 'top top', end: 'bottom top', scrub: true }
      });
    });
    var hero = $('.hero');
    if (hero) {
      window.__heroProgress = 0;
      ScrollTrigger.create({
        trigger: hero, start: 'top top', end: 'bottom top',
        onUpdate: function (s) { window.__heroProgress = s.progress; }
      });
    }
  }

  /* ---------- Counters ---------- */
  function initCounters() {
    $$('[data-count]').forEach(function (el) {
      var target = parseFloat(el.dataset.count);
      var suffix = el.dataset.suffix || '';
      var fmt = function (v) { return Math.round(v).toLocaleString('en-IN') + suffix; };
      if (!hasGsap || reduce) { el.textContent = fmt(target); return; }
      var obj = { v: 0 };
      el.textContent = fmt(0);
      gsap.to(obj, {
        v: target, duration: 2.2, ease: 'power3.out',
        delay: el.closest('.hero, .page-hero') ? 1.2 : 0,
        onUpdate: function () { el.textContent = fmt(obj.v); },
        scrollTrigger: { trigger: el, start: 'top 92%', once: true }
      });
    });
  }

  /* ---------- 3D tilt + magnetic ---------- */
  function initTilt() {
    if (!finePointer || reduce) return;
    $$('[data-tilt]').forEach(function (el) {
      var max = parseFloat(el.dataset.tilt) || 8;
      var frame = 0;
      el.classList.add('tilt');
      el.addEventListener('pointermove', function (e) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(function () {
          var r = el.getBoundingClientRect();
          var px = (e.clientX - r.left) / r.width;
          var py = (e.clientY - r.top) / r.height;
          el.style.setProperty('--ry', ((px - 0.5) * max * 2).toFixed(2) + 'deg');
          el.style.setProperty('--rx', ((0.5 - py) * max * 2).toFixed(2) + 'deg');
          el.style.setProperty('--gx', (px * 100).toFixed(1) + '%');
          el.style.setProperty('--gy', (py * 100).toFixed(1) + '%');
          el.classList.add('is-tilting');
        });
      });
      el.addEventListener('pointerleave', function () {
        cancelAnimationFrame(frame);
        el.classList.remove('is-tilting');
        el.style.setProperty('--rx', '0deg');
        el.style.setProperty('--ry', '0deg');
      });
    });
  }
  function initMagnetic() {
    if (!finePointer || reduce || !hasGsap) return;
    $$('[data-magnetic]').forEach(function (el) {
      var xTo = gsap.quickTo(el, 'x', { duration: 0.6, ease: 'power3.out' });
      var yTo = gsap.quickTo(el, 'y', { duration: 0.6, ease: 'power3.out' });
      el.addEventListener('pointermove', function (e) {
        var r = el.getBoundingClientRect();
        xTo((e.clientX - r.left - r.width / 2) * 0.22);
        yTo((e.clientY - r.top - r.height / 2) * 0.32);
      });
      el.addEventListener('pointerleave', function () { xTo(0); yTo(0); });
    });
  }

  /* ---------- Copy to clipboard ---------- */
  function initCopy() {
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-copy]');
      if (!btn) return;
      var value = btn.getAttribute('data-copy');
      var label = btn.querySelector('span');
      var original = label ? label.textContent : '';
      var card = btn.closest('.qr-card');
      var status = card && card.querySelector('.qr-card__status');
      var done = function (ok) {
        if (status) status.textContent = ok ? 'Link copied to the clipboard.' : 'Copy failed. Please copy the link manually.';
        btn.classList.add('is-done');
        if (label) label.textContent = ok ? 'Copied' : 'Select it';
        setTimeout(function () { btn.classList.remove('is-done'); if (label) label.textContent = original; }, 1600);
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(value).then(function () { done(true); }, function () { done(false); });
      } else {
        var ta = document.createElement('textarea');
        ta.value = value; ta.setAttribute('readonly', ''); ta.className = 'copy-buffer';
        document.body.appendChild(ta); ta.select();
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
        document.body.removeChild(ta);
        done(ok);
      }
    });
  }

  /* ---------- BCI Rule 36 disclaimer ---------- */
  // The page content stays in the DOM (and indexable); the dialog only overlays it.
  function initDisclaimer() {
    var KEY = 'bciDisclaimerAccepted';
    var dialog = document.getElementById('bci-disclaimer');
    var accepted = function () { try { return sessionStorage.getItem(KEY) === '1'; } catch (e) { return false; } };
    var remember = function () { try { sessionStorage.setItem(KEY, '1'); } catch (e) { /* ask again next page */ } };
    if (!dialog || accepted()) return;

    var acceptBtn = dialog.querySelector('[data-bci-accept]');
    var exitBtn = dialog.querySelector('[data-bci-exit]');
    var native = typeof dialog.showModal === 'function';
    var agreed = false;

    var close = function () {
      if (native) dialog.close();
      else { dialog.removeAttribute('open'); dialog.classList.remove('is-fallback'); document.body.classList.remove('has-modal-fallback'); }
      document.body.classList.remove('modal-open');
      if (lenis) lenis.start();
      var main = document.getElementById('main');
      if (main) main.focus({ preventScroll: true });
    };

    // A choice is required: Escape does not dismiss the dialog. Browsers may
    // ignore preventDefault() on "cancel" before any user gesture, so if the
    // dialog closes without agreement it is opened again.
    dialog.addEventListener('cancel', function (e) { e.preventDefault(); });
    dialog.addEventListener('keydown', function (e) { if (e.key === 'Escape') e.preventDefault(); });
    dialog.addEventListener('close', function () {
      if (!agreed && native) { dialog.showModal(); acceptBtn.focus(); }
    });
    acceptBtn.addEventListener('click', function () {
      agreed = true; remember(); close();
      document.dispatchEvent(new CustomEvent('bci:accepted'));
    });
    exitBtn.addEventListener('click', function () {
      if (document.referrer && window.history.length > 1) window.history.back();
      else window.location.href = 'https://www.google.com/';
    });

    document.body.classList.add('modal-open');
    if (lenis) lenis.stop();
    if (native) dialog.showModal();
    else {
      dialog.setAttribute('open', '');
      dialog.classList.add('is-fallback');
      document.body.classList.add('has-modal-fallback');
      dialog.addEventListener('keydown', function (e) {
        if (e.key !== 'Tab') return;
        var f = dialog.querySelectorAll('a[href], button:not([disabled])');
        var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      });
    }
    acceptBtn.focus();
  }

  /* ---------- Click-to-load map ---------- */
  function initMap() {
    var map = $('[data-map]');
    if (!map) return;
    var loadBtn = map.querySelector('[data-map-load]');
    if (!loadBtn) return;
    loadBtn.addEventListener('click', function () {
      var iframe = document.createElement('iframe');
      iframe.src = 'https://maps.google.com/maps?q=' + map.getAttribute('data-query') + '&z=15&output=embed';
      iframe.title = 'Map showing the chamber location';
      iframe.loading = 'lazy';
      iframe.referrerPolicy = 'no-referrer-when-downgrade';
      iframe.setAttribute('allowfullscreen', '');
      map.querySelector('.map__placeholder').remove();
      map.appendChild(iframe);
      iframe.focus();
    });
  }

  /* ---------- Boot ---------- */
  initTheme();
  initSmoothScroll();
  initAnchors();
  initNav();
  initMobileMenu();
  initCurtain();
  initReveals();
  initParallax();
  initCounters();
  initTilt();
  initMagnetic();
  initCopy();
  initDisclaimer();
  initMap();

  window.Site = { lenis: lenis, reduce: reduce, hasGsap: hasGsap, currentTheme: currentTheme };
})();
