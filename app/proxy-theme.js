/* Nexus proxy / TestA theme boot -------------------------------------------
   Shared classic script. It runs after nexus-storage.js and before the app
   module. Both prox.html and testa.html use it, so theme resolution and the
   --bg-color/--text-color class cannot drift between the loading field and its
   diagnostic player. */

(function () {
  'use strict';
  try {
    var storage = window.nexusStorage || window.localStorage;

    var applyFont = function () {
      var choice = storage.getItem('tb_font_choice') || 'google-sans-flex';
      if (choice === 'space-grotesk') document.documentElement.setAttribute('data-font', 'space-grotesk');
      else if (choice === 'phikeqe') document.documentElement.setAttribute('data-font', 'phikeqe');
      else document.documentElement.removeAttribute('data-font');
    };

    // An explicit Dark/Light choice wins; otherwise follow the browser's
    // colour scheme, including when it changes while open.
    var themeQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    var applyTheme = function () {
      var saved = storage.getItem('tb_theme');
      var theme = saved === 'light' || saved === 'dark'
        ? saved
        : (themeQuery && !themeQuery.matches ? 'light' : 'dark');
      document.documentElement.classList.toggle('light-mode', theme === 'light');
      document.documentElement.setAttribute('data-resolved-theme', theme);
      // prox.html defines this hook later; the initial call is a no-op.
      if (typeof window.__nexusSyncDocumentFavicon === 'function') {
        try { window.__nexusSyncDocumentFavicon(); } catch (e) {}
      }
    };

    applyFont();
    applyTheme();
    if (themeQuery) {
      if (themeQuery.addEventListener) themeQuery.addEventListener('change', applyTheme);
      else if (themeQuery.addListener) themeQuery.addListener(applyTheme);
    }
    window.addEventListener('storage', function (e) {
      if (!e.key || e.key === 'tb_theme') applyTheme();
      if (!e.key || e.key === 'tb_font_choice') applyFont();
    });
    window.__nexusApplyTheme = applyTheme;
    window.__nexusApplyFont = applyFont;
  } catch (e) {}
})();
