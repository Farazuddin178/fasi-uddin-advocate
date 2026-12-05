/* Awards page: renders a QR code for the nomination / registration URL with
   qrcodejs (loaded from cdnjs with SRI) and offers it as a PNG download with
   a proper quiet zone. */
(function () {
  'use strict';

  /* After the last date, replace the nominate buttons with a closed notice. */
  var deadline = window.SITE_CONFIG && window.SITE_CONFIG.awards && window.SITE_CONFIG.awards.nominationDeadline;
  if (deadline && Date.now() > Date.parse(deadline)) {
    document.querySelectorAll('[data-nominate]').forEach(function (a) {
      var note = document.createElement('span');
      note.className = 'btn btn--closed';
      note.setAttribute('aria-disabled', 'true');
      note.textContent = 'Nominations closed';
      a.replaceWith(note);
    });
    var box = document.querySelector('[data-deadline]');
    if (box) box.classList.add('is-closed');
    var card = document.querySelector('.qr-card');
    if (card) card.hidden = true;
  }

  var holder = document.getElementById('award-qr');
  if (!holder || holder.closest('[hidden]')) return;
  var url = holder.getAttribute('data-url') || (window.SITE_CONFIG && window.SITE_CONFIG.registrationUrl) || window.location.href.split('#')[0] + '#register';
  var downloadBtn = document.querySelector('[data-qr-download]');
  var status = document.querySelector('.qr-card__status');

  var SIZE = 1024;      // render resolution; CSS scales it down, so it stays sharp on any screen
  var QUIET = 4;        // quiet-zone width in modules, as recommended for reliable scanning

  function fallback() {
    holder.innerHTML = '<p class="qr-fallback">The QR code could not be generated. Please use the link below.</p>';
    if (downloadBtn) downloadBtn.hidden = true;
  }

  if (typeof window.QRCode !== 'function') { fallback(); return; }

  var qr;
  try {
    qr = new window.QRCode(holder, {
      text: url,
      width: SIZE,
      height: SIZE,
      colorDark: '#0F1E36',
      colorLight: '#FFFFFF',
      correctLevel: window.QRCode.CorrectLevel.M, // M keeps a long URL (~120 chars) at a scannable module size
    });
  } catch (e) {
    fallback();
    return;
  }

  // qrcodejs sets a title attribute containing the URL; the holder already has an accessible label.
  holder.removeAttribute('title');
  var canvas = holder.querySelector('canvas');
  var img = holder.querySelector('img');
  if (img) img.alt = '';

  if (!canvas || !downloadBtn) { if (downloadBtn) downloadBtn.hidden = true; return; }
  downloadBtn.disabled = false;

  downloadBtn.addEventListener('click', function () {
    var count = qr._oQRCode ? qr._oQRCode.getModuleCount() : 33;
    var module = SIZE / count;
    var margin = Math.round(module * QUIET);
    var out = document.createElement('canvas');
    out.width = SIZE + margin * 2;
    out.height = SIZE + margin * 2;
    var ctx = out.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(canvas, margin, margin, SIZE, SIZE);

    var a = document.createElement('a');
    a.download = 'advocate-excellence-awards-qr.png';
    a.href = out.toDataURL('image/png');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    if (status) status.textContent = 'QR code downloaded.';
  });
})();
