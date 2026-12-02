/* head.js — synchronous, render-blocking, tiny (premium 09 §5/§7). First-visit home with motion
   allowed only: flips html.no-js -> "html.motion booting" before first paint so #boot covers the
   hero (no flash). Reads sessionStorage only; never sets motion-ready (3.2s failsafe stays armed).
   "home" = dark color-scheme meta, no robots. Else no-op; wrapped vs throws. */
(function () {
  try {
    var r = document.documentElement;
    if (!r || !/\bno-js\b/.test(r.className)) return;
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var cs = document.querySelector('meta[name="color-scheme"]');
    if (!cs || cs.getAttribute('content') !== 'dark') return;
    if (document.querySelector('meta[name="robots"]')) return;
    var done = null;
    try { done = sessionStorage.getItem('v2-boot-done'); } catch (e) {}
    if (done === '1') return;
    r.className = r.className.replace(/\bno-js\b/, 'motion') + ' booting';
  } catch (e) {}
})();
