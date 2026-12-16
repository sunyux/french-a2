"use strict";
// 登录 → 课程内容存到这台设备 → 学习记录存到自己的 Firestore
// 课程页面里用的是 window.claude.use("db") 这套接口，这里用 Firebase 实现同样的接口，页面不用改。
window.A2 = (() => {
  const ROOT = new URL(".", document.currentScript.src), here = decodeURIComponent(location.pathname.slice(ROOT.pathname.length));
  const FS = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/a2_files`;
  const STORE = "a2-content", VER = "a2-ver", MAN = "a2-manifest", PAGE = /^(home|a2-\d+-\d)\.html$/;
  const url = p => new URL(p, ROOT).href;
  const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, del(k) { try { localStorage.removeItem(k); } catch {} } };
  const rawSet = Storage.prototype.setItem, put = (k, v) => { try { rawSet.call(localStorage, k, v); } catch {} };

  /* ---------- 登录（单独的 app 名，不影响同一个域名下的其他网站） ---------- */
  const app = window.firebase ? firebase.initializeApp(FIREBASE_CONFIG, "a2") : null, auth = app && app.auth();
  let me = null;
  const ready = auth ? new Promise(res => auth.onAuthStateChanged(u => { me = u; res(u); }, () => res(null))) : Promise.resolve(null);
  const signIn = () => auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
  async function signOut() {
    await flush();
    await caches.delete(STORE);
    for (const k of Object.keys(localStorage)) if (k.startsWith("a2-") && k !== "a2-mq") ls.del(k);
    if (fdb) { try { await fdb.terminate(); await fdb.clearPersistence(); } catch {} }
    await auth.signOut(); location.href = ROOT;
  }

  /* ---------- 课程内容 ---------- */
  async function file(id) {
    await ready;
    if (!me) throw Object.assign(new Error("Pas connecté"), { status: 401 });
    const r = await fetch(`${FS}/${id}`, { headers: { Authorization: `Bearer ${await me.getIdToken()}` } });
    if (!r.ok) throw Object.assign(new Error("HTTP " + r.status), { status: r.status });
    return (await r.json()).fields;
  }
  const bytes = f => Uint8Array.from(atob(f.d.bytesValue), c => c.charCodeAt(0));
  const parts = async ids => new Blob((await Promise.all(ids.map(file))).map(bytes));
  const manifest = () => { try { return JSON.parse(ls.get(MAN)); } catch { return null; } };
  const has = async p => "caches" in window && !!(await (await caches.open(STORE)).match(url(p)));
  // 有新版本才下载；返回 true 表示内容换过了
  async function update() {
    const m = JSON.parse((await file("manifest")).v.stringValue);
    if (m.ver === ls.get(VER) && await has("home.html")) return false;
    const pages = JSON.parse(await (await parts(m.pages)).text()), c = await caches.open(STORE), old = manifest();
    await Promise.all(Object.entries(pages).map(([p, html]) => c.put(url(p), new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } }))));
    if (old) for (const p in old.audio) if (String(old.audio[p]) !== String(m.audio[p])) await c.delete(url(p));
    put(MAN, JSON.stringify(m)); put(VER, m.ver);
    return true;
  }
  async function audio(p) {
    const c = "caches" in window ? await caches.open(STORE) : null, hit = c && await c.match(url(p));
    if (hit) return hit.blob();
    const m = manifest(), b = new Blob([await parts(m.audio[p])], { type: "audio/mpeg" });
    if (c) await c.put(url(p), new Response(b, { headers: { "Content-Type": "audio/mpeg" } })).catch(() => {});
    return b;
  }
  async function allAudio(say) {
    const m = manifest(), all = Object.keys(m.audio); let n = 0;
    for (const p of all) { if (!(await has(p))) await audio(p); say(++n, all.length); }
  }

  /* ---------- 学习记录 ---------- */
  let fdb = null;
  const base = () => `a2_users/${me.uid}/`;
  function store() {
    if (fdb) return fdb;
    fdb = app.firestore();
    fdb.settings({ ignoreUndefinedProperties: true, merge: true });
    fdb.enablePersistence({ synchronizeTabs: true }).catch(() => {});   // 断网也能写，连上以后自动补传
    return fdb;
  }
  // 断网时 Firestore 的写入要等连上网才算完成。记录已经先存在本机，所以不让页面一直等
  const write = p => new Promise((ok, no) => {
    let over = false;
    p.then(() => { over = true; ok(); }, e => { if (over) bar("Une réponse n'est pas enregistrée (" + (e.code || e.message) + ")"); over = true; no(e); });
    setTimeout(() => { over = true; ok(); }, navigator.onLine ? 4000 : 200);
  });
  // 只在内容变了、或第一次和云端对上时通知页面
  function watch(q, cb, err) {
    let cached = null;
    return q.onSnapshot({ includeMetadataChanges: true }, s => {
      const c = s.metadata.fromCache, tell = cached === null || (cached && !c) || !s.docChanges || s.docChanges().length > 0;
      cached = cached === false ? false : c;
      if (tell) cb(s);
    }, err);
  }
  const docApi = r => ({ id: r.id, get: () => r.get(), set: d => write(r.set(d)), update: d => write(r.update(d)), delete: () => write(r.delete()), onSnapshot: (cb, e) => watch(r, cb, e) });
  const qApi = q => ({ onSnapshot: (cb, e) => watch(q, cb, e), orderBy: (f, d) => qApi(q.orderBy(f, d)), get: () => q.get() });
  const db = {
    doc: p => docApi(store().doc(base() + p)),
    collection: p => { const c = store().collection(base() + p); return { ...qApi(c), add: async d => { const r = c.doc(); await write(r.set(d)); return docApi(r); } }; },
  };

  /* ---------- 错题照片：缩小后存进自己的 Firestore（单个文档上限 1 MB） ---------- */
  async function shrink(f) {
    const u = URL.createObjectURL(f), img = new Image();
    try {
      await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(Object.assign(new Error("format"), { code: "unsupported_type" })); img.src = u; });
      for (const [side, q] of [[1800, .82], [1500, .75], [1200, .7], [900, .6]]) {
        const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight)), cv = document.createElement("canvas");
        cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        const b = await new Promise(r => cv.toBlob(r, "image/jpeg", q));
        if (b && b.size < 900000) return b;
      }
      throw Object.assign(new Error("taille"), { code: "too_large" });
    } finally { URL.revokeObjectURL(u); }
  }
  const assets = { async upload(f) {
    const b = new Uint8Array(await (await shrink(f)).arrayBuffer()), r = store().collection(base() + "photos").doc();
    await write(r.set({ d: firebase.firestore.Blob.fromUint8Array(b), at: new Date().toISOString() }));
    return { id: r.id };
  } };
  const shown = {};
  const photo = id => shown[id] ||= store().doc(base() + "photos/" + id).get()
    .then(s => URL.createObjectURL(new Blob([s.data().d.toUint8Array()], { type: "image/jpeg" }))).catch(e => { delete shown[id]; throw e; });

  /* ---------- 跟读：浏览器自带的语音识别 ---------- */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, on = { final() {}, part() {}, state() {} };
  const dictation = SR ? {
    onFinal(f) { on.final = f; }, onPartial(f) { on.part = f; }, onState(f) { on.state = f; },
    start: () => new Promise((ok, no) => {
      rec = new SR(); rec.lang = "fr-FR"; rec.interimResults = true;
      rec.onstart = () => { on.state({ state: "listening" }); ok(); };
      rec.onresult = e => { for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; e.results[i].isFinal ? on.final({ text: t }) : on.part({ text: t }); } };
      rec.onerror = e => no(Object.assign(new Error(e.error), { code: /not-allowed/.test(e.error) ? "not_granted" : e.error }));
      rec.onend = () => on.state({ state: "idle" });
      try { rec.start(); } catch (e) { no(e); }
    }),
    stop: async () => { if (rec) rec.stop(); },
  } : null;

  window.claude = { async use(what) {
    if (what === "dictation") return dictation;
    if (what !== "db" && what !== "assets") return null;
    return (await ready) && app.firestore ? (what === "db" ? db : assets) : null;
  } };

  /* ---------- 每课写过的答案：换一台设备也能接着写 ---------- */
  const ANS = "a2-texte-", AT = "a2-ans-at";
  const times = () => { try { return JSON.parse(ls.get(AT)) || {}; } catch { return {}; } };
  const mark = (k, t) => { const a = times(); a[k] = t; put(AT, JSON.stringify(a)); };
  const slug = k => k.slice(ANS.length).replace(/[^\w]+/g, "-");
  const dirty = new Set(); let timer = 0, typed = false;
  async function flush() {
    clearTimeout(timer);
    if (!me || !dirty.size) return;
    const ks = [...dirty]; dirty.clear();
    await Promise.all(ks.map(k => write(store().doc(base() + "answers/" + slug(k)).set({ k, v: ls.get(k) || "{}", at: times()[k] || Date.now() })).catch(() => dirty.add(k))));
  }
  Storage.prototype.setItem = function (k, v) {
    rawSet.call(this, k, v);
    if (this === window.localStorage && String(k).startsWith(ANS)) { typed = true; mark(k, Date.now()); dirty.add(k); clearTimeout(timer); timer = setTimeout(flush, 2000); }
  };
  addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
  const take = d => { if (!d || !d.k || (times()[d.k] || 0) >= d.at) return false; put(d.k, d.v); mark(d.k, d.at); return true; };
  async function pullAnswers() {
    if (here === "home.html") { (await store().collection(base() + "answers").where("at", ">", +ls.get("a2-ans-seen") || 0).get()).docs.forEach(x => { take(x.data()); put("a2-ans-seen", Math.max(+ls.get("a2-ans-seen") || 0, x.data().at)); }); return; }
    const code = typeof CODE === "string" ? CODE : null;
    if (!code) return;
    const s = await store().doc(base() + "answers/" + slug(ANS + code)).get();
    if (s.exists && !typed && take(s.data())) location.reload();
    else if (s.exists && typed && s.data().at > (times()[ANS + code] || 0)) bar("Tu as des réponses plus récentes sur un autre appareil");
  }

  /* ---------- 小提示条 ---------- */
  function bar(text, label, fn) {
    let d = document.getElementById("a2bar");
    if (!d) { d = document.createElement("div"); d.id = "a2bar"; d.setAttribute("role", "status"); d.style.cssText = "position:fixed;left:50%;bottom:max(16px,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:60;max-width:92vw;background:#fffdf7;border:1px solid #b7892f;border-radius:14px;padding:10px 14px;display:flex;gap:10px;align-items:center;font:14px/1.5 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.16)"; document.body.append(d); }
    d.textContent = text;
    const b = (t, f) => { const x = document.createElement("button"); x.type = "button"; x.textContent = t; x.style.cssText = "font:inherit;border:1px solid #999;background:#fff;border-radius:10px;padding:3px 10px;white-space:nowrap;color:#000"; x.onclick = f; d.append(x); };
    if (label) b(label, fn);
    b("Fermer", () => d.remove());
  }

  /* ---------- 课程页面打开时 ---------- */
  async function onPage() {
    const u = await ready;
    if (!u) { if (navigator.onLine && auth) location.replace(ROOT + "?go=" + encodeURIComponent(here)); return; }
    pullAnswers().catch(() => {});
    if (here !== "home.html") { if (typeof CODE === "string") put("a2-last", CODE); return; }
    const f = document.getElementById("a2foot");
    if (f) {
      const p = document.createElement("span"); p.textContent = "Connexion : " + u.email;
      const mk = (t, fn) => { const b = document.createElement("button"); b.type = "button"; b.className = "ghost small"; b.textContent = t; b.onclick = () => fn(b); return b; };
      f.append(p, mk("Garder tout l'audio sur cet appareil", async b => { b.disabled = true; try { await allAudio((n, all) => { b.textContent = `Audio ${n} / ${all}`; }); b.textContent = "C'est fait : tu peux écouter sans connexion"; } catch { b.disabled = false; b.textContent = "Coupé : touche encore pour continuer"; } }),
        mk("Déconnexion", b => { if (b.dataset.sure) return signOut(); b.dataset.sure = 1; b.textContent = "Touche encore pour te déconnecter (tu ne perds rien)"; }));
    }
    if (navigator.onLine) update().then(n => { if (n) bar("Les leçons ont changé", "Recharger", () => location.reload()); }, () => {});
  }
  if (PAGE.test(here)) addEventListener("DOMContentLoaded", onPage);

  return { ROOT, PAGE, ready, signIn, signOut, update, has, audio, photo, hasSdk: !!app };
})();
