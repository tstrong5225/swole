/* Swole service worker. Bump CACHE_NAME in sw-lib.js to force a fresh cache. */
importScripts("/sw-lib.js");
var L = self.SwLib;
var NAV_TIMEOUT_MS = 3000;

async function precache() {
  var cache = await caches.open(L.CACHE_NAME);
  var assets = {};
  await Promise.all(
    L.ROUTES.map(async function (route) {
      var res = await fetch(route, { cache: "reload" });
      if (!res.ok) throw new Error("precache " + route);
      var html = await res.clone().text();
      L.extractAssets(html).forEach(function (a) { assets[a] = 1; });
      await cache.put(L.pageKey(route), res);
    })
  );
  await Promise.all(
    L.STATIC.concat(Object.keys(assets)).map(async function (u) {
      var res = await fetch(u);
      if (!res.ok) throw new Error("precache " + u);
      await cache.put(u, res);
    })
  );
}

self.addEventListener("install", function (e) {
  e.waitUntil(precache().then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(
          keys
            .filter(function (k) { return k.indexOf(L.CACHE_PREFIX) === 0 && k !== L.CACHE_NAME; })
            .map(function (k) { return caches.delete(k); })
        );
      })
      .then(function () { return self.clients.claim(); })
  );
});

function withTimeout(p, ms) {
  return new Promise(function (resolve, reject) {
    var t = setTimeout(function () { reject(new Error("timeout")); }, ms);
    p.then(function (v) { clearTimeout(t); resolve(v); }, function (err) { clearTimeout(t); reject(err); });
  });
}

async function navigate(request, url) {
  var cache = await caches.open(L.CACHE_NAME);
  var key = L.pageKey(url.pathname);
  try {
    var res = await withTimeout(fetch(request), NAV_TIMEOUT_MS);
    if (res.ok) cache.put(key, res.clone());
    return res;
  } catch {
    return (await cache.match(key)) || (await cache.match("/")) || Response.error();
  }
}

async function immutable(request) {
  var cache = await caches.open(L.CACHE_NAME);
  var hit = await cache.match(request);
  if (hit) return hit;
  var res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function swr(request, event) {
  var cache = await caches.open(L.CACHE_NAME);
  var hit = await cache.match(request);
  var refresh = fetch(request).then(function (res) {
    if (res.ok) cache.put(request, res.clone());
    return res;
  });
  if (hit) {
    event.waitUntil(refresh.catch(function () {}));
    return hit;
  }
  return refresh;
}

self.addEventListener("fetch", function (event) {
  var req = event.request;
  var url = new URL(req.url);
  var kind = L.classify(req.method, url, self.location.origin, req.mode, req.headers);
  // "rsc" and "skip": untouched. Offline, a failed RSC fetch makes Next fall
  // back to a full navigation, which the navigate handler serves from cache.
  if (kind === "navigate") event.respondWith(navigate(req, url));
  else if (kind === "immutable") event.respondWith(immutable(req));
  else if (kind === "swr") event.respondWith(swr(req, event));
});
