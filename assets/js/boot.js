/* Runs in <head> before first paint: applies the saved theme and flags JS /
   motion support so the curtain and reveal states never flash. */
(function () {
  var d = document.documentElement;
  try { var t = localStorage.getItem('theme'); if (t === 'dark' || t === 'light') d.dataset.theme = t; } catch (e) {}
  d.classList.add('js');
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) d.classList.add('motion');
})();
