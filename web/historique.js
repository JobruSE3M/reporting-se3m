/* Import d'un historique d'événements (faits marquants, informations, astreintes, sous-traitants)
   vers la liste SharePoint GS_Entries, au format exact de l'application GSite.
   Successeur de l'outil « Fusion historique » (FusionData.py) : même logique colonne source -> colonne cible,
   valeurs fixes et correspondances mémorisées, mais la sortie est GS_Entries.
   Sécurité : contrôle complet avant envoi, AJOUT seulement (rien n'est modifié ni supprimé dans SharePoint),
   doublons déjà présents ignorés, envoi réservé aux admins et confirmé. */
(() => {
  const api = window.StudioAPI || (async (p, o) => { const r = await fetch('/api/' + p, o); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; });
  const TYPES = ['Fait marquant', 'Information', 'Astreinte', 'Sous-traitant'];
  const FIELDS = [  // [nom SharePoint, libellé, sorte, alias (en-têtes connus : anciens tableaux, FusionData, export GSite)]
    ['DateDebut', 'Date début', 'date', ['date debut', 'date de debut', 'date d appel', 'date d intervention', 'date', 'datedebut']],
    ['DateFin', 'Date fin', 'date', ['date fin', 'date de fin', 'datefin']],
    ['Client', 'Client', 'client', ['client', 'site', 'client site']],
    ['Localisation', 'Localisation', 'text', ['localisation', 'batiment', 'lieu', 'emplacement']],
    ['EntryType', 'Type', 'type', ['type', 'information fait marquant', 'fait marquant information', 'entrytype', 'type d evenement', 'source']],
    ['Operations', 'Opérations', 'text', ['operations', 'operation', 'symptome', 'nature des travaux', 'objet', 'description']],
    ['Actions', 'Actions', 'text', ['actions', 'actions menees', 'compte rendu', 'descriptif des actions menees', 'action']],
    ['Commentaire', 'Commentaire', 'text', ['commentaire', 'commentaires', 'remarque', 'remarques']],
    ['Impact', 'Impact énergétique (Oui/Non)', 'impact', ['impact', 'impact energetique']],
    ['CRI', 'N° CRI', 'text', ['cri', 'n cri', 'numero cri', 'no cri']],
    ['Intervenant', 'Intervenant', 'text', ['intervenant', 'technicien']],
    ['LotTechnique', 'Lot technique', 'text', ['lot tech', 'lot technique', 'lottechnique']],
    ['HeureAppel', "Heure d'appel", 'time', ['h appel', 'heure d appel', 'heureappel', 'heure appel']],
    ['HeureArrivee', "Heure d'arrivée", 'time', ['h arrivee', 'heure d arrivee', 'heurearrivee', 'heure arrivee']],
    ['HeureDepart', 'Heure de départ', 'time', ['h depart', 'heure de depart', 'heuredepart', 'heure depart']],
    ['Societe', 'Société', 'text', ['societe', 'nom de la societe', 'entreprise', 'sous traitant']],
    ['Lot', 'Lot (sous-traitant)', 'text', ['lot st', 'lot', 'lot sous traitant']],
    ['UserId', 'Utilisateur (auteur)', 'text', ['utilisateur', 'userid', 'auteur']],
  ];
  const F = Object.fromEntries(FIELDS.map(f => [f[0], f]));
  const OUT = ['Title', ...FIELDS.map(f => f[0])];
  const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const pad = n => String(n).padStart(2, '0');
  const empty = v => v == null || (typeof v === 'string' && v.trim() === '');

  /* ---------- conversions ---------- */
  function serialParts(x) {  // numéro de série Excel -> {y,m,d,H,M}
    const ms = Math.round((x - 25569) * 86400) * 1000, d = new Date(ms);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), H: d.getUTCHours(), M: d.getUTCMinutes() };
  }
  function toDate(v) {  // -> 'YYYY-MM-DD' ou null (jour en premier pour les textes : 05/03/2024 = 5 mars)
    if (empty(v)) return null;
    if (v instanceof Date) return isNaN(v) ? null : `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
    if (typeof v === 'number') { if (v < 20000 || v > 80000) return null; const p = serialParts(v); return `${p.y}-${pad(p.m)}-${pad(p.d)}`; }
    const t = String(v).trim(); let m;
    if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t))) return valid(+m[1], +m[2], +m[3]);
    if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(t))) { let y = +m[3]; if (y < 100) y += 2000; return valid(y, +m[2], +m[1]); }
    if (/^\d+([.,]\d+)?$/.test(t)) return toDate(Number(t.replace(',', '.')));
    return null;
  }
  function valid(y, mo, d) {
    const x = new Date(Date.UTC(y, mo - 1, d));
    return x.getUTCFullYear() === y && x.getUTCMonth() === mo - 1 && x.getUTCDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : null;
  }
  function toTime(v) {  // -> 'HH:MM' ou null
    if (empty(v)) return null;
    if (v instanceof Date) return `${pad(v.getHours())}:${pad(v.getMinutes())}`;
    if (typeof v === 'number') { const p = serialParts(v % 1); return `${pad(p.H)}:${pad(p.M)}`; }
    const t = String(v).trim().toLowerCase(); let m;
    if ((m = /(\d{1,2})\s*[:h]\s*(\d{2})?/.exec(t)) && +m[1] < 24) return `${pad(+m[1])}:${pad(+(m[2] || 0))}`;
    if (/^\d+([.,]\d+)?$/.test(t)) return toTime(Number(t.replace(',', '.')));
    return null;
  }
  const toImpact = v => /^(oui|o|yes|y|x|1|true|vrai)$/.test(norm(v)) ? 'Oui' : 'Non';
  function autoType(v) {
    const t = norm(v);
    if (!t) return null;
    if (/^(fait marquant|fm|faits marquants)/.test(t)) return 'Fait marquant';
    if (/^info/.test(t)) return 'Information';
    if (/^astreinte/.test(t)) return 'Astreinte';
    if (/^(sous traitant|st|sous traitance)/.test(t)) return 'Sous-traitant';
    return null;
  }
  function hash(s) {  // identifiant stable : un même événement réimporté garde le même Title
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
  }
  const sigOf = r => [String(r.DateDebut || '').slice(0, 10), norm(r.Client), norm(r.EntryType), norm(r.Operations).slice(0, 120)].join('|');

  /* ---------- lecture du fichier ---------- */
  async function xlsxLib() {
    if (window.XLSX) return window.XLSX;
    await new Promise((ok, ko) => { const s = document.createElement('script'); s.src = 'vendor/xlsx.full.min.js'; s.onload = ok; s.onerror = () => ko(new Error('Lecteur Excel introuvable (vendor/xlsx.full.min.js)')); document.head.append(s); });
    return window.XLSX;
  }
  function headerRow(rows) {  // 1re ligne avec au moins 3 cellules texte non vides
    for (let i = 0; i < Math.min(rows.length, 30); i++) if (rows[i].filter(c => typeof c === 'string' && c.trim()).length >= 3) return i;
    return 0;
  }

  /* ---------- état ---------- */
  const S = { wb: null, file: '', sheet: '', hdr: 0, rows: [], cols: [], map: {}, defType: '', defClient: '', copyEnd: true, valType: {}, valClient: {}, sp: null, status: null, out: null };
  const memKey = () => 'histo_map:' + S.cols.map(norm).join('|');
  function remember() { try { localStorage.setItem(memKey(), JSON.stringify({ map: S.map, defType: S.defType, defClient: S.defClient, copyEnd: S.copyEnd, valType: S.valType, valClient: S.valClient })); } catch (e) { } }
  function guess() {
    let mem = null; try { mem = JSON.parse(localStorage.getItem(memKey()) || 'null'); } catch (e) { }
    if (mem) { Object.assign(S, mem); return; }
    S.map = {}; const used = new Set();
    S.cols.forEach(c => {
      const n = norm(c), hit = FIELDS.find(f => !used.has(f[0]) && f[3].includes(n));
      if (hit) { S.map[c] = hit[0]; used.add(hit[0]); }
    });
    const has = a => S.cols.some(c => a.includes(norm(c)));
    S.defType = has(['heure d appel', 'h appel', 'symptome']) ? 'Astreinte' : has(['nom de la societe', 'nature des travaux']) ? 'Sous-traitant' : 'Fait marquant';
    S.defClient = ''; S.copyEnd = true; S.valType = {}; S.valClient = {};
  }
  const srcOf = field => S.cols.filter(c => S.map[c] === field);

  /* ---------- conversion ---------- */
  function convert() {
    const clients = S.sp ? S.sp.clients : null, cl = clients && Object.fromEntries(clients.map(c => [norm(c), c]));
    const exist = new Set(), existT = new Set();
    (S.sp ? S.sp.existing : []).forEach(e => { exist.add(sigOf(e)); existT.add(String(e.Title)); });
    const res = { ok: [], bad: [], dupFile: 0, dupSp: 0, warn: { ops: 0, endBefore: 0, clientUnknown: 0 }, typeVals: {}, clientVals: {} };
    const seen = new Set();
    S.rows.forEach((row, i) => {
      if (row.every(empty)) return;
      const get = c => row[S.cols.indexOf(c)];
      const r = {};
      FIELDS.forEach(([name, , kind]) => {
        const cs = srcOf(name); if (!cs.length) return;
        const vals = cs.map(get).filter(v => !empty(v));
        if (!vals.length) return;
        if (kind === 'date') r[name] = toDate(vals[0]) || (r['_bad' + name] = String(vals[0]), null);
        else if (kind === 'time') r[name] = toTime(vals[0]);
        else if (kind === 'impact') r[name] = toImpact(vals[0]);
        else r[name] = vals.map(v => v instanceof Date ? toDate(v) : String(v).trim()).join('\n');
      });
      // type
      const rawT = r.EntryType;
      if (rawT != null) { res.typeVals[rawT] = (res.typeVals[rawT] || 0) + 1; r.EntryType = S.valType[rawT] || autoType(rawT) || S.defType; }
      else r.EntryType = S.defType;
      // client
      const rawC = r.Client != null ? r.Client : S.defClient;
      if (rawC) {
        res.clientVals[rawC] = (res.clientVals[rawC] || 0) + 1;
        r.Client = S.valClient[rawC] || (cl && cl[norm(rawC)]) || rawC;
        if (clients && !clients.includes(r.Client)) res.warn.clientUnknown++;
      }
      if (!r.DateFin && S.copyEnd) r.DateFin = r.DateDebut;
      if (r.Impact == null) r.Impact = 'Non';
      if (!r.UserId) r.UserId = 'Import historique';
      const line = i + S.hdr + 2;  // n° de ligne Excel
      if (!r.DateDebut) { res.bad.push({ line, why: r._badDateDebut ? `date début illisible (« ${r._badDateDebut} »)` : 'date début vide' }); return; }
      if (!r.Client) { res.bad.push({ line, why: 'client vide (choisis un client par défaut ou une colonne)' }); return; }
      if (!r.Operations) res.warn.ops++;
      if (r.DateFin && r.DateFin < r.DateDebut) res.warn.endBefore++;
      const sig = sigOf(r); r.Title = 'hist_' + hash(sig);
      if (seen.has(sig)) { res.dupFile++; return; }
      seen.add(sig);
      if (exist.has(sig) || existT.has(r.Title)) { res.dupSp++; return; }
      OUT.forEach(k => { if (r[k] == null) delete r[k]; });
      Object.keys(r).forEach(k => { if (k.startsWith('_')) delete r[k]; });
      r._line = line; res.ok.push(r);
    });
    return res;
  }

  /* ---------- interface ---------- */
  let ov;
  function open() {
    if (ov) ov.remove();
    ov = document.createElement('div'); ov.id = 'histo';
    ov.innerHTML = `<div class="hbox"><div class="hhead"><b>📥 Importer un historique d'événements → GS_Entries</b><button class="hx" title="Fermer">✕</button></div><div class="hbody"></div></div>`;
    document.body.append(ov);
    ov.querySelector('.hx').onclick = () => { ov.remove(); ov = null; };
    api('sp/status').then(s => { S.status = s; render(); }).catch(() => { S.status = { connected: false }; render(); });
    render();
  }
  const body = () => ov.querySelector('.hbody');
  function sel(opts, val, attrs) { return `<select ${attrs || ''}>${opts.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${v === val ? ' selected' : ''}>${esc(l)}</option>`; }).join('')}</select>`; }

  function render() {
    if (!ov) return;
    const b = body();
    let h = `<div class="hstep"><h4>1. Fichier</h4>
      <div class="hrow"><input type="file" id="hFile" accept=".xlsx,.xls,.xlsm,.csv"> <span class="hint">${esc(S.file || 'Ancien historique (.xlsx, .xls, .csv) : faits marquants, astreintes, sous-traitants, historique fusionné ou export GSite.')}</span></div>`;
    if (S.wb) h += `<div class="hrow">Feuille ${sel(S.wb.SheetNames, S.sheet, 'id="hSheet"')} Ligne des en-têtes <input id="hHdr" type="number" min="1" value="${S.hdr + 1}" style="width:60px"> <span class="hint">${S.rows.length} lignes lues</span></div>`;
    h += '</div>';
    if (S.wb && S.cols.length) {
      const opts = [['', '— Ignorer —'], ...FIELDS.map(f => [f[0], f[1]])];
      h += `<div class="hstep"><h4>2. Colonnes (source → GS_Entries)</h4><table class="hmap"><tr><th>Colonne du fichier</th><th>Exemple</th><th>→ Champ GS_Entries</th></tr>`;
      S.cols.forEach((c, i) => {
        const ex = S.rows.map(r => r[i]).find(v => !empty(v)), k = S.map[c] && F[S.map[c]][2];
        const shown = k === 'date' ? (toDate(ex) || ex) : k === 'time' ? (toTime(ex) || ex) : ex;
        h += `<tr><td>${esc(c)}</td><td class="hint">${esc(String(shown == null ? '' : shown).slice(0, 40))}</td><td>${sel(opts, S.map[c] || '', `data-col="${i}"`)}</td></tr>`;
      });
      h += `</table><div class="hrow">Type par défaut ${sel(TYPES, S.defType, 'id="hDefType"')}
        Client par défaut ${S.sp && S.sp.clients.length ? sel([['', '— (colonne du fichier) —'], ...S.sp.clients], S.defClient, 'id="hDefClient"') : `<input id="hDefClient" value="${esc(S.defClient)}" placeholder="si pas de colonne Client">`}
        <label><input type="checkbox" id="hCopy"${S.copyEnd ? ' checked' : ''}> Date fin vide = date début</label></div>
        <div class="hint">Les choix sont mémorisés pour les fichiers qui ont les mêmes colonnes.</div></div>`;
      S.out = convert();
      const o = S.out;
      // correspondances de valeurs
      const tv = Object.keys(o.typeVals).filter(v => !autoType(v));
      const cv = S.sp ? Object.keys(o.clientVals).filter(v => !S.sp.clients.some(c => norm(c) === norm(v))) : [];
      if (tv.length || cv.length) {
        h += `<div class="hstep"><h4>3. Valeurs à faire correspondre</h4><table class="hmap">`;
        tv.forEach(v => { h += `<tr><td>Type « ${esc(v)} » (${o.typeVals[v]})</td><td>${sel([['', `défaut (${S.defType})`], ...TYPES], S.valType[v] || '', `data-vt="${esc(v)}"`)}</td></tr>`; });
        cv.forEach(v => { h += `<tr><td>Client « ${esc(v)} » (${o.clientVals[v]})</td><td>${sel([['', '— garder tel quel (invisible dans GSite) —'], ...S.sp.clients], S.valClient[v] || '', `data-vc="${esc(v)}"`)}</td></tr>`; });
        h += '</table></div>';
      }
      // contrôle
      const conn = S.status && S.status.connected;
      h += `<div class="hstep"><h4>4. Contrôle</h4><div class="kvh">
        <div><b>${o.ok.length}</b>à importer</div><div><b>${o.dupSp}</b>déjà dans SharePoint</div><div><b>${o.dupFile}</b>doublons dans le fichier</div><div><b>${o.bad.length}</b>rejetées</div></div>`;
      if (!S.sp) h += `<div class="hwarn">${conn ? '<button id="hCheck">🔎 Comparer avec SharePoint</button> (clients connus + doublons déjà présents)' : 'Non connecté à SharePoint : les clients et les doublons ne sont pas vérifiés. Connecte-toi avec « 🔌 SharePoint ».'}</div>`;
      else {
        h += `<div class="hint">Comparé à GS_Entries (${S.sp.existing.length} lignes) et GS_Clients (${S.sp.clients.length} clients). <a href="#" id="hRe">Actualiser</a></div>`;
        if (S.sp.missing.filter(m => m !== 'Title').length) h += `<div class="hwarn">Colonnes absentes de GS_Entries (non envoyées) : ${esc(S.sp.missing.join(', '))}</div>`;
      }
      if (o.warn.clientUnknown) h += `<div class="hwarn">${o.warn.clientUnknown} ligne(s) avec un client absent de GS_Clients : elles ne s'afficheront pas dans GSite. Fais-les correspondre à l'étape 3.</div>`;
      if (o.warn.ops) h += `<div class="hwarn">${o.warn.ops} ligne(s) sans « Opérations » (champ obligatoire dans GSite).</div>`;
      if (o.warn.endBefore) h += `<div class="hwarn">${o.warn.endBefore} ligne(s) avec une date fin avant la date début.</div>`;
      if (o.bad.length) h += `<details><summary>Lignes rejetées (${o.bad.length})</summary><div class="hint">${o.bad.slice(0, 200).map(x => `Ligne ${x.line} : ${esc(x.why)}`).join('<br>')}</div></details>`;
      const cols = ['DateDebut', 'DateFin', 'Client', 'EntryType', 'Localisation', 'Operations', 'Actions', 'Commentaire', 'Impact', 'CRI', 'Intervenant', 'LotTechnique', 'HeureAppel', 'HeureArrivee', 'HeureDepart', 'Societe', 'Lot'];
      h += `<div class="hprev"><table><tr><th>Ligne</th>${cols.map(c => `<th>${esc(F[c][1])}</th>`).join('')}</tr>${o.ok.slice(0, 40).map(r => `<tr><td>${r._line}</td>${cols.map(c => `<td>${esc(String(r[c] == null ? '' : r[c]).slice(0, 80))}</td>`).join('')}</tr>`).join('')}</table></div>
        <div class="hint">Aperçu des 40 premières lignes sur ${o.ok.length}.</div></div>`;
      // actions
      const admin = conn && S.status.role === 'admin';
      h += `<div class="hstep"><h4>5. Envoi</h4><div class="hrow"><button id="hCsv">⬇ Télécharger le fichier converti (CSV)</button>
        <button id="hSend" class="pri"${admin && S.sp && o.ok.length ? '' : ' disabled'}>📤 Ajouter ${o.ok.length} ligne(s) dans GS_Entries</button></div>
        <div class="hint">${!conn ? 'Connexion SharePoint nécessaire pour envoyer.' : !admin ? 'Envoi réservé aux administrateurs (GS_Users).' : !S.sp ? 'Clique d\'abord sur « Comparer avec SharePoint ».' : 'Ajout seulement : rien n\'est modifié ni supprimé dans SharePoint. Un réimport du même fichier ne crée pas de doublon.'}</div>
        <div id="hMsg"></div></div>`;
    }
    b.innerHTML = h;
    wire();
  }

  function wire() {
    const q = s => ov.querySelector(s);
    q('#hFile').onchange = e => e.target.files[0] && load(e.target.files[0]);
    if (q('#hSheet')) q('#hSheet').onchange = e => { S.sheet = e.target.value; readSheet(true); };
    if (q('#hHdr')) q('#hHdr').onchange = e => { S.hdr = Math.max(0, (+e.target.value || 1) - 1); readSheet(false); };
    ov.querySelectorAll('[data-col]').forEach(s => s.onchange = () => { S.map[S.cols[+s.dataset.col]] = s.value; remember(); render(); });
    ov.querySelectorAll('[data-vt]').forEach(s => s.onchange = () => { S.valType[s.dataset.vt] = s.value; remember(); render(); });
    ov.querySelectorAll('[data-vc]').forEach(s => s.onchange = () => { S.valClient[s.dataset.vc] = s.value; remember(); render(); });
    if (q('#hDefType')) q('#hDefType').onchange = e => { S.defType = e.target.value; remember(); render(); };
    if (q('#hDefClient')) q('#hDefClient').onchange = e => { S.defClient = e.target.value.trim(); remember(); render(); };
    if (q('#hCopy')) q('#hCopy').onchange = e => { S.copyEnd = e.target.checked; remember(); render(); };
    if (q('#hCheck')) q('#hCheck').onclick = checkSp;
    if (q('#hRe')) q('#hRe').onclick = e => { e.preventDefault(); checkSp(); };
    if (q('#hCsv')) q('#hCsv').onclick = csv;
    if (q('#hSend')) q('#hSend').onclick = send;
  }
  const msg = (t, cls) => { const m = ov && ov.querySelector('#hMsg'); if (m) m.innerHTML = `<div class="${cls || 'hint'}">${t}</div>`; };

  async function load(file) {
    try {
      const X = await xlsxLib(), buf = await file.arrayBuffer();
      if (/\.csv$/i.test(file.name)) {  // CSV : UTF-8 sinon Windows-1252 (Excel FR), séparateur ; ou ,
        let txt = new TextDecoder('utf-8').decode(buf);
        if (txt.includes('\ufffd')) txt = new TextDecoder('windows-1252').decode(buf);
        S.wb = X.read(txt.replace(/^\ufeff/, ''), { type: 'string', raw: true, FS: (txt.split('\n')[0].match(/;/g) || []).length ? ';' : ',' });
      } else S.wb = X.read(buf, { type: 'array', cellDates: false });
      S.file = file.name; S.sheet = S.wb.SheetNames[0]; S.sp = S.sp || null;
      readSheet(true);
    } catch (e) { S.wb = null; render(); msg('Lecture impossible : ' + esc(e.message), 'herr'); }
  }
  function readSheet(autoHdr) {
    const all = window.XLSX.utils.sheet_to_json(S.wb.Sheets[S.sheet], { header: 1, raw: true, defval: null, blankrows: true });
    if (autoHdr) S.hdr = headerRow(all);
    const hd = all[S.hdr] || [];
    const width = Math.max(hd.length, ...all.slice(S.hdr + 1, S.hdr + 50).map(r => r.length));
    const names = {};
    S.cols = Array.from({ length: width }, (_, i) => { let n = String(hd[i] == null || hd[i] === '' ? 'Colonne ' + (i + 1) : hd[i]).trim(); if (names[n]) n += ' (' + (++names[n]) + ')'; else names[n] = 1; return n; });
    S.rows = all.slice(S.hdr + 1).map(r => S.cols.map((_, i) => r[i] == null ? null : r[i]));
    guess(); render();
  }
  async function checkSp() {
    msg('Lecture de GS_Entries et GS_Clients…');
    try { S.sp = await api('sp/entries/info'); render(); } catch (e) { msg('SharePoint : ' + esc(e.message), 'herr'); }
  }
  function csv() {
    const rows = S.out.ok, sep = ';', cell = v => { const s = String(v == null ? '' : v); return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const txt = '﻿' + [OUT.join(sep), ...rows.map(r => OUT.map(k => cell(r[k])).join(sep))].join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }));
    a.download = (S.file.replace(/\.[^.]+$/, '') || 'historique') + '_GS_Entries.csv'; a.click();
  }
  async function send() {
    const rows = S.out.ok.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('_'))));
    if (!confirm(`Ajouter ${rows.length} ligne(s) dans la liste SharePoint GS_Entries ?\n\nRien ne sera modifié ni supprimé. ${S.out.dupSp} ligne(s) déjà présentes sont ignorées.`)) return;
    const btn = ov.querySelector('#hSend'); btn.disabled = true;
    let ok = 0; const ko = [];
    try {
      for (let i = 0; i < rows.length; i += 100) {
        msg(`Envoi : ${i} / ${rows.length}…`);
        const r = await api('sp/entries/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: rows.slice(i, i + 100) }) });
        ok += r.ok; ko.push(...r.ko);
      }
      S.sp = await api('sp/entries/info').catch(() => S.sp);
      render();
      msg(`✔ ${ok} ligne(s) ajoutée(s) dans GS_Entries.${ko.length ? `<br>${ko.length} erreur(s) :<br>` + ko.slice(0, 15).map(esc).join('<br>') : ''}<br>⚠ Demande aux utilisateurs de GSite de recharger la page avant de saisir un nouvel événement.`, ko.length ? 'hwarn' : 'hok');
    } catch (e) { msg(`Arrêt après ${ok} ligne(s) : ${esc(e.message)}. Relance : les lignes déjà envoyées seront reconnues.`, 'herr'); btn.disabled = false; }
  }

  const css = document.createElement('style');
  css.textContent = `#histo{position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:5000;display:flex;align-items:flex-start;justify-content:center;padding:24px;overflow:auto}
  #histo .hbox{background:#fff;border-radius:12px;max-width:1100px;width:100%;box-shadow:0 10px 40px rgba(0,0,0,.25)}
  #histo .hhead{display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:1px solid #e5e7eb}
  #histo .hbody{padding:6px 16px 16px}#histo h4{margin:14px 0 6px}
  #histo select,#histo input{width:auto;display:inline-block;margin:0}#histo label{display:inline-flex;gap:4px;align-items:center;margin:0}
  #histo .hrow{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:6px 0}
  #histo .hmap{border-collapse:collapse;font-size:13px}#histo .hmap td,#histo .hmap th{padding:3px 8px;border-bottom:1px solid #f0f0f0;text-align:left}
  #histo .kvh{display:flex;gap:22px;font-size:13px;margin:6px 0}#histo .kvh b{display:block;font-size:20px}
  #histo .hprev{max-height:300px;overflow:auto;border:1px solid #e5e7eb;margin-top:8px}#histo .hprev table{border-collapse:collapse;font-size:12px}
  #histo .hprev th,#histo .hprev td{padding:2px 6px;border-bottom:1px solid #f0f0f0;white-space:nowrap;text-align:left}#histo .hprev th{position:sticky;top:0;background:#f9fafb}
  #histo .hwarn{color:#b45309;margin:4px 0}#histo .herr{color:#b91c1c}#histo .hok{color:#15803d}`;
  document.head.append(css);
  window.HistoImport = { open, _t: { toDate, toTime, toImpact, autoType, sigOf, hash, convert, S, FIELDS } };
  document.addEventListener('DOMContentLoaded', () => { const b = document.getElementById('histoBtn'); if (b) b.onclick = open; });
})();
