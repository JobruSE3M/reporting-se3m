/* Version web du studio : remplace le serveur Python. Connexion Microsoft (MSAL navigateur) + Microsoft Graph + lecture Excel/CSV (SheetJS).
   Expose window.StudioAPI(path, opts) avec les mêmes routes/réponses que server/app.py. */
(function () {
  const C = window.STUDIO_WEB_CONFIG;
  window.WEB_API = true;
  const SCOPES = ['Sites.ReadWrite.All', 'User.Read'];
  const L_CONF = 'GS_StudioConfigs', L_COMM = 'GS_StudioComments', L_USERS = 'GS_Users';
  const st = { acc: null, site: null, lists: {}, role: null, roleT: 0, user: '', data: {}, up: {}, plans: null, plansT: 0, sites: null, sitesT: 0 };
  let msalApp = null;

  /* ---------- connexion ---------- */
  const ready = (async () => {
    if (!window.msal) throw new Error('Bibliothèque de connexion Microsoft non chargée (réseau ?)');
    msalApp = new msal.PublicClientApplication({
      auth: { clientId: C.clientId, authority: 'https://login.microsoftonline.com/' + C.tenantId, redirectUri: location.origin + location.pathname },
      cache: { cacheLocation: 'localStorage' }
    });
    await msalApp.initialize();
    try { await msalApp.handleRedirectPromise(); } catch (e) { }
    st.acc = msalApp.getAllAccounts()[0] || null;
    if (st.acc) msalApp.setActiveAccount(st.acc);
  })();

  let tokP = null;  /* une seule demande de jeton à la fois : évite « interaction_in_progress » quand plusieurs lectures partent ensemble */
  function token() {
    if (!tokP) tokP = tokenOnce().finally(() => { tokP = null; });
    return tokP;
  }
  async function tokenOnce() {
    await ready;
    if (!st.acc) throw new Error('Non connecté : clique sur « SharePoint »');
    try { return (await msalApp.acquireTokenSilent({ scopes: SCOPES, account: st.acc })).accessToken; }
    catch (e) {
      try { return (await msalApp.acquireTokenPopup({ scopes: SCOPES, account: st.acc })).accessToken; }
      catch (e2) { throw new Error('Session Microsoft expirée ou fenêtre bloquée : clique sur « SharePoint » pour te reconnecter (' + (e2.errorCode || e2.message) + ')'); }
    }
  }
  async function login() {
    await ready;
    if (loginP) return loginP;
    return loginP = loginOnce().finally(() => { loginP = null; });
  }
  let loginP = null;
  async function loginOnce() {
    const r = await msalApp.loginPopup({ scopes: SCOPES, prompt: 'select_account' });
    st.acc = r.account; msalApp.setActiveAccount(st.acc); st.role = null; st.lists = {}; st.site = null;
    return { ok: true };
  }
  async function logout() {
    await ready;
    const a = st.acc; st.acc = null; st.role = null;
    try { await msalApp.logoutPopup({ account: a, postLogoutRedirectUri: location.origin + location.pathname }); } catch (e) { }
    location.reload();
  }

  /* ---------- Graph ---------- */
  async function req(method, url, body, tries) {
    const tk = await token();
    const full = url.startsWith('http') ? url : C.graphBase + url;
    const r = await fetch(full, { method, headers: { Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if ((r.status === 429 || r.status === 503) && (tries || 0) < 6) {
      await new Promise(ok => setTimeout(ok, (+r.headers.get('Retry-After') || 2) * 1000));
      return req(method, url, body, (tries || 0) + 1);
    }
    if (r.status === 204) return {};
    let j = {}; try { j = await r.json(); } catch (e) { }
    if (!r.ok) throw new Error((j.error && j.error.message) || ('Graph ' + r.status));
    return j;
  }
  async function siteId() { if (!st.site) st.site = (await req('GET', `/sites/${C.siteHost}:${C.sitePath}`)).id; return st.site; }
  async function listId(nom) {
    if (!(nom in st.lists)) {
      const r = await req('GET', `/sites/${await siteId()}/lists?$filter=${encodeURIComponent("displayName eq '" + nom + "'")}&$select=id,displayName`);
      st.lists[nom] = (r.value && r.value[0] && r.value[0].id) || null;
    }
    return st.lists[nom];
  }
  async function items(nom, select) {
    const lid = await listId(nom);
    if (!lid) throw new Error(`Liste « ${nom} » introuvable sur le site SharePoint`);
    let url = `/sites/${await siteId()}/lists/${lid}/items?$expand=${encodeURIComponent(select ? 'fields($select=' + select + ')' : 'fields')}&$top=999`, out = [];
    while (url) { const r = await req('GET', url); out = out.concat((r.value || []).map(i => [i.id, i.fields || {}])); url = r['@odata.nextLink']; }
    return out;
  }
  async function columns(nom) { const lid = await listId(nom); return (await req('GET', `/sites/${await siteId()}/lists/${lid}/columns?$top=500`)).value || []; }
  const squash = s => String(s).toLowerCase().replace(/[_ ]/g, '').replace(/x0020/g, '');
  function resolveCols(cols, wanted) {  // nom interne réel de chaque colonne voulue
    const byName = new Set(cols.map(c => c.name)), byDisp = {};
    cols.forEach(c => { byDisp[String(c.displayName || '').trim().toLowerCase()] = c.name; });
    const out = {};
    wanted.forEach(w => {
      if (byName.has(w)) out[w] = w;
      else if (byDisp[w.toLowerCase()]) out[w] = byDisp[w.toLowerCase()];
      else { const hit = [...byName].find(n => squash(n) === squash(w)); if (hit) out[w] = hit; }
    });
    return out;
  }

  /* ---------- rôle ---------- */
  async function role() {
    if (!st.acc) return null;
    if (st.role && Date.now() - st.roleT < 300000) return st.role;
    const me = (st.acc.username || '').toLowerCase();
    let r = 'user';
    try { (await items(L_USERS)).forEach(([, f]) => { if (String(f.Title || '').trim().toLowerCase() === me && String(f.Role || '').trim().toLowerCase() === 'admin') r = 'admin'; }); } catch (e) { r = 'user'; }
    st.role = r; st.roleT = Date.now(); return r;
  }

  /* ---------- conversion de valeurs ---------- */
  const pad = n => String(n).padStart(2, '0');
  const parisFmt = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function toLocal(v) {  // ISO UTC SharePoint -> heure de Paris "YYYY-MM-DD HH:MM"
    const d = new Date(v); if (isNaN(d)) return null;
    const p = Object.fromEntries(parisFmt.formatToParts(d).map(x => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
  }
  function numOf(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    let t = String(v).trim().replace(/\s| /g, '').replace(',', '.'); if (t === '') return null;
    const x = Number(t); return isFinite(x) ? x : null;
  }
  function durOf(v) {
    if (typeof v === 'number') return v;
    const t = String(v).trim().toLowerCase(); let m;
    if ((m = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(t))) return +m[1] + m[2] / 60 + (m[3] ? m[3] / 3600 : 0);
    if ((m = /^(\d+)\s*h\s*(\d{1,2})?/.exec(t))) return +m[1] + (m[2] ? m[2] / 60 : 0);
    if ((m = /^(\d+)\s*min/.exec(t))) return m[1] / 60;
    return numOf(t);
  }
  function pctOf(v) { if (typeof v === 'number') return v; const t = String(v).trim(); if (t.endsWith('%')) { const x = numOf(t.slice(0, -1)); return x == null ? null : x / 100; } return numOf(t); }
  function dateOf(v, dayfirst) {  // -> {y,m,d,H,M} ou null
    if (v instanceof Date) { if (isNaN(v)) return null; return { y: v.getFullYear(), m: v.getMonth() + 1, d: v.getDate(), H: v.getHours(), M: v.getMinutes() }; }
    const t = String(v).trim(); let m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(t))) return { y: +m[1], m: +m[2], d: +m[3], H: +(m[4] || 0), M: +(m[5] || 0) };
    if ((m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})(?:[ T](\d{1,2}):(\d{2}))?/.exec(t))) {
      let a = +m[1], b = +m[2], y = +m[3]; if (y < 100) y += 2000;
      const d = dayfirst === false ? b : a, mo = dayfirst === false ? a : b;
      if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
      return { y, m: mo, d, H: +(m[4] || 0), M: +(m[5] || 0) };
    }
    return null;
  }
  function monthOf(v) {
    const t = String(v).trim().toLowerCase(); let m;
    if ((m = /^(\d{4})-(\d{2})$/.exec(t))) return { y: +m[1], m: +m[2], d: 1, H: 0, M: 0 };
    const MS = ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'];
    if ((m = /^([a-zéû]+)\.?\s+(\d{4})$/.exec(t))) { const i = MS.findIndex(x => m[1].startsWith(x.slice(0, 3))); if (i >= 0) return { y: +m[2], m: i + 1, d: 1, H: 0, M: 0 }; }
    return null;
  }
  const fmtDates = ts => { const hasT = ts.some(t => t && (t.H || t.M)); return ts.map(t => t ? (hasT ? `${t.y}-${pad(t.m)}-${pad(t.d)}T${pad(t.H)}:${pad(t.M)}` : `${t.y}-${pad(t.m)}-${pad(t.d)}`) : null); };
  const KIND_TYPE = { number: 'numeric', duration: 'numeric', percent: 'numeric', date: 'date', date_mdy: 'date', month: 'date', text: 'text' };
  const isNull = v => v == null || v === '' || (typeof v === 'number' && isNaN(v));
  function convert(vals, kind) {
    if (kind === 'text') return vals.map(v => isNull(v) ? null : String(v).trim());
    if (kind === 'date' || kind === 'date_mdy') return fmtDates(vals.map(v => isNull(v) ? null : dateOf(v, kind !== 'date_mdy')));
    if (kind === 'month') return fmtDates(vals.map(v => isNull(v) ? null : (monthOf(v) || dateOf(v, true))));
    const f = { number: numOf, duration: durOf, percent: pctOf }[kind];
    return vals.map(v => isNull(v) ? null : f(v));
  }
  function detect(vals) {  // majorité > 50 % des cellules non vides
    let nn = vals.filter(v => !isNull(v)); if (!nn.length) return 'text';
    if (nn.length > 400) { const step = nn.length / 400; nn = Array.from({ length: 400 }, (_, i) => nn[Math.floor(i * step)]); }
    const sc = { number: 0, date: 0, percent: 0 };
    nn.forEach(v => {
      if (v instanceof Date) { sc.date++; return; }
      if (typeof v === 'number') { sc.number++; return; }
      const t = String(v).trim();
      if (/^-?\d+([.,]\d+)?\s*%$/.test(t)) sc.percent++;
      else if (numOf(t) != null) sc.number++;
      else if (dateOf(t, true)) sc.date++;
    });
    const best = Object.keys(sc).sort((a, b) => sc[b] - sc[a])[0];
    return sc[best] > nn.length / 2 ? best : 'text';
  }

  /* ---------- listes SharePoint -> tableau ---------- */
  async function importList(nom) {
    const rows = await items(nom), cols = await columns(nom), meta = Object.fromEntries(cols.map(c => [c.name, c]));
    const champs = C.champs[nom] || null, exportOf = {}, typOf = {};
    if (champs) champs.forEach(([exp, interne, ty]) => { exportOf[interne] = exp; typOf[interne] = ty; });
    let real = {}, order;
    if (champs) {
      real = resolveCols(cols, Object.keys(exportOf));
      Object.entries(exportOf).forEach(([i, exp]) => { if (!(i in real)) Object.assign(real, { [i]: Object.values(resolveCols(cols, [exp]))[0] }); });
      order = Object.keys(exportOf);
    } else {
      const SYS = new Set(['ContentType', 'Edit', 'LinkTitle', 'LinkTitleNoMenu', 'ItemChildCount', 'FolderChildCount', '_UIVersionString', 'Attachments', 'AuthorLookupId', 'EditorLookupId', 'AppAuthorLookupId', 'AppEditorLookupId', 'Created', 'Modified', 'id', 'ContentTypeId', '_ComplianceFlags']);
      order = cols.filter(c => (!c.hidden && !c.readOnly && !SYS.has(c.name)) || c.name === 'Title').map(c => c.name);
    }
    const raw = {}, auto = {};
    order.forEach(n => {
      const c = meta[n] || {};
      const ty = typOf[n] || (c.dateTime ? 'date' : (c.number || c.currency) ? 'number' : 'text');
      const key = real[n] || n;
      const vals = rows.map(([, f]) => {
        const v = f[key];
        if (v == null || v === '') return null;
        if (ty === 'date') return toLocal(v);
        if (ty === 'number') { const x = parseFloat(v); return isNaN(x) ? null : x; }
        return typeof v === 'object' ? JSON.stringify(v) : String(v);
      });
      let label = exportOf[n] || c.displayName || n;
      if (n === 'Title' && !champs) label = c.displayName || 'Titre';
      let kind = ty;
      if (nom === 'GS_Entries' && (n === 'DateDebut' || n === 'DateFin')) { kind = 'date'; for (let i = 0; i < vals.length; i++) if (vals[i]) vals[i] = String(vals[i]).slice(0, 10); }  /* dates saisies en texte (YYYY-MM-DD) : lues comme dates */
      raw[label] = vals; auto[label] = kind === 'date' ? 'date' : kind === 'number' ? 'number' : 'text';
    });
    st.data[nom] = { file: nom + '.xlsx', tables: { Sheet1: { n: rows.length, raw, auto } } };
    return { file: nom + '.xlsx', rows: rows.length, cols: order.length };
  }

  /* ---------- fichiers importés ---------- */
  function parseWorkbook(buf) {
    const wb = XLSX.read(buf, { type: 'array', cellDates: true }), tables = {};
    wb.SheetNames.forEach(sh => {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sh], { header: 1, raw: true, defval: null, blankrows: false });
      if (rows.length < 2) return;
      tables[sh] = { rows, hdr: Math.max(0, rows.findIndex(r => r.filter(v => !isNull(v)).length >= 2)) };
    });
    return tables;
  }
  function buildUpload(t, hdr0) {
    const head = t.rows[hdr0] || [], body = t.rows.slice(hdr0 + 1), names = [], idx = [], seen = {};
    head.forEach((h, i) => {
      if (isNull(h)) return;
      let n = String(h).trim(), k = n, j = 1; while (seen[k]) { j++; k = `${n} (${j})`; } seen[k] = 1; names.push(k); idx.push(i);
    });
    const raw = {}, auto = {};
    names.forEach((n, k) => { raw[n] = body.map(r => r[idx[k]] === undefined ? null : r[idx[k]]); auto[n] = detect(raw[n]); });
    return { n: body.length, raw, auto };
  }

  function srcOf(id) {
    let m = /^0:SharePoint\/(.+)\.xlsx$/.exec(id);
    if (m) { const d = st.data[m[1]]; if (!d) throw new Error(`Liste « ${m[1]} » non chargée : clique « Charger la liste »`); return { kind: 'list', d }; }
    m = /^0:(.+)$/.exec(id);
    if (m && st.up[m[1]]) return { kind: 'up', u: st.up[m[1]] };
    throw new Error('Source introuvable : ' + id);
  }
  function tablesOf(id, hdr) {
    const s = srcOf(id);
    if (s.kind === 'list') return Object.entries(s.d.tables).map(([k, t]) => ({ id: k, sheet: k, role: 'main', t, h0: 0 }));
    return Object.entries(s.u).map(([k, t]) => {
      const h0 = (hdr && hdr[k]) ? hdr[k] - 1 : t.hdr;
      return { id: k, sheet: k, role: 'main', t: buildUpload(t, h0), h0, auto0: t.hdr };
    });
  }
  const jq = q => { try { return JSON.parse(q || '{}'); } catch (e) { return {}; } };

  /* ---------- configs (compression zlib identique au serveur) ---------- */
  async function pack(txt) {
    const cs = new CompressionStream('deflate'), w = cs.writable.getWriter(); w.write(new TextEncoder().encode(txt)); w.close();
    const buf = new Uint8Array(await new Response(cs.readable).arrayBuffer()); let s = ''; buf.forEach(b => s += String.fromCharCode(b));
    return 'z:' + btoa(s);
  }
  async function unpack(s) {
    if (!String(s).startsWith('z:')) return s;
    const bin = atob(s.slice(2)), arr = Uint8Array.from(bin, c => c.charCodeAt(0));
    const ds = new DecompressionStream('deflate'), w = ds.writable.getWriter(); w.write(arr); w.close();
    return new TextDecoder().decode(await new Response(ds.readable).arrayBuffer());
  }
  const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

  /* ---------- import d'historique -> GS_Entries ---------- */
  const L_ENT = 'GS_Entries', ENT_KEYS = ['Title', 'DateDebut', 'Client', 'EntryType', 'Operations'];
  const ENT_FIELDS = ['Title', 'DateDebut', 'DateFin', 'Client', 'Localisation', 'EntryType', 'Operations', 'Actions', 'Commentaire', 'Impact', 'CRI', 'Intervenant', 'LotTechnique', 'HeureAppel', 'HeureArrivee', 'HeureDepart', 'Societe', 'Lot', 'UserId'];
  async function entriesCols() {
    const lid = await listId(L_ENT); if (!lid) throw new Error(`Liste « ${L_ENT} » introuvable sur le site SharePoint`);
    const cols = await columns(L_ENT), real = resolveCols(cols, ENT_FIELDS);
    const dates = new Set(Object.keys(real).filter(w => cols.some(c => c.name === real[w] && c.dateTime)));
    return { lid, real, dates };
  }


  /* ---------- envoi des exports GMAO (DI, O.E.P., devis) vers les listes SharePoint ---------- */
  const gnorm = (v, ty) => { if (v == null || v === '') return null; if (ty === 'number') { const x = Number(v); return isNaN(x) ? null : Math.round(x * 1e4) / 1e4; } if (ty === 'date') return String(v).slice(0, 19).replace('Z', ''); return String(v).trim(); };
  async function gmaoPlan(liste, rows) {
    const champs = (C.champs || {})[liste]; if (!champs) throw new Error('Liste non gérée : ' + liste);
    const typ = {}, exp = {}; champs.forEach(([e, i, t]) => { typ[i] = t; exp[i] = e; });
    const lid = await listId(liste); if (!lid) throw new Error(`Liste « ${liste} » introuvable : elle doit exister sur le site SharePoint (colonnes : ${champs.map(c => c[1]).join(', ')})`);
    const cols = await columns(liste), real = resolveCols(cols, Object.keys(typ));
    Object.keys(typ).forEach(n => { if (!(n in real)) { const r = Object.values(resolveCols(cols, [exp[n]]))[0]; if (r) real[n] = r; } });
    const use = Object.keys(typ).filter(n => n in real), missing = Object.keys(typ).filter(n => !(n in real));
    if (!real.Title) throw new Error('Colonne Title absente de la liste ' + liste);
    const ex = new Map((await items(liste, use.map(n => real[n]).join(','))).map(([id, f]) => [String(f[real.Title]), [id, f]]));
    const sid = await siteId(), nouveaux = [], modifies = []; let identiques = 0; const vus = new Set();
    for (const r0 of rows) {
      const cle = String(r0.Title); if (vus.has(cle)) continue; vus.add(cle);
      const f = Object.fromEntries(Object.entries(r0).filter(([n]) => use.includes(n)));
      const e = ex.get(cle);
      if (!e) { nouveaux.push({ cle, method: 'POST', url: `/sites/${sid}/lists/${lid}/items`, body: { fields: Object.fromEntries(Object.entries(f).filter(([, v]) => v != null).map(([n, v]) => [real[n], v])) } }); continue; }
      const diff = Object.entries(f).filter(([n, v]) => gnorm(v, typ[n]) !== gnorm(e[1][real[n]], typ[n]));
      if (diff.length) modifies.push({ cle, method: 'PATCH', url: `/sites/${sid}/lists/${lid}/items/${e[0]}/fields`, body: Object.fromEntries(diff.map(([n, v]) => [real[n], v])) });
      else identiques++;
    }
    return { nouveaux, modifies, identiques, missing, total: rows.length };
  }
  async function gmaoSend(reqs) {
    let ok = 0, wait = reqs.slice(); const ko = [], prog = () => window.dispatchEvent(new CustomEvent('gmao-progress', { detail: { done: ok + ko.length, total: reqs.length } }));
    prog();
    for (let tour = 0; tour < 8 && wait.length; tour++) {
      const late = []; let pause = 0;
      for (let i = 0; i < wait.length; i += 15) {
        const lot = wait.slice(i, i + 15);
        const res = await req('POST', '/$batch', { requests: lot.map((x, k) => ({ id: String(k), method: x.method, url: x.url, headers: { 'Content-Type': 'application/json' }, body: x.body })) });
        (res.responses || []).forEach(sub => {
          const s = +sub.status, x = lot[+sub.id];
          if (s >= 200 && s < 300) ok++;
          else if ([429, 503, 504].includes(s)) { late.push(x); pause = Math.max(pause, +((sub.headers || {})['Retry-After'] || 0)); }
          else ko.push(`${x.cle} : ${s} ${String(((sub.body || {}).error || {}).message || '').slice(0, 150)}`);
        });
        prog(); if (pause) await new Promise(r => setTimeout(r, Math.min(60, pause) * 1000));
      }
      if (late.length) await new Promise(r => setTimeout(r, Math.min(60, 5 * (tour + 1)) * 1000));
      wait = late;
    }
    wait.forEach(x => ko.push(`${x.cle} : limitation SharePoint persistante (relance l'envoi : il reprendra là où il s'est arrêté)`));
    prog();
    return { ok, ko };
  }

  /* ---------- routeur ---------- */
  async function api(path, o) {
    o = o || {}; const method = (o.method || 'GET').toUpperCase();
    const [p, qs] = path.split('?'), q = Object.fromEntries(new URLSearchParams(qs || ''));
    await ready;
    if (p === 'sp/status') {
      if (!st.acc) return { connected: false, pending: false, login: null, error: null, user: null, role: 'admin' };
      return { connected: true, pending: false, login: null, error: null, user: st.acc.username, role: await role() };
    }
    if (p === 'sp/login') { await login(); return { ok: true }; }
    if (p === 'sp/logout') { await logout(); return { ok: true }; }
    if (p === 'sp/pull') return (st.acc ? (await items(L_CONF, 'Title')).map(([, f]) => f.Title).filter(t => t && !t.includes('§')) : []);
    if (p === 'sources') {
      const s = Object.keys(st.data).map(n => ({ id: `0:SharePoint/${n}.xlsx`, name: n + '.xlsx', group: 'Importés' }))
        .concat(Object.keys(st.up).map(n => ({ id: '0:' + n, name: n, group: 'Importés' })));
      return { sources: s, folders: [] };
    }
    if (p === 'sp/import') return importList(q.list);
    if (p === 'upload') {
      const name = q.name, tb = parseWorkbook(o.body);
      if (!Object.keys(tb).length) throw new Error('Fichier vide ou illisible');
      st.up[name] = tb; return { id: '0:' + name };
    }
    if (p === 'diag') return [];
    if (p === 'tables') {
      const over = jq(q.over), hdr = jq(q.hdr);
      return tablesOf(q.src, hdr).map(x => ({
        id: x.id, sheet: x.sheet, role: x.role, n: x.t.n, hdr: x.h0 + 1, autoHdr: (x.auto0 != null ? x.auto0 : x.h0) + 1,
        cols: Object.keys(x.t.raw).map(c => { const k = ((over[x.id] || {})[c] in KIND_TYPE) ? over[x.id][c] : x.t.auto[c]; return { name: c, type: KIND_TYPE[k], kind: k, auto: x.t.auto[c] }; })
      }));
    }
    if (p === 'table') {
      const over = jq(q.over), hdr = jq(q.hdr), x = tablesOf(q.src, hdr).find(t => t.id === q.table);
      if (!x) throw new Error(`Tableau introuvable : « ${q.table} ». Rechoisis le tableau du bloc.`);
      const columns = {}, types = {};
      Object.keys(x.t.raw).forEach(c => { const k = ((over[x.id] || {})[c] in KIND_TYPE) ? over[x.id][c] : x.t.auto[c]; columns[c] = convert(x.t.raw[c], k); types[c] = KIND_TYPE[k]; });
      return { columns, types, n: x.t.n };
    }
    if (p === 'sp/sites') {
      if (!q.fresh && st.sites && Date.now() - st.sitesT < 300000) return st.sites;
      const acc = {};
      for (const [nom, k] of [['GS_Gmao_Prev', 'prev'], ['GS_Gmao_Corr', 'corr']]) {
        const real = resolveCols(await columns(nom), ['EnsembleImmobilier']).EnsembleImmobilier;
        if (!real) throw new Error(`Colonne « EnsembleImmobilier » introuvable dans ${nom}`);
        (await items(nom, real)).forEach(([, f]) => {
          const v = String(f[real] || '').trim(); if (!v) return;
          const m = /(\d{3,6})\s*$/.exec(v), code = m ? m[1] : v;
          (acc[code] = acc[code] || { code, label: v, prev: 0, corr: 0 })[k]++;
        });
      }
      st.sites = Object.values(acc).sort((a, b) => a.label.localeCompare(b.label)); st.sitesT = Date.now(); return st.sites;
    }
    if (p === 'sp/plannings') {
      if (!q.fresh && st.plans && Date.now() - st.plansT < 300000) return st.plans;
      const out = { plan: {}, sst: {} };
      for (const [k, nom] of [['plan', 'GS_Planning'], ['sst', 'GS_PlanningSst']]) {
        try { (await items(nom, 'Title,DataJSON')).forEach(([, f]) => { try { out[k][f.Title || ''] = JSON.parse(f.DataJSON || '{}'); } catch (e) { } }); } catch (e) { }
      }
      st.plans = out; st.plansT = Date.now(); return out;
    }
    if (p === 'tpls' && method === 'GET') return (await items(L_CONF, 'Title')).map(([, f]) => f.Title || '').filter(t => /^tpl§[^§]+$/.test(t)).map(t => t.slice(4)).sort();
    if (p === 'configs' && method === 'GET') return (await items(L_CONF, 'Title')).map(([, f]) => f.Title).filter(t => t && !t.includes('§')).sort();
    if (p.startsWith('configs/')) {
      const name = decodeURIComponent(p.slice(8)), lid = await listId(L_CONF);
      if (!lid) throw new Error(`Liste « ${L_CONF} » introuvable`);
      const all = await items(L_CONF), found = all.find(([, f]) => f.Title === name);
      const extras = all.filter(([, f]) => (f.Title || '').startsWith(name + '§'));  /* configs volumineuses : morceaux « nom§2 », « nom§3 »… */
      if (method === 'GET') {
        if (!found) throw new Error('inconnu');
        let j = found[1].Json || '';
        const m = /^§(\d+)§/.exec(j);
        if (m) { j = j.slice(m[0].length); for (let k = 2; k <= +m[1]; k++) { const e = extras.find(([, f]) => f.Title === name + '§' + k); if (!e) throw new Error('Config incomplète : morceau ' + k + ' introuvable'); j += e[1].Json || ''; } }
        return JSON.parse(await unpack(j));
      }
      if ((await role()) !== 'admin') throw new Error('Seuls les administrateurs peuvent modifier les configs');
      if (method === 'PUT') {
        const packed = await pack(o.body), SZ = 50000, parts = [];
        for (let i = 0; i < packed.length; i += SZ) parts.push(packed.slice(i, i + SZ));
        if (parts.length > 8) throw new Error('Config trop volumineuse pour SharePoint (' + packed.length + ' caractères compressés, max 400 000) : allège les images');
        let base = { DateMaj: nowIso(), Auteur: st.acc.username };
        try { const have = new Set((await columns(L_CONF)).map(c => c.name)); base = Object.fromEntries(Object.entries(base).filter(([k]) => have.has(k))); } catch (e) { /* colonnes illisibles : on tente tout */ }
        const sid = await siteId(), n = parts.length;
        for (let k = 1; k <= n; k++) {
          const title = k === 1 ? name : name + '§' + k, js = (k === 1 && n > 1 ? '§' + n + '§' : '') + parts[k - 1];
          const ex = k === 1 ? found : extras.find(([, f]) => f.Title === title);
          if (ex) await req('PATCH', `/sites/${sid}/lists/${lid}/items/${ex[0]}/fields`, { Json: js, ...base });
          else await req('POST', `/sites/${sid}/lists/${lid}/items`, { fields: { Title: title, Json: js, ...base } });
        }
        for (const [id, f] of extras) { const k = +(f.Title.split('§')[1] || 0); if (k > n) await req('DELETE', `/sites/${sid}/lists/${lid}/items/${id}`); }
        return { ok: true, sp: 'SharePoint : config ' + (found ? 'mise à jour' : 'créée') };
      }
      if (method === 'DELETE') { for (const [id] of [...(found ? [found] : []), ...extras]) await req('DELETE', `/sites/${await siteId()}/lists/${lid}/items/${id}`); return { ok: true }; }
    }
    if (p === 'comments') {
      if (method === 'GET') {
        const out = {};
        (await items(L_COMM)).forEach(([, f]) => { if (f.Rapport === q.rapport && f.Periode === q.periode) out[f.Bloc] = { texte: f.Texte || '', valide: !!f.Valide, auteur: f.Auteur || '', date: f.DateMaj || '' }; });
        return out;
      }
      const d = JSON.parse(o.body), key = `${d.rapport}|${d.periode}|${d.bloc}`, lid = await listId(L_COMM);
      if (!lid) throw new Error(`Liste « ${L_COMM} » introuvable`);
      const fields = { Rapport: d.rapport, Periode: d.periode, Bloc: d.bloc, Texte: d.texte || '', Auteur: st.acc.username, Valide: !!d.valide, DateMaj: nowIso() };
      const found = (await items(L_COMM)).find(([, f]) => f.Title === key);
      if (found) await req('PATCH', `/sites/${await siteId()}/lists/${lid}/items/${found[0]}/fields`, fields);
      else await req('POST', `/sites/${await siteId()}/lists/${lid}/items`, { fields: { Title: key, ...fields } });
      return { ok: true };
    }
    if (p === 'sp/entries/info') {
      const E = await entriesCols(), sel = ENT_KEYS.filter(w => E.real[w]).map(w => E.real[w]).join(',');
      const existing = (await items(L_ENT, sel)).map(([, f]) => Object.fromEntries(ENT_KEYS.filter(w => E.real[w]).map(w => [w, f[E.real[w]]])));
      let clients = []; try { clients = [...new Set((await items('GS_Clients', 'Title')).map(([, f]) => String(f.Title || '').trim()).filter(Boolean))].sort(); } catch (e) { }
      return { clients, existing, missing: ENT_FIELDS.filter(w => !E.real[w]), dateCols: [...E.dates], user: st.acc && st.acc.username };
    }
    if (p === 'sp/entries/add') {  /* AJOUT seulement : jamais de modification ni de suppression */
      if (!st.acc) throw new Error('Non connecté à SharePoint');
      if ((await role()) !== 'admin') throw new Error('Import réservé aux administrateurs (GS_Users)');
      const rows = JSON.parse(o.body).rows, E = await entriesCols(), base = `/sites/${await siteId()}/lists/${E.lid}/items`;
      let wait = rows.map(r => {
        const f = {};
        Object.entries(r).forEach(([w, v]) => { if (!E.real[w] || v == null || v === '') return; f[E.real[w]] = E.dates.has(w) && String(v).length === 10 ? v + 'T12:00:00Z' : v; });
        return { cle: String(r.Title || ''), body: { fields: f } };
      });
      let ok = 0; const ko = [];
      for (let tour = 0; tour < 6 && wait.length; tour++) {
        const late = [];
        for (let i = 0; i < wait.length; i += 20) {
          const lot = wait.slice(i, i + 20);
          const res = await req('POST', '/$batch', { requests: lot.map((x, k) => ({ id: String(k), method: 'POST', url: base, headers: { 'Content-Type': 'application/json' }, body: x.body })) });
          (res.responses || []).forEach(sub => {
            const s = +sub.status, x = lot[+sub.id];
            if (s >= 200 && s < 300) ok++;
            else if ([429, 503, 504].includes(s)) late.push(x);
            else ko.push(`${x.cle} : ${s} ${String(((sub.body || {}).error || {}).message || '').slice(0, 150)}`);
          });
        }
        if (late.length) await new Promise(r => setTimeout(r, 3000 * (tour + 1)));
        wait = late;
      }
      wait.forEach(x => ko.push(`${x.cle} : limitation SharePoint, relance l'import (les lignes déjà envoyées seront reconnues)`));
      return { ok, ko, missing: ENT_FIELDS.filter(w => !E.real[w]) };
    }
    if (p === 'sp/gmao/plan' || p === 'sp/gmao/send') {
      if (!st.acc) throw new Error('Non connecté à SharePoint');
      const d = JSON.parse(o.body), plan = await gmaoPlan(d.liste, d.rows);
      const bilan = { nouvelles: plan.nouveaux.length, modifiees: plan.modifies.length, identiques: plan.identiques, missing: plan.missing, lignes: plan.total };
      if (p === 'sp/gmao/plan') return bilan;
      if ((await role()) !== 'admin') throw new Error('Envoi réservé aux administrateurs (GS_Users)');
      const r = await gmaoSend([...plan.nouveaux, ...plan.modifies]);
      return { ...bilan, ok: r.ok, ko: r.ko };
    }
    throw new Error('Non disponible dans la version web : ' + p);
  }
  window.StudioAPI = api;

  /* ---------- écran de connexion + masquage des outils PC ---------- */
  document.addEventListener('DOMContentLoaded', async () => {
    const hide = document.createElement('style'); hide.textContent = ''; document.head.append(hide);
    try { await ready; } catch (e) { return; }
    if (st.acc) return;
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;background:#fff;z-index:9999;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:14px;font-family:inherit';
    ov.innerHTML = '<img src="logo_se3m.png" style="height:56px"><h2 style="margin:0">Studio de reporting</h2><div style="color:#838383">Connecte-toi avec ton compte SE3M pour accéder aux rapports.</div>';
    const b = document.createElement('button'); b.textContent = 'Se connecter avec Microsoft'; b.className = 'pri';
    b.style.cssText = 'padding:10px 22px;font-size:15px;border-radius:8px;border:0;background:#bacd00;color:#1f2937;font-weight:700;cursor:pointer';
    b.onclick = async () => { try { await login(); location.reload(); } catch (e) { m.textContent = e.message; } };
    const m = document.createElement('div'); m.style.color = '#e31222';
    ov.append(b, m); document.body.append(ov);
  });
})();
