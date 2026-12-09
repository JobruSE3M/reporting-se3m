/* Éditeur du studio de reporting (JS pur, aucune dépendance sauf ECharts + render.js).
   Position d'un bloc : left, top, w, h (px, page 1280x720). b.x = colonne X du graphique. */
(function () {
  const W = Studio.PAGE_W, H = Studio.PAGE_H, SNAP = 10;
  const $ = s => document.querySelector(s);
  const S = { cfg: null, pageIdx: 0, sel: null, srcs: [], metas: {}, cache: {}, k: 1, preview: false, configs: [] };

  /* ---------- helpers ---------- */
  const api = window.StudioAPI || (async (p, o) => { const r = await fetch('/api/' + p, o); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; });
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
    }
    kids.flat(Infinity).forEach(c => c != null && e.append(c.nodeType ? c : document.createTextNode(c)));
    return e;
  }
  function toast(msg, err) {
    const t = h('div', { style: `position:fixed;bottom:16px;left:50%;transform:translateX(-50%);background:${err ? '#b91c1c' : '#111827'};color:#fff;padding:8px 14px;border-radius:8px;z-index:99` }, msg);
    document.body.append(t); setTimeout(() => t.remove(), 3500);
  }
  const uid = () => 'b' + Math.random().toString(36).slice(2, 8);
  const snap = v => Math.round(v / SNAP) * SNAP;
  const effSrc = b => (b.src && b.src.id) ? b.src : S.cfg.source;
  const KINDS = [['number', 'Nombre'], ['duration', 'Durée (heures)'], ['percent', 'Pourcentage'], ['date', 'Date jj/mm/aaaa'], ['date_mdy', 'Date mm/jj/aaaa'], ['month', 'Mois en texte'], ['text', 'Texte']];
  const kindLabel = k => (KINDS.find(x => x[0] === k) || [0, k])[1];
  const ICON = { number: '123', duration: 'h', percent: '%', date: 'date', date_mdy: 'date', month: 'date', text: 'abc' };
  const colLabel = c => [c.name, `${c.name}  (${ICON[c.kind] || 'abc'})`];
  /* toutes les colonnes sont proposées ; celles du type attendu (pref) sont en premier */
  const colOpts = (cols, pref) => {
    const l = [['', '— choisir —']];
    if (!pref) return l.concat(cols.map(colLabel));
    const a = cols.filter(c => pref.includes(c.type)), r = cols.filter(c => !pref.includes(c.type));
    l.push(...a.map(colLabel));
    if (r.length) l.push(['__sep', '── autres colonnes ──', 'disabled'], ...r.map(colLabel));
    return l;
  };
  const curBlock = () => S.cfg.pages.flatMap(p => p.blocks).find(b => b.id === S.sel);

  /* ---------- données ---------- */
  const GRANS = [['', 'Aucun'], ['hour', 'Heure'], ['day', 'Jour'], ['weekday', 'Jour de la semaine'], ['week', 'Semaine'], ['month', 'Mois'], ['quarter', 'Trimestre'], ['year', 'Année']];
  const DAYFMT = [['full', '15/01/2026'], ['fullt', '15/01/2026 14:30'], ['fullts', '15/01/2026 14:30:05'], ['full12', '15/01/2026 2:30 PM'], ['time', '14:30'], ['times', '14:30:05'], ['time12', '2:30 PM'], ['hm', '14h30'], ['hour', '14 h'], ['weekday', 'Lundi'], ['week', 'S03 2026'], ['quarter', 'T1 2026'], ['month', 'Janvier 2026'], ['year', '2026'], ['short', '15 janv.'], ['dm', '15/01']];
  const overQ = id => '&over=' + encodeURIComponent(JSON.stringify((S.cfg.overrides || {})[id] || {})) + '&hdr=' + encodeURIComponent(JSON.stringify((S.cfg.hdrRows || {})[id] || {}));
  async function getMeta(id) {
    if (!id) return [];
    if (!S.metas[id]) { const m = await api('tables?src=' + encodeURIComponent(id) + overQ(id)); derivedMeta(id, m); S.metas[id] = m; }
    return S.metas[id];
  }
  /* colonnes dérivées : « niveau N » d'une colonne en chemin (ex. Localisation « ESSEC, BÂTIMENT A, R+1 » -> niveau 2 = BÂTIMENT A) */
  const derivedOf = (sid, tid) => ((S.cfg && S.cfg.derived) || []).filter(d => d.src === sid && (!tid || d.table === tid));
  const partOf = (v, d) => { if (v == null || v === '') return null; const p = String(v).split(d.sep || ',').map(x => x.trim()).filter(x => x !== ''); return p[d.n - 1] != null ? p[d.n - 1] : null; };
  function derivedMeta(sid, metas) { derivedOf(sid).forEach(d => { const t = metas.find(x => x.id === d.table); if (t && !t.cols.some(c => c.name === d.name)) t.cols.push({ name: d.name, type: 'text', kind: 'text', auto: 'text' }); }); }
  function derivedData(sid, tid, t) { derivedOf(sid, tid).forEach(d => { if (t && t.columns && d.from in t.columns) { t.columns[d.name] = t.columns[d.from].map(v => partOf(v, d)); if (t.types) t.types[d.name] = 'text'; } }); return t; }
  async function derivedReload() { S.metas = {}; S.cache = {}; const ids = new Set([S.cfg.source.id]); S.cfg.pages.forEach(p => p.blocks.forEach(b => { if (b.src && b.src.id) ids.add(b.src.id); })); for (const i of ids) if (i) await getMeta(i).catch(() => { }); renderAll(); }
  async function ensureTable(b) {
    const s = effSrc(b); if (!s.id || !s.table) return null;
    const key = Studio.tkey(b, S.cfg);
    if (!S.cache[key]) S.cache[key] = derivedData(s.id, s.table, await api(`table?src=${encodeURIComponent(s.id)}&table=${encodeURIComponent(s.table)}${overQ(s.id)}`));
    return S.cache[key];
  }
  const metaOf = b => { const s = effSrc(b); return ((S.metas[s.id] || []).find(t => t.id === s.table) || { cols: [] }).cols; };

  /* ---------- modèle ---------- */
  const isData = b => ['chart', 'kpi'].includes(b.type) || (b.type === 'table' && b.mode !== 'manual');
  /* chaque bloc de données garde SA source : changer la source du panneau gauche ne touche pas aux blocs existants */
  function freeze() { S.cfg.pages.forEach(p => p.blocks.forEach(b => { if (isData(b) && !(b.src && b.src.id) && S.cfg.source.id) b.src = { id: S.cfg.source.id, table: S.cfg.source.table }; })); }
  async function setOverride(sid, tid, col, kind) {
    const o = S.cfg.overrides = S.cfg.overrides || {};
    o[sid] = o[sid] || {}; o[sid][tid] = o[sid][tid] || {};
    if (kind) o[sid][tid][col] = kind; else delete o[sid][tid][col];
    S.metas = {}; S.cache = {};
    await getMeta(sid).catch(() => { });
    for (const p of S.cfg.pages) for (const b of p.blocks) if (b.src && b.src.id) await getMeta(b.src.id).catch(() => { });
    renderAll();
  }
  const newPage = title => ({ blocks: [{ id: uid(), type: 'text', left: 40, top: 20, w: 1200, h: 50, html: `<b>${title || 'Rapport'}</b>`, fontSize: 28 }] });
  const newCfg = () => ({ client: 'Nouveau client', source: { id: '', table: '' }, report: { period: { mode: 'prevMonth' }, cumStart: '01-01', filters: [] }, pages: [newPage('Rapport – {{client}} – {{mois}}')] });
  const findBlock = id => S.cfg.pages.flatMap(p => p.blocks).find(b => b.id === id);

  function factory(type) {
    const cols = metaOf({ type: 'x' });
    const date = cols.find(c => c.type === 'date'), text = cols.find(c => c.type === 'text'), num = cols.find(c => c.type === 'numeric');
    const b = { id: uid(), type, left: 40, top: 90, w: 500, h: 300 };
    if (type === 'chart') Object.assign(b, { kind: 'xy', title: 'Titre du graphique', w: 600, h: 320, x: (date || text)?.name || '',
      gran: date ? 'month' : '', series: [{ col: num?.name || '', agg: 'sum', type: 'bar', axis: 0 }], legendPos: 'top' });
    if (type === 'kpi') Object.assign(b, { w: 220, h: 130, val: num?.name || '', agg: 'sum', title: 'Indicateur' });
    if (type === 'table') Object.assign(b, { w: 600, h: 260, mode: 'data', title: 'Tableau', limit: 10 });
    if (type === 'text') Object.assign(b, { w: 400, h: 120, html: 'Commentaires : …', fontSize: 16, card: true });
    if (type === 'image') Object.assign(b, { w: 160, h: 80 });
    if (type === 'period') Object.assign(b, { w: 420, h: 70, title: '', label: 'Période du rapport', fontSize: 20, card: true, align: 'center', pfmt: 'dates' });
    if (type === 'plan') Object.assign(b, { w: 1200, h: 420, title: '', fontSize: 11, card: true });
    if (type === 'sst') Object.assign(b, { w: 1200, h: 300, title: '', fontSize: 11, card: true, smode: 'cumul' });
    if (type === 'comment') Object.assign(b, { type: 'text', comment: true, title: 'Commentaire', w: 520, h: 170, fontSize: 14, card: true, html: '' });
    if (isData(b) && S.cfg.source.id) b.src = { id: S.cfg.source.id, table: S.cfg.source.table };
    return b;
  }

  /* ---------- période dans la barre du haut (toujours accessible) ---------- */
  const PMODES = [['prevMonth', 'Mois précédent (auto)'], ['curMonth', 'Mois en cours'], ['prevQuarter', 'Trimestre précédent'], ['prevYear', 'Année précédente'], ['custom', 'Période personnalisée'], ['none', 'Toutes les données']];
  function repaintAll() { document.querySelectorAll('#stage .blk').forEach(el => { const b = findBlock(el.dataset.id); if (b) paint(b, el); }); }
  function updTop() {
    const n = $('#crumbName'); if (n) n.textContent = (S.cfg && S.cfg.client) || 'Nouveau rapport';
    try { const P = Studio.period(S.cfg.report); const p = $('#pill'); if (p) p.textContent = P ? `${Studio.frD(P.from)} → ${Studio.frD(P.to)}` : 'Période : aucune'; } catch (e) { /* */ }
  }
  function setState(s) { const e = $('#state'); if (!e) return; e.textContent = s; e.className = 'pill ' + (s === 'Enregistré' ? 'okk' : 'wip'); }
  function periodBar() {
    const box = $('#perio'); if (!box) return; box.innerHTML = ''; updTop();
    const rep = S.cfg.report = S.cfg.report || { period: { mode: 'none' }, cumStart: '01-01', filters: [] };
    rep.period = rep.period || { mode: 'none' };
    const after = () => { repaintAll(); periodBar(); if (!S.sel) renderRight(); loadComments(); };
    const P = Studio.period(rep);
    box.append(h('label', { class: 'chk', style: 'margin-right:10px', title: 'Logo, client, période et numéro de page en bas de chaque page (PDF et HTML)' }, h('input', { type: 'checkbox', checked: !!rep.footer, onchange: e => { rep.footer = e.target.checked; renderStage(); } }), 'Pied de page SE3M'), '', h('select', { title: 'Période affichée dans tout le rapport', onchange: e => { rep.period.mode = e.target.value; after(); } }, PMODES.map(([v, l]) => h('option', { value: v, selected: (rep.period.mode || 'none') === v }, l))));
    if (rep.period.mode === 'custom') box.append(h('input', { type: 'date', value: rep.period.from || '', onchange: e => { rep.period.from = e.target.value; after(); } }), '→', h('input', { type: 'date', value: rep.period.to || '', onchange: e => { rep.period.to = e.target.value; after(); } }));
    else if (P) box.append(h('span', { class: 'hint', style: 'margin:0 0 0 6px' }, `${Studio.frD(P.from)} → ${Studio.frD(P.to)}`));
    if (P && P.cumFrom) box.append(h('span', { class: 'hint', style: 'margin:0 0 0 10px', title: 'Début du cumul : réglable dans « Période du rapport » (panneau de droite)' }, `Cumul : ${Studio.frD(P.cumFrom)} → ${Studio.frD(P.to)}`));
  }

  /* ---------- barre du haut ---------- */
  document.querySelectorAll('[data-add]').forEach(btn => btn.onclick = () => {
    const b = factory(btn.dataset.add);
    S.cfg.pages[S.pageIdx].blocks.push(b); S.sel = b.id; renderStage(); renderRight();
  });

  /* ===== Modèles de page (« Mes modèles » dans GS_StudioConfigs : titre tpl§nom ; référence = rapport ESSEC) ===== */
  const TPL_LS = 'studio-tpl-perso-v1', TPL_REF = 'ESSEC – Rapport mensuel';
  const tplLocal = () => { try { return JSON.parse(localStorage.getItem(TPL_LS) || '{}'); } catch (e) { return {}; } };
  const tplName = t => String(t || '').replace(/^[\d.\s]+/, '').replace(/\s*[–-]\s*(\{\{mois\}\}|[A-Za-zéûè]+ \d{4})\s*$/, '').replace(/\{\{mois\}\}/g, '').trim() || 'Page';
  async function tplLoad(force) {
    if (S.tpl && !force) return S.tpl;
    const T = { perso: [], ref: [] };
    const loc = tplLocal();
    let names = [];
    if (S.sp.connected) { try { names = (await api('tpls')) || []; } catch (e) { names = []; } }
    const have = new Set(names);
    if (S.sp.connected && S.sp.role === 'admin') for (const n of Object.keys(loc)) if (!have.has(n)) { try { await api('configs/' + encodeURIComponent('tpl§' + n), { method: 'PUT', body: JSON.stringify(loc[n]) }); names.push(n); have.add(n); } catch (e) { /* reste en local */ } }
    for (const n of names) { try { T.perso.push({ name: n, page: await api('configs/' + encodeURIComponent('tpl§' + n)) }); } catch (e) { /* illisible */ } }
    for (const n of Object.keys(loc)) if (!have.has(n)) T.perso.push({ name: n, page: loc[n] });
    T.perso.sort((x, y) => x.name.localeCompare(y.name, 'fr'));
    if (S.sp.connected) { try { const c = await api('configs/' + encodeURIComponent(TPL_REF)); T.ref = (c.pages || []).map((p, i) => ({ name: tplName(pageTitle(p, i)), page: p })); } catch (e) { /* rapport de référence absent */ } }
    return S.tpl = T;
  }
  function tplThumb(p) {
    const k = 84 / W, d = h('span', { class: 'tthumb', style: `width:84px;height:${Math.round(H * k)}px` });
    p.blocks.forEach(b => d.append(h('i', { style: `left:${b.left * k}px;top:${b.top * k}px;width:${Math.max(2, b.w * k)}px;height:${Math.max(2, b.h * k)}px` })));
    return d;
  }
  function tplInsert(p) {
    const c = JSON.parse(JSON.stringify(p)); (c.blocks || []).forEach(b => b.id = uid());
    const at = Math.min(S.pageIdx + 1, S.cfg.pages.length); S.cfg.pages.splice(at, 0, c); S.pageIdx = at; S.sel = null;
    renderStage(); renderRight(); goPage(at); toast('Page insérée');
  }
  async function tplSave(at, name) {
    const p = S.cfg.pages[at]; if (!p) return;
    name = String(name == null ? prompt('Nom du modèle', tplName(pageTitle(p, at))) : name || '').replace(/§/g, '').trim(); if (!name) return;
    const page = JSON.parse(JSON.stringify(p));
    try {
      if (S.sp.connected && S.sp.role === 'admin') await api('configs/' + encodeURIComponent('tpl§' + name), { method: 'PUT', body: JSON.stringify(page) });
      else { const l = tplLocal(); l[name] = page; localStorage.setItem(TPL_LS, JSON.stringify(l)); }
    } catch (e) { return toast(e.message, true); }
    toast('Modèle enregistré'); S.tpl = null; renderTpl();
  }
  async function tplDel(name) {
    try { const l = tplLocal(); if (l[name]) { delete l[name]; localStorage.setItem(TPL_LS, JSON.stringify(l)); } if (S.sp.connected) await api('configs/' + encodeURIComponent('tpl§' + name), { method: 'DELETE' }); } catch (e) { return toast(e.message, true); }
    S.tpl = null; renderTpl();
  }
  async function renderTpl() {
    const box = $('#pane-tpl'); if (!box || !S.cfg) return;
    const T = await tplLoad(); box.innerHTML = '';
    const srcs = p => [...new Set(p.blocks.map(b => b.src && b.src.id || '').filter(Boolean))].map(s => s.replace(/^0:SharePoint\//, '').replace(/\.xlsx$/, '')).join(', ');
    const card = (m, own) => {
      const c = h('div', { class: 'tcard' }, tplThumb(m.page),
        h('div', { class: 'tinfo' }, h('b', { title: m.name }, m.name), h('span', { class: 'hint' }, `${m.page.blocks.length} bloc(s)` + (srcs(m.page) ? ' · ' + srcs(m.page) : '')),
          h('div', { class: 'row', style: 'margin-top:4px' }, h('button', { class: 'sm', onclick: () => tplInsert(m.page) }, 'Insérer'),
            own ? h('button', { class: 'sm ghost', title: 'Supprimer le modèle', 'aria-label': 'Supprimer le modèle', onclick: () => { const q = h('span', { class: 'tq' }, 'Supprimer ? ', h('button', { class: 'sm dng', onclick: () => tplDel(m.name) }, 'Oui'), h('button', { class: 'sm', onclick: () => renderTpl() }, 'Non')); c.querySelector('.row').replaceWith(q); } }, '✕') : '')));
      return c;
    };
    box.append(h('button', { class: 'pri', style: 'width:100%;justify-content:center;height:auto;min-height:36px;padding:6px 12px;text-align:left', onclick: () => tplSave(S.pageIdx) }, `Enregistrer la page ${S.pageIdx + 1} comme modèle`));
    box.append(h('h3', null, 'Mes modèles'));
    if (!T.perso.length) box.append(h('p', { class: 'hint' }, 'Aucun modèle perso. Enregistre une page pour la réutiliser dans d\'autres rapports.'));
    T.perso.forEach(m => box.append(card(m, true)));
    box.append(h('h3', null, 'Rapport de référence'));
    if (!T.ref.length) box.append(h('p', { class: 'hint' }, S.sp.connected ? 'Rapport « ' + TPL_REF + ' » introuvable.' : 'Connecte SharePoint pour lire le rapport de référence.'));
    T.ref.forEach(m => box.append(card(m, false)));
  }
  $('#addPage').onclick = () => insertPage(S.pageIdx + 1);
  function insertPage(at) { at = Math.max(0, Math.min(at, S.cfg.pages.length)); S.cfg.pages.splice(at, 0, newPage('Titre de la page')); S.pageIdx = at; S.sel = null; renderStage(); renderRight(); goPage(at); }
  function goPage(i) { S.pageIdx = i; renderOutline(); const l = document.querySelectorAll('#stage .plabel')[i]; if (l) l.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  $('#delPage').onclick = () => {
    if (S.cfg.pages.length < 2 || !confirm('Supprimer cette page ?')) return;
    S.cfg.pages.splice(S.pageIdx, 1); S.pageIdx = Math.max(0, S.pageIdx - 1); S.sel = null; renderStage(); renderRight();
  };
  const setMode = pv => { S.preview = pv; document.body.classList.toggle('preview', pv); $('#prev').classList.toggle('on', pv); $('#segBuild').classList.toggle('on', !pv); S.sel = null; renderStage(); renderRight(); };
  $('#prev').onclick = () => setMode(true); $('#segBuild').onclick = () => { if (!isRo()) setMode(false); };
  /* rail + volets repliables à la main */
  const TT = { ins: 'Insérer', tpl: 'Modèles', data: 'Données', rep: 'Rapport', cli: 'Client', help: 'Aide' };
  const tab = t => { document.querySelectorAll('#rail [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === t)); document.querySelectorAll('#left .pane').forEach(p => p.hidden = p.id !== 'pane-' + t); $('#ltitle').textContent = TT[t]; document.body.classList.remove('noL'); if (t === 'tpl') renderTpl(); };
  document.querySelectorAll('#rail [data-tab]').forEach(b => b.onclick = () => tab(b.dataset.tab));
  $('#pill').onclick = () => tab('rep');
  $('#colL').onclick = () => document.body.classList.add('noL'); $('#colR').onclick = () => document.body.classList.toggle('noR');
  const ex = $('#expMenu'); $('#expBtn').onclick = e => { e.stopPropagation(); ex.hidden = !ex.hidden; }; document.addEventListener('click', () => { ex.hidden = true; });
  $('#pdf').onclick = () => { toast('Dans la fenêtre : Destination = « Enregistrer au format PDF », Marges = Aucune, cocher « Graphiques d\'arrière-plan »'); setTimeout(() => window.print(), 600); };
  $('#save').onclick = saveCfg;
  $('#html').onclick = exportHtml;
  window.addEventListener('beforeprint', () => document.querySelectorAll('#stage .pagewrap').forEach(w => { w.style.width = W + 'px'; w.style.height = H + 'px'; w.firstChild.style.transform = 'none'; }));
  window.addEventListener('afterprint', fit);
  window.addEventListener('resize', fit);
  Studio.onHl = () => repaintAll();
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') Studio.setHL(null);
    const free = !e.target.closest('input,textarea,select,[contenteditable="true"]');
    if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel && free) { deleteBlock(S.sel); e.preventDefault(); }
    const k = (e.key || '').toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'c' && S.sel && !e.altKey) {
      /* copie la carte sélectionnée, sauf si du texte est réellement sélectionné dans un champ ou une zone de texte (copie normale) */
      const sel = window.getSelection(), inField = !free, hasText = !!String(sel).trim();
      const el = e.target.closest && e.target.closest('input,textarea,select');
      if (!el && !(inField && hasText)) { copyBlock(); e.preventDefault(); }
    }
  });
  function copyBlock() { const b = curBlock(); if (!b) return toast('Sélectionne une carte d\'abord', true); S.clip = JSON.parse(JSON.stringify(b)); S.clipFresh = true; toast('Carte copiée (Ctrl+V ou bouton Coller)'); renderRight(); }
  document.addEventListener('copy', () => { S.clipFresh = false; }); window.addEventListener('blur', () => { S.clipFresh = false; }); /* une copie de texte normale reprend la main sur le Ctrl+V */
  function pasteBlock() {
    if (!S.clip || isRo()) return toast(S.clip ? 'Lecture seule' : 'Rien à coller : copie une carte d\'abord', true);
    const c = JSON.parse(JSON.stringify(S.clip)); c.id = uid(); c.left = Math.min(c.left + 20, W - 40); c.top = Math.min(c.top + 20, H - 40); S.clip.left = c.left; S.clip.top = c.top;
    S.cfg.pages[S.pageIdx].blocks.push(c); S.sel = c.id; renderStage(); renderRight();
  }
  /* images : réduites automatiquement (max 1400 px, JPEG si pas de transparence) pour que la config reste légère */
  async function shrinkImg(url, maxPx = 1400, q = 0.82) {
    try {
      if (!/^data:image\/(png|jpe?g|webp|gif|bmp)/i.test(url) || url.length < 60000) return url;
      const im = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = url; });
      const r = Math.min(1, maxPx / Math.max(im.naturalWidth, im.naturalHeight)), w = Math.max(1, Math.round(im.naturalWidth * r)), hh = Math.max(1, Math.round(im.naturalHeight * r));
      const c = document.createElement('canvas'); c.width = w; c.height = hh; const x = c.getContext('2d'); x.drawImage(im, 0, 0, w, hh);
      const d = x.getImageData(0, 0, w, hh).data; let alpha = false; for (let i = 3; i < d.length; i += 4 * 7) if (d[i] < 250) { alpha = true; break; }
      let out = alpha ? c.toDataURL('image/png') : (c.toDataURL('image/webp', q).startsWith('data:image/webp') ? c.toDataURL('image/webp', q) : c.toDataURL('image/jpeg', q));
      if (!alpha && out.length > url.length) out = c.toDataURL('image/jpeg', q);
      return out.length < url.length ? out : url;
    } catch (e) { return url; }
  }
  async function shrinkAll() {
    let n = 0, before = 0, after = 0;
    for (const p of S.cfg.pages) for (const b of p.blocks) if (b.type === 'image' && b.data) { before += b.data.length; const o = await shrinkImg(b.data, 1200, 0.78); if (o !== b.data) { b.data = o; n++; } after += b.data.length; }
    renderStage(); renderRight(); toast(n ? `${n} image(s) allégée(s) : ${Math.round(before / 1024)} Ko → ${Math.round(after / 1024)} Ko` : 'Rien à alléger');
  }
  /* Ctrl+V : image du presse-papiers (capture d'écran, logo copié…) -> bloc image ; sinon colle le bloc copié (Ctrl+C) */
  function addImageBlock(file) {
    if (!file || !S.cfg || isRo()) return;
    if (file.size > 3e6) toast('Image > 3 Mo : elle alourdit la config et les exports, préfère une version réduite', true);
    const rd = new FileReader();
    rd.onload = async () => {
      const data = await shrinkImg(rd.result), im = new Image();
      im.onload = () => {
        const r = Math.min(1, 560 / im.naturalWidth, 380 / im.naturalHeight), b = factory('image');
        Object.assign(b, { data, w: Math.max(40, Math.round(im.naturalWidth * r)), h: Math.max(30, Math.round(im.naturalHeight * r)), left: 60, top: 100, fit: 'contain' });
        S.cfg.pages[S.pageIdx].blocks.push(b); S.sel = b.id; renderStage(); renderRight(); toast('Image collée');
      };
      im.src = data;
    };
    rd.readAsDataURL(file);
  }
  document.addEventListener('paste', e => {
    if (S.preview) return;
    const inField = !!e.target.closest('input,textarea,select,[contenteditable="true"]');
    if (inField && !(S.clip && S.clipFresh)) return;  /* dans un champ : collage normal, sauf juste après « Copier la carte » */
    if (S.clip && S.clipFresh) { pasteBlock(); e.preventDefault(); return; }  /* « Copier la carte » vient d'être fait : il prime sur une image restée dans le presse-papiers */
    const img = [...(e.clipboardData ? e.clipboardData.items : [])].find(i => i.kind === 'file' && i.type.startsWith('image/'));
    if (img) { addImageBlock(img.getAsFile()); e.preventDefault(); return; }
    if (S.clip) { pasteBlock(); e.preventDefault(); }
  });
  window.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', e => { const f = e.dataTransfer && [...e.dataTransfer.files].find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); addImageBlock(f); } });

  const SP_LISTS = ['GS_Gmao_Prev', 'GS_Gmao_Corr', 'GS_Devis', 'GS_Entries', 'GS_Planning', 'GS_PlanningSst', 'GS_Clients', 'GS_Meters', 'GS_Readings'];
  const isSpId = id => /^0:SharePoint\/.+\.xlsx$/i.test(id || '');
  const fileSrcs = () => S.srcs.filter(x => !isSpId(x.id));  /* fichiers importés / dossiers : les listes SharePoint sont proposées à part */
  const spOpts = () => S.sp.connected ? SP_LISTS.map(n => ['0:SharePoint/' + n + '.xlsx', '' + n]) : S.srcs.filter(x => isSpId(x.id)).map(x => [x.id, '' + x.name.replace(/\.xlsx$/i, '')]);
  async function spFile(val) {  // liste SharePoint choisie -> relit la liste, renvoie l'id de la source
    const m = isSpId(val) ? /^0:SharePoint\/(.+)\.xlsx$/i.exec(val) : null;
    if (!m && !String(val).startsWith('sp:')) return val;
    const name = m ? m[1] : val.slice(3);
    busy('Lecture de ' + name + ' sur SharePoint…');
    try { const r = await api('sp/import?list=' + encodeURIComponent(name), { method: 'POST' }); await refreshSources(); S.metas = {}; S.cache = {}; return '0:SharePoint/' + r.file; }
    catch (e) { toast(e.message, true); return ''; } finally { busy(); }
  }
  /* ---------- annuler / rétablir (Ctrl+Z / Ctrl+Y) ---------- */
  const HI = { st: [], i: -1, t: null, busy: false };
  const hJson = () => JSON.stringify({ c: S.cfg, p: S.pageIdx });
  function histReset() { S.savedI = 0; clearTimeout(HI.t); HI.st = [hJson()]; HI.i = 0; histBtns(); setTimeout(() => { if (HI.i === 0 || (HI.i === 1 && HI.st.length === 2 && !HI.touched)) { HI.st = [hJson()]; HI.i = 0; histBtns(); } }, 700); }
  function histSnap() {
    if (HI.busy || !S.cfg) return;
    const j = hJson(); if (j === HI.st[HI.i]) return;
    HI.st = HI.st.slice(0, HI.i + 1); HI.st.push(j); if (HI.st.length > 51) HI.st.shift(); HI.i = HI.st.length - 1; histBtns();
  }
  function histBtns() { setState(HI.i === (S.savedI == null ? 0 : S.savedI) ? (S.cfgOrigin ? 'Enregistré' : 'Brouillon') : 'Modifié'); const u = $('#undo'), r = $('#redo'); if (u) u.disabled = HI.i <= 0; if (r) r.disabled = HI.i >= HI.st.length - 1; }
  function histGo(d) {
    clearTimeout(HI.t); histSnap();  // enregistre d'abord ce qui est en attente
    const n = HI.i + d; if (n < 0 || n >= HI.st.length) return;
    HI.i = n; const o = JSON.parse(HI.st[n]); S.cfg = o.c; S.pageIdx = Math.min(o.p, S.cfg.pages.length - 1);
    if (!curBlock()) S.sel = null;
    HI.busy = true; Studio.setHL(null); renderAll(); HI.busy = false; histBtns();
  }
  const histLater = () => { clearTimeout(HI.t); HI.t = setTimeout(histSnap, 350); };
  ['click', 'input', 'change', 'mouseup', 'keyup', 'drop'].forEach(ev => document.addEventListener(ev, histLater, true));
  $('#undo').onclick = () => histGo(-1); $('#redo').onclick = () => histGo(1);
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.target.closest('input,textarea,select,[contenteditable="true"]')) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { histGo(-1); e.preventDefault(); } else if (k === 'y' || (k === 'z' && e.shiftKey)) { histGo(1); e.preventDefault(); }
  });

  const esc2 = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  /* ---------- SharePoint : connexion, rôles, commentaires ---------- */
  S.sp = { connected: false, role: 'admin' };
  const commState = { recs: {}, edit: {} };
  const isRo = () => S.sp.role !== 'admin';
  function commKey() {
    const rep = S.cfg.report || {}, P = Studio.period(rep), st = rep.site && rep.site.codes && rep.site.codes.length ? ' [' + rep.site.codes.join(',') + ']' : '';
    return { rapport: (S.cfg.client || '') + st, periode: P ? P.label : 'toutes les données' };
  }
  S.commApi = {
    get: id => commState.recs[id], editing: id => !!commState.edit[id],
    edit: id => { commState.edit[id] = true; repaintComments(); },
    save: async (id, texte) => {
      const k = commKey();
      try { await api('comments', { method: 'PUT', body: JSON.stringify({ ...k, bloc: id, texte, valide: true }) }); } catch (e) { return toast(e.message, true); }
      delete commState.edit[id]; await loadComments(); toast('Commentaire enregistré');
    },
  };
  function repaintComments() { document.querySelectorAll('#stage .blk-text').forEach(el => { const b = findBlock(el.dataset.id); if (b && b.comment) paint(b, el); }); }
  async function loadComments() {
    if (!S.cfg || !S.cfg.pages.some(p => p.blocks.some(b => b.comment))) return;
    const k = commKey();
    try { commState.recs = await api('comments?rapport=' + encodeURIComponent(k.rapport) + '&periode=' + encodeURIComponent(k.periode)); } catch (e) { commState.recs = {}; }
    repaintComments();
  }
  S.loadComments = loadComments;
  function applyRole() {
    const ro = isRo(); document.body.classList.toggle('ro', ro);
    if (ro && !S.preview) { S.preview = true; document.body.classList.add('preview'); S.sel = null; }
    const cs = $('#clientSel'); cs.innerHTML = '';
    S.configs.forEach(n => cs.append(h('option', { value: n, selected: n === S.cfg.client }, n)));
    cs.onchange = () => loadCfg(cs.value);
    const b = $('#spBtn');
    b.innerHTML = ico('link') + (S.sp.connected ? `${(S.sp.user || '').split('@')[0].replace(/[<&]/g, '')} (${S.sp.role === 'admin' ? 'admin' : 'lecture + commentaires'})` : (S.sp.pending ? 'Connexion…' : 'SharePoint'));
    renderStage(); renderRight(); renderLeft();
  }
  async function refreshSp() {
    try { S.sp = await api('sp/status'); } catch (e) { S.sp = { connected: false, role: 'admin' }; }
    return S.sp;
  }
  async function spLogin() {
    if (window.WEB_API) {  // version web : fenêtre de connexion Microsoft
      try { await api('sp/login', { method: 'POST' }); } catch (e) { return toast(e.message, true); }
      await refreshSp(); toast('Connecté');
      try { const r = await api('sp/pull', { method: 'POST' }); await refreshConfigs(); } catch (e) { }
      applyRole(); loadComments(); return;
    }
    let m; try { m = await api('sp/login', { method: 'POST' }); } catch (e) { return toast(e.message, true); }
    const box = h('div', { id: 'spmsg' }, h('b', null, 'Connexion Microsoft'), h('div', null, 'Ouvre ', h('a', { href: m.url, target: '_blank' }, m.url), ' et tape le code :'),
      h('div', { style: 'font-size:22px;font-weight:700;letter-spacing:2px;margin:6px 0' }, m.code), h('div', { class: 'hint' }, 'Cette fenêtre se ferme toute seule.'));
    document.body.append(box);
    const t = setInterval(async () => {
      const s = await refreshSp();
      if (s.connected || (!s.pending && s.error)) {
        clearInterval(t); box.remove();
        if (s.error) toast('Connexion refusée : ' + s.error, true);
        else { toast('Connecté'); try { const r = await api('sp/pull', { method: 'POST' }); await refreshConfigs(); if (r.length) toast(r.length + ' config(s) récupérée(s) de SharePoint'); } catch (e) { /* liste absente */ } applyRole(); loadComments(); }
      }
    }, 2000);
  }
  $('#spBtn').onclick = async () => {
    if (S.sp.connected) { if (!confirm('Se déconnecter de SharePoint ?')) return; await api('sp/logout', { method: 'POST' }); await refreshSp(); applyRole(); }
    else spLogin();
  };

  /* ---------- rapport de départ pour un site (listes GS_Gmao_Prev / GS_Gmao_Corr) ---------- */
  async function createSiteReport(site) {
    const FP = '0:SharePoint/GS_Gmao_Prev.xlsx', FC = '0:SharePoint/GS_Gmao_Corr.xlsx';
    try {
      busy('Lecture des listes SharePoint…');
      for (const n of ['GS_Gmao_Prev', 'GS_Gmao_Corr']) await api('sp/import?list=' + n, { method: 'POST' });
      await refreshSources(); S.metas = {}; S.cache = {};
      const tp = (await getMeta(FP))[0], tc = (await getMeta(FC))[0]; busy();
      const sp = { id: FP, table: tp.id }, sc = { id: FC, table: tc.id };
      const T = (id, html, top) => ({ id: uid(), type: 'text', left: 40, top: top || 10, w: 1200, h: 50, html: `<b>${html}</b>`, fontSize: 26 });
      const kpi = (src, o) => ({ id: uid(), type: 'kpi', w: 280, h: 130, src, ...o });
      const chart = (src, o) => ({ id: uid(), type: 'chart', kind: 'xy', w: 600, h: 300, src, legendPos: 'none', ...o });
      const tbl = (src, o) => ({ id: uid(), type: 'table', mode: 'data', w: 1200, h: 280, src, limit: 15, ...o });
      const k1 = kpi(sc, { left: 40, top: 80, title: 'DI du mois', val: 'id', agg: 'count', timeCol: 'Créé le', cmp: '1' });
      const k2 = kpi(sp, { left: 340, top: 80, title: 'O.E.P. terminées', val: 'Etat', agg: 'pct', pv: 'O.E.P. terminée', timeMode: 'all', unit: '%', format: '1',
        rules: [{ op: '<', v: 80, color: '#dc2626' }, { op: 'between', v: 80, v2: 90, color: '#f59e0b' }, { op: '>', v: 90, color: '#16a34a' }] });
      const c1 = chart(sc, { left: 640, top: 80, title: 'Etat des DI du mois', x: 'Etat', timeCol: 'Créé le', series: [{ col: 'id', agg: 'count', type: 'bar', axis: 0, name: 'Nombre', labels: true }] });
      const c2 = chart(sp, { left: 40, top: 230, w: 580, h: 280, title: 'Etat des O.E.P.', x: 'Etat', timeMode: 'all', series: [{ col: 'id', agg: 'count', type: 'bar', axis: 0, name: 'Nombre', labels: true }] });
      const cm = { id: uid(), type: 'text', comment: true, title: 'Commentaire', left: 640, top: 400, w: 600, h: 270, fontSize: 14, card: true, html: '' };
      const t1 = tbl(sc, { left: 40, top: 80, title: 'DI du mois', timeCol: 'Créé le', columns: ['Référence', 'Créé le', 'Catégorie de motif', 'Motif', 'Etat'], sortCol: 'Créé le', sortDir: 'desc' });
      const t2 = tbl(sp, { left: 40, top: 380, h: 300, title: 'O.E.P. réalisées du mois', timeCol: 'Date de réalisation', columns: ['Libellé équipement', 'Nom de la gamme', 'Date de réalisation', 'Etat'], sortCol: 'Date de réalisation', sortDir: 'desc' });
      const cfg = newCfg(); cfg.client = site.label; cfg.source = sp;
      cfg.report.site = { col: 'Ensemble immobilier', codes: [site.code] };
      cfg.pages = [{ blocks: [T(0, 'Tableau de bord – {{client}} – {{mois}}'), k1, k2, c1, c2, cm] }, { blocks: [T(0, 'Détail – {{client}} – {{mois}}'), t1, t2] }];
      S.cfg = cfg; S.pageIdx = 0; S.sel = null; freeze(); Studio.setHL(null);
      renderAll(); histReset(); loadComments(); toast('Rapport créé pour ' + site.label + ' : ajuste puis Enregistrer');
    } catch (e) { busy(); toast(e.message, true); }
  }

  /* ---------- config client ---------- */
  async function refreshConfigs() { S.configs = await api('configs'); }
  async function saveCfg() {
    const name = (S.cfg.client || '').trim(); if (!name) return toast('Donne un nom au client', true);
    if ((S.configs || []).includes(name) && S.cfgOrigin !== name && !confirm('La config « ' + name + ' » existe déjà.\n\nL\'écraser avec ce rapport ?\n(Annule pour changer le nom du client et garder l\'ancienne.)')) return;
    let r; try { r = await api('configs/' + encodeURIComponent(name), { method: 'PUT', body: JSON.stringify(S.cfg) }); } catch (e) { return toast(e.message, true); }
    S.cfgOrigin = name; S.savedI = HI.i; setState('Enregistré'); updTop(); await refreshConfigs(); renderLeft(); toast('Config « ' + name + ' » enregistrée' + (S.sp.connected && r.sp ? ' · ' + r.sp : ''), /SharePoint : (?!config)/.test(r.sp || ''));
  }
  async function loadCfg(name) {
    Studio.setHL(null);
    S.cfgOrigin = name; S.cfg = await api('configs/' + encodeURIComponent(name)); S.pageIdx = 0; S.sel = null; S.cache = {}; S.metas = {}; S.cfg.source = S.cfg.source || { id: '', table: '' }; S.cfg.pages = S.cfg.pages && S.cfg.pages.length ? S.cfg.pages : [newPage('Rapport – {{client}} – {{mois}}')]; freeze();
    if (!S.cfg.report) S.cfg.report = { period: { mode: 'none' }, cumStart: '01-01', filters: [] };
    /* listes SharePoint : rechargées automatiquement à l'ouverture du rapport */
    if (S.sp.connected) {
      const ids = new Set([S.cfg.source.id]); S.cfg.pages.forEach(p => p.blocks.forEach(b => { if (b.src && b.src.id) ids.add(b.src.id); }));
      const lists = [...ids].map(i => (/^0:SharePoint\/(.+)\.xlsx$/.exec(i || '') || [])[1]).filter(Boolean);
      if (lists.length) {
        try { busy('Actualisation des listes SharePoint…'); for (const n of lists) await api('sp/import?list=' + encodeURIComponent(n), { method: 'POST' }); await refreshSources(); S.metas = {}; S.cache = {}; }
        catch (e) { toast('Listes non actualisées : ' + e.message, true); } finally { busy(); }
      }
    }
    try { await getMeta(S.cfg.source.id); } catch (e) { toast('Source introuvable : ' + S.cfg.source.id, true); S.metas[S.cfg.source.id] = []; }
    for (const p of S.cfg.pages) for (const b of p.blocks) if (b.src && b.src.id) { try { await getMeta(b.src.id); } catch (e) { /* ignoré */ } }
    renderAll(); histReset(); loadComments();
  }

  /* ---------- panneau gauche ---------- */
  async function renderLeft() {
    const L = $('#leftBody'); L.innerHTML = '';
    const cs = h('select', { onchange: e => e.target.value === '' ? (S.cfg = newCfg(), S.sel = null, S.cache = {}, renderAll(), histReset()) : loadCfg(e.target.value) },
      h('option', { value: '' }, '— nouveau client —'), S.configs.map(n => h('option', { value: n, selected: n === S.cfg.client }, n)));
    L.append(h('h3', null, 'Client / configuration'), cs,
      h('label', { class: 'f' }, 'Nom du client'), h('input', { type: 'text', value: S.cfg.client, oninput: e => S.cfg.client = e.target.value }),
      h('div', { class: 'hint' }, 'Enregistrer = sauvegarde la mise en page + la source dans configs/.'),
      h('div', { class: 'row' }, h('button', { title: 'Réduit les images collées pour alléger la config (limite SharePoint)', onclick: shrinkAll }, 'Alléger les images'), h('button', { class: 'dng', onclick: async () => { if (confirm('Supprimer la config « ' + S.cfg.client + ' » ?')) { await api('configs/' + encodeURIComponent(S.cfg.client), { method: 'DELETE' }); await refreshConfigs(); renderLeft(); } } }, 'Supprimer config')));

    if (!isRo()) {
      const lst = h('select', null, ['GS_Gmao_Prev', 'GS_Gmao_Corr', 'GS_Devis', 'GS_Entries', 'GS_Planning', 'GS_PlanningSst', 'GS_Clients', 'GS_Meters', 'GS_Readings'].map(n => h('option', { value: n }, n)));
      const imp = async name => {
        try { busy('Lecture de ' + name + ' sur SharePoint…'); const r = await api('sp/import?list=' + encodeURIComponent(name), { method: 'POST' }); await refreshSources(); S.metas = {}; S.cache = {}; busy(); await loadSource('0:SharePoint/' + r.file); if (!S.srcErr) toast(r.rows + ' lignes importées de ' + name); }
        catch (e) { busy(); toast(e.message, true); }
      };
      const siteBox = h('div');
      if (S.sp.connected) {
        const showSites = list => {
          siteBox.innerHTML = '';
          if (!list.length) { siteBox.append(h('div', { class: 'hint' }, 'Aucun site trouvé dans GS_Gmao_Prev / GS_Gmao_Corr (colonne Ensemble immobilier vide ?).'), h('button', { onclick: () => { S.sites = null; loadSites(true); } }, 'Actualiser les sites')); return; }
          const ss = h('select', null, list.map(s => h('option', { value: s.code }, `${s.label} (prév. ${s.prev} · corr. ${s.corr})`)));
          siteBox.append(h('label', { class: 'f' }, 'Créer un rapport pour un site'), ss, h('div', { class: 'row', style: 'margin-top:6px' },
            h('button', { class: 'pri', onclick: () => createSiteReport(list.find(s => s.code === ss.value)) }, 'Créer le rapport'), h('button', { onclick: () => { S.sites = null; loadSites(true); } }, 'Actualiser les sites')));
        };
        const loadSites = async fresh => { if (!S.sites) siteBox.textContent = 'Lecture des sites…'; else showSites(S.sites); try { S.sites = (S.sites && !fresh) ? S.sites : await api('sp/sites' + (fresh ? '?fresh=1' : '')); showSites(S.sites); } catch (e) { siteBox.textContent = 'Sites indisponibles : ' + e.message; } };
        loadSites();
      }
      L.append(h('h3', null, 'SharePoint'), S.sp.connected ? h('div', { class: 'hint' }, `Connecté : ${S.sp.user} (${S.sp.role})`) : h('div', { class: 'hint' }, 'Non connecté : clique sur « 🔌 SharePoint » en haut à droite.'),
        ...(S.sp.connected ? [siteBox, lst, h('div', { class: 'row', style: 'margin-top:6px' }, h('button', { onclick: () => imp(lst.value) }, '⬇ Charger la liste'),
          h('button', { onclick: async () => { try { const r = await api('sp/pull', { method: 'POST' }); await refreshConfigs(); renderLeft(); toast(r.length + ' config(s) récupérée(s)'); } catch (e) { toast(e.message, true); } } }, '↻ Configs')),
          h('div', { class: 'hint' }, 'Lit la liste SharePoint en direct (aucun fichier créé), puis elle devient la source (filtre le site avec « Site du rapport »).')] : []));
    }
    const up = h('input', { type: 'file', accept: '.xlsx,.xlsm,.xls,.csv', style: 'display:none', onchange: async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        busy('Import de ' + f.name + '…');
        const r = await api('upload?name=' + encodeURIComponent(f.name), { method: 'POST', body: await f.arrayBuffer() });
        delete S.metas[r.id]; S.cache = {}; await refreshSources(); busy();
        await loadSource(r.id); if (!S.srcErr) toast('Importé : ' + f.name);
      } catch (err) { busy(); S.srcErr = 'Import impossible : ' + err.message; renderLeft(); }
      e.target.value = '';
    } });
    const grp = {};
    fileSrcs().forEach(s => (grp[s.group] = grp[s.group] || []).push(s));
    const srcSel = h('select', { onchange: async e => loadSource(await spFile(e.target.value)) }, h('option', { value: '' }, '— choisir un fichier —'), spOpts().length ? h('optgroup', { label: 'Listes SharePoint (relues à la sélection)' }, spOpts().map(([v, l]) => h('option', { value: v, selected: v === S.cfg.source.id }, l))) : '',
      Object.entries(grp).map(([g, l]) => h('optgroup', { label: g }, l.map(s => h('option', { value: s.id, selected: s.id === S.cfg.source.id }, s.name)))));
    const metas = S.metas[S.cfg.source.id] || [];
    const tSel = h('select', { onchange: e => { freeze(); S.cfg.source.table = e.target.value; S.cache = {}; renderLeft(); renderStage(); } },
      metas.map(t => h('option', { value: t.id, selected: t.id === S.cfg.source.table }, `${t.role === 'native' ? '' : t.role === 'zone' ? '· ' : ''}${t.id} (${t.n} lignes)${t.role === 'zone' ? ' – zone secondaire / calculée' : ''}`)));
    const cur = metas.find(t => t.id === S.cfg.source.table);
    L.append(...[h('h3', null, 'Fichier à explorer / source des nouveaux blocs'), srcSel,
      h('div', { class: 'row', style: 'margin-top:6px' }, h('button', { onclick: () => up.click() }, 'Importer Excel/CSV'), h('button', { onclick: async () => { const m = /^0:SharePoint\/(.+)\.xlsx$/.exec(S.cfg.source.id || ''); if (m && S.sp.connected) { try { busy('Relecture SharePoint…'); await api('sp/import?list=' + encodeURIComponent(m[1]), { method: 'POST' }); busy(); } catch (e) { busy(); toast(e.message, true); } } S.metas = {}; S.cache = {}; await refreshSources(); await loadSource(S.cfg.source.id); } }, '↻ Rafraîchir')), up,
      S.srcErr ? h('div', { class: 'card2', style: 'border-color:#b91c1c;color:#b91c1c;margin-top:8px' }, '⚠ ', S.srcErr) : '',
      (!metas.length && S.cfg.source.id && !S.srcErr) ? h('div', { class: 'card2', style: 'margin-top:8px' }, h('b', null, 'Aucun tableau détecté dans ce fichier.'), (S.diag || []).map(l => h('div', { class: 'hint' }, l)), h('div', { class: 'hint' }, 'Un tableau = une ligne d\'en-têtes suivie d\'au moins une ligne de données, sans ligne vide au milieu.')) : '',
      metas.length ? [h('label', { class: 'f' }, 'Tableau détecté (onglet / bloc)'), tSel] : '',
      cur ? [h('label', { class: 'f' }, 'Ligne des en-têtes (n° de ligne Excel)'),
        h('div', { class: 'row' }, h('input', { type: 'number', min: 1, value: cur.hdr, style: 'width:80px', onchange: e => setHdr(cur, e.target.value) }),
          h('button', { onclick: () => setHdr(cur, '') }, 'Auto (' + cur.autoHdr + ')')), h('div', { class: 'hint' }, cur.role === 'native' ? 'Tableau Excel natif : plage exacte.' : ''),
        h('h3', null, 'Niveaux d\'une colonne (ex. localisation)'), h('div', { class: 'hint' }, 'Découpe une colonne « A, B, C » : le niveau 2 donne B. La nouvelle colonne s\'utilise partout (graphiques, tableaux, filtres).'),
        (derivedOf(S.cfg.source.id, cur.id)).map((d, i) => h('div', { class: 'card2 row', style: 'padding:4px 6px;margin:3px 0;align-items:center' }, h('span', { style: 'flex:1;font-size:12px' }, `${d.name} ← ${d.from}, niveau ${d.n}`), h('button', { class: 'dng', onclick: () => { S.cfg.derived = S.cfg.derived.filter(x => x !== d); derivedReload(); } }, '✕'))),
        (() => {
          const col = h('select', null, cur.cols.filter(c => c.kind === 'text').map(c => h('option', { value: c.name, selected: c.name === 'Localisation' }, c.name)));
          const sep = h('input', { type: 'text', value: ',', style: 'width:40px', title: 'Séparateur' }), nn = h('input', { type: 'number', min: 1, value: 2, style: 'width:50px', title: 'Niveau' });
          return h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' }, col, h('span', { class: 'hint' }, 'sép.'), sep, h('span', { class: 'hint' }, 'niveau'), nn,
            h('button', { onclick: () => { if (!col.value) return; const n = Math.max(1, +nn.value || 1), d = { src: S.cfg.source.id, table: cur.id, from: col.value, sep: sep.value || ',', n, name: col.value + ' (niv. ' + n + ')' }; S.cfg.derived = S.cfg.derived || []; if (S.cfg.derived.some(x => x.src === d.src && x.table === d.table && x.name === d.name)) return toast('Ce niveau existe déjà', true); S.cfg.derived.push(d); derivedReload(); } }, '+ Ajouter'));
        })(),
        h('h3', null, 'Formats des colonnes'), h('div', { class: 'hint' }, 'Détection automatique. Corrige si besoin : mémorisé pour ce client.'),
        cur.cols.filter(c => !derivedOf(S.cfg.source.id, cur.id).some(d => d.name === c.name)).map(c => {
          const ov = (((S.cfg.overrides || {})[S.cfg.source.id] || {})[cur.id] || {})[c.name];
          return h('div', { class: 'card2', style: 'padding:4px 6px;margin:3px 0' }, h('div', { style: 'font-size:12px;margin-bottom:2px' }, h('span', { class: 'badge ' + c.type }, ICON[c.kind] || 'abc'), ' ', c.name, ov ? ' ✎' : ''),
            h('select', { onchange: e => setOverride(S.cfg.source.id, cur.id, c.name, e.target.value) }, h('option', { value: '' }, 'Auto → ' + kindLabel(c.auto)), KINDS.map(([v, l]) => h('option', { value: v, selected: ov === v }, l))));
        })] : '',
      h('div', { class: 'hint', style: 'margin-top:12px' }, 'Dossiers lus : ' + (S.folders || []).join(' | ')),
      h('div', { class: 'hint' }, 'Ajoute un dossier synchronisé SharePoint/OneDrive dans settings.json → "folders".')].flat(Infinity));
  }
  const distinct = (t, col) => { const a = (t && t.columns[col]) || []; return [...new Set(a.filter(v => v != null && v !== '').map(String))].sort((x, y) => x.localeCompare(y, 'fr')).slice(0, 300); };
  function pvSel(obj, col, t, up) {  // valeurs comptées (cases) pour « % de lignes = … »
    const vals = distinct(t, col);
    if (obj.pv == null && vals.length) { obj.pv = [vals.find(v => /termin|clotur|clôtur|ferm/i.test(v)) || vals[0]]; up(); }
    if (!Array.isArray(obj.pv)) obj.pv = obj.pv == null ? [] : [obj.pv];
    const box = (key, v) => h('label', { class: 'chk', style: 'display:flex;gap:6px;align-items:center;margin:2px 0' },
      h('input', { type: 'checkbox', checked: (obj[key] || []).includes(v), onchange: e => { const s = new Set(obj[key] || []); e.target.checked ? s.add(v) : s.delete(v); obj[key] = [...s]; up(); } }), v);
    return h('div', null,
      h('label', { class: 'f' }, 'Valeurs à compter (cocher)'), h('div', { style: 'max-height:140px;overflow:auto' }, vals.map(v => box('pv', v))),
      h('label', { class: 'f' }, 'Valeurs prises en compte dans le total'), h('div', { class: 'hint' }, 'Rien coché = toutes les valeurs.'),
      h('div', { style: 'max-height:140px;overflow:auto' }, vals.map(v => box('pvDen', v))));
  }
  const RULE_OPS = [['<', '<'], ['<=', '≤'], ['>', '>'], ['>=', '≥'], ['between', 'entre']];
  function rulesUI(b, up, re, cols, isTable) {
    const rs = b.rules = b.rules || [];
    return det('Couleurs automatiques (seuils)', true,
      h('div', { class: 'hint' }, 'La 1re règle qui correspond gagne. Valeurs dans l\'unité affichée (80 = 80 %).'),
      ...rs.map((r, i) => h('div', { class: 'row', style: 'align-items:center;gap:4px;margin:3px 0' },
        selectEl(r, 'op', RULE_OPS, re, '<'), numI(r, 'v', 'val', up), r.op === 'between' ? numI(r, 'v2', 'et', up) : '', color(r, 'color', up),
        h('button', { class: 'dng', onclick: () => { rs.splice(i, 1); re(); } }, '×'))),
      h('div', { class: 'row' }, h('button', { onclick: () => { rs.push({ op: '<', v: 80, color: '#dc2626' }); re(); } }, '+ Règle'),
        h('button', { onclick: () => { b.rules = [{ op: '<', v: 80, color: '#dc2626' }, { op: 'between', v: 80, v2: 90, color: '#f59e0b' }, { op: '>', v: 90, color: '#16a34a' }]; re(); } }, 'Modèle rouge / orange / vert')),
      isTable ? F('Colonne concernée (vide = tous les nombres)', selectEl(b, 'ruleCol', colOpts(cols, ['numeric']), up)) : '');
  }
  function pctSuggest(b, cols, t, re) {  // bouton fixe « % d'une valeur » + suggestions pour une colonne d'état/statut
    if (!t) return '';
    const txt = cols.filter(c => c.type === 'text').map(c => ({ c: c.name, v: distinct(t, c.name) })).filter(x => x.v.length >= 2);
    if (!txt.length) return '';
    const st = x => /[eé]tat|statut/i.test(x.c) ? 1 : 0;
    const small = txt.filter(x => x.v.length <= 8).sort((a, z) => st(z) - st(a))[0], first = small || txt.sort((a, z) => st(z) - st(a))[0];
    return h('div', { class: 'card2' }, h('div', { class: 'hint' }, 'Pourcentage' + (small ? ' de « ' + small.c + ' » :' : ' :')),
      h('div', { class: 'row', style: 'flex-wrap:wrap' }, (small ? small.v : []).map(v => h('button', { onclick: () => { Object.assign(b, { val: small.c, agg: 'pct', pv: [v], pvDen: [], title: '% ' + v }); re(); } }, v)),
        h('button', { onclick: () => { Object.assign(b, { val: first.c, agg: 'pct', pv: [first.v.find(v => /termin|clotur|clôtur|ferm/i.test(v)) || first.v[0]] }); re(); } }, '% d\'une valeur…')));
  }
  function colsUI(b, cols, up) {
    const names = cols.map(c => c.name), sel = (b.columns && b.columns.length) ? b.columns.filter(n => names.includes(n)) : names.slice();
    const commit = l => { b.columns = l; up(); };
    const box = h('div', null); let drag = null;
    const row = (n, on) => {
      const r = h('div', { class: 'row', style: 'align-items:center;gap:4px;margin:2px 0', draggable: on ? 'true' : 'false' },
        h('span', { style: 'cursor:grab' }, ''),
        h('input', { type: 'checkbox', checked: on, onchange: e => { commit(e.target.checked ? [...sel, n] : sel.filter(x => x !== n)); renderRight(); } }),
        (() => {
          const ty = (cols.find(c => c.name === n) || {}).type, cf = (b.colFmt = b.colFmt || {});
          if (ty !== 'date' && ty !== 'numeric') return '';
          const key = ty === 'date' ? 'dayFmt' : 'format', opts = [['', 'format : bloc'], ...(ty === 'date' ? DAYFMT : FMT)];
          return h('select', { style: 'width:78px', title: 'Format de cette colonne', onchange: e => { const o = cf[n] = cf[n] || {}; if (e.target.value) o[key] = e.target.value; else delete o[key]; if (!Object.keys(o).length) delete cf[n]; up(); } },
            opts.map(([v, l]) => h('option', { value: v, selected: (cf[n] || {})[key] === v || (!(cf[n] || {})[key] && v === '') }, l)));
        })(),
        h('input', { type: 'text', value: (b.colNames || {})[n] || n, style: 'flex:1;min-width:0', onchange: e => { b.colNames = b.colNames || {}; if (!e.target.value || e.target.value === n) delete b.colNames[n]; else b.colNames[n] = e.target.value; up(); } }),
        on ? [h('button', { onclick: () => { const i = sel.indexOf(n); if (i > 0) { sel.splice(i - 1, 0, sel.splice(i, 1)[0]); commit(sel.slice()); renderRight(); } } }, '↑'),
          h('button', { onclick: () => { const i = sel.indexOf(n); if (i < sel.length - 1) { sel.splice(i + 1, 0, sel.splice(i, 1)[0]); commit(sel.slice()); renderRight(); } } }, '↓')] : '');
      if (on) {
        r.addEventListener('dragstart', () => { drag = n; });
        r.addEventListener('dragover', e => e.preventDefault());
        r.addEventListener('drop', e => { e.preventDefault(); if (drag && drag !== n) { const l = sel.filter(x => x !== drag); l.splice(l.indexOf(n), 0, drag); commit(l); renderRight(); } drag = null; });
      }
      return r;
    };
    box.append(...sel.map(n => row(n, true)), ...names.filter(n => !sel.includes(n)).map(n => row(n, false)));
    return box;
  }
  async function setHdr(cur, v) {
    const id = S.cfg.source.id, hr = S.cfg.hdrRows = S.cfg.hdrRows || {}, m = hr[id] = hr[id] || {}, old = m[cur.id];
    if (v === '' || v == null) delete m[cur.id]; else m[cur.id] = parseInt(v, 10);
    S.cache = {}; delete S.metas[id];
    try { await getMeta(id); } catch (e) { toast(e.message, true); if (old == null) delete m[cur.id]; else m[cur.id] = old; delete S.metas[id]; await getMeta(id).catch(() => { }); }
    renderLeft(); renderStage(); renderRight();
  }
  async function refreshSources() { const r = await api('sources'); S.srcs = r.sources; S.folders = r.folders; }
  function busy(msg) {
    let e = document.getElementById('busy');
    if (!msg) { e && e.remove(); return; }
    if (!e) { e = h('div', { id: 'busy', style: 'position:fixed;top:60px;left:50%;transform:translateX(-50%);background:#111827;color:#fff;padding:8px 16px;border-radius:8px;z-index:99' }); document.body.append(e); }
    e.textContent = msg;
  }
  async function loadSource(id) {
    freeze(); S.cfg.source.id = id; S.cache = {}; S.srcErr = ''; S.diag = [];
    busy('Lecture du fichier…');
    let m = [];
    try { m = await getMeta(id); if (!m.length) S.diag = await api('diag?src=' + encodeURIComponent(id)); }
    catch (e) { S.srcErr = e.message; delete S.metas[id]; }
    busy();
    S.cfg.source.table = m[0]?.id || '';
    renderLeft(); renderStage(); renderRight();
  }

  /* ---------- scène ---------- */
  function fit() {
    const st = $('#stage'); S.k = Math.min(1, (st.clientWidth - 40) / W);
    document.querySelectorAll('#stage .pagewrap').forEach(w => { w.style.width = W * S.k + 'px'; w.style.height = H * S.k + 'px'; w.firstChild.style.transform = `scale(${S.k})`; });
  }
  function renderStage() {
    const st = $('#stage'); st.innerHTML = ''; st.classList.add('edit');
    S.cfg.pages.forEach((p, pi) => {
      const mv = d => () => { const n = pi + d; if (n < 0 || n >= S.cfg.pages.length) return; const pg2 = S.cfg.pages; [pg2[pi], pg2[n]] = [pg2[n], pg2[pi]]; S.pageIdx = n; S.sel = null; renderStage(); renderRight(); };
      const lab = h('div', { class: 'plabel', style: `width:${W * S.k}px` }, h('button', { class: 'pmv', title: 'Monter la page', disabled: pi === 0, onclick: mv(-1) }, '↑'), h('button', { class: 'pmv', title: 'Descendre la page', disabled: pi === S.cfg.pages.length - 1, onclick: mv(1) }, '↓'), ` Page ${pi + 1}`, pi === S.pageIdx ? ' (active : les nouveaux blocs arrivent ici)' : '');
      const wrap = h('div', { class: 'pagewrap' });
      const pg = h('div', { class: 'page', style: `width:${W}px;height:${H}px`, onmousedown: e => { if (S.pageIdx !== pi) { S.pageIdx = pi; document.querySelectorAll('.plabel').forEach((l, i) => l.lastChild.textContent = i === pi ? ' (active : les nouveaux blocs arrivent ici)' : ''); renderOutline(); } if (e.target === pg) select(null); } });
      wrap.append(pg); st.append(lab, wrap);
      p.blocks.forEach(b => pg.append(blockEl(b)));
      Studio.addFooter(pg, S.cfg, pi, S.cfg.pages.length, 'logo_se3m.png');
    });
    fit(); renderOutline();
  }
  const TH = { chart: '#2e6fe8', kpi: '#9bd04c', table: '#9aa3ad', text: '#d6dae0', image: '#e0b94a', period: '#c9d36a', plan: '#4aa3d8', sst: '#4aa3d8' };
  function thumb(p) {  /* vignette : schéma de la mise en page (position et taille des blocs) */
    const k = 0.05, d = h('span', { class: 'othumb', style: `width:${W * k}px;height:${H * k}px` });
    p.blocks.forEach(b => d.append(h('i', { style: `left:${b.left * k}px;top:${b.top * k}px;width:${Math.max(2, b.w * k)}px;height:${Math.max(2, b.h * k)}px;background:${b.comment ? '#f6e58d' : (TH[b.type] || '#ccc')}` })));
    return d;
  }
  function pageTitle(p, i) {
    const t = p.blocks.find(b => b.type === 'text' && !b.comment && (b.html || '').replace(/<[^>]*>/g, '').trim());
    return t ? t.html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) : 'Page sans titre';
  }
  /* plan du rapport : liste des pages (clic = aller, glisser = réordonner, ＋ = insérer une page après) */
  function renderOutline() {
    const o = $('#outline'); if (!o || !S.cfg) return; o.innerHTML = '';
    const pgs = S.cfg.pages, ro = isRo();
    const move = (from, to) => { if (to < 0 || to >= pgs.length || from === to) return; const [x] = pgs.splice(from, 1); pgs.splice(to, 0, x); S.pageIdx = to; S.sel = null; renderStage(); renderRight(); goPage(to); };
    o.append(h('h3', null, 'Plan du rapport (' + pgs.length + ' pages)'));
    const list = h('div', { class: 'olist' });
    pgs.forEach((p, i) => {
      const row = h('div', { class: 'orow' + (i === S.pageIdx ? ' on' : ''), draggable: ro ? 'false' : 'true',
        ondragstart: e => { e.dataTransfer.setData('text/x-page', String(i)); e.dataTransfer.effectAllowed = 'move'; row.classList.add('drag'); },
        ondragend: () => row.classList.remove('drag'),
        ondragover: e => { if ([...e.dataTransfer.types].includes('text/x-page')) { e.preventDefault(); row.classList.add('over'); } },
        ondragleave: () => row.classList.remove('over'),
        ondrop: e => { const f = e.dataTransfer.getData('text/x-page'); row.classList.remove('over'); if (f !== '') { e.preventDefault(); move(+f, i); } } },
        thumb(p),
        h('span', { class: 'onum' }, String(i + 1)),
        h('span', { class: 'otit', title: pageTitle(p, i), onclick: () => goPage(i) }, pageTitle(p, i)),
        h('span', { class: 'ocnt', title: 'Nombre de blocs' }, String(p.blocks.length)),
        ro ? '' : h('span', { class: 'oact' },
          h('button', { title: 'Monter', disabled: i === 0, onclick: () => move(i, i - 1) }, '↑'),
          h('button', { title: 'Descendre', disabled: i === pgs.length - 1, onclick: () => move(i, i + 1) }, '↓'),
          h('button', { title: 'Insérer une page après celle-ci', onclick: () => insertPage(i + 1) }, '＋'),
          h('button', { title: 'Dupliquer la page', onclick: () => { const c = JSON.parse(JSON.stringify(p)); c.blocks.forEach(b => b.id = uid()); pgs.splice(i + 1, 0, c); S.pageIdx = i + 1; S.sel = null; renderStage(); renderRight(); goPage(i + 1); } }, '⧉'),
          h('button', { class: 'dng', title: 'Supprimer la page', disabled: pgs.length < 2, onclick: () => { if (!confirm('Supprimer la page ' + (i + 1) + ' ?')) return; pgs.splice(i, 1); S.pageIdx = Math.max(0, Math.min(S.pageIdx, pgs.length - 1)); S.sel = null; renderStage(); renderRight(); } }, '✕')));
      list.append(row);
    });
    o.append(list);
    if (!ro) o.append(h('div', { class: 'row' }, h('button', { onclick: () => tplSave(S.pageIdx) }, '＋ Modèle'), h('button', { onclick: () => insertPage(0) }, '＋ au début'), h('button', { onclick: () => insertPage(pgs.length) }, '＋ à la fin')));
  }
  function blockEl(b) {
    const host = h('div', { class: 'blk blk-' + b.type + (S.sel === b.id ? ' sel' : ''), 'data-id': b.id,
      style: `left:${b.left}px;top:${b.top}px;width:${b.w}px;height:${b.h}px`, onmousedown: () => select(b.id) });
    const grip = h('div', { class: 'ui grip' }, '' + ({ chart: 'Graphique', kpi: 'KPI', table: 'Tableau', text: b.comment ? 'Commentaire' : 'Texte', image: 'Image', period: 'Dates rapport', plan: 'Planning', sst: 'Planning SST' })[b.type]);
    const rz = h('div', { class: 'ui rz' });
    host.append(grip, rz);
    drag(grip, host, b, (dx, dy, ev) => { const g = ev && ev.altKey ? { l: snap(b._l + dx), t: snap(b._t + dy) } : guides(host, b, b._l + dx, b._t + dy); b.left = Math.round(g.l); b.top = Math.round(g.t); host.style.left = b.left + 'px'; host.style.top = b.top + 'px'; });
    drag(rz, host, b, (dx, dy) => { b.w = Math.max(40, snap(b._w + dx)); b.h = Math.max(30, snap(b._h + dy)); host.style.width = b.w + 'px'; host.style.height = b.h + 'px'; });
    bodyDrag(host, b);
    paint(b, host);
    return host;
  }
  /* déplacer le visuel en le saisissant n'importe où (seuil de 4 px : un simple clic reste un clic) */
  function bodyDrag(host, b) {
    host.addEventListener('pointerdown', e => {
      if (e.button !== 0 || S.preview || isRo() || e.target.closest('.ui,input,select,textarea,button,a')) return;
      if (b.type === 'text' && S.sel === b.id) return;  // bloc de texte déjà sélectionné : on écrit / sélectionne le texte
      const x0 = e.clientX, y0 = e.clientY, l0 = b.left, t0 = b.top; let on = false;
      const mv = ev => {
        const dx = ev.clientX - x0, dy = ev.clientY - y0;
        if (!on) { if (Math.hypot(dx, dy) < 4) return; on = true; select(b.id, true); document.body.style.userSelect = 'none'; host.style.cursor = 'move'; }
        const g = ev.altKey ? { l: snap(l0 + dx / S.k), t: snap(t0 + dy / S.k) } : guides(host, b, l0 + dx / S.k, t0 + dy / S.k); b.left = Math.round(g.l); b.top = Math.round(g.t); host.style.left = b.left + 'px'; host.style.top = b.top + 'px';
      };
      const up = () => {
        window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
        document.body.style.userSelect = ''; host.style.cursor = ''; clearGuides();
        if (on) { const sw = ev => { ev.stopPropagation(); ev.preventDefault(); }; window.addEventListener('click', sw, { capture: true, once: true }); setTimeout(() => window.removeEventListener('click', sw, true), 50); renderRight(); }
      };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
  }
  /* repères d'alignement type « sticker de story » : aimantation au centre de la page, aux bords/marges et aux autres blocs */
  function guides(host, b, nl, nt) {
    const pg = host.parentElement, TH = 8 / S.k, pw = pg.offsetWidth, ph = pg.offsetHeight, M = 40;
    const others = [...pg.querySelectorAll('.blk')].filter(e => e !== host).map(e => ({ l: e.offsetLeft, t: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight }));
    const pick = (pos, size, lines) => {  // lines: [valeur, type] ; on aligne bord gauche, centre ou bord droit du bloc sur chaque repère
      let best = null;
      for (const [v, kind] of lines) for (const [off, k2] of [[0, 'g'], [size / 2, 'c'], [size, 'd']]) {
        const d = Math.abs(pos + off - v); if (d <= TH && (!best || d < best.d)) best = { d, pos: v - off, line: v, kind };
      }
      return best;
    };
    const lx = [[pw / 2, 'centre'], [M, 'marge'], [pw - M, 'marge'], [0, 'bord'], [pw, 'bord']], ly = [[ph / 2, 'centre'], [M, 'marge'], [ph - M, 'marge'], [0, 'bord'], [ph, 'bord']];
    others.forEach(o => { lx.push([o.l, 'bloc'], [o.l + o.w / 2, 'bloc'], [o.l + o.w, 'bloc']); ly.push([o.t, 'bloc'], [o.t + o.h / 2, 'bloc'], [o.t + o.h, 'bloc']); });
    const bx = pick(nl, b.w, lx), by = pick(nt, b.h, ly);
    pg.querySelectorAll('.guide').forEach(e => e.remove());
    const mk = (cls, css) => pg.append(h('div', { class: 'ui guide ' + cls, style: css }));
    if (bx) mk('gv' + (bx.kind === 'centre' ? ' gc' : ''), `left:${bx.line}px`);
    if (by) mk('gh' + (by.kind === 'centre' ? ' gc' : ''), `top:${by.line}px`);
    return { l: bx ? bx.pos : nl, t: by ? by.pos : nt };
  }
  function clearGuides() { document.querySelectorAll('.guide').forEach(e => e.remove()); }
  function drag(handle, host, b, fn) {
    handle.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation(); select(b.id, true);
      const x0 = e.clientX, y0 = e.clientY; Object.assign(b, { _l: b.left, _t: b.top, _w: b.w, _h: b.h });
      const mv = ev => fn((ev.clientX - x0) / S.k, (ev.clientY - y0) / S.k, ev);
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); clearGuides(); ['_l', '_t', '_w', '_h'].forEach(k => delete b[k]); renderRight(); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
  }
  async function paint(b, host) {
    host = host || document.querySelector(`.blk[data-id="${b.id}"]`); if (!host) return;
    let t = null;
    try { t = await ensureTable(b); } catch (e) { toast(e.message, true); }
    Studio.drawBlock(host, b, t, { plans: S.plans, comm: S.commApi, editable: !S.preview, onChange: () => { }, onColumns: () => { paint(b); renderRight(); }, report: S.cfg.report, client: S.cfg.client, tk: Studio.tkey(b, S.cfg) });
  }
  function select(id, keep) {
    if (isRo()) return;
    if (S.sel === id && !keep) return;
    S.sel = id;
    document.querySelectorAll('.blk').forEach(e => e.classList.toggle('sel', e.dataset.id === id));
    if (!keep || true) renderRight();
  }
  function deleteBlock(id) {
    S.cfg.pages.forEach(p => p.blocks = p.blocks.filter(b => b.id !== id));
    S.sel = null; renderStage(); renderRight();
  }

  /* ---------- panneau droit : propriétés ---------- */
  const F = (label, input) => h('div', null, h('label', { class: 'f' }, label), input);
  function selectEl(obj, key, opts, after, def) {
    return h('select', { onchange: e => { obj[key] = e.target.value; after && after(); } },
      opts.map(o => { const [v, l, d] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, disabled: d === 'disabled', selected: String(obj[key] ?? def ?? '') === String(v) }, l); }));
  }
  const txt = (obj, key, ph, after) => h('input', { type: 'text', value: obj[key] ?? '', placeholder: ph || '', oninput: e => { obj[key] = e.target.value; after(); } });
  const numI = (obj, key, ph, after) => h('input', { type: 'number', value: obj[key] ?? '', placeholder: ph || 'auto', oninput: e => { obj[key] = e.target.value === '' ? '' : +e.target.value; after(); } });
  const chk = (obj, key, label, after, def) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: obj[key] ?? def ?? false, onchange: e => { obj[key] = e.target.checked; after(); } }), label);
  const color = (obj, key, after) => h('div', { class: 'row' }, h('input', { type: 'color', class: 'sm', value: obj[key] || '#2f6fed', oninput: e => { obj[key] = e.target.value; after(); } }), h('button', { class: 'sm', onclick: () => { delete obj[key]; after(); renderRight(); } }, 'auto'));
  const AGG = [['sum', 'Somme'], ['mean', 'Moyenne'], ['min', 'Min'], ['max', 'Max'], ['count', 'Nombre'], ['nunique', 'Nb distincts'], ['first', 'Premier'], ['last', 'Dernier'], ['pct', '% de lignes = une valeur']];
  const FMT = [['auto', 'Auto'], ['0', '0 décimale'], ['1', '1 décimale'], ['2', '2 décimales'], ['pct', '% (×100)'], ['hm', 'Durée 1 h 30'], ['hhmm', 'Durée 1:30'], ['min', 'Durée en minutes']];
  const LEG = [['top', 'Haut'], ['bottom', 'Bas'], ['right', 'Droite'], ['none', 'Masquée']];
  const det = (title, open, ...kids) => h('details', open ? { open: true } : {}, h('summary', { style: 'cursor:pointer;font-weight:600;margin:10px 0 4px' }, title), kids);

  function filtersUI(b, cols, up, t) {
    b.filters = b.filters || [];
    const card = (f, i) => {
      const c = cols.find(x => x.name === f.col), ty = c && c.type;
      const body = [];
      if (f.op) {  // ancien filtre saisi à la main : conservé tel quel
        body.push(h('div', { class: 'row' }, selectEl(f, 'op', ['=', '≠', '>', '<', '≥', '≤', 'contient', 'dans'], up, '='), txt(f, 'value', 'valeur', up)));
      } else if (ty === 'text' && t && t.columns[f.col]) {
        const cnt = new Map();
        t.columns[f.col].forEach(v => { const k = v == null ? '(vide)' : String(v); cnt.set(k, (cnt.get(k) || 0) + 1); });
        const vals = [...cnt.entries()].sort((a, b2) => b2[1] - a[1]).slice(0, 300);
        const list = h('div', { style: 'max-height:170px;overflow:auto;border:1px solid var(--line);border-radius:6px;padding:4px;background:#fff;margin-top:4px' });
        const draw = q => {
          list.innerHTML = '';
          vals.filter(([v]) => !q || v.toLowerCase().includes(q.toLowerCase())).forEach(([v, n]) => list.append(h('label', { class: 'chk' },
            h('input', { type: 'checkbox', checked: (f.vals || []).includes(v), onchange: e => { const set = new Set(f.vals || []); e.target.checked ? set.add(v) : set.delete(v); f.vals = [...set]; up(); } }), `${v} `, h('span', { class: 'hint' }, `(${n})`))));
        };
        if (vals.length > 8) body.push(h('input', { type: 'text', placeholder: 'Rechercher…', oninput: e => draw(e.target.value) }));
        draw(''); body.push(list,
          h('div', { class: 'row', style: 'margin-top:4px' }, h('button', { onclick: () => { f.vals = vals.map(x => x[0]); up(); renderRight(); } }, 'Tout cocher'), h('button', { onclick: () => { f.vals = []; up(); renderRight(); } }, 'Tout décocher')),
          h('div', { class: 'hint' }, 'Rien coché = pas de filtre.'));
      } else if (ty === 'date') {
        const ds = ((t && t.columns[f.col]) || []).filter(v => v).map(v => v.slice(0, 10)).sort();
        body.push(h('div', { class: 'hint' }, ds.length ? `Données du ${ds[0]} au ${ds[ds.length - 1]}` : ''),
          h('div', { class: 'row' }, F('Du', h('input', { type: 'date', value: f.from || '', onchange: e => { f.from = e.target.value; up(); } })), F('Au', h('input', { type: 'date', value: f.to || '', onchange: e => { f.to = e.target.value; up(); } }))));
      } else if (ty === 'numeric') {
        body.push(h('div', { class: 'row' }, F('Min', numI(f, 'min', '', up)), F('Max', numI(f, 'max', '', up))));
      }
      return h('div', { class: 'card2' }, selectEl(f, 'col', colOpts(cols), () => { delete f.vals; delete f.from; delete f.to; delete f.min; delete f.max; up(); renderRight(); }), body,
        h('button', { class: 'dng', style: 'margin-top:4px', onclick: () => { b.filters.splice(i, 1); up(); renderRight(); } }, 'Retirer'));
    };
    return h('div', null, b.filters.map(card), h('button', { onclick: () => { b.filters.push({ col: '' }); renderRight(); } }, '+ Filtre'));
  }

  /* ---------- panneau « page / rapport » : période, filtres de page, suggestions ---------- */
  const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  function addCumul(b) {
    const pg = S.cfg.pages.find(p => p.blocks.includes(b)); if (!pg) return;
    const c = JSON.parse(JSON.stringify(b));
    Object.assign(c, { id: uid(), title: (b.title || 'Graphique') + ' – cumul', timeMode: 'cumul', gran: 'month', cmpStyle: 'dash', left: b.left, top: Math.min(b.top + b.h + 20, H - c.h) });
    (c.series || []).forEach(s => { s.cum = true; s.type = 'line'; s.cmp = '1'; delete s.labels; });
    pg.blocks.push(c); S.sel = c.id; renderStage(); renderRight();
  }
  function suggestions() {
    const out = [];
    S.cfg.pages.forEach(p => p.blocks.forEach(b => {
      if (b.type !== 'chart' || (b.kind || 'xy') !== 'xy') return;
      if (metaOf(b).find(c => c.name === b.x)?.type !== 'date') return;
      const ss = b.series || [], first = ss[0] && ss[0].col;
      if (!ss.some(s => s.cum) && !p.blocks.some(o => o !== b && (o.series || []).some(s => s.cum && s.col === first))) out.push({ b, label: `Ajouter le cumul de « ${b.title || 'graphique'} » (depuis le début de cumul, avec N-1)`, run: () => addCumul(b) });
      if (!ss.some(s => s.cmp)) out.push({ b, label: `Comparer « ${b.title || 'graphique'} » à N-1`, run: () => { ss.forEach(s => s.cmp = '1'); paint(b); renderRight(); } });
    }));
    return out;
  }
  async function renderPage(R) {
    const rep = S.cfg.report = S.cfg.report || { period: { mode: 'none' }, cumStart: '01-01', filters: [] };
    rep.period = rep.period || { mode: 'none' }; rep.filters = rep.filters || [];
    const t = await ensureTable({ type: 'x' }).catch(() => null);
    if (curBlock()) return;
    const cols = metaOf({ type: 'x' });
    const all = () => { document.querySelectorAll('#stage .blk').forEach(el => { const b = findBlock(el.dataset.id); if (b) paint(b, el); }); loadComments(); };
    const P = Studio.period(rep), fr = Studio.frD;
    const [cm, cd] = (rep.cumStart || '01-01').split('-').map(Number);
    const setCum = (m, d) => { rep.cumStart = `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; all(); renderRight(); };
    const today = new Date(), iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const siteUI = () => {
      const cand = cols.filter(c => c.type === 'text');
      const guess = (cand.find(c => /immobilier|b[aâ]timent|site/i.test(c.name)) || {}).name;
      if (!rep.site) rep.site = { col: guess || '', codes: [] };
      const st = rep.site, box = h('div');
      const draw = () => {
        box.innerHTML = '';
        if (!st.col || !t || !t.columns[st.col]) { box.append(h('div', { class: 'hint' }, 'Choisis la colonne qui contient le site (ex. Ensemble immobilier).')); return; }
        const cnt = new Map();
        t.columns[st.col].forEach(v => { const k = Studio.siteCode(v); const o = cnt.get(k) || { n: 0, label: v == null ? '(vide)' : String(v) }; o.n++; cnt.set(k, o); });
        const sites = [...cnt.entries()].sort((x, y) => y[1].n - x[1].n);
        sites.forEach(([k, o]) => box.append(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: st.codes.includes(k), onchange: e => { const set = new Set(st.codes); e.target.checked ? set.add(k) : set.delete(k); st.codes = [...set]; all(); draw(); } }), `${o.label} `, h('span', { class: 'hint' }, `(${o.n})`))));
        const kept = st.codes.length ? sites.filter(([k]) => st.codes.includes(k)).reduce((a2, [, o]) => a2 + o.n, 0) : t.n;
        box.append(h('div', { class: 'hint' }, st.codes.length ? `${kept} lignes retenues sur ${t.n} (source principale).` : `Aucun site choisi : toutes les données (${t.n} lignes) sont utilisées.`));
      };
      draw();
      return h('div', null, selectEl(st, 'col', [['', '— aucune —'], ...cand.map(c => [c.name, c.name])], () => { st.codes = []; all(); draw(); }, ''), box,
        h('div', { class: 'hint' }, 'Le site est repéré par son code bâtiment (nombre en fin de libellé). Appliqué à tous les blocs ayant cette colonne ; l\'export HTML ne contient que ce site.'));
    };
    R.append(h('h3', null, 'Site du rapport'), siteUI(),
      h('h3', null, 'Période du rapport'),
      selectEl(rep.period, 'mode', PMODES, () => { all(); periodBar(); renderRight(); }, 'none'),
      rep.period.mode === 'custom' ? h('div', { class: 'row' }, F('Du', h('input', { type: 'date', value: rep.period.from || '', onchange: e => { rep.period.from = e.target.value; all(); periodBar(); renderRight(); } })), F('Au', h('input', { type: 'date', value: rep.period.to || '', onchange: e => { rep.period.to = e.target.value; all(); periodBar(); renderRight(); } }))) : '',
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!rep.refDate, onchange: e => { if (e.target.checked) rep.refDate = iso; else delete rep.refDate; all(); renderRight(); } }), 'Figer la date de référence (sinon : aujourd\'hui)'),
      rep.refDate ? h('input', { type: 'date', value: rep.refDate, onchange: e => { rep.refDate = e.target.value || iso; all(); renderRight(); } }) : '',
      h('label', { class: 'f' }, 'Début du cumul (année civile par défaut : 1er janvier)'),
      h('div', { class: 'row' }, h('input', { type: 'number', min: 1, max: 31, value: cd, onchange: e => setCum(cm, +e.target.value || 1) }),
        h('select', { onchange: e => setCum(+e.target.value, cd) }, MOIS.map((m, i) => h('option', { value: i + 1, selected: i + 1 === cm }, m)))),
      h('div', { class: 'hint' }, P ? `Période : ${fr(P.from)} → ${fr(P.to)} · Cumul : ${fr(P.cumFrom)} → ${fr(P.to)} · N = ${P.N}` : 'Aucune période : toutes les données sont affichées.'),
      h('div', { class: 'hint' }, 'Dans les textes et titres : {{mois}}, {{periode}}, {{annee}}, {{cumul}}, {{client}} (remplacés en Aperçu / export).'),
      h('h3', null, 'Filtres de la page'),
      h('div', { class: 'hint' }, 'S\'appliquent à tous les blocs qui ont cette colonne.'),
      filtersUI(rep, cols, all, t));
    const sg = suggestions();
    R.append(h('h3', null, 'Suggestions'), ...(sg.length ? sg.map(x => h('div', { class: 'card2' }, x.label, h('div', { style: 'margin-top:4px' }, h('button', { onclick: x.run }, 'Appliquer')))) : [h('div', { class: 'hint' }, 'Aucune pour le moment : elles apparaissent pour les graphiques ayant une colonne date en axe X.')]),
      h('h3', null, 'Aide'), h('div', { class: 'hint' }, 'Clique un bloc pour le régler. Barre verte = déplacer, poignée ronde = redimensionner, Suppr = supprimer.'));
  }

  async function renderRight() {
    const R = $('#rightBody'); R.innerHTML = '';
    const tok = S.rtok = (S.rtok || 0) + 1;
    const b = curBlock();
    if (!b) return renderPage(R);
    const s = effSrc(b); try { await getMeta(s.id); } catch (e) { /* */ }
    const t = isData(b) ? await ensureTable(b).catch(() => null) : null;
    if (S.sel !== b.id || tok !== S.rtok) return;
    const cols = metaOf(b), up = () => paint(b);
    const re = () => { paint(b); renderRight(); };
    R.append(h('h3', null, ({ chart: 'Graphique', kpi: 'KPI', table: 'Tableau', text: 'Zone de texte', image: 'Image', period: 'Dates rapport', plan: 'Planning présence', sst: 'Planning SST' })[b.type]));
    R.append(F('Titre', txt(b, 'title', '', up)));
    if (isData(b)) {  // source propre à CE bloc (n'affecte jamais les autres)
      const src = b.src = (b.src && b.src.id) ? b.src : { id: S.cfg.source.id, table: S.cfg.source.table };
      R.append(h('h3', null, 'Source de ce bloc'),
        selectEl(src, 'id', [['', '— choisir un fichier —'], ...fileSrcs().map(x => [x.id, x.name]), ...spOpts()], async () => { src.id = await spFile(src.id); const m = await getMeta(src.id).catch(() => []); src.table = m[0]?.id || ''; S.cache = {}; re(); }),
        selectEl(src, 'table', (S.metas[src.id] || []).map(x => [x.id, `${x.id} (${x.n} lignes)`]), () => { re(); }));
    }

    if (b.type === 'chart') {
      R.append(F('Type de graphique', selectEl(b, 'kind', [['xy', 'Courbes / barres / aires / points'], ['pie', 'Camembert / donut'], ['gauge', 'Jauge']], re, 'xy')));
      if (b.kind === 'pie') {
        R.append(F('Catégorie', selectEl(b, 'cat', colOpts(cols), up)), F('Valeur (vide = nombre de lignes)', selectEl(b, 'val', colOpts(cols, ['numeric']), up)),
          F('Agrégat', selectEl(b, 'agg', AGG, up, 'sum')), chk(b, 'donut', 'Donut (trou au centre)', up, true), F('Top N (reste = « Autres »)', numI(b, 'topN', '', up)), chk(b, 'showValues', 'Étiquettes', up, true), F('Taille des étiquettes', numI(b, 'labelSize', '12', up)),
          F('Contenu de l\'étiquette', selectEl(b, 'pieLabel', [['', 'Nom + %'], ['pct', '% seul'], ['val', 'Valeur seule'], ['name', 'Nom seul'], ['nameval', 'Nom + valeur'], ['valpct', 'Valeur + %'], ['all', 'Nom + valeur (%)']], up, '')),
          F('Format de la valeur', selectEl(b, 'labelFmt', [['', 'Comme le graphique'], ...FMT], up, '')), F('Unité de la valeur (- = aucune)', txt(b, 'labelUnit', 'ex. h, €', up)));
      } else if (b.kind === 'gauge') {
        R.append(F('Valeur', selectEl(b, 'val', colOpts(cols, ['numeric']), up)), F('Agrégat', selectEl(b, 'agg', AGG, up, 'sum')),
          h('div', { class: 'row' }, F('Min', numI(b, 'min', '0', up)), F('Max', numI(b, 'max', '100', up))), F('Couleur', color(b, 'color', up)), F('Unité', txt(b, 'unit', 'ex. kWh', up)));
      } else {
        const isDateX = cols.find(c => c.name === b.x)?.type === 'date';
        R.append(F('Axe X', selectEl(b, 'x', colOpts(cols), re)));
        if (cols.find(c => c.name === b.x)?.type === 'date') R.append(F('Regroupement dates', selectEl(b, 'gran', GRANS, up)));
        if (cols.find(c => c.name === b.x)?.type === 'date' || cols.find(c => c.name === b.x)?.type === 'numeric') R.append(F('Ordre chronologique', selectEl(b, 'timeSort', [['asc', 'Ancien → récent'], ['desc', 'Récent → ancien']], up, 'asc')));
        if (isDateX) R.append(F('Format des mois', selectEl(b, 'dateFmt', [['long', 'janvier 2025'], ['short', 'janv. 25'], ['num', '01/2025'], ['mono', 'janv.']], up, 'long')),
          F('Format des jours', selectEl(b, 'dayFmt', DAYFMT, up, 'full')));
        R.append(F('Une série par… (optionnel)', selectEl(b, 'splitBy', colOpts(cols, ['text']), up)), h('h3', null, 'Séries (superposables)'));
        (b.series = b.series || []).forEach((sr, i) => R.append(h('div', { class: 'card2' },
          selectEl(sr, 'col', colOpts(cols, ['numeric']), up),
          h('div', { class: 'row', style: 'margin-top:4px' }, selectEl(sr, 'type', [['bar', 'Barres'], ['line', 'Courbe'], ['area', 'Aire'], ['scatter', 'Points']], up, 'bar'), selectEl(sr, 'agg', AGG, re, 'sum')),
          sr.agg === 'pct' ? pvSel(sr, sr.col, t, up) : '',
          h('div', { class: 'row', style: 'margin-top:4px' }, selectEl(sr, 'axis', [[0, 'Axe gauche'], [1, 'Axe droit']], () => { sr.axis = +sr.axis; re(); }, 0), color(sr, 'color', up)),
          txt(sr, 'name', 'Nom dans la légende', up),
          chk(sr, 'labels', 'Étiquettes de données', re, b.showValues),
          (sr.labels ?? b.showValues) ? h('div', { class: 'row' }, numI(sr, 'labelSize', 'taille', up), selectEl(sr, 'labelPos', [['top', 'Dessus'], ['inside', 'Dedans'], ['bottom', 'Dessous']], up, 'top'), color(sr, 'labelColor', up)) : '',
          (sr.labels ?? b.showValues) ? h('div', { class: 'row' }, F('Unité de l\'étiquette (- = aucune)', txt(sr, 'labelUnit', 'ex. h, €, %', up)), F('Format', selectEl(sr, 'labelFmt', [['', 'Comme le graphique'], ...FMT], up, ''))) : '',
          chk(sr, 'share', 'En % du total de la série (valeur ÷ somme des valeurs affichées)', re, false),
          isDateX ? h('div', { class: 'row' }, chk(sr, 'cum', 'Cumuler', up), selectEl(sr, 'cmp', [['', 'Sans comparaison'], ['1', 'vs N-1'], ['2', 'vs N-2']], re, '')) : '',
          h('button', { class: 'dng', style: 'margin-top:4px', onclick: () => { b.series.splice(i, 1); re(); } }, 'Retirer la série'))));
        R.append(h('button', { onclick: () => { b.series.push({ col: '', agg: 'sum', type: 'line', axis: 0 }); renderRight(); } }, '+ Série'));
        if (b.series.some(x => x.cmp)) R.append(F('Style de la comparaison N-1', selectEl(b, 'cmpStyle', [['dash', 'Courbe pointillée'], ['bar', 'Barres claires groupées']], up, 'dash')));
        if (isDateX) R.append(h('button', { style: 'margin-top:6px', onclick: () => addCumul(b) }, 'Ajouter le graphique de cumul + N-1'));
        R.append(det('Axes & mise en forme', true,
          chk(b, 'stack', 'Empiler barres/aires', up), chk(b, 'smooth', 'Courbes lissées', up), chk(b, 'gridLines', 'Grille', up, true),
          F('Tri des catégories', selectEl(b, 'sort', [['', 'Ordre du fichier'], ['desc', 'Valeur ↓'], ['asc', 'Valeur ↑'], ['alpha', 'A → Z'], ['alphaDesc', 'Z → A']], up)), F('Top N', numI(b, 'topN', '', up)),
          F('Titre axe X', txt(b, 'xTitle', '', up)), F('Titre axe Y', txt(b, 'yTitle', '', up)), F('Titre axe droit', txt(b, 'y2Title', '', up)),
          h('div', { class: 'row' }, F('Y min', numI(b, 'yMin', '', up)), F('Y max', numI(b, 'yMax', '', up))),
          h('div', { class: 'row' }, F('Y2 min', numI(b, 'y2Min', '', up)), F('Y2 max', numI(b, 'y2Max', '', up))),
          F('Rotation libellés X (°, vide = auto)', numI(b, 'rotateX', 'auto', up)),
          F('Longueur max libellés X (0 = pas de coupe, défaut 18)', numI(b, 'xMaxLen', '18', up))));
      }
      R.append(rulesUI(b, up, re, cols));
      R.append(det('Légende, format, texte', false, F('Légende', selectEl(b, 'legendPos', LEG, up, 'top')), F('Format des nombres', selectEl(b, 'format', FMT, up, 'auto')),
        F('Unité', txt(b, 'unit', 'kWh, m³, €…', up)), F('Taille du texte', numI(b, 'fontSize', '12', up))));
    }
    if (b.type === 'kpi') {
      R.append(F('Valeur', selectEl(b, 'val', colOpts(cols, ['numeric']), re)), F('Agrégat', selectEl(b, 'agg', AGG, re, 'sum')), b.agg === 'pct' ? pvSel(b, b.val, t, up) : pctSuggest(b, cols, t, re), F('Comparer à', selectEl(b, 'cmp', [['', 'Aucune'], ['1', 'N-1'], ['2', 'N-2']], up, '')), F('Sous-titre', txt(b, 'sub', '', up)),
        F('Unité', txt(b, 'unit', '', up)), F('Format', selectEl(b, 'format', FMT, up, 'auto')), F('Taille valeur (px)', numI(b, 'fontSize', '40', up)), F('Couleur', color(b, 'color', up)), rulesUI(b, up, re, cols));
    }
    if (b.type === 'table') {
      R.append(F('Type de tableau', selectEl(b, 'mode', [['data', 'Données (colonnes de la source)'], ['manual', 'Texte libre (synthèses, astreintes, suivis…)']], () => { if (b.mode === 'manual' && !b.cells) b.cells = [['Colonne 1', 'Colonne 2'], ['', ''], ['', '']]; re(); }, 'data')));
      if (b.mode === 'manual') {
        const cells = b.cells = b.cells || [['Colonne 1', 'Colonne 2'], ['', ''], ['', '']];
        R.append(h('div', { class: 'row' }, h('button', { onclick: () => { cells.push(cells[0].map(() => '')); re(); } }, '+ Ligne'), h('button', { onclick: () => { if (cells.length > 1) cells.pop(); re(); } }, '− Ligne')),
          h('div', { class: 'row', style: 'margin-top:4px' }, h('button', { onclick: () => { cells.forEach(r => r.push('')); re(); } }, '+ Colonne'), h('button', { onclick: () => { if (cells[0].length > 1) cells.forEach(r => r.pop()); re(); } }, '− Colonne')),
          chk(b, 'header', 'Première ligne = en-tête', up, true), F('Taille du texte', numI(b, 'fontSize', '13', up)), h('div', { class: 'hint' }, 'Clique dans une cellule du tableau pour la saisir.'));
      } else {
        R.append(h('label', { class: 'f' }, 'Colonnes (cocher, glisser ⠿ pour l\'ordre, renommer)'), colsUI(b, cols, up),
          F('Regrouper par (optionnel)', selectEl(b, 'groupBy', colOpts(cols), up)), b.groupBy ? F('Puis par (optionnel)', selectEl(b, 'groupBy2', colOpts(cols), up)) : '', b.groupBy ? chk(b, 'addCount', 'Ajouter une colonne « Nombre » (nb de lignes par groupe)', up, false) : '', F('Si date : regrouper par', selectEl(b, 'gran', GRANS, up)), F('Agrégat des colonnes numériques', selectEl(b, 'agg', AGG, up, 'sum')),
          h('div', { class: 'row' }, F('Trier par', selectEl(b, 'sortCol', [...colOpts(cols), ...(b.groupBy && b.addCount ? [['__n', 'Nombre']] : [])], up)), F('Sens', selectEl(b, 'sortDir', [['asc', '↑'], ['desc', '↓']], up, 'asc'))),
          F('Nombre de lignes max', numI(b, 'limit', '20', up)), rulesUI(b, up, re, cols, true), F('Format des dates', selectEl(b, 'dayFmt', DAYFMT, up, 'full')), F('Format des mois (si regroupé)', selectEl(b, 'dateFmt', [['long', 'janvier 2025'], ['short', 'janv. 25'], ['num', '01/2025'], ['mono', 'janv.']], up, 'long')), F('Format nombres', selectEl(b, 'format', FMT, up, 'auto')), F('Taille du texte', numI(b, 'fontSize', '13', up)));
      }
    }
    if (b.type === 'text' && b.comment) {
      R.append(h('div', { class: 'hint' }, 'Zone de commentaire : le texte est saisi dans le rapport (Valider / Modifier), enregistré par rapport + période + site dans SharePoint (GS_StudioComments), visible de tous.'),
        F('Taille (px)', numI(b, 'fontSize', '14', up)), F('Fond', color(b, 'bg', up)), chk(b, 'card', 'Encadré', up, true));
    } else if (b.type === 'text') {
      const cmd = (c, l) => h('button', { onmousedown: e => { e.preventDefault(); document.execCommand(c); const el = document.querySelector(`.blk[data-id="${b.id}"] .bbody`); b.html = el.innerHTML; } }, l);
      R.append(h('div', { class: 'row' }, cmd('bold', 'G'), cmd('italic', 'I'), cmd('insertUnorderedList', '• Liste')),
        h('div', { class: 'hint' }, 'Clique dans le bloc pour écrire directement.'),
        F('Taille (px)', numI(b, 'fontSize', '16', up)), F('Alignement', selectEl(b, 'align', [['left', 'Gauche'], ['center', 'Centré'], ['right', 'Droite']], up, 'left')),
        F('Couleur du texte', color(b, 'color', up)), F('Fond', color(b, 'bg', up)), chk(b, 'card', 'Encadré', up, false));
    }
    if (b.type === 'plan' || b.type === 'sst') {
      const kd = b.type === 'sst' ? 'sst' : 'planning', map = (S.plans && S.plans[b.type]) || {}, auto = Studio.planPick(map, b, { report: S.cfg.report });
      R.append(h('div', { class: 'hint' }, b.type === 'sst' ? 'Planning des sous-traitants (liste GS_PlanningSst) : semaines P / F / R. Redimensionne le bloc comme les autres.' : 'Planning de présence (liste GS_Planning) : le mois de la période du rapport. Redimensionne le bloc comme les autres.'),
        F('Site du planning', h('select', { onchange: e => { b.psite = e.target.value; up(); } }, h('option', { value: '' }, 'Auto (site du rapport)' + (auto ? ' → ' + auto : '')), ...Object.keys(map).sort().map(k => h('option', { value: k, selected: b.psite === k }, k)))),
        h('button', { onclick: async () => { await loadPlans(true); renderRight(); repaintAll(); } }, 'Recharger depuis SharePoint'),
        b.type === 'sst' ? F('Semaines affichées', selectEl(b, 'smode', [['cumul', 'Depuis le début de cumul jusqu\'à la fin de période'], ['year', 'Toute l\'année'], ['period', 'Semaines de la période seulement']], up, 'cumul')) : '',
        F('Taille du texte (px)', numI(b, 'fontSize', '11', up)), F('Fond', color(b, 'bg', up)), chk(b, 'card', 'Encadré', up, true));
    }
    if (b.type === 'period') {
      R.append(h('div', { class: 'hint' }, 'Affiche la période du rapport (réglée dans la barre du haut) : mois, dates ou les deux. Se met à jour tout seul.'),
        F('Libellé (vide = aucun)', txt(b, 'label', 'Période du rapport', up)),
        F('Affichage', selectEl(b, 'pfmt', [['dates', '01/11/2026 → 30/11/2026'], ['mois', 'novembre 2026'], ['both', 'novembre 2026 (01/11 → 30/11)'], ['cumul', 'Cumul : du 01/01/2026 au 30/11/2026']], up, 'dates')),
        F('Taille (px)', numI(b, 'fontSize', '20', up)), F('Alignement', selectEl(b, 'align', [['left', 'Gauche'], ['center', 'Centré'], ['right', 'Droite']], up, 'center')),
        F('Couleur du texte', color(b, 'color', up)), F('Fond', color(b, 'bg', up)), chk(b, 'card', 'Encadré', up, true));
    }
    if (b.type === 'image') {
      R.append(F('Fichier (logo…)', h('input', { type: 'file', accept: 'image/*', onchange: e => { const f = e.target.files[0]; if (!f) return; if (f.size > 1.5e6) toast('Image > 1,5 Mo : préfère un logo léger', true); const r = new FileReader(); r.onload = async () => { b.data = await shrinkImg(r.result); up(); }; r.readAsDataURL(f); } })),
        F('Ajustement', selectEl(b, 'fit', [['contain', 'Contenu entier'], ['cover', 'Remplir']], up, 'contain')));
    }
    if (['chart', 'kpi', 'table'].includes(b.type) && !(b.type === 'table' && b.mode === 'manual')) {
      const P0 = Studio.period(S.cfg.report);
      R.append(det('Période', true, h('div', { class: 'hint' }, P0 ? `Page : ${Studio.frD(P0.from)} → ${Studio.frD(P0.to)}` : 'Page : toutes les données'),
        h('button', { onclick: () => select(null) }, 'Modifier la période de la page'),
        F('Période de CE bloc', selectEl(b, 'timeMode', [['', 'Celle de la page'], ['cumul', 'Cumul (depuis le début de cumul)'], ['all', 'Toutes les données'], ['custom', 'Personnalisée pour ce bloc']], re, '')),
        b.timeMode === 'cumul' && P0 ? h('div', { class: 'hint' }, `Cumul : ${Studio.frD(P0.cumFrom)} → ${Studio.frD(P0.to)} (début modifiable : clique dans le vide, panneau « Période du rapport »)`) : '',
        b.timeMode === 'custom' ? h('div', { class: 'row' }, F('Du', h('input', { type: 'date', value: b.timeFrom || '', onchange: e => { b.timeFrom = e.target.value; up(); } })), F('Au', h('input', { type: 'date', value: b.timeTo || '', onchange: e => { b.timeTo = e.target.value; up(); } }))) : '',
        F('Colonne de date utilisée', selectEl(b, 'timeCol', [['', '— auto —'], ...cols.filter(c => c.type === 'date').map(colLabel)], up, ''))));
      R.append(det('Filtres', true, filtersUI(b, cols, up, t)));

    }
    if (b.type !== 'text' || true) R.append(det('Position & style', false, h('div', { class: 'row' }, F('X', numI(b, 'left', '', mv)), F('Y', numI(b, 'top', '', mv))), h('div', { class: 'row' }, F('Largeur', numI(b, 'w', '', mv)), F('Hauteur', numI(b, 'h', '', mv))),
      chk(b, 'card', 'Cadre', () => up(), ['text', 'image'].includes(b.type) ? false : true)));
    function mv() { const host = document.querySelector(`.blk[data-id="${b.id}"]`); Object.assign(host.style, { left: b.left + 'px', top: b.top + 'px', width: b.w + 'px', height: b.h + 'px' }); }
    R.append(h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { onclick: () => { const c = JSON.parse(JSON.stringify(b)); c.id = uid(); c.left += 20; c.top += 20; S.cfg.pages[S.pageIdx].blocks.push(c); S.sel = c.id; renderStage(); renderRight(); } }, 'Dupliquer'),
      h('button', { onclick: copyBlock }, 'Copier'), h('button', { onclick: pasteBlock, disabled: !S.clip }, 'Coller'),
      h('button', { class: 'dng', onclick: () => deleteBlock(b.id) }, 'Supprimer')));
  }

  /* ---------- export HTML autonome ---------- */
  async function exportHtml() {
    const tables = {}, used = {};
    for (const p of S.cfg.pages) for (const b of p.blocks) {
      if (!['chart', 'kpi', 'table'].includes(b.type) || (b.type === 'table' && b.mode === 'manual')) continue;
      const t = await ensureTable(b); if (!t) continue;
      const k = Studio.tkey(b, S.cfg), u = Studio.usedCols(b);
      const all = b.type === 'table' && !(b.columns && b.columns.length);
      used[k] = used[k] === 'all' || all ? 'all' : new Set([...(used[k] || []), ...u]);
      tables[k] = t;
    }
    const out = {}, pageCols = new Set([...((S.cfg.report || {}).filters || []).map(f => f.col), ((S.cfg.report || {}).site || {}).col]);
    for (const [k, t] of Object.entries(tables)) {
      const names = used[k] === 'all' ? Object.keys(t.columns) : Object.keys(t.columns).filter(c => used[k].has(c) || t.types[c] === 'date' || pageCols.has(c));
      const st = (S.cfg.report || {}).site, keep = st && st.codes && st.codes.length && t.columns[st.col] ? [...Array(t.n).keys()].filter(i => st.codes.includes(Studio.siteCode(t.columns[st.col][i]))) : null;
      const colOf = c => keep ? keep.map(i => t.columns[c][i]) : t.columns[c];
      out[k] = { n: keep ? keep.length : t.n, columns: Object.fromEntries(names.map(c => [c, colOf(c)])), types: Object.fromEntries(names.map(c => [c, t.types[c]])) };
    }
    const [css, ech, rnd] = await Promise.all(['style.css', 'vendor/echarts.min.js', 'render.js'].map(u => fetch(u).then(r => r.text())));
    const j = o => JSON.stringify(o).replace(/</g, '\\u003c');
    const cfg = JSON.parse(JSON.stringify(S.cfg));
    if (cfg.report && cfg.report.footer) { try { const bl = await (await fetch('logo_se3m.png')).blob(); cfg._logo = await new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(bl); }); } catch (e) { } }
    cfg._plans = { plan: {}, sst: {} };
    S.cfg.pages.forEach(p => p.blocks.forEach(b => { if (b.type === 'plan' || b.type === 'sst') { const m = (S.plans || {})[b.type] || {}, k = Studio.planPick(m, b, { report: S.cfg.report }); if (k) cfg._plans[b.type][k] = m[k]; } }));
    cfg.pages.forEach(p => p.blocks.forEach(b => { if (b.comment) { const r = commState.recs[b.id]; b.comment = false; b.html = r && r.texte ? esc2(r.texte).replace(/\n/g, '<br>') : ''; } }));
    const nw = new Date();  // la période est figée à la date d'export : le fichier ne change plus
    if (cfg.report && cfg.report.period && cfg.report.period.mode !== 'none' && !cfg.report.refDate) cfg.report.refDate = `${nw.getFullYear()}-${String(nw.getMonth() + 1).padStart(2, '0')}-${String(nw.getDate()).padStart(2, '0')}`;
    const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${(S.cfg.client || 'Rapport').replace(/</g, '')}</title><style>${css}
.noprint{position:fixed;top:8px;right:8px;z-index:9}@media print{.noprint{display:none}}body{padding:6px 0}</style></head><body>
<button class="noprint" onclick="print()">Imprimer / PDF</button><div id="r"></div>
<script>${ech.replace(/<\/script/gi, '<\\/script')}<\/script><script>${rnd}<\/script>
<script>Studio.mountReport(document.getElementById('r'),${j(cfg)},${j(out)},echarts)<\/script></body></html>`;
    const a = h('a', { href: URL.createObjectURL(new Blob([html], { type: 'text/html' })), download: `rapport_${(S.cfg.client || 'client').replace(/[^\w-]+/g, '_')}.html` });
    document.body.append(a); a.click(); a.remove(); toast('Rapport HTML exporté (' + Math.round(html.length / 1024) + ' Ko)');
  }

  /* ---------- plannings SharePoint ---------- */
  async function loadPlans(fresh) {
    try { S.plans = await api('sp/plannings' + (fresh ? '?fresh=1' : '')); } catch (e) { S.plans = S.plans || {}; if (fresh) toast(e.message, true); }
    repaintAll();
  }

  /* ---------- démarrage ---------- */
  function renderAll() { periodBar(); renderLeft(); renderStage(); renderRight(); }
  (async function init() {
    S.cfg = newCfg();
    api('sp/sites').then(r => { S.sites = r; }).catch(() => { });
    loadPlans();  // sites préchargés en parallèle
    try { await Promise.all([refreshSources(), refreshConfigs()]); } catch (e) { toast(e.message, true); }
    renderAll(); histReset();  // l'outil s'ouvre tout de suite, SharePoint est vérifié ensuite en arrière-plan
    refreshSp().then(() => { if (S.sp.connected) { applyRole(); if (isRo() && S.configs.length) loadCfg(S.configs[0]); } }).catch(() => { });
  })();
  window.S = S; // debug
})();
