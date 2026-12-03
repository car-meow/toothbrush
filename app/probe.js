/* Nexus filter-probe decoy (temporary mitigation for managed school networks).
 *
 * Some classroom filters (Lumin / GoGuardian and similar) probe a page from an
 * injected frame before deciding whether to block it. If the probe sees the
 * proxy app, the origin can get classified and blocked for the student. When a
 * probe referrer matches one of the hosts below, we answer with an ordinary
 * "classroom resources" page instead so the origin looks benign.
 *
 * Classic script on purpose: sw.js importScripts() it, and prox.html loads it
 * with a plain <script> tag before any ES module runs.
 * Add or remove probe hosts in PROBE_HOSTS.
 */
(function () {
  'use strict';

  var PROBE_HOSTS = [
    'luminsdk.com',
    'drkesten.com',
    'milpagan.org',
    'catholicrebuttals.com',
    'instructure-ramen.hpsschools.org'
  ];

  var DECOY_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Classroom Resources</title><style>' +
    'body{margin:0;font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#202124;background:#fff}' +
    'main{max-width:640px;margin:0 auto;padding:48px 24px}' +
    'h1{font-size:26px;font-weight:600;margin:0 0 8px}' +
    'p{color:#5f6368;margin:0 0 24px}ul{list-style:none;padding:0;margin:0}li{margin:0 0 10px}' +
    'a{color:#1a73e8;text-decoration:none}a:hover{text-decoration:underline}' +
    '</style></head><body><main><h1>Classroom Resources</h1>' +
    '<p>Links and materials for today&rsquo;s lesson.</p><ul>' +
    '<li><a href="https://classroom.google.com/">Google Classroom</a></li>' +
    '<li><a href="https://drive.google.com/">Google Drive</a></li>' +
    '<li><a href="https://en.wikipedia.org/">Wikipedia</a></li>' +
    '<li><a href="https://www.khanacademy.org/">Khan Academy</a></li>' +
    '</ul></main></body></html>';

  function hostOf(ref) {
    if (!ref) return '';
    try {
      return new URL(ref, 'https://invalid.local/').hostname.toLowerCase();
    } catch (e) {
      return '';
    }
  }

  function matches(ref) {
    var host = hostOf(ref);
    if (!host) return false;
    for (var i = 0; i < PROBE_HOSTS.length; i++) {
      var probe = PROBE_HOSTS[i];
      if (host === probe || host.slice(-(probe.length + 1)) === '.' + probe) return true;
    }
    return false;
  }

  self.__nexusProbe = { hosts: PROBE_HOSTS, matches: matches, html: DECOY_HTML };

  // Page-side variant (the service worker has no document): if this page is
  // framed by a known probe host, replace it with the benign page. sw.js
  // answers the same case at the network edge.
  try {
    if (typeof document !== 'undefined' && matches(document.referrer)) {
      self.__NEXUS_PROBE_HIT = true;
      document.documentElement.style.visibility = 'hidden';
      location.replace(new URL('probe.html', location.href).href);
    }
  } catch (e) {}
})();
