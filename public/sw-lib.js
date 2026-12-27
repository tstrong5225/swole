// Pure helpers shared by sw.js (importScripts) and unit tests (require).
(function (root) {
  var CACHE_PREFIX = "swole-";
  var ROUTES = ["/", "/exercises", "/exercise", "/exercises/new", "/history", "/history/view", "/coach", "/settings", "/about"];
  var SEED_FILES = ["manifest", "exercises", "equipment", "muscles"];
  var STATIC = ["/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"];

  function cacheName(revision) {
    return CACHE_PREFIX + revision;
  }
  function seedUrls(seedVersion) {
    return SEED_FILES.map(function (f) { return "/seed/" + f + ".json?v=" + seedVersion; });
  }
  // Responses that may be written to the cache.
  function isCacheable(res) {
    return !!res && res.status === 200 && !res.redirected && res.type !== "opaque" && res.type !== "opaqueredirect";
  }

  // "/exercise/?id=1" and "/exercise" share one key; query is ignored.
  function pageKey(pathname) {
    var p = pathname.replace(/\/+$/, "");
    return p === "" ? "/" : p;
  }

  function isRsc(url, headers) {
    return url.searchParams.has("_rsc") || (headers && headers.get("RSC") === "1");
  }

  // Classify a request: "skip" | "rsc" | "navigate" | "immutable" | "seed" | "swr"
  function classify(method, url, origin, mode, headers) {
    if (method !== "GET") return "skip";
    if (url.origin !== origin) return "skip";
    if (url.pathname === "/sw.js") return "skip";
    if (headers && headers.get("Range")) return "skip";
    if (isRsc(url, headers)) return "rsc";
    if (mode === "navigate") return "navigate";
    if (url.pathname.indexOf("/_next/static/") === 0) return "immutable";
    if (url.pathname.indexOf("/seed/") === 0) return "seed";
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

  var api = { CACHE_PREFIX: CACHE_PREFIX, ROUTES: ROUTES, STATIC: STATIC, cacheName: cacheName, seedUrls: seedUrls, isCacheable: isCacheable, pageKey: pageKey, classify: classify, extractAssets: extractAssets };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SwLib = api;
})(typeof self !== "undefined" ? self : this);
