"use strict";
// Touche un mot → l'anglais. Le dictionnaire (dico.json) fait partie des leçons : il est chargé après la connexion.
(() => {
  const ROOT = new URL(".", document.currentScript.src), LETTER = /[\p{L}\p{M}'’-]/u, ELID = /^(l|d|j|m|t|s|n|c|qu|jusqu|lorsqu|puisqu|quoiqu|presqu)'/;
  const norm = s => s.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim(), low = s => norm(s).toLowerCase();
  let dico = null, mode = false, sheet = null;
  const load = () => dico ||= fetch(new URL("dico.json", ROOT)).then(r => { if (!r.ok) throw 0; return r.json(); }).catch(() => { dico = null; return { w: {}, p: {} }; });
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };

  const speaker = (label, text) => { const b = el("button"); b.innerHTML = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" style="vertical-align:-3px"><path d="M3 7.5h3.2L11 3.6v12.8l-4.8-3.9H3z"/><path d="M13.4 7a4 4 0 0 1 0 6M15.6 4.8a7 7 0 0 1 0 10.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'; if (label) b.append(" " + label); else b.setAttribute("aria-label", "Écouter le mot"); b.onclick = () => say(text); return b; };
  const css = el("style"); css.textContent = `
#dico{position:fixed;left:50%;bottom:0;transform:translateX(-50%);z-index:80;box-sizing:border-box;width:min(680px,100vw);max-height:60vh;overflow:auto;background:#fffdf7;border:1px solid #c49a45;border-bottom:0;border-radius:18px 18px 0 0;padding:14px 18px max(16px,env(safe-area-inset-bottom));box-shadow:0 -6px 28px rgba(0,0,0,.18);font:16px/1.5 system-ui,-apple-system,sans-serif;color:#000}
#dico .w{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px}#dico .w b{font:600 1.35rem/1.2 Georgia,serif}#dico .en{font-size:1.1rem;margin:2px 0 8px}
#dico .ph{border-top:1px solid #e6dccb;padding-top:8px;margin-top:6px}#dico .ph p{margin:0 0 4px}
#dico button{font:inherit;font-size:15px;border:1px solid #bbb;background:#fff;border-radius:99px;padding:5px 14px;color:#000;cursor:pointer}#dico .x{position:absolute;top:10px;right:12px}#dico .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}
#enbtn{position:fixed;right:max(14px,env(safe-area-inset-right));bottom:max(14px,env(safe-area-inset-bottom));z-index:70;width:52px;height:52px;border-radius:50%;border:2px solid #2f5d86;background:#fff;color:#000;font:700 16px/1 system-ui,sans-serif;cursor:pointer;box-shadow:0 3px 12px rgba(0,0,0,.2)}
#enbtn[aria-pressed="true"]{background:#2f5d86;color:#fff}
html.enmode :is(main,.wrap) :is(a,button,summary,label){outline:1px dashed #2f5d86;outline-offset:1px}
::highlight(dico){background:#f3d98b}`;
  document.head.append(css);

  // le mot sous le doigt
  function at(x, y) {
    let n, o;
    if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); if (p) { n = p.offsetNode; o = p.offset; } }
    else if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); if (r) { n = r.startContainer; o = r.startOffset; } }
    if (!n || n.nodeType !== 3) return null;
    const t = n.data; let a = Math.min(o, t.length), b = a;
    while (a > 0 && LETTER.test(t[a - 1])) a--;
    while (b < t.length && LETTER.test(t[b])) b++;
    if (a === b) return null;
    const r = document.createRange(); r.setStart(n, a); r.setEnd(n, b);
    const box = [...r.getClientRects()];      // toucher à côté du texte ne compte pas
    if (!box.some(q => x > q.left - 8 && x < q.right + 8 && y > q.top - 6 && y < q.bottom + 6)) return null;
    return { node: n, a, b, o: o - a, text: t.slice(a, b) };
  }
  // l'ami / est-ce / porte-clé : d'abord le mot entier, puis la partie touchée
  function find(W, word, pos) {
    const w = low(word).replace(/^['-]+|['-]+$/g, "");
    if (W[w]) return [w, W[w]];
    const bits = []; let i = 0;
    for (const p of w.split(/(?<=')|-/)) { bits.push([p.replace(/'$/, ""), i, i + p.length]); i += p.length + (w[i + p.length] === "-" ? 1 : 0); }
    const hit = bits.find(([, s, e]) => pos >= s && pos <= e) || bits.at(-1), order = [hit, ...bits.filter(b => b !== hit)];
    const short = ELID.test(w) ? w.replace(ELID, "") : null;
    if (short && W[short] && hit !== bits[0]) return [short, W[short]];
    for (const [p] of order) if (W[p]) return [p, W[p]];
    for (const [p] of order) for (const [x, y] of [["s", ""], ["x", ""], ["es", ""], ["e", ""], ["aux", "al"]]) if (p.length > 3 && p.endsWith(x) && W[p.slice(0, -x.length) + y]) return [p, W[p.slice(0, -x.length) + y]];
    return [hit[0] || w, null];
  }
  function sentence(node, offset) {
    const box = node.parentElement.closest(".ln,li,p,td,h1,h2,h3,summary,blockquote,label,button,a,.sh-text,.t") || node.parentElement;
    const c = box.cloneNode(true); c.querySelectorAll(".badge,.reveal,.res").forEach(x => x.remove()); c.querySelectorAll("input").forEach(x => x.replaceWith(" " + (x.value || "…") + " "));
    const all = norm(c.textContent), word = node.data.slice(0, offset).slice(-25).trim();
    const parts = all.match(/[^.!?…]+(?:[.!?…]+|$)/g) || [all];
    return (parts.length > 1 && word && parts.find(p => p.includes(norm(word)))) ? norm(parts.find(p => p.includes(norm(word)))) : all;
  }
  const gt = t => "https://translate.google.com/?sl=fr&tl=en&op=translate&text=" + encodeURIComponent(t.slice(0, 900));
  function say(t) { try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t), v = speechSynthesis.getVoices().find(v => /fr[-_]FR/i.test(v.lang)); u.lang = "fr-FR"; if (v) u.voice = v; u.rate = .9; speechSynthesis.speak(u); } catch {} }
  function close() { if (sheet) sheet.remove(); sheet = null; if (window.CSS && CSS.highlights) CSS.highlights.delete("dico"); }

  async function show(target, hit) {
    const D = await load(); close();
    const tr = target.closest("[data-en]"), btn = target.closest("button,a,summary,label"), whole = norm((btn || target).textContent);
    const phrase = tr ? norm(tr.textContent) : btn && D.p[whole] ? whole : hit ? sentence(hit.node, hit.b) : whole;
    const block = target.closest("p,li,label"), en = tr ? tr.dataset.en : D.p[phrase] || (block && D.p[norm(block.textContent)]) || "";
    if (!hit && !en && !phrase) return;
    sheet = el("div"); sheet.id = "dico"; sheet.setAttribute("role", "dialog"); sheet.setAttribute("aria-label", "Traduction en anglais");
    const x = el("button", "x", "✕"); x.setAttribute("aria-label", "Fermer"); x.onclick = close; sheet.append(x);
    if (hit) {
      const [w, r] = find(D.w, hit.text, hit.o), head = el("div", "w"); head.append(el("b", "", w));
      if (r && r[1] && r[1] !== w) head.append(el("span", "", "→ " + r[1]));
      head.append(speaker("", w)); sheet.append(head);
      const m = el("div", "en", r ? r[0] : "Ce mot n'est pas dans le dictionnaire."); m.lang = r ? "en" : "fr"; sheet.append(m);
      if (!r) { const g = el("a", "", "Chercher dans Google Traduction"); g.href = gt(w); g.target = "_blank"; g.rel = "noopener"; sheet.append(g); }
      if (window.Highlight && CSS.highlights) { const q = document.createRange(); q.setStart(hit.node, hit.a); q.setEnd(hit.node, hit.b); CSS.highlights.set("dico", new Highlight(q)); }
    }
    if (phrase && (en || /\s/.test(phrase))) {
      const p = el("div", "ph"); p.append(el("p", "", phrase.length > 260 ? phrase.slice(0, 260) + "…" : phrase));
      if (en) { const e = el("p", "", en); e.lang = "en"; e.style.fontWeight = "600"; p.append(e); }
      const row = el("div", "row"), s = speaker("Écouter la phrase", phrase); row.append(s);
      if (!en) { const g = el("a", "", "Traduire la phrase (Google)"); g.href = gt(phrase); g.target = "_blank"; g.rel = "noopener"; row.append(g); }
      p.append(row); sheet.append(p);
    }
    document.body.append(sheet);
  }

  function onTap(e) {
    const t = e.target; if (!(t instanceof Element) || t.closest("#dico,#enbtn,#a2bar")) return;
    const live = t.closest("a,button,summary,label,select"), field = t.closest("input,textarea,select,audio,video");
    if (field) return;
    if (live && !mode) return;
    if (!live && String(getSelection()).trim()) return;      // on est en train de sélectionner du texte
    const hit = at(e.clientX, e.clientY);
    if (mode && live) { e.preventDefault(); e.stopPropagation(); }
    if (hit || (mode && live)) show(t, hit); else close();
  }
  addEventListener("DOMContentLoaded", () => {
    const box = document.querySelector("main,.wrap"); if (!box) return;
    box.addEventListener("click", onTap, true);              // sur Safari iOS, il faut écouter sur un élément de la page, pas sur document
    const b = el("button", "", "EN"); b.id = "enbtn"; b.type = "button"; b.setAttribute("aria-pressed", "false"); b.setAttribute("aria-label", "Traduire aussi les boutons et les liens");
    b.onclick = () => { mode = !mode; b.setAttribute("aria-pressed", String(mode)); document.documentElement.classList.toggle("enmode", mode); if (!mode) close(); };
    document.body.append(b);
    addEventListener("keydown", e => { if (e.key === "Escape") close(); });
  });
})();
