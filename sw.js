// Online: mindig a friss verziót tölti le. Offline: a mentett példányt adja.
var CACHE = "szogyakorlo-v4";
var FILES = ["./", "index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png", "lesson.js", "profiles.js", "data/placement.json", "data/words.json", "data/stories.json", "data/grammar.json", "data/speaking.json"];
self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf("szogyakorlo-") === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  var network = fetch(e.request.url, { cache: "no-cache" }).then(function (res) {
    if (res.ok) { var copy = res.clone(); e.waitUntil(caches.open(CACHE).then(function (c) { return c.put(e.request, copy); })); }
    return res;
  });
  var timeout = new Promise(function (_, reject) { setTimeout(reject, 4000); });
  e.respondWith(Promise.race([network, timeout]).catch(function () {
    return caches.match(e.request, { ignoreSearch: true }).then(function (hit) { return hit || network; });
  }));
});
