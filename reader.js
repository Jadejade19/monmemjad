/* Lecteur de PDF annotable (pdf.js 3.11, sans serveur) : surlignage, notes, traduction FR, export. */
(function () {
  'use strict';
  const CAT = window.PDFCAT || [];
  const BASE = (document.currentScript && document.currentScript.src) ? document.currentScript.src.replace(/[^/]*$/, '') : '';
  const DATA = {}, TR = {}, LOCALB = {};
  const COLORS = { jaune: '#ffe066', vert: '#8ce99a', rose: '#faa2c1', bleu: '#74c0fc' };
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const KEY = 'jade-annot';
  const loadAll = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const saveAll = o => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) { alertBox('Impossible d’enregistrer : stockage du navigateur plein ou bloqué.'); } };
  const annots = id => loadAll()[id] || [];
  const setAnnots = (id, list) => { const o = loadAll(); o[id] = list; saveAll(o); };
  const UKEY = 'jade-localpdf';
  const users = () => { try { return JSON.parse(localStorage.getItem(UKEY)) || {}; } catch (e) { return {}; } };
  const setUsers = o => { try { localStorage.setItem(UKEY, JSON.stringify(o)); } catch (e) { } };
  const userEntry = (id, u) => ({ id, k: u.k, label: u.k, kind: 'perso', licType: 'perso', licName: 'Ma copie personnelle', lic: 'Ma copie personnelle (gardée sur cet appareil) · ' + (u.name || ''), lang: '', tr: false, pass: (window.PDFR_PASSFOR ? window.PDFR_PASSFOR(u.k) : []) || [] });
  const all = () => CAT.concat(Object.entries(users()).filter(([id, u]) => !CAT.some(c => c.k === u.k)).map(([id, u]) => userEntry(id, u)));
  const byId = id => all().find(c => c.id === id);
  const byKey = k => all().find(c => c.k === k);
  const slug = k => 'u-' + k.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const b64bytes = b => { const bin = atob(b); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  /* fichiers .js du dossier pdf-perso/ : PDFR_REG("id","base64") ou PDFR_TR("id",[pages]) */
  async function readJs(file) {
    const t = await file.text();
    let m = t.match(/PDFR_REG\(\s*"([^"]+)"\s*,\s*"([A-Za-z0-9+\/=\s]*)"\s*\)/);
    if (m) return { kind: 'pdf', id: m[1], bytes: b64bytes(m[2].replace(/\s+/g, '')) };
    m = t.match(/PDFR_TR\(\s*("[^"]+")\s*,\s*([\s\S]*)\)\s*;?\s*$/);
    if (m) return { kind: 'tr', id: JSON.parse(m[1]), pages: JSON.parse(m[2]) };
    throw new Error(file.name + ' : fichier non reconnu (ni PDF, ni fichier de l’appli)');
  }
  const TKEY = 'jade-localtr';
  const trUsers = () => { try { return JSON.parse(localStorage.getItem(TKEY)) || {}; } catch (e) { return {}; } };
  async function addTr(file) {
    const r = await readJs(file); if (r.kind !== 'tr') throw new Error(file.name + ' n’est pas une traduction');
    TR[r.id] = r.pages; let saved = true;
    try { await idbPut('tr:' + r.id, JSON.stringify(r.pages)); } catch (e) { saved = false; }
    const u = trUsers(); u[r.id] = { d: new Date().toISOString(), saved }; try { localStorage.setItem(TKEY, JSON.stringify(u)); } catch (e) { }
    return { id: r.id, saved };
  }
  const isJs = f => /\.js$/i.test(f.name);
  const isTrJs = f => /\.tr\.js$/i.test(f.name);
  const idFromName = n => n.replace(/\.tr\.js$|\.js$|\.pdf$/i, '').replace(/\s*\(\d+\)$/, '').trim();
  async function addLocal(file, k) {
    if (isTrJs(file)) return addTr(file);
    let buf;
    if (isJs(file)) {
      const r = await readJs(file); if (r.kind !== 'pdf') return addTr(file);
      buf = r.bytes.buffer; if (!k) { const c = CAT.find(c => c.id === r.id); if (c) k = c.k; }
    } else buf = await file.arrayBuffer();
    if (!k) throw new Error(file.name + ' : article inconnu');
    const head = new Uint8Array(buf.slice(0, 5)); if (String.fromCharCode(...head) !== '%PDF-') throw new Error(file.name + ' n’est pas un PDF');
    const cat = CAT.find(c => c.k === k); const id = cat ? cat.id : slug(k);
    LOCALB[id] = new Uint8Array(buf.slice(0));
    let saved = true; try { await idbPut(id, buf); } catch (e) { saved = false; }
    const u = users(); u[id] = { k, name: file.name, d: new Date().toISOString(), saved }; setUsers(u);
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { }
    return { id, saved };
  }
  async function removeLocal(id) { await idbDel(id); delete LOCALB[id]; const u = users(); delete u[id]; setUsers(u); }
  const hasLocal = id => !!users()[id];

  /* ---------- chargement des scripts (fonctionne aussi en file://) ---------- */
  const loaded = {};
  function script(src) {
    if (loaded[src]) return loaded[src];
    loaded[src] = new Promise((ok, ko) => {
      const s = document.createElement('script'); s.src = src; s.async = true;
      s.onload = () => ok(); s.onerror = () => { delete loaded[src]; s.remove(); ko(new Error(src)); };
      document.head.appendChild(s);
    });
    return loaded[src];
  }
  async function pdfjs() {
    if (window.pdfjsLib) return window.pdfjsLib;
    // exécuté dans la page (pas de Worker) : compatible file://. Copie locale d'abord, sinon CDN.
    try { await script(BASE + 'vendor/pdf.min.js'); await script(BASE + 'vendor/pdf.worker.min.js'); }
    catch (e) { const C = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/'; await script(C + 'pdf.min.js'); await script(C + 'pdf.worker.min.js'); }
    return window.pdfjsLib;
  }
  window.PDFR_REG = (id, b64) => { DATA[id] = b64; };
  window.PDFR_TR = (id, pages) => { TR[id] = pages; };

  /* ---------- copies chargées depuis l'ordinateur (IndexedDB) ---------- */
  function idb() {
    return new Promise((ok, ko) => {
      if (!window.indexedDB) return ko(new Error('no idb'));
      let r; try { r = indexedDB.open('jade-pdf', 1); } catch (e) { return ko(e); }
      setTimeout(() => ko(new Error('idb timeout')), 4000);
      r.onupgradeneeded = () => r.result.createObjectStore('f');
      r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
    });
  }
  async function idbGet(id) { try { const db = await idb(); return await new Promise(ok => { const q = db.transaction('f').objectStore('f').get(id); q.onsuccess = () => ok(q.result || null); q.onerror = () => ok(null); }); } catch (e) { return null; } }
  async function idbPut(id, buf) { const db = await idb(); return new Promise((ok, ko) => { const t = db.transaction('f', 'readwrite'); t.objectStore('f').put(buf, id); t.oncomplete = ok; t.onerror = () => ko(t.error); }); }
  async function idbDel(id) { try { const db = await idb(); db.transaction('f', 'readwrite').objectStore('f').delete(id); } catch (e) { } }

  const dirs = c => c.licType === 'cc' ? ['pdf/', 'pdf-perso/'] : ['pdf-perso/', 'pdf/'];
  async function getBytes(c) {
    if (!DATA[c.id]) {
      for (const dir of dirs(c)) { try { await script(BASE + dir + c.id + '.js'); break; } catch (e) { } }
    }
    if (DATA[c.id]) { const bin = atob(DATA[c.id]); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return { bytes: u, src: 'app' }; }
    if (LOCALB[c.id]) return { bytes: LOCALB[c.id].slice(0), src: 'local' };
    const local = await idbGet(c.id);
    if (local) return { bytes: new Uint8Array(local), src: 'local' };
    return null;
  }
  async function getTr(c) {
    if (!c.tr) return null;
    if (!TR[c.id]) { for (const dir of dirs(c)) { try { await script(BASE + dir + c.id + '.tr.js'); break; } catch (e) { } } }
    if (!TR[c.id]) { const t = await idbGet('tr:' + c.id); if (t) { try { TR[c.id] = JSON.parse(t); } catch (e) { } } }
    return TR[c.id] || null;
  }

  /* ---------- styles ---------- */
  const css = document.createElement('style');
  css.textContent = `
  #pdfr{position:fixed;inset:0;z-index:1000;background:var(--bg,#f4f6f9);color:var(--ink,#152030);display:grid;grid-template-rows:auto minmax(0,1fr)}
  #pdfr .bar{background:var(--band,#163d6b);color:#fff;padding:8px 12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  #pdfr .bar h2{font-size:17px;margin:0 8px 0 0;font-family:Literata,Georgia,serif}
  #pdfr .bar .grp{display:flex;gap:4px;align-items:center;flex-wrap:wrap}
  #pdfr .tb{border:1px solid #ffffff55;background:transparent;color:#fff;border-radius:8px;padding:6px 10px;min-height:40px;cursor:pointer;font:inherit;font-size:14px}
  #pdfr .tb.on{background:#fff;color:var(--band,#163d6b);font-weight:700}
  #pdfr .sw{width:26px;height:26px;border-radius:50%;border:2px solid #fff6;cursor:pointer;padding:0}
  #pdfr .sw.on{border-color:#fff;box-shadow:0 0 0 2px var(--band,#163d6b),0 0 0 4px #fff}
  #pdfr .lic{font-size:12px;opacity:.85;flex-basis:100%}
  #pdfr .wrap{display:grid;grid-template-columns:minmax(0,1fr) auto;min-height:0}
  #pdfr .pages{overflow:auto;padding:16px;display:grid;gap:18px;justify-items:center;align-content:start}
  #pdfr .row{display:grid;gap:14px;width:100%;justify-items:center}
  #pdfr .row.tr{grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:start}
  #pdfr .pg{position:relative;background:#fff;box-shadow:0 1px 6px #0003;max-width:100%}
  #pdfr .pg canvas{display:block;width:100%;height:100%}
  #pdfr .pg .ov{position:absolute;inset:0;touch-action:auto}
  #pdfr.m-hl .pg .ov,#pdfr.m-note .pg .ov{cursor:crosshair;touch-action:none}
  #pdfr .pn{position:absolute;top:-14px;left:0;font-size:12px;color:var(--mute,#5a6878)}
  #pdfr .hl{position:absolute;mix-blend-mode:multiply;opacity:.55;border-radius:2px;cursor:pointer}
  #pdfr .hl.flash{outline:3px solid #e8682a}
  #pdfr .pin{position:absolute;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:2px solid #333;cursor:pointer}
  #pdfr .hl.has::after{content:"✎";position:absolute;right:-6px;top:-10px;font-size:12px;background:#fff;border-radius:6px;padding:0 2px;mix-blend-mode:normal;opacity:1;color:#000}
  #pdfr .ph{position:absolute;mix-blend-mode:multiply;opacity:.5;border-radius:2px;pointer-events:none}
  #pdfr .ph.flash,#pdfr .pnote .flash{outline:3px solid #e8682a;opacity:.8}
  #pdfr .row.tr .pnote{grid-column:1/-1}
  #pdfr .pnote{display:grid;gap:6px;width:100%;max-width:900px;font-size:14px}
  #pdfr .pnote div{background:var(--card,#fff);border:1px solid var(--line,#dfe5ec);border-radius:8px;padding:6px 10px}
  #pdfr .trtxt{background:var(--card,#fff);border:1px solid var(--line,#dfe5ec);border-radius:10px;padding:14px;white-space:pre-line;font-size:15px;line-height:1.5;width:100%}
  #pdfr .trtxt b{display:block;font-size:12px;color:var(--tks,#e8682a);margin-bottom:6px}
  #pdfr aside{width:min(340px,90vw);border-left:1px solid var(--line,#dfe5ec);background:var(--card,#fff);overflow:auto;padding:12px}
  #pdfr aside[hidden]{display:none}
  #pdfr aside .it{border:1px solid var(--line,#dfe5ec);border-left-width:8px;border-radius:8px;padding:8px;margin:0 0 8px;cursor:pointer;font-size:14px}
  #pdfr .ed{position:fixed;z-index:1002;background:var(--card,#fff);color:var(--ink,#152030);border:1px solid var(--line,#dfe5ec);border-radius:12px;box-shadow:0 8px 30px #0004;padding:12px;width:min(340px,92vw);display:grid;gap:8px}
  #pdfr .ed textarea{width:100%;min-height:90px;font:inherit;border:1px solid var(--line,#dfe5ec);border-radius:8px;padding:8px;background:var(--bg,#fff);color:inherit}
  #pdfr .ed .r{display:flex;gap:6px;flex-wrap:wrap;justify-content:space-between}
  #pdfr .b2{border:1px solid var(--line,#dfe5ec);background:var(--card,#fff);color:inherit;border-radius:8px;padding:6px 10px;min-height:38px;cursor:pointer;font:inherit;font-size:14px}
  #pdfr .b2.pri{background:var(--band,#163d6b);color:#fff;border-color:transparent}
  #pdfr .msg{max-width:640px;margin:40px auto;background:var(--card,#fff);border:1px solid var(--line,#dfe5ec);border-radius:14px;padding:20px}
  @media(max-width:600px){#pdfr .tb{padding:4px 8px;min-height:36px;font-size:13px}#pdfr .bar h2{flex-basis:100%}#pdfr .lic{display:none}#pdfr .pages{padding:16px 6px}}
  @media(max-width:860px){#pdfr .row.tr{grid-template-columns:1fr}#pdfr .wrap{grid-template-columns:1fr}#pdfr aside{position:fixed;right:0;top:120px;bottom:0;box-shadow:-4px 0 20px #0003}}
  `;
  document.head.appendChild(css);

  function alertBox(t) { const el = document.querySelector('#pdfr .pages'); if (el) el.insertAdjacentHTML('afterbegin', `<div class="msg" role="alert">${esc(t)}</div>`); }
  function download(name, text, type) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain;charset=utf-8' }));
    a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ---------- lecteur ---------- */
  let R = null; // état courant
  async function open(id, opts) {
    const c = byId(id); if (!c) return;
    close();
    const box = document.createElement('div'); box.id = 'pdfr'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Lecteur PDF ' + c.label);
    box.innerHTML = `<div class="bar"><h2>${esc(c.label)}</h2>
      <div class="grp" role="group" aria-label="Outil">
        <button class="tb on" data-m="read" title="Lire et faire défiler">Lire</button>
        <button class="tb" data-m="hl" title="Glisser sur la page pour surligner">Surligner</button>
        <button class="tb" data-m="note" title="Cliquer sur la page pour poser une note">Note</button>
        ${Object.entries(COLORS).map(([n, v], i) => `<button class="sw ${i ? '' : 'on'}" data-c="${n}" style="background:${v}" aria-label="Couleur ${n}" title="${n}"></button>`).join('')}
      </div>
      <div class="grp"><button class="tb" data-z="-" aria-label="Dézoomer">−</button><span id="pz" style="min-width:48px;text-align:center">100 %</span><button class="tb" data-z="+" aria-label="Zoomer">+</button></div>
      <div class="grp">${(c.pass || []).length ? '<button class="tb on" id="pps" title="Afficher ou masquer les passages repérés dans l’appli">Passages repérés (' + c.pass.length + ')</button>' : ''}${c.tr ? '<button class="tb" id="ptr">Traduction FR</button>' : ''}<button class="tb" id="pan">Annotations (<span id="pcount">0</span>)</button><button class="tb" id="pxp">Exporter</button><button class="tb" id="px" aria-label="Fermer">Fermer ✕</button></div>
      <div class="lic">Langue : ${esc(c.lang)} · ${esc(c.lic)}</div></div>
      <div class="wrap"><div class="pages" id="pp"><p class="msg">Chargement du PDF…</p></div><aside id="pside" hidden></aside></div>`;
    document.body.appendChild(box); document.body.style.overflow = 'hidden';
    R = { c, box, mode: 'read', color: 'jaune', zoom: 1, tr: false, doc: null, pages: [], trp: null, showPass: true, hits: null, focus: opts && opts.pass != null ? opts.pass : null };
    box.querySelector('#px').onclick = close;
    box.addEventListener('keydown', e => { if (e.key === 'Escape' && !box.querySelector('.ed')) close(); });
    box.querySelector('.bar').addEventListener('click', e => {
      const m = e.target.closest('[data-m]'), sw = e.target.closest('[data-c]'), z = e.target.closest('[data-z]');
      if (m) { R.mode = m.dataset.m; box.querySelectorAll('[data-m]').forEach(b => b.classList.toggle('on', b === m)); box.classList.toggle('m-hl', R.mode === 'hl'); box.classList.toggle('m-note', R.mode === 'note'); }
      if (sw) { R.color = sw.dataset.c; box.querySelectorAll('[data-c]').forEach(b => b.classList.toggle('on', b === sw)); }
      if (z) { R.zoom = Math.min(3, Math.max(.5, +(R.zoom + (z.dataset.z === '+' ? .25 : -.25)).toFixed(2))); box.querySelector('#pz').textContent = Math.round(R.zoom * 100) + ' %'; layout(); }
    });
    box.querySelector('#pan').onclick = () => { const s = box.querySelector('#pside'); s.hidden = !s.hidden; side(); };
    box.querySelector('#pxp').onclick = () => exportMenu();
    const psb = box.querySelector('#pps');
    if (psb) psb.onclick = () => { R.showPass = !R.showPass; psb.classList.toggle('on', R.showPass); drawPass(); };
    const trb = box.querySelector('#ptr');
    if (trb) trb.onclick = async () => { R.trp = R.trp || await getTr(c); if (!R.trp) { alertBox('Traduction introuvable : vérifie que le fichier ' + c.id + '.tr.js est dans le même dossier que le PDF.'); return; } R.tr = !R.tr; trb.classList.toggle('on', R.tr); layout(); };
    count();
    let got = null;
    try { got = await getBytes(c); } catch (e) { got = null; }
    if (!R || R.c !== c) return;
    if (!got) { askLocal(c); return; }
    let lib;
    try { lib = await pdfjs(); } catch (e) { box.querySelector('#pp').innerHTML = '<p class="msg">Le moteur PDF (dossier vendor/) est introuvable.</p>'; return; }
    try {
      R.doc = await lib.getDocument({ data: got.bytes, isEvalSupported: false }).promise;
    } catch (e) { box.querySelector('#pp').innerHTML = `<p class="msg">Ce fichier ne s’ouvre pas comme PDF (${esc(e.message)}).</p>`; return; }
    R.src = got.src;
    for (let i = 1; i <= R.doc.numPages; i++) { const p = await R.doc.getPage(i); R.pages.push({ p, vp: p.getViewport({ scale: 1 }), rendered: 0 }); }
    if (R.c !== c) return;
    layout();
    await findPassages();
    if (!R || R.c !== c) return;
    drawPass(); side();
    if (R.focus != null) goPass(R.focus);
    if (got.src === 'local') alertBox('Copie chargée depuis ton ordinateur et gardée dans ce navigateur uniquement.');
  }

  function askLocal(c) {
    const pp = R.box.querySelector('#pp');
    pp.innerHTML = `<div class="msg"><h3 style="margin-top:0">Le PDF n’est pas dans cette version de l’application</h3>
      <p>Pour les articles sous droits, la version publique ne contient pas le PDF. Tu peux ouvrir ta propre copie : elle reste dans ce navigateur (rien n’est envoyé en ligne) et tes annotations s’y accrochent.</p>
      <p><label class="b2 pri" style="display:inline-block">Choisir le PDF sur mon appareil<input type="file" hidden></label></p>
      <p class="small" style="color:var(--mute)">Fichier attendu : ${esc(c.label)} (le PDF, ou le fichier ${esc(c.id)}.js du dossier pdf-perso).</p></div>`;
    pp.querySelector('input').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try { await addLocal(f, c.k); } catch (err) { alertBox(err.message); return; }
      const id = c.id; close(); open(id);
    };
  }

  function layout() {
    if (!R || !R.doc) return;
    const pp = R.box.querySelector('#pp');
    const avail = Math.max(280, pp.clientWidth - 40);
    const colW = R.tr && innerWidth > 860 ? (avail - 14) / 2 : avail;
    pp.innerHTML = '';
    R.pages.forEach((pg, i) => {
      const w = Math.min(colW, 900) * R.zoom, h = w * pg.vp.height / pg.vp.width;
      const row = document.createElement('div'); row.className = 'row' + (R.tr ? ' tr' : '');
      row.innerHTML = `<div class="pg" data-i="${i}" style="width:${w}px;height:${h}px"><span class="pn">Page ${i + 1} / ${R.pages.length}</span><canvas></canvas><div class="ov"></div></div>` +
        (R.tr ? `<div class="trtxt"><b>Page ${i + 1} · traduction automatique préparée par Claude, à vérifier avec le texte original</b>${esc((R.trp && R.trp[i]) || 'Pas de texte à traduire sur cette page.')}</div>` : '');
      pp.appendChild(row); pg.rendered = 0; pg.el = row.querySelector('.pg');
      bindPage(pg.el, i);
    });
    drawAnn(); drawPass();
    const io = new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) render(+en.target.dataset.i); }), { root: pp, rootMargin: '600px 0px' });
    R.pages.forEach(pg => io.observe(pg.el));
    if (R.io) R.io.disconnect(); R.io = io;
  }
  async function render(i) {
    const pg = R.pages[i]; if (!pg || pg.rendered === R.zoom + (R.tr ? 10 : 0)) return;
    pg.rendered = R.zoom + (R.tr ? 10 : 0);
    const cv = pg.el.querySelector('canvas'); const dpr = Math.min(2, devicePixelRatio || 1);
    const scale = pg.el.clientWidth / pg.vp.width * dpr; const vp = pg.p.getViewport({ scale });
    cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
    try { await pg.p.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; } catch (e) { pg.rendered = 0; }
  }


  /* ---------- passages repérés dans l'appli : surlignés sur le PDF ---------- */
  const PCOL = window.PDFCAT_COLORS || {}, PLAB = window.PDFCAT_LABELS || {};
  const nrm = t => t.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');
  async function pageText(i) {
    R.txt = R.txt || {};
    if (R.txt[i]) return R.txt[i];
    const tc = await R.pages[i].p.getTextContent();
    let str = ''; const map = [];
    tc.items.forEach((it, k) => { if (!it.str) return; const raw = it.str; for (let j = 0; j < raw.length; j++) { const n = nrm(raw[j]); for (const ch of n) { str += ch; map.push([k, j / raw.length, (j + 1) / raw.length]); } } });
    return (R.txt[i] = { str, map, items: tc.items });
  }
  function rectsFor(i, a, b) {
    const T = R.txt[i], vp = R.pages[i].vp, lib = window.pdfjsLib, out = [];
    const first = T.map[a], last = T.map[b - 1]; if (!first || !last) return out;
    for (let k = first[0]; k <= last[0]; k++) {
      const it = T.items[k]; if (!it || !it.str || !it.width) continue;
      const tx = lib.Util.transform(vp.transform, it.transform);
      const fh = Math.hypot(tx[2], tx[3]) || 10, w = it.width * vp.scale;
      const f0 = k === first[0] ? first[1] : 0, f1 = k === last[0] ? last[2] : 1;
      const x = tx[4] + w * f0, ww = w * (f1 - f0);
      if (ww <= 0.5) continue;
      out.push({ x: x / vp.width, y: (tx[5] - fh * 0.95) / vp.height, w: ww / vp.width, h: fh * 1.2 / vp.height });
    }
    return out;
  }
  async function findPassages() {
    const P = R.c.pass || []; R.hits = P.map(() => null);
    if (!P.length) return;
    for (let pi = 0; pi < P.length; pi++) {
      const ps = P[pi]; const want = Math.max(0, Math.min(R.pages.length - 1, (ps.p || 1) - 1));
      if (ps.scan) { R.hits[pi] = { page: want, rects: [] }; continue; }
      const q = nrm(ps.t); if (q.length < 8) { R.hits[pi] = { page: want, rects: [] }; continue; }
      const order = [want, want + 1, want - 1].concat(R.pages.map((_, k) => k)).filter((k, j, arr) => k >= 0 && k < R.pages.length && arr.indexOf(k) === j);
      let hit = null;
      for (const i of order) {
        let T; try { T = await pageText(i); } catch (e) { continue; }
        let a = T.str.indexOf(q), b = a >= 0 ? a + q.length : -1;
        if (a < 0 && q.length > 60) {
          const h = q.slice(0, 45), t = q.slice(-45), ia = T.str.indexOf(h);
          if (ia >= 0) { const ib = T.str.indexOf(t, ia); a = ia; b = ib >= 0 && ib - ia < q.length * 1.6 ? ib + t.length : Math.min(T.str.length, ia + q.length); }
          else { const ib = T.str.indexOf(t); if (ib >= 0) { a = Math.max(0, ib + t.length - q.length); b = ib + t.length; } }
        }
        if (a >= 0) { hit = { page: i, rects: rectsFor(i, a, b) }; break; }
        if (!R) return;
      }
      R.hits[pi] = hit || { page: want, rects: [], miss: 1 };
    }
  }
  function drawPass() {
    if (!R || !R.doc) return;
    R.box.querySelectorAll('.ph,.pnote').forEach(n => n.remove());
    if (!R.showPass || !R.hits) return;
    const notes = {};
    (R.c.pass || []).forEach((ps, pi) => {
      const h = R.hits[pi]; if (!h) return; const pg = R.pages[h.page]; if (!pg || !pg.el) return;
      const col = PCOL[ps.c] || '#ffe066', lab = PLAB[ps.c] || ps.c;
      if (h.rects.length) h.rects.forEach(r => {
        const n = document.createElement('div'); n.className = 'ph'; n.dataset.pi = pi;
        n.style.cssText = `left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%;background:${col}`;
        n.title = lab + ' : ' + ps.t; pg.el.appendChild(n);
      });
      else (notes[h.page] = notes[h.page] || []).push([pi, ps, col, lab, h]);
    });
    Object.entries(notes).forEach(([i, L]) => {
      const pg = R.pages[i]; const d = document.createElement('div'); d.className = 'pnote';
      d.innerHTML = L.map(([pi, ps, col, lab, h]) => `<div data-pi="${pi}" style="border-left:6px solid ${col}"><b>${esc(lab)}</b>${h.miss ? ' (passage non localisé précisément sur la page)' : ps.scan ? ' (article numérisé : repère sur la page)' : ''} : ${esc(ps.t)}</div>`).join('');
      pg.el.parentNode.insertBefore(d, pg.el);
    });
  }
  function goPass(pi) {
    const h = R.hits && R.hits[pi]; if (!h) return; const pg = R.pages[h.page]; if (!pg) return;
    if (!R.showPass) { R.showPass = true; const b = R.box.querySelector('#pps'); if (b) b.classList.add('on'); drawPass(); }
    const target = R.box.querySelector(`.ph[data-pi="${pi}"]`) || R.box.querySelector(`.pnote [data-pi="${pi}"]`) || pg.el;
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => R && R.box.querySelectorAll(`[data-pi="${pi}"]`).forEach(n => { n.classList.add('flash'); setTimeout(() => n.classList.remove('flash'), 2200); }), 450);
  }

  /* ---------- annotations ---------- */
  function bindPage(el, i) {
    const ov = el.querySelector('.ov'); let start = null, ghost = null;
    const pos = e => { const r = ov.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }; };
    ov.addEventListener('pointerdown', e => {
      if (e.target.closest('.hl,.pin')) return;
      if (R.mode === 'note') { const p = pos(e); const a = add({ p: i, x: p.x, y: p.y, w: 0, h: 0, t: 'note' }); edit(a, e.clientX, e.clientY, true); return; }
      if (R.mode !== 'hl') return;
      e.preventDefault(); ov.setPointerCapture(e.pointerId); start = pos(e);
      ghost = document.createElement('div'); ghost.className = 'hl'; ghost.style.background = COLORS[R.color]; ov.appendChild(ghost);
    });
    ov.addEventListener('pointermove', e => {
      if (!start) return; const p = pos(e);
      Object.assign(ghost.style, { left: Math.min(p.x, start.x) * 100 + '%', top: Math.min(p.y, start.y) * 100 + '%', width: Math.abs(p.x - start.x) * 100 + '%', height: Math.abs(p.y - start.y) * 100 + '%' });
    });
    ov.addEventListener('pointerup', e => {
      if (!start) return; const p = pos(e); const s = start; start = null; ghost.remove();
      const w = Math.abs(p.x - s.x), h = Math.abs(p.y - s.y);
      if (w < .01 || h < .004) return;
      add({ p: i, x: Math.min(p.x, s.x), y: Math.min(p.y, s.y), w, h, t: 'hl' });
    });
    ov.addEventListener('click', e => { const t = e.target.closest('[data-a]'); if (t) { const a = annots(R.c.id).find(x => x.id === t.dataset.a); if (a) edit(a, e.clientX, e.clientY); } });
  }
  function add(o) {
    const a = Object.assign({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), c: R.color, note: '', d: new Date().toISOString() }, o);
    const L = annots(R.c.id); L.push(a); setAnnots(R.c.id, L); drawAnn(); count(); side(); return a;
  }
  function drawAnn() {
    if (!R || !R.doc) return;
    R.pages.forEach(pg => pg.el && pg.el.querySelectorAll('[data-a]').forEach(n => n.remove()));
    annots(R.c.id).forEach(a => {
      const pg = R.pages[a.p]; if (!pg || !pg.el) return;
      const n = document.createElement('div'); n.dataset.a = a.id;
      if (a.t === 'note') { n.className = 'pin'; n.style.cssText = `left:${a.x * 100}%;top:${a.y * 100}%;background:${COLORS[a.c] || COLORS.jaune}`; }
      else { n.className = 'hl' + (a.note ? ' has' : ''); n.style.cssText = `left:${a.x * 100}%;top:${a.y * 100}%;width:${a.w * 100}%;height:${a.h * 100}%;background:${COLORS[a.c] || COLORS.jaune}`; }
      n.title = a.note || (a.t === 'note' ? 'Note' : 'Surlignage') + ' (cliquer pour modifier)';
      pg.el.querySelector('.ov').appendChild(n);
    });
  }
  function count() { const n = R && R.box.querySelector('#pcount'); if (n) n.textContent = annots(R.c.id).length; }
  function edit(a, cx, cy, fresh) {
    R.box.querySelectorAll('.ed').forEach(n => n.remove());
    const ed = document.createElement('div'); ed.className = 'ed'; ed.setAttribute('role', 'dialog');
    ed.innerHTML = `<b>${a.t === 'note' ? 'Note' : 'Surlignage'} · page ${a.p + 1}</b>
      <div class="r" style="justify-content:flex-start">${Object.entries(COLORS).map(([k, v]) => `<button class="sw ${a.c === k ? 'on' : ''}" data-c="${k}" style="background:${v};border-color:#999" aria-label="${k}"></button>`).join('')}</div>
      <textarea placeholder="Ta note (facultatif) : idée, question du jury, chiffre à retenir…">${esc(a.note)}</textarea>
      <div class="r"><button class="b2" data-x="del">Supprimer</button><span><button class="b2" data-x="cancel">Annuler</button> <button class="b2 pri" data-x="ok">Enregistrer</button></span></div>`;
    R.box.appendChild(ed);
    const W = ed.offsetWidth, H = ed.offsetHeight;
    ed.style.left = Math.max(8, Math.min(innerWidth - W - 8, cx + 10)) + 'px'; ed.style.top = Math.max(8, Math.min(innerHeight - H - 8, cy + 10)) + 'px';
    let col = a.c; const ta = ed.querySelector('textarea'); ta.focus();
    ed.onclick = e => {
      const s = e.target.closest('[data-c]'); if (s) { col = s.dataset.c; ed.querySelectorAll('[data-c]').forEach(b => b.classList.toggle('on', b === s)); return; }
      const x = e.target.closest('[data-x]'); if (!x) return;
      let L = annots(R.c.id);
      if (x.dataset.x === 'del' || (x.dataset.x === 'cancel' && fresh && a.t === 'note')) L = L.filter(o => o.id !== a.id);
      if (x.dataset.x === 'ok') L = L.map(o => o.id === a.id ? Object.assign(o, { note: ta.value.trim(), c: col }) : o);
      setAnnots(R.c.id, L); ed.remove(); drawAnn(); count(); side();
    };
    ed.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); ed.querySelector('[data-x=cancel]').click(); } if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ed.querySelector('[data-x=ok]').click(); });
  }
  function side() {
    if (!R) return; const s = R.box.querySelector('#pside'); if (s.hidden) return;
    const L = annots(R.c.id).slice().sort((a, b) => a.p - b.p || a.y - b.y);
    s.innerHTML = `<h3 style="margin:0 0 6px">Mes annotations</h3><p style="font-size:13px;color:var(--mute);margin:0 0 10px">Enregistrées dans ce navigateur. Pense à « Exporter » pour les sauvegarder ou les passer sur un autre appareil.</p>` +
      (L.length ? L.map(a => `<div class="it" data-go="${a.id}" style="border-left-color:${COLORS[a.c]}"><b>p. ${a.p + 1}</b> · ${a.t === 'note' ? 'note' : 'surlignage'}<div>${esc(a.note) || '<i style="color:var(--mute)">sans commentaire</i>'}</div></div>`).join('') : '<p>Aucune annotation pour l’instant. Choisis « Surligner » puis glisse sur la page, ou « Note » puis clique.</p>');
    const P = R.c.pass || [];
    if (P.length) s.innerHTML += `<h3 style="margin:16px 0 6px">Passages repérés dans l’appli</h3>` + P.map((ps, pi) => { const h = R.hits && R.hits[pi]; return `<div class="it" data-gp="${pi}" style="border-left-color:${PCOL[ps.c] || '#ccc'}"><b>p. ${h ? h.page + 1 : ps.p}</b> · ${esc(PLAB[ps.c] || ps.c)}<div>${esc(ps.t.length > 160 ? ps.t.slice(0, 157) + '…' : ps.t)}</div></div>`; }).join('');
    s.onclick = e => {
      const gp = e.target.closest('[data-gp]'); if (gp) { goPass(+gp.dataset.gp); return; }
      const it = e.target.closest('[data-go]'); if (!it) return;
      const a = annots(R.c.id).find(x => x.id === it.dataset.go); if (!a) return;
      const pg = R.pages[a.p]; pg.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => { const n = pg.el.querySelector(`[data-a="${a.id}"]`); if (n) { n.classList.add('flash'); setTimeout(() => n.classList.remove('flash'), 1500); } }, 500);
    };
  }
  function notesText(id) {
    const c = byId(id); const L = annots(id).slice().sort((a, b) => a.p - b.p || a.y - b.y);
    return `# ${c.label} : mes annotations\n\n` + (L.length ? L.map(a => `- p. ${a.p + 1} [${a.t === 'note' ? 'note' : 'surlignage ' + a.c}] ${a.note || '(sans commentaire)'}`).join('\n') : '(aucune)') + '\n';
  }
  function exportMenu() {
    R.box.querySelectorAll('.ed').forEach(n => n.remove());
    const ed = document.createElement('div'); ed.className = 'ed'; ed.style.right = '12px'; ed.style.top = '64px';
    ed.innerHTML = `<b>Exporter ou importer</b>
      <button class="b2" data-x="txt">Mes notes de cet article (texte)</button>
      <button class="b2" data-x="all">Toutes mes annotations (sauvegarde .json)</button>
      <button class="b2" data-x="copy">Copier mes notes de cet article</button>
      <label class="b2" style="text-align:center">Importer une sauvegarde .json<input type="file" accept="application/json,.json" hidden></label>
      ${R.src === 'local' ? '<button class="b2" data-x="forget">Retirer ma copie locale de ce PDF</button>' : ''}
      <button class="b2" data-x="cancel">Fermer</button>`;
    R.box.appendChild(ed);
    ed.onclick = e => {
      const x = e.target.closest('[data-x]'); if (!x) return;
      if (x.dataset.x === 'txt') download(R.c.id + '-notes.md', notesText(R.c.id));
      if (x.dataset.x === 'copy') { const t = notesText(R.c.id); (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => { x.textContent = 'Copié ✓'; }, () => { x.textContent = 'Copie refusée par le navigateur'; }); return; }
      if (x.dataset.x === 'all') download('annotations-soutenance.json', JSON.stringify(loadAll(), null, 1), 'application/json');
      if (x.dataset.x === 'forget') { removeLocal(R.c.id); const id = R.c.id; close(); open(id); return; }
      ed.remove();
    };
    ed.querySelector('input').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const inc = JSON.parse(await f.text()); const cur = loadAll();
        Object.entries(inc).forEach(([id, L]) => { const have = new Set((cur[id] || []).map(a => a.id)); cur[id] = (cur[id] || []).concat((L || []).filter(a => a && !have.has(a.id))); });
        saveAll(cur); ed.remove(); drawAnn(); count(); side();
      } catch (err) { ed.insertAdjacentHTML('beforeend', '<p role="alert">Fichier illisible : ce n’est pas une sauvegarde d’annotations.</p>'); }
    };
  }
  function close() {
    if (!R) return; if (R.io) R.io.disconnect(); if (R.doc) R.doc.destroy();
    R.box.remove(); R = null; document.body.style.overflow = '';
  }
  addEventListener('resize', () => { clearTimeout(window.__pdfrT); window.__pdfrT = setTimeout(layout, 250); });

  window.PDFR = { open, close, byKey, byId, list: all, count: id => annots(id).length, addLocal, addTr, removeLocal, hasLocal, idFromName, hasTr: id => !!trUsers()[id] };
})();
