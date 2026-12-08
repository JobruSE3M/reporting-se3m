/* Envoi des exports NouvelAtrium (Excel) vers les listes SharePoint, depuis le navigateur.
   Remplace l'ancien script Python : détecte le type d'export (DI, O.E.P., devis Sellsy), convertit les colonnes
   (dates Paris -> UTC, durées Excel -> heures), compare avec la liste (création / mise à jour / identique) puis envoie.
   Ne supprime JAMAIS rien dans SharePoint. L'envoi réel est réservé aux administrateurs (GS_Users). */
(() => {
  const C = window.STUDIO_WEB_CONFIG || {};
  const api = window.StudioAPI;
  const pad = n => String(n).padStart(2, '0');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const empty = v => v == null || (typeof v === 'string' && v.trim() === '');
  const DUREE = nom => /Temps|Durée/.test(nom);  // colonnes lues comme des durées Excel

  /* ---------- conversions (portage de gmao_vers_sharepoint.py) ---------- */
  function parisOffsetMin(utcMs) {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const p = Object.fromEntries(f.formatToParts(new Date(utcMs)).map(x => [x.type, x.value]));
    return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - utcMs) / 60000;
  }
  function parisToUtc(y, mo, d, H, M, S) {  // heure de Paris sans fuseau -> ISO UTC « 2026-11-03T08:15:00Z »
    const naive = Date.UTC(y, mo - 1, d, H, M, S);
    let utc = naive - parisOffsetMin(naive) * 60000;
    utc = naive - parisOffsetMin(utc) * 60000;
    return new Date(utc).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  function toUtc(v) {
    if (empty(v)) return null;
    if (v instanceof Date) return isNaN(v) ? null : parisToUtc(v.getFullYear(), v.getMonth() + 1, v.getDate(), v.getHours(), v.getMinutes(), v.getSeconds());
    if (typeof v === 'number') {
      if (v < 1) return null;
      const ms = Math.round((v - 25569) * 86400) * 1000, d = new Date(ms);
      return parisToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
    }
    const t = String(v).trim(); let m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(t))) return parisToUtc(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(t))) { let y = +m[3]; if (y < 100) y += 2000; return parisToUtc(y, +m[2], +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)); }
    return null;
  }
  function toNumber(v, isTime) {
    if (empty(v)) return null;
    if (v instanceof Date) return null;
    if (typeof v === 'number') return Math.round((isTime ? v * 24 : v) * 1e4) / 1e4;
    const t = String(v).trim().replace(',', '.'); let m;
    if ((m = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(t))) return Math.round((+m[1] + +m[2] / 60 + (+m[3] || 0) / 3600) * 1e4) / 1e4;
    const x = parseFloat(t); return isNaN(x) ? null : Math.round(x * 1e4) / 1e4;
  }

  /* ---------- lecture Excel : valeurs brutes + format de chaque colonne ---------- */
  async function readExport(file) {
    const X = window.XLSX; if (!X) throw new Error('Lecteur Excel non chargé (réseau ?)');
    const wb = X.read(await file.arrayBuffer(), { type: 'array', cellDates: false, cellNF: true });
    const ws = wb.Sheets[wb.SheetNames[0]]; if (!ws || !ws['!ref']) throw new Error('Feuille vide');
    const rg = X.utils.decode_range(ws['!ref']), head = [], timeCol = [];
    for (let c = rg.s.c; c <= rg.e.c; c++) head.push(String((ws[X.utils.encode_cell({ r: rg.s.r, c })] || {}).v ?? '').trim());
    const rows = [];
    for (let r = rg.s.r + 1; r <= rg.e.r; r++) {
      const row = [];
      for (let c = rg.s.c; c <= rg.e.c; c++) {
        const cell = ws[X.utils.encode_cell({ r, c })];
        row.push(cell == null ? null : cell.v);
        if (cell && typeof cell.v === 'number' && timeCol[c - rg.s.c] == null && cell.z) timeCol[c - rg.s.c] = /h/i.test(cell.z) && !/[dy]/i.test(cell.z);
      }
      rows.push(row);
    }
    return { head, rows, timeCol };
  }

  function detect(head) {
    for (const [liste, m] of Object.entries(C.gmao || {})) if ((m.signature || []).every(s => head.includes(s))) return liste;
    return null;
  }
  function convert(liste, ex) {
    const champs = C.champs[liste], cle = (C.gmao[liste] || {}).cle || 'id', ci = ex.head.indexOf(cle);
    if (ci < 0) throw new Error(`Colonne « ${cle} » absente de l'export`);
    const manque = champs.filter(([e]) => !ex.head.includes(e)).map(c => c[0]), idx = champs.map(([e]) => ex.head.indexOf(e));
    let trunc = 0; const out = []; const warn = [];
    if (manque.length) warn.push('Colonnes absentes de l\'export (ignorées) : ' + manque.join(', '));
    for (const row of ex.rows) {
      if (empty(row[ci])) continue;
      const f = {};
      champs.forEach(([exp, nom, ty], k) => {
        const j = idx[k]; if (j < 0) return;
        const v = row[j];
        if (nom === 'Title') f.Title = typeof v === 'number' ? String(Math.trunc(v)) : String(v).trim();
        else if (empty(v)) f[nom] = null;
        else if (ty === 'date') f[nom] = toUtc(v);
        else if (ty === 'number') f[nom] = toNumber(v, DUREE(exp) && ex.timeCol[j] !== false && (ex.timeCol[j] === true || typeof v === 'string'));
        else { let s = String(v).trim(); if (ty === 'text' && s.length > 255) { s = s.slice(0, 255); trunc++; } f[nom] = s || null; }
      });
      out.push(f);
    }
    if (trunc) warn.push(trunc + ' texte(s) coupé(s) à 255 caractères');
    return { rows: out, warn };
  }

  /* ---------- interface ---------- */
  let ov = null;
  function card(name) {
    const c = document.createElement('div'); c.className = 'gcard';
    c.innerHTML = `<h4>${esc(name)}</h4><div class="gkv"></div><div class="gmsg">Lecture…</div><div class="gbar"><i></i></div><div class="grow"></div>`;
    ov.querySelector('#gList').prepend(c); return c;
  }
  async function addFile(f) {
    const c = card(f.name), msg = (t, cls) => { c.querySelector('.gmsg').innerHTML = `<span class="${cls || ''}">${t}</span>`; };
    const kv = o => { c.querySelector('.gkv').innerHTML = Object.entries(o).map(([k, v]) => `<div><b>${v}</b>${k}</div>`).join(''); };
    const bar = p => { c.querySelector('.gbar > i').style.width = p + '%'; };
    const acts = c.querySelector('.grow');
    if (!/\.xlsx?$/i.test(f.name)) return msg('Format non géré : il faut un fichier Excel (.xlsx).', 'gerr');
    try {
      const ex = await readExport(f), liste = detect(ex.head);
      if (!liste) return msg('Type d\'export non reconnu (colonnes : ' + esc(ex.head.slice(0, 6).join(', ')) + '…). Types gérés : DI, O.E.P. (entretiens planifiés), devis Sellsy.', 'gerr');
      const { rows, warn } = convert(liste, ex), label = C.gmao[liste].label;
      c.querySelector('h4').innerHTML = `${esc(f.name)} <span class="ghint">· ${esc(label)} → ${esc(liste)}</span>`;
      kv({ 'lignes dans le fichier': rows.length });
      const warns = warn.map(w => `<div class="gwarn">${esc(w)}</div>`).join('');
      msg('Comparaison avec SharePoint…'); bar(15);
      const body = JSON.stringify({ liste, rows });
      const bil = await api('sp/gmao/plan', { method: 'POST', body });
      bar(100); c.querySelector('.gbar').className = 'gbar ok';
      kv({ 'lignes dans le fichier': bil.lignes, nouvelles: bil.nouvelles, modifiées: bil.modifiees, identiques: bil.identiques });
      const miss = bil.missing && bil.missing.length ? `<div class="gwarn">Colonnes absentes de la liste SharePoint (ignorées) : ${esc(bil.missing.join(', '))}</div>` : '';
      msg(`Bilan (rien n'est écrit tant que tu n'envoies pas) : ${bil.nouvelles} à créer, ${bil.modifiees} à mettre à jour, ${bil.identiques} identiques. Rien n'est supprimé.${warns}${miss}`);
      if (!bil.nouvelles && !bil.modifiees) return;
      const admin = window.S && window.S.sp ? window.S.sp.role === 'admin' : true;
      const b = document.createElement('button'); b.className = 'pri'; b.textContent = `📤 Envoyer ${bil.nouvelles} création(s) et ${bil.modifiees} mise(s) à jour`; b.disabled = !admin;
      if (!admin) acts.append(Object.assign(document.createElement('span'), { className: 'ghint', textContent: 'Envoi réservé aux administrateurs (GS_Users).' }));
      acts.prepend(b);
      b.onclick = async () => {
        if (!confirm(`Envoyer vers ${liste} : ${bil.nouvelles} création(s) et ${bil.modifiees} mise(s) à jour ?\n\nRien ne sera supprimé.`)) return;
        b.disabled = true; c.querySelector('.gbar').className = 'gbar'; bar(0);
        const on = e => { const d = e.detail; bar(d.total ? Math.round(d.done / d.total * 100) : 0); msg(`Envoi vers SharePoint : ${d.done} / ${d.total} lignes`); };
        window.addEventListener('gmao-progress', on);
        try {
          const r = await api('sp/gmao/send', { method: 'POST', body });
          bar(100); c.querySelector('.gbar').className = 'gbar ' + (r.ko.length ? 'ko' : 'ok');
          msg(`${r.ko.length ? '⚠' : '✔'} ${r.ok} ligne(s) envoyée(s)${r.ko.length ? ', ' + r.ko.length + ' erreur(s) :<br>' + r.ko.slice(0, 10).map(esc).join('<br>') : ''}. Les rapports relisent les listes à l'ouverture.`, r.ko.length ? 'gerr' : 'gok');
        } catch (e) { msg(esc(e.message) + ' — relance : ce qui est déjà envoyé sera reconnu (identique).', 'gerr'); b.disabled = false; }
        finally { window.removeEventListener('gmao-progress', on); }
      };
    } catch (e) { msg(esc(e.message), 'gerr'); }
  }
  function open() {
    if (ov) { ov.remove(); ov = null; }
    ov = document.createElement('div'); ov.id = 'gmao';
    ov.innerHTML = `<div class="gbox"><div class="ghead"><b>📤 Envoi des exports NouvelAtrium vers SharePoint</b><button id="gClose">✕</button></div>
      <div class="gbody"><div class="ghint">Dépose un ou plusieurs exports Excel (.xlsx) : DI, entretiens planifiés (O.E.P.) ou devis Sellsy. Le type est détecté, le fichier est comparé à la liste SharePoint (bilan sans rien écrire), puis tu choisis d'envoyer. Les lignes sont reconnues par leur identifiant : pas de doublon, rien n'est supprimé.</div>
      <div id="gDrop" class="gdrop">Glisse tes fichiers ici ou <label class="glink">parcourir<input id="gFile" type="file" accept=".xlsx,.xls" multiple style="display:none"></label></div>
      <div id="gList"></div></div></div>`;
    document.body.append(ov);
    const q = s => ov.querySelector(s), dz = q('#gDrop');
    q('#gClose').onclick = () => { ov.remove(); ov = null; };
    q('#gFile').onchange = e => { [...e.target.files].forEach(addFile); e.target.value = ''; };
    ['dragover', 'dragenter'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('on'); }));
    ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('on'); }));
    dz.addEventListener('drop', e => [...e.dataTransfer.files].forEach(addFile));
  }
  const css = document.createElement('style');
  css.textContent = `#gmao{position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:5000;display:flex;align-items:flex-start;justify-content:center;padding:24px;overflow:auto}
  #gmao .gbox{background:#fff;border-radius:12px;max-width:900px;width:100%;box-shadow:0 10px 40px rgba(0,0,0,.25)}
  #gmao .ghead{display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:1px solid #e5e7eb}
  #gmao .gbody{padding:10px 16px 16px}#gmao .ghint{color:#6b7280;font-size:12px}
  #gmao .gdrop{border:2px dashed #bacd00;border-radius:10px;padding:26px;text-align:center;margin:10px 0;color:#555}#gmao .gdrop.on{background:#f3f8d6}
  #gmao .glink{color:#2563eb;cursor:pointer;text-decoration:underline}
  #gmao .gcard{border:1px solid #e5e7eb;border-radius:10px;padding:10px 12px;margin:8px 0}#gmao .gcard h4{margin:0 0 6px}
  #gmao .gkv{display:flex;gap:22px;font-size:12px;margin:4px 0}#gmao .gkv b{display:block;font-size:20px}
  #gmao .gbar{height:6px;background:#eee;border-radius:3px;overflow:hidden;margin:6px 0}#gmao .gbar i{display:block;height:100%;width:0;background:#bacd00;transition:width .2s}
  #gmao .gbar.ok i{background:#16a34a}#gmao .gbar.ko i{background:#dc2626}
  #gmao .gwarn{color:#b45309;margin-top:4px}#gmao .gerr{color:#b91c1c}#gmao .gok{color:#15803d}#gmao .grow{margin-top:6px;display:flex;gap:10px;align-items:center}`;
  document.head.append(css);
  window.GmaoSend = { open, _t: { toUtc, toNumber, detect, convert, parisToUtc } };
  document.addEventListener('DOMContentLoaded', () => { const b = document.getElementById('gmaoBtn'); if (b) b.onclick = open; });
})();
