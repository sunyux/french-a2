"use strict";
// 程序文件：先用网络，断网用缓存。课程页面：只从这台设备的 a2-content 里读（登录后由 cloud.js 下载）
const SHELL = "a2-shell-dd3a8094d6", FILES = ["index.html", "upload.html", "cloud.js", "dico.js", "firebase-config.js"], SDK = ["https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js", "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js", "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-compat.js"], STORE = "a2-content";
const ROOT = new URL("./", location).pathname, CONTENT = /^((home|a2-\d+-\d)\.html|dico\.json|listen\/.+)$/;
self.addEventListener("install", e => e.waitUntil(caches.open(SHELL).then(c => Promise.all([
  c.addAll(FILES.map(f => new Request(ROOT + f, { cache: "reload" }))),
  ...SDK.map(u => fetch(new Request(u, { mode: "no-cors" })).then(r => c.put(u, r))),
])).then(() => self.skipWaiting())));
// 同一个域名下还有别的网站，只清理自己的旧缓存
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("a2-shell-") && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim())));
async function content(req, rel) {
  const hit = await (await caches.open(STORE)).match(ROOT + rel);
  if (hit) return hit;
  return req.mode === "navigate" ? Response.redirect(ROOT + "?go=" + encodeURIComponent(rel), 302) : new Response("", { status: 404 });
}
async function shell(req) {
  const c = await caches.open(SHELL);
  try { const r = await fetch(req); if (r.ok) c.put(req, r.clone()); return r; }
  catch { return (await c.match(req, { ignoreSearch: true })) || (req.mode === "navigate" && await c.match(ROOT + "index.html")) || new Response("Pas de connexion.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }); }
}
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  if (SDK.includes(e.request.url)) return void e.respondWith(caches.open(SHELL).then(async c => (await c.match(e.request.url)) || fetch(e.request)));
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || !u.pathname.startsWith(ROOT)) return;
  const rel = decodeURIComponent(u.pathname.slice(ROOT.length));
  e.respondWith(CONTENT.test(rel) ? content(e.request, rel) : shell(e.request));
});
