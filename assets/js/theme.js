/* theme.js: reading-view colour scheme for body.page-read pages.
   Load synchronously in <head> (no defer): it applies the stored choice before first paint,
   then wires every .theme-toggle once the DOM is ready.
   Storage: localStorage "v2-theme" = "light" | "dark" | "auto" (auto follows the system).
   Without JS, CSS follows prefers-color-scheme and the toggle stays hidden.
   CSP-safe: no inline styles, no HTML sinks, attributes and text only. */
(function () {
  "use strict";

  var KEY = "v2-theme";
  var LABEL = "Dark theme";
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  function read() {
    var value = null;
    try { value = window.localStorage.getItem(KEY); } catch (e) { value = null; }
    return value === "light" || value === "dark" || value === "auto" ? value : "auto";
  }

  function write(value) {
    try { window.localStorage.setItem(KEY, value); } catch (e) { /* storage blocked: lasts this page */ }
  }

  function systemScheme() {
    return media && media.matches ? "dark" : "light";
  }

  function current() {
    var value = root.dataset.theme;
    return value === "light" || value === "dark" ? value : "auto";
  }

  function effective() {
    var choice = current();
    return choice === "auto" ? systemScheme() : choice;
  }

  function apply(choice) {
    root.dataset.theme = choice;
  }

  function sync() {
    var pressed = effective() === "dark" ? "true" : "false";
    var buttons = document.querySelectorAll(".theme-toggle");
    for (var i = 0; i < buttons.length; i++) {
      var button = buttons[i];
      button.setAttribute("aria-pressed", pressed);
      if (!button.textContent.replace(/\s+/g, "") && !button.hasAttribute("aria-label")) {
        button.textContent = LABEL;      /* the label stays constant; aria-pressed carries state */
      }
      button.removeAttribute("hidden");
    }
  }

  function toggle() {
    var next = effective() === "dark" ? "light" : "dark";
    /* A choice that matches the system is stored as "auto", so the page keeps following it. */
    var choice = next === systemScheme() ? "auto" : next;
    write(choice);
    apply(choice);
    sync();
  }

  function wire() {
    var buttons = document.querySelectorAll(".theme-toggle");
    for (var i = 0; i < buttons.length; i++) {
      var button = buttons[i];
      if (button.dataset.themeWired === "1") continue;
      button.dataset.themeWired = "1";
      if (button.tagName === "BUTTON" && !button.hasAttribute("type")) button.type = "button";
      button.addEventListener("click", toggle);
    }
    sync();
  }

  /* Pre-paint: mark JS as available and apply the stored choice. */
  root.classList.remove("no-js");
  root.classList.add("js");
  apply(read());

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wire);
  } else {
    wire();
  }

  /* Follow the system while the choice is "auto". */
  if (media) {
    var onSystemChange = function () { if (current() === "auto") sync(); };
    if (media.addEventListener) media.addEventListener("change", onSystemChange);
    else if (media.addListener) media.addListener(onSystemChange);
  }

  /* Keep tabs and back-forward cache restores in step with the stored choice. */
  window.addEventListener("storage", function (event) {
    if (event.key === KEY || event.key === null) { apply(read()); sync(); }
  });
  window.addEventListener("pageshow", function (event) {
    if (event.persisted) { apply(read()); sync(); }
  });
})();
