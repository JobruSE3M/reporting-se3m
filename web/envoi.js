(() => {
  const $ = s => document.querySelector(s);
  const api = async (p, o) => { const r = await fetch('/api/' + p, o); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; };
  const PH = { attente: 'En attente…', lecture: 'Lecture du fichier…', sharepoint: 'Connexion à la liste SharePoint…', comparaison: 'Comparaison avec SharePoint…', envoi: 'Envoi vers SharePoint', fin: 'Terminé' };
  let sp = { connected: false };
  const el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; };
  const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

  async function refreshConn() {
    try { sp = await api('sp/status'); } catch (e) { sp = { connected: false }; }
    const c = $('#conn'); c.innerHTML = '';
    if (sp.connected) { c.append(el('span', 'okc', '✔ Connecté à SharePoint : ' + esc(sp.user || ''))); return; }
    const b = el('button', 'pri', '🔌 Se connecter à SharePoint'); c.append(el('span', null, 'Non connecté.'), b);
    b.onclick = async () => {
      try {
        const m = await api('sp/login', { method: 'POST' });
        c.innerHTML = `Ouvre <a href="${m.url}" target="_blank">${m.url}</a> et tape le code : <span id="code">${esc(m.code)}</span>`;
        const t = setInterval(async () => { await refreshStatusOnly(); if (sp.connected || (!sp.pending && sp.error)) { clearInterval(t); refreshConn(); } }, 2000);
      } catch (e) { c.append(el('div', 'err', esc(e.message))); }
    };
  }
  async function refreshStatusOnly() { try { sp = await api('sp/status'); } catch (e) { /* */ } }

  function addFile(f) {
    if (!/\.xlsx$/i.test(f.name)) { card(f.name).querySelector('.msg').innerHTML = '<span class="err">Format non géré (il faut un .xlsx).</span>'; return; }
    const c = card(f.name);
    const set = (txt, cls) => { c.querySelector('.msg').innerHTML = txt; c.querySelector('.bar').className = 'bar ' + (cls || ''); };
    const bar = pct => c.querySelector('.bar > i').style.width = pct + '%';
    const kv = st => {
      c.querySelector('.kv').innerHTML = st && st.lignes != null ? `<div><b>${st.lignes}</b>lignes dans le fichier</div><div><b>${st.nouvelles ?? '–'}</b>nouvelles</div><div><b>${st.modifiees ?? '–'}</b>modifiées</div><div><b>${st.identiques ?? '–'}</b>identiques</div>` : '';
    };
    const poll = (jid, onEnd) => {
      const t = setInterval(async () => {
        let j; try { j = await api('gmao/job?id=' + jid); } catch (e) { clearInterval(t); return set('<span class="err">' + esc(e.message) + '</span>', 'ko'); }
        const s = j.stats || {};
        c.querySelector('h3').innerHTML = esc(f.name) + (s.type ? ` <span class="hint">· ${esc(s.type)} → ${esc(s.liste)}</span>` : '');
        kv(s);
        if (j.phase === 'envoi' && j.total) { bar(Math.round(j.done / j.total * 100)); set(`Envoi vers SharePoint : ${j.done} / ${j.total} lignes`); }
        else if (j.state === 'run') { bar(j.phase === 'comparaison' ? 15 : 5); set(PH[j.phase] || j.phase); }
        if (j.state !== 'run') { clearInterval(t); onEnd(j, s); }
      }, 700);
    };
    set('Analyse du fichier…');
    f.arrayBuffer().then(buf => api('gmao/depot?name=' + encodeURIComponent(f.name), { method: 'POST', body: buf })).then(r => {
      poll(r.job, (j, s) => {
        if (j.state === 'erreur') return set('<span class="err">' + esc(j.error) + '</span>', 'ko');
        bar(0);
        if (s.liste_absente) return set(`<span class="err">La liste ${esc(s.liste)} n'existe pas dans SharePoint : crée-la d'abord à partir du modèle (dossier modeles_listes).</span>`, 'ko');
        if (!s.nouvelles && !s.modifiees) return set('<span class="okc">Rien à envoyer : tout est déjà à jour dans SharePoint.</span>', 'ok'), bar(100);
        const act = c.querySelector('.act'), b = el('button', 'pri', `Envoyer ${s.nouvelles || 0} nouvelle(s) + ${s.modifiees || 0} modifiée(s)`);
        set(''); act.append(b);
        const envoyer = async () => {
          act.innerHTML = ''; set('Démarrage de l\'envoi…');
          try {
            const g = await api('gmao/envoyer?id=' + encodeURIComponent(r.id), { method: 'POST' });
            poll(g.job, (j2, s2) => {
              if (j2.state === 'erreur') {
                set('<span class="err">' + esc(j2.error) + '</span>', 'ko');
                const rb = el('button', null, 'Réessayer'); rb.onclick = envoyer; act.append(rb); return;
              }
              bar(100); set(`<span class="okc">✔ Terminé : ${s2.nouvelles || 0} ajoutée(s), ${s2.modifiees || 0} mise(s) à jour. Fichier rangé dans exports_gmao/traites.</span>`, 'ok');
            });
          } catch (e) { set('<span class="err">' + esc(e.message) + '</span>', 'ko'); }
        };
        b.onclick = envoyer;
      });
    }).catch(e => set('<span class="err">' + esc(e.message) + '</span>', 'ko'));
  }
  function card(name) {
    const c = el('div', 'fcard', `<h3>${esc(name)}</h3><div class="kv"></div><div class="bar"><i></i></div><div class="msg hint"></div><div class="act row2"></div>`);
    $('#list').prepend(c); return c;
  }
  const drop = $('#drop'), inp = $('#file');
  drop.onclick = () => inp.click();
  inp.onchange = () => { [...inp.files].forEach(addFile); inp.value = ''; };
  ['dragenter', 'dragover'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', ev => [...ev.dataTransfer.files].forEach(addFile));
  window.addEventListener('dragover', e => e.preventDefault()); window.addEventListener('drop', e => e.preventDefault());
  refreshConn();
})();
