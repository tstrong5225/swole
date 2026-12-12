// Pure helpers shared by sw.js (importScripts) and unit tests (require).
(function (root) {
  var CACHE_PREFIX = "swole-";
  var CACHE_NAME = "swole-v1";
  var ROUTES = ["/", "/exercises", "/exercise", "/exercises/new", "/history", "/history/view", "/settings", "/about"];
  var STATIC = [
    "/manifest.webmanifest",
    "/icons/icon-192.png",
    "/icons/icon-512.png",
    "/seed/exercises.json",
    "/seed/equipment.json",
    "/seed/muscles.json",
  ];

  // "/exercise/?id=1" and "/exercise" share one key; query is ignored.
  function pageKey(pathname) {
    var p = pathname.replace(/\/+$/, "");
    return p === "" ? "/" : p;
  }

  function isRsc(url, headers) {
    return url.searchParams.has("_rsc") || (headers && headers.get("RSC") === "1");
  }

  // Classify a request: "skip" | "rsc" | "navigate" | "immutable" | "swr"
  function classify(method, url, origin, mode, headers) {
    if (method !== "GET") return "skip";
    if (url.origin !== origin) return "skip";
    if (url.pathname === "/sw.js") return "skip";
    if (isRsc(url, headers)) return "rsc";
    if (mode === "navigate") return "navigate";
    if (url.pathname.indexOf("/_next/static/") === 0) return "immutable";
    return "swr";
  }

  // Hashed build assets referenced from page HTML.
  function extractAssets(html) {
    var re = /\/_next\/static\/[^"'\\\s)<>]+\.(?:js|css|woff2?)/g;
    var seen = {};
    var out = [];
    var m;
    while ((m = re.exec(html))) {
      if (!seen[m[0]]) {
        seen[m[0]] = 1;
        out.push(m[0]);
      }
    }
    return out;
  }

  var api = { CACHE_PREFIX: CACHE_PREFIX, CACHE_NAME: CACHE_NAME, ROUTES: ROUTES, STATIC: STATIC, pageKey: pageKey, classify: classify, extractAssets: extractAssets };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SwLib = api;
})(typeof self !== "undefined" ? self : this);
