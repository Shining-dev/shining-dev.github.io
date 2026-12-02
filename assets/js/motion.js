/* motion.js — "sibal-grade" motion engine (motion spec 08; kit review 02b). Enhancement only, defer.
   Dependency-free and CSP-safe: every change is a class toggle, a style.setProperty (CSSOM) or a
   WAAPI .animate() — never innerHTML, never a style="" string. Guardrails: reduced motion -> html
   stays "no-js", nothing runs, all final (a live switch to reduce tears motion down); no JS -> all
   hiding CSS is scoped under html.motion so content stays visible; WCAG 2.2.2 -> comets + clock stop
   at the .comet-toggle, nothing flashes >3x/s.

   v3 (premium spec 09 §5): the 3.2s m-reveal failsafe is split off the hiding rules onto
   html.motion:not(.motion-ready); this engine adds .motion-ready on the FIRST IntersectionObserver
   callback (proof IO is live), so the below-fold cascade waits for real arrival instead of
   pre-revealing at 3.2s (defect a). If IO never fires (dead/stubbed), .motion-ready is never added and
   the net (armed from first paint) still reveals every below-fold hook at 3.2s, so nothing stays
   invisible (motion_check gate 6). The hero flash (defect b) is prevented by the separate synchronous head.js, which sets
   html.motion.booting before first paint on a first-visit home; this file still owns writing the
   v2-boot-done key and clearing the overlay. The dead JS wall-scan span is gone (defect c). New
   engine-fed hooks: a travelling .gate-pulse on the AI gate figure, and --mx/--my (+ --spot) for the
   cursor spotlight and magnetic actions. The full class/attr/var contract is in premium spec 09 §6. */
(function () {
  'use strict';
  if (window.__v2Motion) return;
  window.__v2Motion = true;
  var root = document.documentElement;
  var body = document.body;
  var isRead = body.classList.contains('page-read');
  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var se = document.scrollingElement || root;
  var HOOKS = '[data-wipe], [data-scan], [data-card], [data-wall], [data-reveal]';
  var SCAN_PAD = 60, BAR_MAX = 560, BAR_MIN = 240, LINE_STAGGER = 70;
  var SCAN_MAX_LINES = 6, HERO_MAX_LINES = 8, HERO_SCAN = 480, SCAN_CHAIN = 120;
  var WALL_TILE = 320, COMET_MIN = 768, PARALLAX_MAX = 24;
  var BOOT_MS = 520, BOOT_WIPE = 240;   // non-blocking flourish: whole intro clears <=0.8s (HR area 5)
  var KEY_BOOT = 'v2-boot-done', KEY_COMET = 'v2-comet-paused';
  function reduced() { return !!(mq && mq.matches); }
  function now() { return window.performance && performance.now ? performance.now() : Date.now(); }
  function q(sel, ctx) { return (ctx || document).querySelector(sel); }
  function qa(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function px(n) { return n.toFixed(2) + 'px'; }
  function clamp(n, lo, hi) { return n < lo ? lo : (n > hi ? hi : n); }
  function setStyle(el, p, v) { el.style.setProperty(p, v); }
  function clearStyle(el, p) { el.style.removeProperty(p); if (!el.style.length) el.removeAttribute('style'); }
  function removeFrom(list, item) { var i = list.indexOf(item); if (i > -1) list.splice(i, 1); }
  function stored(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function store(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }
  // The non-critical stylesheet ships as rel="preload" as="style", so the browser builds no CSSOM for
  // it and this deferred script is never gated on it. Flip rel to "stylesheet" now to apply it (a DOM
  // property change, CSP-safe). Runs on every path incl. reduced motion / failsafe; no-JS uses the
  // shell's <noscript> copy. Guarded so a missing link or a stray throw never stalls startup.
  function applyDeferredCss() {
    try {
      var links = document.querySelectorAll('link[data-deferred-css]');
      for (var i = 0; i < links.length; i++) { if (links[i].rel !== 'stylesheet') links[i].rel = 'stylesheet'; }
    } catch (e) {}
  }
  function pageY() { return window.pageYOffset || se.scrollTop || 0; }
  function childByClass(el, name) {
    for (var c = el.firstElementChild; c; c = c.nextElementSibling) if (c.classList.contains(name)) return c;
    return null;
  }
  function tokenMs(name, fallback) {
    var v = parseFloat(getComputedStyle(root).getPropertyValue(name));
    return v > 0 ? v : fallback;
  }
  function kindOf(el) {
    return el.hasAttribute('data-wall') ? 'wall' : el.hasAttribute('data-wipe') ? 'wipe'
      : (el.hasAttribute('data-card') || el.hasAttribute('data-reveal')) ? 'card' : 'scan';
  }
  function targetFor(hash) {
    var id = (hash || '').replace(/^#/, ''); if (!id) return null;
    try { id = decodeURIComponent(id); } catch (e) {}
    return document.getElementById(id);
  }
  function pageTarget(a) {
    if (!a.hash || a.origin !== location.origin) return null;
    var here = location.pathname.replace(/index\.html$/, '');
    return a.pathname.replace(/index\.html$/, '') === here ? targetFor(a.hash) : null;
  }
  var active = false, everStarted = false, wired = false;
  var pending = [], playing = [], scanning = [], scanQ = [];
  var timers = new WeakMap();
  var io = null, ioFired = false, scanTimer = 0, scanNextAt = 0;
  var jumpUntil = 0;
  var hero = null, heroHooks = [], willBoot = false;
  var gateFig = null, gatePulseAt = 0;                 // the AI human-gate figure + replay debounce
  var heroPipeEl = null, heroPipeAnim = null, heroPipeIo = null, pipeVisible = false, PIPE_MIN = 1200;
  var magnets = [], spotEl = null, lastPt = null, pointerDirty = false, hoverFine = false;
  function jumping() { return now() < jumpUntil; }
  function markJump() { jumpUntil = now() + 1200; }
  function take(el) {
    var i = pending.indexOf(el);
    if (i < 0) return false;
    pending.splice(i, 1);
    if (io) { io.unobserve(el); if (!pending.length) { io.disconnect(); io = null; } }
    return true;
  }
  function ruleFor(el) {
    var head = el.closest ? el.closest('.section__head') : null;
    var sib = head ? head.nextElementSibling : el.nextElementSibling;
    return sib && sib.classList && sib.classList.contains('section__rule') ? sib : null;
  }
  function finalize(el) {
    el.classList.add('is-in');
    if (el.hasAttribute('data-scan')) el.classList.add('is-done');
    // On the instant/jump path, tag the wipe (and its rule) .is-done too so CSS can skip the 600ms
    // m-wipe keyframe and show the final state at once (MUST-3 instant reveal on jumps). The animated
    // path uses playDraw(), which never calls finalize(), so it never gets .is-done.
    if (el.hasAttribute('data-wipe')) { el.classList.add('is-done'); var r = ruleFor(el); if (r) r.classList.add('is-in', 'is-done'); }
  }
  // Instant, final, no transition. Also ends anything in flight on this element.
  function instant(el) {
    clearTimeout(timers.get(el)); if (timers['delete']) timers['delete'](el);
    removeFrom(playing, el); removeFrom(scanning, el); removeFrom(scanQ, el);
    var vis = childByClass(el, 'scan-vis'); if (vis) el.removeChild(vis);
    el.classList.remove('is-run', 'is-scanning', 'is-lit');
    if (el.hasAttribute('data-wall')) qa('.wall__tile', el).forEach(function (t) { clearStyle(t, '--tile-delay'); });
    if (el === gateFig) removeGatePulses(el);   // end any travelling pulse, land on the static state
    finalize(el);  // add .is-in (+ .is-done / .section__rule.is-in); no transition => instant
  }
  function reveal(el, animate) {
    if (!take(el)) return;
    if (!animate || reduced() || jumping()) { instant(el); return; }
    var k = kindOf(el);
    if (k === 'scan') enqueueScan(el);
    else if (k === 'wall') playWall(el);
    else if (el === gateFig) playGatePulse(el);   // AI human-gate figure: a travelling node pulse
    else playDraw(el);                            // wipe + card: a one-shot CSS transition
  }
  function revealAllNow() {
    playing.slice().forEach(instant);
    pending.slice().forEach(function (el) { reveal(el, false); });
    heroHooks.slice().forEach(instant); heroHooks = [];
    if (hero) hero.classList.add('is-in');
    // Print: freeze the looping hero pulse on the approval dwell so the printed frame shows the final
    // state (pulse resting on the approval node), matching the no-JS static SVG. Resumes on next sync.
    if (heroPipeAnim) { try { heroPipeAnim.pause(); heroPipeAnim.currentTime = 3900; } catch (e) {} }
  }
  function revealWithin(node) {
    if (!node || node.nodeType !== 1) return;
    var around = node.closest(HOOKS);
    var top = node.getBoundingClientRect().top, vh = window.innerHeight;
    var list = (around ? [around] : []).concat(qa(HOOKS, node).filter(function (el) {
      return el.getBoundingClientRect().top - top < vh;
    }));
    list.forEach(function (el) {
      if (pending.indexOf(el) > -1) reveal(el, false);
      else if (playing.indexOf(el) > -1) instant(el);
    });
  }
  // One-shot CSS transition. [data-wipe] clips its title + draws .section__rule; [data-card] draws
  // its border + underline. .is-run adds the transition; .is-in is the final state.
  function playDraw(el) {
    el.classList.add('is-run', 'is-in');
    if (el.hasAttribute('data-wipe')) { var r = ruleFor(el); if (r) r.classList.add('is-run', 'is-in'); }
  }
  function playWall(el) {
    var tiles = qa('.wall__tile', el); if (!tiles.length) tiles = qa('li', el);
    var cols = [];
    tiles.forEach(function (t) { var c = t.closest('.wall__col') || t.parentElement; if (cols.indexOf(c) < 0) cols.push(c); });
    var total = tokenMs('--dur-wall', 900), n = cols.length;
    var stag = n > 1 ? Math.max(0, Math.min(tokenMs('--stagger-wall', 40), (total - WALL_TILE) / (n - 1))) : 0;
    tiles.forEach(function (t) { setStyle(t, '--tile-delay', Math.round(cols.indexOf(t.closest('.wall__col') || t.parentElement) * stag) + 'ms'); });
    el.classList.add('is-run', 'is-in');
    // The visible radar sweep is the CSS [data-wall].is-in::before (compositor-only translateX now).
    // The old JS-made .wall__scan span had no CSS box (0px tall) and is deleted (premium 09 §5c).
  }
  // Scan-in (spec 2 hero H1 + spec 3 text): the real text waits in .scan-src (never moved, so focus,
  // selection, find and translation keep working); an aria-hidden copy (.scan-vis) is split into words
  // and laid over it, one bar per line sweeps, words turn on as their line is covered, then the copy is
  // deleted. Over-budget blocks (or any block while fonts load) fade up instead (kit review 2,5,6,7).
  var WORD_PIECES = /[^\-‐–—\/]*[\-‐–—\/]+|[^\-‐–—\/]+/g;
  function wrapScanSrc(el) {   // move the real text into .scan-src once; it is never moved again
    if (childByClass(el, 'scan-src')) return;
    var src = document.createElement('span'); src.className = 'scan-src';
    while (el.firstChild) src.appendChild(el.firstChild);
    el.appendChild(src);
  }
  function splitWords(node, words) {
    Array.prototype.slice.call(node.childNodes).forEach(function (child) {
      if (child.nodeType === 3) {
        var frag = document.createDocumentFragment();
        child.nodeValue.split(/(\s+)/).forEach(function (part) {
          if (!part) return;
          if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
          (part.match(WORD_PIECES) || [part]).forEach(function (piece) {
            var w = document.createElement('span'); w.className = 'scan-w'; w.textContent = piece;
            frag.appendChild(w); words.push(w);
          });
        });
        node.replaceChild(frag, child);
      } else if (child.nodeType === 1) {
        if (child.namespaceURI && child.namespaceURI.indexOf('svg') > -1) return;
        ['id', 'name', 'for', 'data-scan', 'data-wipe', 'data-card', 'data-wall'].forEach(function (a) { child.removeAttribute(a); });
        if (child.matches('a[href], button, input, select, textarea, [tabindex]')) child.setAttribute('tabindex', '-1');
        splitWords(child, words);
      }
    });
    return words;
  }
  function measureLines(container, words) {
    var box = container.getBoundingClientRect();
    var ox = box.left + container.clientLeft, oy = box.top + container.clientTop, lines = [];
    words.forEach(function (w) {
      var rects = w.getClientRects();
      for (var k = 0; k < rects.length; k++) {
        var r = rects[k]; if (!r.width && !r.height) continue;
        var top = r.top - oy, left = r.left - ox, cur = lines[lines.length - 1];
        if (!cur || top > cur.top + cur.height * 0.5) {
          cur = { top: top, left: left, right: left + r.width, bottom: top + r.height, height: r.height, words: [] };
          lines.push(cur);
        } else {
          cur.left = Math.min(cur.left, left); cur.right = Math.max(cur.right, left + r.width);
          cur.top = Math.min(cur.top, top); cur.bottom = Math.max(cur.bottom, top + r.height);
        }
        if (k === 0) cur.words.push(w);
      }
    });
    return lines;
  }
  function enqueueScan(el) { playing.push(el); scanQ.push(el); pumpScan(); }
  function pumpScan() {                         // blocks arriving together chain ~120ms apart (spec 3)
    if (scanTimer || !scanQ.length) return;
    scanTimer = setTimeout(function () {
      scanTimer = 0;
      var el = scanQ.shift();
      if (el && playing.indexOf(el) > -1) { scanNextAt = now() + SCAN_CHAIN; startScan(el, false); }
      pumpScan();
    }, Math.max(0, scanNextAt - now()));
  }
  function fadeScan(el) {                      // long block / fonts busy: a plain fade-up
    removeFrom(scanning, el);
    el.classList.add('is-run', 'is-in');
    timers.set(el, setTimeout(function () { removeFrom(playing, el); el.classList.remove('is-run'); el.classList.add('is-done'); }, tokenMs('--dur-ui', 200) + 160));
  }
  function startScan(el, heroMode) {
    var src = childByClass(el, 'scan-src');
    var fontsBusy = !!(document.fonts && document.fonts.status === 'loading');
    if (!src) { instant(el); return; }
    if (!heroMode && fontsBusy) { fadeScan(el); return; }
    try {
      var vis = document.createElement('span'); vis.className = 'scan-vis'; vis.setAttribute('aria-hidden', 'true');
      var copy = src.cloneNode(true); while (copy.firstChild) vis.appendChild(copy.firstChild);
      var words = splitWords(vis, []);
      el.appendChild(vis);
      el.classList.add('is-scanning'); if (scanning.indexOf(el) < 0) scanning.push(el);
      var lines = measureLines(vis, words), n = lines.length;      // the single forced layout read
      if (!n || n > (heroMode ? HERO_MAX_LINES : SCAN_MAX_LINES)) {
        el.removeChild(vis); el.classList.remove('is-scanning'); fadeScan(el); return;
      }
      var budget = (heroMode ? HERO_SCAN : tokenMs('--dur-scan', 900)) - SCAN_PAD, stagger = LINE_STAGGER;
      var dur = Math.max(BAR_MIN, Math.min(BAR_MAX, budget - (n - 1) * stagger));
      if (n > 1 && (n - 1) * stagger + dur > budget) stagger = Math.max(0, (budget - dur) / (n - 1));
      lines.forEach(function (line, i) {
        var delay = i * stagger, bar = document.createElement('span'); bar.className = 'scan-bar';
        setStyle(bar, 'left', px(line.left)); setStyle(bar, 'top', px(line.top));
        setStyle(bar, 'width', px(line.right - line.left)); setStyle(bar, 'height', px(line.bottom - line.top));
        setStyle(bar, '--scan-bar-delay', delay.toFixed(0) + 'ms'); setStyle(bar, '--scan-bar-dur', dur.toFixed(0) + 'ms');
        vis.appendChild(bar);
        var wd = Math.max(0, delay + dur / 2 - 60).toFixed(0) + 'ms';
        line.words.forEach(function (w) { setStyle(w, '--scan-word-delay', wd); });
      });
      requestAnimationFrame(function () { if (scanning.indexOf(el) > -1) el.classList.add('is-lit'); });
      timers.set(el, setTimeout(function () { instant(el); }, (n - 1) * stagger + dur + SCAN_PAD));
    } catch (e) { instant(el); }
  }
  function onIntersect(entries) {
    // A live IntersectionObserver always delivers an initial callback (for every observed target,
    // even below-fold ones) within a frame or two of observe(). That is our proof IO actually works,
    // so disarm the CSS 3.2s failsafe net HERE (not at the end of startObserver). If IO is dead/stubbed
    // and never fires, .motion-ready is never added and the net (armed from first paint) reveals every
    // below-fold hook at 3.2s -- nothing stays invisible (motion_check gate 6). When IO works this runs
    // immediately, so below-fold hooks still wait for genuine scroll arrival (no 3.2s pre-reveal).
    if (!ioFired) { ioFired = true; root.classList.add('motion-ready'); }
    var vh = window.innerHeight;
    entries.forEach(function (e) {
      var el = e.target; if (pending.indexOf(el) < 0) return;
      try {
        if (e.isIntersecting) reveal(el, !reduced() && !jumping() && e.boundingClientRect.top >= vh * 0.5);
        else if (e.boundingClientRect.bottom <= 0) reveal(el, false);
      } catch (err) { take(el); instant(el); }
    });
  }
  function startObserver() {
    if (!pending.length || !('IntersectionObserver' in window)) {
      pending.slice().forEach(function (el) { reveal(el, false); });
      root.classList.add('motion-ready');          // nothing to observe -> disarm the 3.2s net now
      return;
    }
    io = new IntersectionObserver(onIntersect, { rootMargin: '0px 0px -6% 0px', threshold: 0 });
    pending.forEach(function (el) { io.observe(el); });
    // NOTE: .motion-ready (which disarms the CSS 3.2s failsafe net) is added in onIntersect on the
    // first real callback, NOT here -- so a dead/stubbed IO that never fires leaves the net armed and
    // the below-fold hooks still reveal at 3.2s from first paint (motion_check gate 6).
  }
  var introRaf = 0, introEnded = true, introOff = null;
  function stopIntro(finishNow) {
    cancelAnimationFrame(introRaf); introRaf = 0;
    if (introOff) { introOff(); introOff = null; }
    var el = q('#boot'); if (el) { el.hidden = true; el.classList.remove('is-leaving', 'is-skip'); }
    root.classList.remove('booting');
    if (finishNow && !introEnded) { introEnded = true; heroStatic(); }
  }
  function runIntro(replay) {
    var el = q('#boot');
    if (!el || reduced()) { heroStatic(); return; }
    if (!replay && stored(KEY_BOOT) === '1') { heroStatic(); return; }
    store(KEY_BOOT, '1');
    if (replay) { stopIntro(false); try { window.scrollTo(0, 0); } catch (e) {} }
    introEnded = false;
    el.hidden = false;
    root.classList.add('booting');
    var count = q('.boot__count', el), logs = qa('.boot__log li', el), start = now();
    var types = ['keydown', 'pointerdown', 'wheel', 'touchstart'], opts = { capture: true, passive: true };
    function skip() { endIntro(el, true); }
    types.forEach(function (t) { window.addEventListener(t, skip, opts); });
    introOff = function () { types.forEach(function (t) { window.removeEventListener(t, skip, opts); }); };
    // A strict, non-blocking flourish (HR area 5): the ring/counter fill over BOOT_MS and the overlay
    // then wipes away, so the hero is visible in <=0.8s on a first visit. The hero H1 is revealed by a
    // clip wipe (not a scan clone), so there is no font-metric dependency and nothing to wait on; the
    // #boot CSS self-hide failsafe clears it under 1s even if this loop never runs.
    (function tick() {
      if (introEnded) return;
      var p = Math.min(1, (now() - start) / BOOT_MS);
      setStyle(el, '--boot-progress', p.toFixed(3));
      if (count) count.textContent = ('00' + Math.round(p * 100)).slice(-3);
      var shown = Math.min(logs.length, Math.floor(p * logs.length) + 1);
      for (var i = 0; i < shown; i++) logs[i].classList.add('is-typed');
      if (p < 1) introRaf = requestAnimationFrame(tick);
      else endIntro(el);
    })();
  }
  function endIntro(el, fast) {
    if (introEnded) return;
    introEnded = true;
    cancelAnimationFrame(introRaf); introRaf = 0;
    if (introOff) { introOff(); introOff = null; }
    var count = q('.boot__count', el); if (count) count.textContent = '100';
    setStyle(el, '--boot-progress', '1');
    qa('.boot__log li', el).forEach(function (li) { li.classList.add('is-typed'); });
    el.classList.add('is-leaving');                     // CSS clips the overlay away, upward
    if (fast) el.classList.add('is-skip');              // skip ends "at once": a quicker exit wipe
    heroEnter();                                        // hero animates in as the overlay lifts
    var done = function () { el.hidden = true; el.classList.remove('is-leaving', 'is-skip'); root.classList.remove('booting'); startLoop(); syncHeroPipe(); };
    var t = setTimeout(done, (fast ? 240 : BOOT_WIPE) + 60);
    el.addEventListener('animationend', function h(ev) { if (ev.target === el) { el.removeEventListener('animationend', h); clearTimeout(t); done(); } });
  }
  function heroStatic() { if (!hero) return; hero.classList.add('is-in'); heroHooks.slice().forEach(instant); heroHooks = []; syncHeroPipe(); }
  function heroEnter() {
    if (!hero) return;
    hero.classList.add('is-in');
    // The hero H1 (#hero-title) is revealed by the entrance wipe, not the scan clone: keeping its own
    // text painted (no aria-hidden .scan-vis in its place) makes the H1 the LCP element (premium 09 §7).
    heroHooks.slice().forEach(function (el) { if (!reduced() && kindOf(el) === 'scan' && el.id !== 'hero-title') startScan(el, true); else instant(el); });
    heroHooks = [];
  }
  // ---- AI human-gate pulse (premium spec 09 §4/§5). One aria-hidden .gate-pulse dot per step; each
  // animates opacity + transform (compositor-only, WAAPI) with a travelling stagger that dwells ~500ms
  // at the approval node, then releases to Action. One-shot; re-fires on hover/focus; never loops.
  function clearGateFiring(fig) {
    qa('.gate__step.is-firing', fig).forEach(function (s) { s.classList.remove('is-firing'); });
  }
  function clearGateTimers(fig) {
    if (fig._gateTimers) { fig._gateTimers.forEach(function (t) { clearTimeout(t); }); fig._gateTimers = null; }
  }
  function removeGatePulses(fig) {
    clearGateTimers(fig); clearGateFiring(fig);
    ['gate-pulse', 'gate-ring'].forEach(function (cls) {
      var list = fig.getElementsByClassName ? fig.getElementsByClassName(cls) : null;
      while (list && list.length && list[0].parentNode) list[0].parentNode.removeChild(list[0]);
    });
  }
  function playGatePulse(fig) {
    fig.classList.add('is-in');
    if (reduced() || !fig.animate) return;
    var steps = qa('.gate__step', fig);
    if (steps.length < 2) { removeGatePulses(fig); return; }
    removeGatePulses(fig);
    var fb = fig.getBoundingClientRect(), approveIdx = -1;
    steps.forEach(function (s, i) { if (s.classList.contains('gate__step--approve')) approveIdx = i; });
    var FADE = 240, HOLD = 500, STEP = 220, timers = [];
    steps.forEach(function (s, i) {
      var r = s.getBoundingClientRect();
      var x = r.left - fb.left + Math.min(22, r.width / 2);
      var y = r.top - fb.top + Math.min(22, r.height / 2);
      var dot = document.createElement('span');
      dot.className = 'gate-pulse'; dot.setAttribute('aria-hidden', 'true');
      fig.appendChild(dot);
      var hold = (i === approveIdx) ? HOLD : 0, big = (i === approveIdx) ? 1.9 : 1;
      var delay = i * STEP + (approveIdx > -1 && i > approveIdx ? HOLD : 0);
      var dur = FADE * 2 + hold, base = 'translate(' + px(x) + ', ' + px(y) + ')';
      var a = dot.animate([
        { opacity: 0, transform: base + ' scale(0.4)', offset: 0 },
        { opacity: 1, transform: base + ' scale(' + big + ')', offset: FADE / dur },
        { opacity: 1, transform: base + ' scale(' + big + ')', offset: (FADE + hold) / dur },
        { opacity: 0, transform: base + ' scale(0.4)', offset: 1 }
      ], { duration: dur, delay: delay, easing: 'ease-out', fill: 'both' });
      a.onfinish = a.oncancel = function () { if (dot.parentNode) dot.parentNode.removeChild(dot); };
      // Light the connector wire leaving this step as the dot sits on it (dynamism spec §3): add
      // .is-firing at the dot's delay, clear it when the next dot takes over. CSS sweeps only the
      // connector fill cyan; the arrowhead clip-path is untouched.
      if (i < steps.length - 1) {
        timers.push(setTimeout(function () { s.classList.add('is-firing'); }, delay));
        timers.push(setTimeout(function () { s.classList.remove('is-firing'); }, delay + dur));
      }
      // Approval registration ring: one square ring scales+fades on the approve dwell, then removes.
      if (i === approveIdx) {
        var ring = document.createElement('span');
        ring.className = 'gate-ring'; ring.setAttribute('aria-hidden', 'true');
        fig.appendChild(ring);
        var ra = ring.animate([
          { opacity: 0, transform: base + ' scale(0.5)' },
          { opacity: 0.9, transform: base + ' scale(1)', offset: 0.3 },
          { opacity: 0, transform: base + ' scale(1.6)' }
        ], { duration: FADE + HOLD, delay: delay + FADE / 2, easing: 'ease-out', fill: 'both' });
        ra.onfinish = ra.oncancel = function () { if (ring.parentNode) ring.parentNode.removeChild(ring); };
      }
    });
    fig._gateTimers = timers;
    gatePulseAt = now();
  }
  function onGateReplay() {
    if (!active || reduced() || !gateFig || !gateFig.classList.contains('is-in')) return;
    if (now() - gatePulseAt < 400) return;          // debounce repeated enters / focus moves
    playGatePulse(gateFig);
  }
  function setupGate() {
    if (!gateFig) return;
    gateFig.addEventListener('pointerenter', onGateReplay);
    gateFig.addEventListener('focusin', onGateReplay);
  }
  // ---- Hero SOC-pipeline pulse (dynamism spec §2). The static SVG (impl:visual) paints complete with
  // .pipe__pulse resting on the approval node. We read .pipe__path@d, set offset-path on the pulse once
  // via CSSOM, and run ONE looping WAAPI animation that dwells + scales at the approval node (~62% of
  // the path) then releases to Response. It loops >5s, so it is paused offscreen, on tab-hide, under
  // reduced motion, below 1200px and by the existing .comet-toggle (userPaused) — WCAG 2.2.2. No new rAF.
  function heroPipeOn() {
    return active && !reduced() && !userPaused && !document.hidden && pipeVisible &&
      !!heroPipeEl && window.innerWidth >= PIPE_MIN && !root.classList.contains('booting');
  }
  function buildHeroPipe() {
    if (!heroPipeEl || heroPipeAnim) return;
    var path = q('.pipe__path', heroPipeEl), pulse = q('.pipe__pulse', heroPipeEl);
    if (!path || !pulse || !pulse.animate) return;
    var d = path.getAttribute('d'); if (!d) return;
    try {
      pulse.style.setProperty('offset-path', "path('" + d + "')");
      // Zero the static cx/cy anchor so offset-path positions absolutely in the SVG user space; the
      // resting cx/cy (approval node) is the no-JS / reduced-motion final state, restored on teardown.
      pulse.style.setProperty('cx', '0'); pulse.style.setProperty('cy', '0');
    } catch (e) { return; }
    try {
      heroPipeAnim = pulse.animate([
        { offset: 0, offsetDistance: '0%', transform: 'scale(1)' },
        { offset: 0.42, offsetDistance: '62%', transform: 'scale(1)' },
        { offset: 0.5, offsetDistance: '62%', transform: 'scale(1.9)' },
        { offset: 0.64, offsetDistance: '62%', transform: 'scale(1.9)' },
        { offset: 0.72, offsetDistance: '62%', transform: 'scale(1)' },
        { offset: 1, offsetDistance: '100%', transform: 'scale(1)' }
      ], { duration: 7000, iterations: Infinity, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
      heroPipeAnim.pause();
    } catch (e) { heroPipeAnim = null; }
  }
  function syncHeroPipe() {
    if (!heroPipeEl) return;
    if (heroPipeOn()) {
      if (!heroPipeAnim) buildHeroPipe();
      if (heroPipeAnim && heroPipeAnim.playState !== 'running') { try { heroPipeAnim.play(); } catch (e) {} }
    } else if (heroPipeAnim && heroPipeAnim.playState === 'running') {
      try { heroPipeAnim.pause(); } catch (e) {}
    }
  }
  function teardownHeroPipe() {
    if (heroPipeAnim) { try { heroPipeAnim.cancel(); } catch (e) {} heroPipeAnim = null; }
    if (heroPipeEl) {
      var pulse = q('.pipe__pulse', heroPipeEl);
      if (pulse) { clearStyle(pulse, 'offset-path'); clearStyle(pulse, 'offset-distance'); clearStyle(pulse, 'cx'); clearStyle(pulse, 'cy'); }
    }
    if (heroPipeIo) { heroPipeIo.disconnect(); heroPipeIo = null; }
    pipeVisible = false;
  }
  function setupHeroPipe() {
    if (isRead || !heroPipeEl) return;
    var fig = heroPipeEl.closest ? heroPipeEl.closest('.hero__schematic') : null;
    var target = fig || heroPipeEl;
    if ('IntersectionObserver' in window) {
      heroPipeIo = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { pipeVisible = e.isIntersecting; });
        syncHeroPipe();
      }, { threshold: 0 });
      heroPipeIo.observe(target);
    } else { pipeVisible = true; syncHeroPipe(); }
  }
  // ---- Pointer micro-interactions (premium spec 09 §5): a faint cursor spotlight on the hovered
  // .hero/.pane and a <=6px magnetic drift on the Résumé/Contact actions. Hover+fine pointers only,
  // off under reduced motion; folded into the single rAF loop (pointerDirty), never a second loop.
  function setupPointer() {
    if (isRead) return;
    hoverFine = !!(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);
    if (!hoverFine) return;
    magnets = qa('.masthead__actions .btn, .hero__links a.btn, .btn--accent');
    document.addEventListener('pointermove', onPointerMove, { passive: true });
  }
  function onPointerMove(e) {
    if (!active || reduced() || !hoverFine) return;
    lastPt = { x: e.clientX, y: e.clientY };
    pointerDirty = true; startLoop();
  }
  function clearPointerFx() {
    if (spotEl) { clearStyle(spotEl, '--mx'); clearStyle(spotEl, '--my'); clearStyle(spotEl, '--spot'); spotEl = null; }
    magnets.forEach(function (b) { clearStyle(b, '--mx'); clearStyle(b, '--my'); });
  }
  function pointerPass() {
    if (reduced() || !lastPt) return;
    var p = lastPt, hit = document.elementFromPoint(p.x, p.y);
    var spot = hit && hit.closest ? hit.closest('.hero, .pane') : null;
    if (spot !== spotEl) {
      if (spotEl) { clearStyle(spotEl, '--mx'); clearStyle(spotEl, '--my'); clearStyle(spotEl, '--spot'); }
      spotEl = spot;
    }
    if (spotEl) {
      var r = spotEl.getBoundingClientRect();
      if (r.width && r.height) {
        setStyle(spotEl, '--mx', (clamp((p.x - r.left) / r.width, 0, 1) * 100).toFixed(1) + '%');
        setStyle(spotEl, '--my', (clamp((p.y - r.top) / r.height, 0, 1) * 100).toFixed(1) + '%');
        setStyle(spotEl, '--spot', '5%');
      }
    }
    magnets.forEach(function (b) {
      var r = b.getBoundingClientRect(); if (!r.width) return;
      var cx = r.left + r.width / 2, cy = r.top + r.height / 2, pad = 36;
      if (p.x >= r.left - pad && p.x <= r.right + pad && p.y >= r.top - pad && p.y <= r.bottom + pad) {
        setStyle(b, '--mx', clamp((p.x - cx) * 0.28, -6, 6).toFixed(1) + 'px');
        setStyle(b, '--my', clamp((p.y - cy) * 0.28, -6, 6).toFixed(1) + 'px');
      } else { clearStyle(b, '--mx'); clearStyle(b, '--my'); }
    });
  }
  // The 01 Detection & response section is de-scroll-jacked (HR area 6): no pinned one-at-a-time
  // stepper. Every case card ([data-step][data-card]) stays in the stacked .queue__cases grid and
  // reveals once through the normal [data-card] pipeline, so nothing is ever visibility:hidden or
  // clipped once scrolled past. The .stepper__track / .stepper__skip controls ship [hidden] and are
  // never un-hidden, so they stay out of layout and the a11y tree. No stepper engine remains.
  var cometLayer = null, comets = [], userPaused = stored(KEY_COMET) === '1';
  function setupComets() {
    if (isRead || comets.length) return;
    cometLayer = q('.comet-layer'); if (!cometLayer) return;
    for (var i = 0; i < 2; i++) {
      var c = document.createElement('span'); c.className = 'comet'; c.setAttribute('aria-hidden', 'true');
      cometLayer.appendChild(c); comets.push({ el: c, on: false, nextAt: now() + 2200 + i * 3500 });
    }
  }
  function cometsOn() {
    return active && !reduced() && !userPaused && !document.hidden && cometLayer && comets.length &&
      !root.classList.contains('booting') && window.innerWidth >= COMET_MIN;
  }
  function launchComet(c, w, h, ts) {
    var ang = clamp(Math.atan2(h, w) * 0.9, 0.32, 0.62);
    c.ang = ang; c.len = c.el.offsetWidth || 160;
    var sx = w * (0.05 + Math.random() * 0.35), sy = -h * 0.05;
    var dist = 0.82 * Math.min((h - sy) / Math.sin(ang), (w - sx) / Math.cos(ang));
    c.sx = sx; c.sy = sy; c.ex = sx + Math.cos(ang) * dist; c.ey = sy + Math.sin(ang) * dist;
    c.start = ts; c.dur = 1800 + Math.random() * 900; c.on = true;
  }
  function stepComets(ts) {
    var w = cometLayer.clientWidth, h = cometLayer.clientHeight, onCount = 0;
    comets.forEach(function (c) { if (c.on) onCount++; });
    comets.forEach(function (c) {
      if (!c.on) {
        if (ts >= c.nextAt && onCount < 2 && w > 80 && h > 80) { launchComet(c, w, h, ts); onCount++; }
        return;
      }
      var p = (ts - c.start) / c.dur;
      if (p >= 1) { c.on = false; c.nextAt = ts + 6000 + Math.random() * 4000; setStyle(c.el, 'opacity', '0'); clearStyle(c.el, 'transform'); return; }
      var hx = c.sx + (c.ex - c.sx) * p, hy = c.sy + (c.ey - c.sy) * p;
      var op = p < 0.14 ? p / 0.14 : (p > 0.7 ? (1 - p) / 0.3 : 1);
      setStyle(c.el, 'transform', 'translate(' + px(hx - c.len) + ', ' + px(hy) + ') rotate(' + c.ang.toFixed(4) + 'rad)');
      setStyle(c.el, 'opacity', op.toFixed(3));
    });
  }
  var rafId = 0, running = false, scrollDirty = true, lastY = 0;
  function tick() { scrollDirty = true; startLoop(); }
  function startLoop() { if (!running) { running = true; rafId = requestAnimationFrame(frame); } }
  function frame(ts) {
    rafId = 0; running = false;
    try {
      if (scrollDirty) { scrollDirty = false; scrollPass(); }
      if (pointerDirty) { pointerDirty = false; pointerPass(); }
      if (cometsOn()) { stepComets(ts || now()); running = true; }
    } catch (e) {}
    if (running) rafId = requestAnimationFrame(frame);
  }
  var progressEls = [], readouts = [];
  function setupProgress() {
    progressEls = qa('.scroll-progress, .read-progress'); readouts = qa('[data-scroll-readout]');
  }
  function scrollPass() {
    var vh = window.innerHeight, y = pageY(), max = se.scrollHeight - se.clientHeight;
    var p = max > 0 ? clamp(y / max, 0, 1) : 0, atBottom = max > 0 && y >= max - 2;
    var jump = jumping() || Math.abs(y - lastY) > vh * 0.75;
    lastY = y;
    var next = spyIndex(vh, atBottom);
    var instantly = [], late = [];
    pending.forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (!r.height) return;
      if (r.bottom <= 0 || (r.top < vh && (jump || r.top < vh * 0.5))) instantly.push(el);
      else if (atBottom && r.top < vh) late.push(el);
    });
    // writes
    progressEls.forEach(function (b) { setStyle(b, '--progress', p.toFixed(4)); });
    if (readouts.length) { var txt = ('00' + Math.round(p * 100)).slice(-3); readouts.forEach(function (r) { if (r.textContent !== txt) r.textContent = txt; }); }
    if (next !== spyActive) setSpy(next);
    if (hero && !isRead) setStyle(hero, '--hero-parallax', px(clamp(y * 0.08, 0, PARALLAX_MAX)));
    tocPass(vh);
    instantly.forEach(function (el) { reveal(el, false); });
    late.forEach(function (el) { reveal(el, true); });
  }
  var nav = null, spyItems = [], indicator = null, spyActive = -1, spyShown = -1, linkGeo = [], mastH = 0, mast = null;
  function setupSpy() {
    nav = q('nav[data-spy]') || q('.masthead__nav');
    if (!nav) return;
    indicator = q('[data-spy-indicator], .nav-underline', nav) || q('.masthead .nav-underline');
    spyItems = qa('a[href*="#"]', nav).map(function (a) { var t = pageTarget(a); return t ? { link: a, target: t } : null; })
      .filter(Boolean).sort(function (a, b) { return a.target.compareDocumentPosition(b.target) & 4 ? -1 : 1; });
    if (!spyItems.length) {
      var cur = q('a[aria-current]', nav);
      if (cur) { spyItems = [{ link: cur, target: null }]; spyActive = spyShown = 0; }
    }
    if (!spyItems.length) return;
    if (!indicator) {
      indicator = document.createElement('span'); indicator.className = 'nav-underline';
      indicator.setAttribute('aria-hidden', 'true'); nav.appendChild(indicator);
    }
    measureLinks(); placeIndicator();
  }
  function spyIndex(vh, atBottom) {
    var n = spyItems.length;
    if (!n || !spyItems[0].target) return spyActive;
    var line = Math.max(mastH + 1, vh * 0.4), idx = -1;
    for (var i = 0; i < n; i++) if (spyItems[i].target.getBoundingClientRect().top <= line) idx = i;
    var last = spyItems[n - 1].target.getBoundingClientRect();
    if (idx === n - 1 && last.bottom <= line) idx = -1;
    if (atBottom && idx === -1 && last.top < vh && last.bottom > mastH) idx = n - 1;
    return idx;
  }
  function setSpy(i) {
    if (spyActive > -1 && spyItems[spyActive]) spyItems[spyActive].link.removeAttribute('aria-current');
    spyActive = i;
    if (i > -1) { spyItems[i].link.setAttribute('aria-current', 'true'); spyShown = i; }
    placeIndicator();
  }
  function measureLinks() {
    if (!indicator || !spyItems.length) return;
    var op = indicator.offsetParent || indicator.parentElement; if (!op) return;
    var b = op.getBoundingClientRect(), ox = b.left + op.clientLeft - (op.scrollLeft || 0);
    linkGeo = spyItems.map(function (it) { var r = it.link.getBoundingClientRect(); return { x: r.left - ox, w: r.width }; });
  }
  function placeIndicator() {
    if (!indicator || !linkGeo.length) return;
    var g = linkGeo[Math.max(spyShown, 0)] || linkGeo[0];
    setStyle(indicator, '--nav-x', px(g.x)); setStyle(indicator, '--nav-w', px(spyActive > -1 ? g.w : 0));
  }
  function watchMasthead() {
    mast = q('[data-masthead]') || q('.masthead'); if (!mast) return;
    var apply = function () {
      var h = Math.ceil(mast.getBoundingClientRect().height);
      if (h && h !== mastH) { mastH = h; setStyle(root, '--masthead-h', h + 'px'); }
      measureLinks(); placeIndicator();
    };
    apply();  // ResizeObserver covers nav wrap + text-only zoom; a static fallback keeps no-JS right
    if ('ResizeObserver' in window) new ResizeObserver(apply).observe(mast); else window.addEventListener('resize', apply);
  }
  var toc = null, tocItems = [], tocMarker = null, tocActive = -1;
  function setupToc() {
    if (!isRead) return;
    toc = q('.toc'); if (!toc) return;
    tocItems = qa('a[href^="#"]', toc).map(function (a) { var t = targetFor(a.getAttribute('href')); return t ? { link: a, target: t } : null; }).filter(Boolean);
    if (!tocItems.length) { toc = null; return; }
    tocMarker = document.createElement('span'); tocMarker.className = 'toc__marker';
    tocMarker.setAttribute('aria-hidden', 'true'); toc.appendChild(tocMarker);
  }
  function tocPass(vh) {
    if (!toc) return;
    var line = Math.max(mastH + 1, vh * 0.3), idx = 0;
    for (var i = 0; i < tocItems.length; i++) if (tocItems[i].target.getBoundingClientRect().top <= line) idx = i;
    if (idx === tocActive) return;
    if (tocActive > -1) tocItems[tocActive].link.removeAttribute('aria-current');
    tocActive = idx; tocItems[idx].link.setAttribute('aria-current', 'true');
    var lr = tocItems[idx].link.getBoundingClientRect(), tr = toc.getBoundingClientRect();
    setStyle(tocMarker, '--toc-y', px(lr.top - tr.top + (toc.scrollTop || 0))); setStyle(tocMarker, '--toc-h', px(lr.height));
  }
  var clockEl = null, clockTimer = 0;
  function setupClock() { if (isRead || clockEl) return; clockEl = q('[data-clock]'); if (clockEl) startClock(); }
  function istTime() {
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
    } catch (e) { return ''; }
  }
  function renderClock() {
    var t; if (!clockEl || !(t = istTime())) return;
    var span = childByClass(clockEl, 'footer__time');
    if (!span) { span = document.createElement('span'); span.className = 'footer__time'; clockEl.appendChild(span); }
    span.textContent = t + ' IST';   /* .footer__time::before (92-ambient.css) renders the · separator */
  }
  function startClock() { if (reduced() || userPaused) return; renderClock(); clearInterval(clockTimer); clockTimer = setInterval(renderClock, 60000); }
  function stopClock() { clearInterval(clockTimer); clockTimer = 0; }
  var cometToggle = null, replayBtns = [];
  // The toggle pauses the comets AND the live clock. The clock auto-updates at every width, so the
  // control stays Tab-reachable even below 768px (where comets are display:none) to satisfy WCAG 2.2.2.
  function ambientPossible() { return active && !reduced() && !isRead && (!!clockEl || (!!cometLayer && window.innerWidth >= COMET_MIN)); }
  function syncToggle() {
    if (!cometToggle) return;
    var show = ambientPossible(); cometToggle.hidden = !show;
    if (show) {
      cometToggle.setAttribute('aria-pressed', userPaused ? 'true' : 'false');
      cometToggle.textContent = userPaused ? 'Resume animation' : 'Pause animation';
    }
  }
  function syncReplay() {
    var ok = active && !reduced() && !isRead && !!q('#boot');
    replayBtns.forEach(function (b) { b.hidden = !ok; });  // never a dead control
  }
  function onToggle() {
    userPaused = !userPaused; store(KEY_COMET, userPaused ? '1' : '0'); syncToggle();
    if (userPaused) { stopClock(); comets.forEach(function (c) { c.on = false; clearStyle(c.el, 'transform'); clearStyle(c.el, 'opacity'); }); }
    else { startClock(); startLoop(); }
    syncHeroPipe();   // the pause control also covers the looping hero pipeline (WCAG 2.2.2)
  }
  function setupControls() {
    if (!cometToggle) { cometToggle = q('.comet-toggle'); if (cometToggle && cometToggle.tagName === 'BUTTON') cometToggle.addEventListener('click', onToggle); }
    if (!replayBtns.length) { replayBtns = qa('[data-replay-boot]'); replayBtns.forEach(function (b) { b.addEventListener('click', function (e) { e.preventDefault(); runIntro(true); }); }); }
    syncToggle(); syncReplay();
  }
  function openDetailsFor(t) {
    var opened = false;
    for (var d = t.parentElement; d; d = d.parentElement) {
      if (d.tagName !== 'DETAILS' || d.open) continue;
      var sum = d.firstElementChild && d.firstElementChild.tagName === 'SUMMARY' ? d.firstElementChild : null;
      if (sum && sum.contains(t)) continue;
      d.open = true; opened = true;
    }
    return opened;
  }
  function jumpTo(t, scroll) {
    markJump();
    var opened = openDetailsFor(t); revealWithin(t);
    // Force a scroll pass (HR area 8): with markJump() active it finalises every above-fold hook at
    // once, so a hash-jump / anchor-click / beforematch never leaves a section clipped if no scroll
    // event follows and the IntersectionObserver has not fired for it yet.
    if (active) tick();
    if (opened && scroll) requestAnimationFrame(function () { t.scrollIntoView({ block: 'start' }); });
  }
  function setupHooks() {
    if (isRead) qa('.article__body h2, .sources h2').forEach(function (h) { h.setAttribute('data-wipe', ''); });
    var gm = q('.ghost-mark'); if (gm) gm.setAttribute('data-reveal', '');  // footer wordmark fade/translate (spec 7)
    hero = q('[data-hero-enter]');
    // The AI human-gate figure. Markup opts it in with data-reveal on the <figure> that wraps .gate;
    // only then does arrival play the travelling pulse (otherwise it is a plain static gate).
    var g = q('.gate'); gateFig = g && g.closest ? g.closest('figure') : null;
    if (gateFig && !gateFig.hasAttribute('data-reveal')) gateFig = null;
    heroPipeEl = q('.hero__schematic .pipe');   // the inline SOC schematic (impl:visual); may be absent
    var y = pageY(), vh = window.innerHeight, view = y;
    var t = targetFor(location.hash);
    if (t) { jumpTo(t, true); view = clamp(t.getBoundingClientRect().top + y - mastH, 0, se.scrollHeight - vh); }
    var type = ''; try { var nt = performance.getEntriesByType('navigation')[0]; type = nt ? nt.type : ''; } catch (e) {}
    if (type === 'reload' || type === 'back_forward') markJump();
    var hooks = qa(HOOKS), canArm = !reduced() && 'IntersectionObserver' in window, fold = Math.max(y, view) + vh;
    var tops = hooks.map(function (el) { var r = el.getBoundingClientRect(); return r.height > 0 ? r.top + y : -1; });
    function armEl(el, list) { el.classList.add('is-armed'); if (kindOf(el) === 'scan') wrapScanSrc(el); list.push(el); }
    hooks.forEach(function (el, i) {
      // The hero is above the fold: on a first-visit intro it is armed and held for the entrance
      // (spec 2); otherwise, like anything else above the fold, it renders final now.
      if (hero && hero.contains(el)) { if (willBoot) armEl(el, heroHooks); else finalize(el); return; }
      if (canArm && tops[i] >= fold) armEl(el, pending); else finalize(el);
    });
  }
  function onFocusIn(e) {
    var t = e.target; if (!active || !t || !t.closest) return;
    var block = t.closest(HOOKS);
    if (block) { if (playing.indexOf(block) > -1) instant(block); else if (pending.indexOf(block) > -1) reveal(block, false); }
  }
  function onClick(e) {
    if (!active || !e.target || !e.target.closest) return;
    var a = e.target.closest('a[href*="#"]'), t = a ? pageTarget(a) : null;
    if (t) jumpTo(t, false);
  }
  function onHashChange() { if (!active) return; var t = targetFor(location.hash); if (t) jumpTo(t, true); }
  function onScroll() { if (active) tick(); }
  function onVisibility() { if (!active) return; if (!document.hidden) startLoop(); syncHeroPipe(); }
  function onResize() {
    if (!active) return;
    scanning.slice().forEach(instant);  // bars were measured for the old width
    measureLinks(); placeIndicator(); syncToggle(); syncHeroPipe(); tick();
  }
  function onMotionChange() {
    if (reduced()) { if (active) deactivate(); }
    else if (!active) activate(true);
  }
  function listenOnce() {
    if (wired) return; wired = true;
    var passive = { passive: true };
    window.addEventListener('scroll', onScroll, passive);
    window.addEventListener('resize', onResize);
    window.addEventListener('load', function () { if (active) tick(); });
    window.addEventListener('beforeprint', revealAllNow);
    window.addEventListener('hashchange', onHashChange);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('click', onClick, true);
    document.addEventListener('beforematch', function (e) { if (active) { markJump(); revealWithin(e.target); } }, true);
    if (mq) { if (mq.addEventListener) mq.addEventListener('change', onMotionChange); else if (mq.addListener) mq.addListener(onMotionChange); }
    if (window.matchMedia) {
      var pm = window.matchMedia('print'), onP = function (m) { if (m.matches) revealAllNow(); };
      if (pm.addEventListener) pm.addEventListener('change', onP); else if (pm.addListener) pm.addListener(onP);
    }
    if (document.fonts && document.fonts.addEventListener) {
      document.fonts.addEventListener('loadingdone', function () {
        scanning.slice().forEach(instant); measureLinks(); placeIndicator(); if (active) tick();
      });
    }
  }
  function activate(live) {
    if (active) return;
    active = true;
    root.classList.remove('no-js'); root.classList.add('motion');
    if (everStarted) {               // resume from a live reduce switch; content already visible
      root.classList.add('motion-ready');   // net not needed on resume (everything already revealed)
      syncToggle(); syncReplay(); startClock(); setupHeroPipe(); scrollDirty = true; startLoop(); return;
    }
    everStarted = true;
    willBoot = !live && !!q('#boot') && !isRead && stored(KEY_BOOT) !== '1';
    watchMasthead();
    setupHooks();
    setupProgress(); setupSpy(); setupToc(); setupComets(); setupClock(); setupControls();
    setupPointer(); setupGate(); setupHeroPipe();
    startObserver();
    lastY = pageY(); scrollDirty = true; scrollPass(); startLoop();
    if (willBoot) runIntro(false); else heroStatic();
  }
  function deactivate() {             // live switch to reduce: tear everything down to final
    active = false;
    if (rafId) cancelAnimationFrame(rafId); rafId = 0; running = false;
    stopClock(); stopIntro(true);
    if (io) { io.disconnect(); io = null; }
    qa(HOOKS).forEach(instant);
    qa('.section__rule').forEach(function (r) { r.classList.add('is-in'); });
    if (document.getAnimations) document.getAnimations().forEach(function (a) { try { a.cancel(); } catch (e) {} });
    comets.forEach(function (c) { c.on = false; clearStyle(c.el, 'transform'); clearStyle(c.el, 'opacity'); });
    if (gateFig) removeGatePulses(gateFig);
    teardownHeroPipe();
    clearPointerFx();
    if (hero) clearStyle(hero, '--hero-parallax');
    if (cometToggle) cometToggle.hidden = true;
    replayBtns.forEach(function (b) { b.hidden = true; });
    pending = []; playing = []; scanning = []; scanQ = [];
    root.classList.remove('motion', 'booting', 'motion-ready'); root.classList.add('no-js');
  }
  function failSafe() {
    if (io) { io.disconnect(); io = null; }
    pending = []; playing = []; scanning = []; scanQ = [];
    stopIntro(false);
    qa('.is-armed').forEach(function (el) {
      var vis = childByClass(el, 'scan-vis'); if (vis) el.removeChild(vis);
      el.classList.remove('is-run', 'is-scanning', 'is-lit');
      el.classList.add('is-in'); if (el.hasAttribute('data-scan')) el.classList.add('is-done');
    });
    if (hero) hero.classList.add('is-in');
    qa('.section__rule').forEach(function (r) { r.classList.add('is-in'); });
  }
  function boot() {
    applyDeferredCss();                 // apply the non-critical stylesheet (it shipped media="print")
    listenOnce();
    if (reduced()) return;              // leave html "no-js"; run nothing
    try { activate(false); } catch (e) { failSafe(); throw e; }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
