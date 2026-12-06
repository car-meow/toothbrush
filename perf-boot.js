/* Nexus performance bootstrap - the single source of truth for the always-on
 * performance mode.
 *
 * This replaces the line that used to be hand-copied into each page's inline
 * theme bootstrap. The copies drifted: index.html had two of them, and
 * help.html never got one at all, so it ran with every expensive effect
 * switched back on. One file loaded from <head> keeps the pages in step and
 * gives the mode a single owner.
 *
 * It must run before the first paint, so keep it a blocking <script> in <head>,
 * above the stylesheets it affects - not defer/async. It is under 1 KB, and the
 * service worker's shell branch caches it after the first visit, so only a
 * cold, SW-less first visit pays for the extra request.
 */
(function () {
    var root = document.documentElement;
    root.classList.add('performance-mode');
    root.classList.remove('performance-mode-lite');
})();
