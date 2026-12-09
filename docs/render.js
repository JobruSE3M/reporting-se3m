/* Rendu partagé : éditeur ET rapport HTML autonome. Aucune dépendance sauf ECharts. */
(function (g) {
  const PALETTE = ['#2E6FE8', '#BACD00', '#F59E0B', '#838383', '#4AA3D8', '#779824', '#1A5276', '#C9D36A', '#16A085', '#E31222'];
  const PAGE_W = 1280, PAGE_H = 720;

  /* ---------- utilitaires ---------- */
  const isNum = v => typeof v === 'number' && !isNaN(v);
  const pad2 = n => String(n).padStart(2, '0');
  function fmtNum(v, b) {
    if (v == null || isNaN(v)) return '–';
    const f = b.format || 'auto';
    let s;
    if (f === 'hm' || f === 'hhmm' || f === 'min') {  // durée en heures décimales
      const neg = v < 0, tot = Math.round(Math.abs(v) * 60), H = Math.floor(tot / 60), M = tot % 60;
      s = (neg ? '-' : '') + (f === 'hm' ? `${H} h ${pad2(M)}` : f === 'hhmm' ? `${H}:${pad2(M)}` : `${tot} min`);
      return s + (b.unit ? ' ' + b.unit : '');
    }
    if (f === 'auto') s = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 }).format(v);
    else if (f === 'pct') s = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(v * 100) + ' %';
    else s = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: +f, maximumFractionDigits: +f }).format(v);
    return s + (b.unit ? ' ' + b.unit : '');
  }
  let HL = null;  // surbrillance croisée : {tk, col, gran, key, src}
  function setHL(h) { HL = h; if (g.Studio && g.Studio.onHl) g.Studio.onHl(); }
  function hlSet(b, t, ctx) {
    ctx = ctx || {};
    if (!HL || HL.tk !== ctx.tk || HL.src === b.id || !(HL.col in t.columns)) return null;
    if (!HL._s) { HL._s = new Set(); const n = t.columns[HL.col].length; for (let i = 0; i < n; i++) if (keyOf(t, HL.col, HL.gran, i) === HL.key) HL._s.add(i); }
    return HL._s;
  }
  const pctB = (b, how) => (how === 'pct') ? { ...b, unit: b.unit || '%', format: (!b.format || b.format === 'auto') ? '1' : b.format } : b;
  function ruleColor(b, v) {  // règles de couleur : la 1re qui correspond gagne
    if (v == null || isNaN(v) || !(b.rules && b.rules.length)) return '';
    const x = b.format === 'pct' ? v * 100 : v;
    for (const r of b.rules) {
      if (r.v === '' || r.v == null || isNaN(+r.v) || !r.color) continue;
      const a = +r.v, c = +r.v2;
      const ok = r.op === '<' ? x < a : r.op === '<=' ? x <= a : r.op === '>' ? x > a : r.op === '>=' ? x >= a : r.op === 'between' ? (x >= a && x <= c) : false;
      if (ok) return r.color;
    }
    return '';
  }
  function tkey(b, cfg) {
    const s = (b.src && b.src.id) ? b.src : cfg.source || {};
    return (s.id || '') + '||' + (s.table || '');
  }
  function usedCols(b) {
    const s = new Set();
    const add = c => { if (c) s.add(c); };
    add(b.x); add(b.timeCol); add(b.splitBy); add(b.cat); add(b.val); add(b.groupBy); add(b.groupBy2); add(b.sortCol);
    (b.series || []).forEach(x => add(x.col));
    (b.columns || []).forEach(add);
    (b.filters || []).forEach(f => add(f.col));
    return s;
  }

  /* ---------- filtres / agrégats ---------- */
  function siteCode(v) { if (v == null) return '(vide)'; const s = String(v).trim(), m = s.match(/(\d{3,6})\s*$/); return m ? m[1] : s; }
  function filterIdx(t, filters) {
    let idx = [...Array(t.n).keys()];
    for (const f of filters || []) {
      if (f.codes) {  // filtre de site : on compare le code bâtiment (nombre en fin de libellé)
        if (!f.codes.length || !(f.col in t.columns)) continue;
        const set = new Set(f.codes), c = t.columns[f.col];
        idx = idx.filter(i => set.has(siteCode(c[i])));
        continue;
      }
      if (f.col && f.col in t.columns && !f.op) {  // filtre « cases à cocher / période / min-max »
        const c = t.columns[f.col], ty = t.types[f.col];
        if (ty === 'text') {
          if (!f.vals || !f.vals.length) continue;
          const set = new Set(f.vals); idx = idx.filter(i => set.has(c[i] == null ? '(vide)' : String(c[i])));
        } else if (ty === 'date') {
          if (!f.from && !f.to) continue;
          idx = idx.filter(i => { const v = c[i]; if (v == null) return false; const d = v.slice(0, 10); return !(f.from && d < f.from) && !(f.to && d > f.to); });
        } else {
          const hasMin = f.min !== '' && f.min != null, hasMax = f.max !== '' && f.max != null;
          if (!hasMin && !hasMax) continue;
          idx = idx.filter(i => { const v = c[i]; return v != null && !(hasMin && v < +f.min) && !(hasMax && v > +f.max); });
        }
        continue;
      }
      if (!f.col || !(f.col in t.columns) || f.value === '' || f.value == null) continue;
      const c = t.columns[f.col], num = t.types[f.col] === 'numeric';
      const val = num ? parseFloat(String(f.value).replace(',', '.')) : String(f.value);
      const list = String(f.value).split(';').map(s => s.trim());
      idx = idx.filter(i => {
        const v = c[i];
        if (v == null) return f.op === '≠';
        switch (f.op) {
          case '=': return num ? v === val : String(v) === val;
          case '≠': return num ? v !== val : String(v) !== val;
          case '>': return v > val;
          case '<': return v < val;
          case '≥': return v >= val;
          case '≤': return v <= val;
          case 'contient': return String(v).toLowerCase().includes(String(f.value).toLowerCase());
          case 'dans': return list.includes(String(v));
        }
        return true;
      });
    }
    return idx;
  }
  function agg(vals, how, pv, pd) {
    const nn = vals.filter(v => v != null && !(typeof v === 'number' && isNaN(v)));
    if (how === 'pct') {  // % de lignes dont la valeur est cochée (pv), sur le total des valeurs prises en compte (pd, vide = toutes)
      const nz = x => String(x ?? '').trim().toLowerCase();
      const num = new Set((Array.isArray(pv) ? pv : [pv]).map(nz));
      const den = Array.isArray(pd) && pd.length ? new Set([...pd.map(nz), ...num]) : null;
      const base = den ? nn.filter(v => den.has(nz(v))) : nn;
      if (!base.length) return null;
      return base.filter(v => num.has(nz(v))).length / base.length * 100;
    }
    if (how === 'count') return nn.length;
    if (how === 'nunique') return new Set(nn).size;
    if (!nn.length) return null;
    if (how === 'first') return nn[0];
    if (how === 'last') return nn[nn.length - 1];
    const n = nn.map(Number).filter(x => !isNaN(x));
    if (!n.length) return null;
    switch (how) {
      case 'mean': return n.reduce((a, b) => a + b, 0) / n.length;
      case 'min': return Math.min(...n);
      case 'max': return Math.max(...n);
      default: return n.reduce((a, b) => a + b, 0);
    }
  }
  const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
  function isoWeekKey(y, m, d) {
    const dt = new Date(Date.UTC(y, m - 1, d)), dn = (dt.getUTCDay() + 6) % 7;
    dt.setUTCDate(dt.getUTCDate() - dn + 3);
    const iy = dt.getUTCFullYear(), ft = new Date(Date.UTC(iy, 0, 4));
    const w = 1 + Math.round(((dt - ft) / 86400000 - 3 + ((ft.getUTCDay() + 6) % 7)) / 7);
    return `${iy}-S${pad(w)}`;
  }
  /* clé de regroupement d'une date selon la partie choisie (gran) */
  function keyOf(t, col, gran, i) {
    const v = col ? t.columns[col][i] : i;
    if (v == null) return '∅';
    if (t.types[col] === 'date') {
      const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}))?/.exec(v);
      if (m) switch (gran) {
        case 'year': return m[1];
        case 'quarter': return `${m[1]}-T${Math.floor((+m[2] - 1) / 3) + 1}`;
        case 'month': return `${m[1]}-${m[2]}`;
        case 'week': return isoWeekKey(+m[1], +m[2], +m[3]);
        case 'weekday': return String(((new Date(+m[1], +m[2] - 1, +m[3]).getDay() + 6) % 7) + 1);
        case 'hour': return m[4] || '00';
        case 'day': return `${m[1]}-${m[2]}-${m[3]}`;
      }
    }
    return v;
  }
  const MS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const ML = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  /* format d'affichage des dates : b.dateFmt (mois) et b.dayFmt (jours) */
  function fmtDate(v, b) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(v);
    if (!m) return v;
    const f = (b && b.dayFmt) || 'full', mo = +m[2] - 1, hh = m[4] || '00', mi = m[5] || '00', ss = m[6] || '00', h12 = (+hh % 12) || 12, ap = +hh < 12 ? 'AM' : 'PM';
    switch (f) {
      case 'fullt': return `${m[3]}/${m[2]}/${m[1]} ${hh}:${mi}`;
      case 'time': return `${hh}:${mi}`;
      case 'times': return `${hh}:${mi}:${ss}`;
      case 'fullts': return `${m[3]}/${m[2]}/${m[1]} ${hh}:${mi}:${ss}`;
      case 'time12': return `${h12}:${mi} ${ap}`;
      case 'full12': return `${m[3]}/${m[2]}/${m[1]} ${h12}:${mi} ${ap}`;
      case 'hm': return `${hh}h${mi}`;
      case 'hour': return `${hh} h`;
      case 'weekday': return JOURS[(new Date(+m[1], mo, +m[3]).getDay() + 6) % 7];
      case 'week': { const k = isoWeekKey(+m[1], +m[2], +m[3]).split('-S'); return `S${+k[1]} ${k[0]}`; }
      case 'quarter': return `T${Math.floor(mo / 3) + 1} ${m[1]}`;
      case 'month': return `${ML[mo]} ${m[1]}`;
      case 'year': return m[1];
      case 'short': return `${+m[3]} ${MS[mo]}`;
      case 'dm': return `${m[3]}/${m[2]}`;
      default: return `${m[3]}/${m[2]}/${m[1]}`;
    }
  }
  function labelOf(k, t, col, gran, b) {
    if (t.types[col] === 'date' && typeof k === 'string') {
      if (gran === 'weekday') return JOURS[+k - 1] || k;
      if (gran === 'hour') return k + ' h';
      let q = /^(\d{4})-T(\d)$/.exec(k); if (q) return `T${q[2]} ${q[1]}`;
      q = /^(\d{4})-S(\d{2})$/.exec(k); if (q) return `S${+q[2]} ${q[1]}`;
      const ym = /^(\d{4})-(\d{2})$/.exec(k);
      if (ym) {
        const f = (b && b.dateFmt) || 'long', mo = +ym[2] - 1;
        return f === 'short' ? `${MS[mo]} ${ym[1].slice(2)}` : f === 'num' ? `${ym[2]}/${ym[1]}` : f === 'mono' ? MS[mo] : `${ML[mo]} ${ym[1]}`;
      }
      return fmtDate(k, b);
    }
    return String(k);
  }
  function groups(t, idx, col, gran, sort) {
    const m = new Map();
    idx.forEach(i => { const k = keyOf(t, col, gran, i); (m.get(k) || m.set(k, []).get(k)).push(i); });
    let keys = [...m.keys()];
    if (col && (t.types[col] === 'date' || t.types[col] === 'numeric'))
      keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return { m, keys };
  }
  const seriesName = (s, b) => s.name || (s.col ? `${s.col}` + (s.agg && s.agg !== 'sum' ? ` (${s.agg})` : '') : 'Lignes');

  /* ---------- période du rapport, N-1, cumul ---------- */
  const pad = n => String(n).padStart(2, '0');
  const isoD = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const frD = iso => iso ? iso.split('-').reverse().join('/') : '';
  function period(rep) {
    const p = (rep && rep.period) || { mode: 'none' };
    if (p.mode === 'none') return null;
    const ref = rep.refDate ? new Date(rep.refDate + 'T12:00:00') : new Date();
    const y = ref.getFullYear(), m = ref.getMonth();
    let from, to;
    if (p.mode === 'custom') { from = p.from; to = p.to; }
    else if (p.mode === 'curMonth') { from = isoD(new Date(y, m, 1)); to = isoD(new Date(y, m + 1, 0)); }
    else if (p.mode === 'prevQuarter') { const q = Math.floor(m / 3) * 3 - 3; from = isoD(new Date(y, q, 1)); to = isoD(new Date(y, q + 3, 0)); }
    else if (p.mode === 'prevYear') { from = isoD(new Date(y - 1, 0, 1)); to = isoD(new Date(y - 1, 11, 31)); }
    else { from = isoD(new Date(y, m - 1, 1)); to = isoD(new Date(y, m, 0)); }  // prevMonth
    if (!from || !to) return null;
    const [cm, cd] = (rep.cumStart || '01-01').split('-').map(Number);
    const tD = new Date(to + 'T12:00:00');
    let cf = new Date(tD.getFullYear(), cm - 1, cd);
    if (cf > tD) cf = new Date(tD.getFullYear() - 1, cm - 1, cd);
    const sameMonth = from.slice(0, 7) === to.slice(0, 7);
    const label = sameMonth ? tD.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }) : `${frD(from)} au ${frD(to)}`;
    return { from, to, cumFrom: isoD(cf), label, N: tD.getFullYear() };
  }
  function shiftISO(s, n) {
    if (/^\d{4}$/.test(s)) return String(+s + n);
    const qw = /^(\d{4})-([TS]\d+)$/.exec(s); if (qw) return `${+qw[1] + n}-${qw[2]}`;
    const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?(.*)$/.exec(s);
    if (!m) return s;
    const y = +m[1] + n; let d = m[3];
    if (d && m[2] === '02' && d === '29' && !((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0)) d = '28';
    return `${y}-${m[2]}${d ? '-' + d : ''}${m[4]}`;
  }
  function timeRange(b, rep, shift) {
    const mode = b.timeMode || 'period'; if (mode === 'all') return null;
    let from, to;
    if (mode === 'custom') { from = b.timeFrom; to = b.timeTo; if (!from || !to) return null; }
    else { const P = period(rep); if (!P) return null; from = mode === 'cumul' ? P.cumFrom : P.from; to = P.to; }
    if (shift) { from = shiftISO(from, shift); to = shiftISO(to, shift); }
    return { from, to };
  }
  function timeCol(b, t) {
    if (b.timeCol && t.types[b.timeCol] === 'date') return b.timeCol;
    if (b.x && t.types[b.x] === 'date') return b.x;
    const ds = Object.keys(t.columns).filter(c => t.types[c] === 'date');
    return ds.find(c => /date/i.test(c)) || ds[0] || null;
  }
  /* lignes retenues : filtres de la page + filtres du bloc + période (o.noTime / o.shift pour N-1) */
  function blockIdx(b, t, ctx, o) {
    o = o || {}; const rep = (ctx && ctx.report) || {};
    let idx = filterIdx(t, [...(rep.site && rep.site.col ? [rep.site] : []), ...(rep.filters || []), ...(b.filters || [])]);
    if (!o.noTime) {
      const tr = timeRange(b, rep, o.shift || 0), tc = timeCol(b, t);
      if (tr && tc) { const c = t.columns[tc]; idx = idx.filter(i => { const v = c[i]; if (v == null) return false; const d = v.slice(0, 10); return d >= tr.from && d <= tr.to; }); }
    }
    return idx;
  }
  function monthSeq(a, z) {
    const out = []; let [y, m] = a.split('-').map(Number); const [y2, m2] = z.split('-').map(Number);
    while ((y < y2 || (y === y2 && m <= m2)) && out.length < 600) { out.push(`${y}-${pad(m)}`); if (++m > 12) { m = 1; y++; } }
    return out;
  }
  const cumulate = vals => { let run = 0, seen = false; return vals.map(v => { if (v != null) { run += v; seen = true; } return seen ? run : null; }); };
  function subst(str, ctx) {
    if (!str || str.indexOf('{{') < 0) return str;
    const P = period(ctx && ctx.report);
    return str.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => ({ mois: P ? P.label : '', periode: P ? `${frD(P.from)} au ${frD(P.to)}` : '', annee: P ? P.N : '', cumul: P ? `${frD(P.cumFrom)} au ${frD(P.to)}` : '', client: (ctx && ctx.client) || '' })[k.toLowerCase()] ?? m);
  }

  /* ---------- options ECharts ---------- */
  function legendOpt(b) {
    const pos = b.legendPos || 'top';
    if (pos === 'none') return { show: false };
    return { show: true, type: 'scroll', top: pos === 'top' ? 0 : undefined, bottom: pos === 'bottom' ? 0 : undefined,
      right: pos === 'right' ? 0 : undefined, orient: pos === 'right' ? 'vertical' : 'horizontal', top: pos === 'right' ? 'middle' : pos === 'top' ? 0 : undefined };
  }
  function xyOption(b, t, ctx) {
    const rep = (ctx && ctx.report) || {};
    const idx = blockIdx(b, t, ctx), idxBase = blockIdx(b, t, ctx, { noTime: true });
    const defs = (b.series || []).filter(s => s.col || s.agg === 'count');
    if (!defs.length || (b.x && !(b.x in t.columns))) return null;
    const fs = b.fontSize || 12;
    const isDate = b.x && t.types[b.x] === 'date';
    const allScatter = defs.every(s => s.type === 'scatter') && b.x && t.types[b.x] === 'numeric';
    const hasY2 = defs.some(s => s.axis === 1);
    const base = {
      color: PALETTE, animation: false, textStyle: { fontSize: fs },
      legend: legendOpt(b), tooltip: { trigger: allScatter ? 'item' : 'axis' },
      grid: { left: 10, right: 16, top: (b.legendPos || 'top') === 'top' ? 36 : 16, bottom: (b.legendPos === 'bottom') ? 36 : 8, containLabel: true },
    };
    if (b.legendPos === 'right') base.grid.right = 120;
    const yAx = (n, ttl, min, max) => ({
      type: 'value', name: ttl || '', min: min === '' || min == null ? undefined : +min, max: max === '' || max == null ? undefined : +max,
      axisLabel: { formatter: v => fmtNum(v, { format: b.format, unit: b.unit || (defs.every(s => s.agg === 'pct' || s.share) ? '%' : '') }) },
      splitLine: { show: n === 0 && b.gridLines !== false, lineStyle: { color: '#e5e7eb' } }, nameTextStyle: { fontSize: fs },
    });
    const yAxis = [yAx(0, b.yTitle, b.yMin, b.yMax)];
    if (hasY2) yAxis.push(yAx(1, b.y2Title, b.y2Min, b.y2Max));
    const label = s => {
      if (!(s.labels ?? b.showValues)) return { show: false };
      const bar = (s.type || 'bar') === 'bar'; let pos = s.labelPos || 'top';
      if (bar && pos === 'bottom') pos = 'insideBottom'; if (!bar && pos === 'inside') pos = 'top';
      return { show: true, position: pos, fontSize: s.labelSize || fs - 1, color: s.labelColor || undefined, formatter: p => fmtNum(Array.isArray(p.value) ? p.value[1] : p.value, { format: s.labelFmt ? s.labelFmt : ((s.agg === 'pct' || s.share) && (!b.format || b.format === 'auto')) ? '1' : b.format, unit: s.labelUnit != null && s.labelUnit !== '' ? (s.labelUnit === '-' ? '' : s.labelUnit) : ((s.agg === 'pct' || s.share) ? '%' : '') }) };
    };

    if (allScatter) {
      const xs = idx.map(i => t.columns[b.x][i]);
      return { ...base, xAxis: { type: 'value', name: b.xTitle || '', scale: true }, yAxis,
        series: defs.map((s, k) => ({ type: 'scatter', name: seriesName(s, b), yAxisIndex: s.axis === 1 ? 1 : 0, label: label(s),
          itemStyle: s.color ? { color: s.color } : undefined,
          data: idx.map((i, j) => [xs[j], t.columns[s.col][i]]).filter(p => isNum(p[0]) && isNum(p[1])) })) };
    }
    const gr = groups(t, idx, b.x, b.gran, b.sort);
    const gr0 = idxBase === idx ? gr : groups(t, idxBase, b.x, b.gran, b.sort);
    let keys = gr.keys;
    if (isDate && b.gran === 'month') {  // mois sans donnée affichés quand même (cumul, N-1)
      const ok = keys.filter(k => /^\d{4}-\d{2}$/.test(k)), tr = timeRange(b, rep, 0);
      const lo = tr ? tr.from.slice(0, 7) : ok[0], hi = tr ? tr.to.slice(0, 7) : ok[ok.length - 1];
      if (lo && hi) keys = monthSeq(lo, hi);
    }
    if (b.timeSort === 'desc' && b.x && (t.types[b.x] === 'date' || t.types[b.x] === 'numeric')) keys = keys.slice().reverse();
    if (b.sort === 'alpha' || b.sort === 'alphaDesc') keys = keys.slice().sort((a, c) => String(a).localeCompare(String(c), 'fr') * (b.sort === 'alpha' ? 1 : -1));
    const hs = hlSet(b, t, ctx), isSrc = !!(HL && HL.src === b.id && HL.tk === ctx.tk);
    const calc = (s, g, ks, subset, rows) => {
      let vals = ks.map(k => {
        let ii = g.m.get(k) || [];
        if (rows) ii = ii.filter(i => rows.has(i));
        if (subset) ii = ii.filter(i => String(t.columns[b.splitBy][i]) === subset);
        return agg(s.col ? ii.map(i => t.columns[s.col][i]) : ii, s.agg || 'sum', s.pv, s.pvDen);
      });
      if (s.share) { const tot = vals.reduce((a, v) => a + (typeof v === 'number' ? v : 0), 0); vals = vals.map(v => (typeof v === 'number' && tot ? v / tot * 100 : null)); }  /* % du total de la série */
      return s.cum ? cumulate(vals) : vals;
    };
    const mk = (s, subset, name, ci) => ({ def: s, name, ci, vals: calc(s, gr, keys, subset) });
    let ser = [];
    defs.forEach((s, k) => {
      if (k === 0 && b.splitBy && b.splitBy in t.columns) {
        const vs = [...new Set(idx.map(i => t.columns[b.splitBy][i]).filter(v => v != null))].map(String).sort().slice(0, 12);
        vs.forEach(v => ser.push(mk(s, v, v, ser.length)));
      } else ser.push(mk(s, null, seriesName(s, b), ser.length));
    });
    if (isDate && !['weekday', 'hour'].includes(b.gran)) {  // séries de comparaison N-1 / N-2 : mêmes données décalées d'un an, alignées sur les mêmes mois
      const prevs = [];
      ser.forEach(e => {
        const n = +e.def.cmp; if (!n) return;
        const sub = ser.length > defs.length ? e.name : null;
        const ks = keys.map(k => shiftISO(k, -n));
        prevs.push({ def: e.def, ci: e.ci, prev: n, name: `${e.name} (N-${n})`, vals: calc(e.def, gr0, ks, sub) });
      });
      ser = ser.concat(prevs);
    }
    if (hs) {  // surbrillance : séries de la sélection superposées aux séries complètes (estompées)
      const ovs = [];
      ser.filter(e => !e.prev).forEach(e => ovs.push({ def: e.def, ci: e.ci, ov: true, name: e.name, vals: calc(e.def, gr, keys, ser.length > defs.length ? e.name : null, hs) }));
      ser = ser.concat(ovs);
    }
    if (b.sort === 'desc' || b.sort === 'asc' || b.topN) {
      const ord = keys.map((k, i) => i);
      if (b.sort === 'desc' || b.sort === 'asc') ord.sort((a, c) => ((ser[0].vals[a] ?? -Infinity) - (ser[0].vals[c] ?? -Infinity)) * (b.sort === 'desc' ? -1 : 1));
      const top = b.topN ? ord.slice(0, +b.topN) : ord;
      keys = top.map(i => keys[i]);
      ser.forEach(s => { s.vals = top.map(i => s.vals[i]); });
    }
    return { ...base,
      xAxis: { type: 'category', data: keys.map(k => labelOf(k, t, b.x, b.gran, b)), name: b.xTitle || '', nameLocation: 'middle', nameGap: 28,
        axisLabel: { rotate: (b.rotateX === '' || b.rotateX == null) ? (keys.length > 6 ? 45 : 0) : +b.rotateX, interval: 0, hideOverlap: false, formatter: (() => { const m = (b.xMaxLen === '' || b.xMaxLen == null) ? 18 : +b.xMaxLen; return v => (m > 0 && String(v).length > m) ? String(v).slice(0, m - 1) + '…' : v; })() }, axisTick: { alignWithLabel: true } },
      yAxis, __meta: (b.x && !allScatter) ? { col: b.x, gran: b.gran || '', keys: keys.slice() } : null,
      series: ser.map(({ def: s, name, vals, prev, ci, ov }) => {
        const col = (s.color && !b.splitBy) ? s.color : PALETTE[ci % PALETTE.length];
        const type = prev ? (b.cmpStyle === 'bar' ? 'bar' : 'line') : (s.type === 'area' || s.type === 'scatter' ? 'line' : s.type || 'bar');
        const o = { type, name, yAxisIndex: s.axis === 1 ? 1 : 0, data: (!prev && ((b.rules && b.rules.length) || isSrc)) ? vals.map((v, i) => { const rc = ruleColor(b, v); const dim = isSrc && keys[i] !== HL.key; return (rc || dim) ? { value: v, itemStyle: { color: rc || col, opacity: dim ? 0.3 : 1 } } : v; }) : vals, label: prev ? { show: false } : label(s), connectNulls: true,
          itemStyle: { color: col }, lineStyle: { color: col } };
        if (type === 'line') { o.smooth = !!b.smooth; o.symbolSize = 6; }
        if (!prev && s.type === 'area') o.areaStyle = { opacity: 0.25 };
        if (!prev && s.type === 'scatter') { o.lineStyle = { width: 0, color: col }; o.symbolSize = 9; }
        if (prev) { if (type === 'line') o.lineStyle = { color: col, type: 'dashed', width: 2 }; else o.itemStyle = { color: col, opacity: 0.45 }; }
        if (b.stack && !prev && (type === 'bar' || s.type === 'area')) o.stack = 'S' + (s.axis === 1 ? 1 : 0);
        if (type === 'bar') o.barMaxWidth = 48;
        if (hs && !prev) {
          if (type === 'bar') o.barGap = '-100%';
          if (!ov) { o.itemStyle = { color: col, opacity: 0.22 }; o.lineStyle = { color: col, opacity: 0.22 }; o.label = { show: false }; if (o.areaStyle) o.areaStyle = { opacity: 0.08 }; }
        }
        return o;
      }) };
  }
  function pieOption(b, t, ctx) {
    if (!b.cat || !(b.cat in t.columns)) return null;
    const idx = blockIdx(b, t, ctx);
    const gr = groups(t, idx, b.cat, b.gran);
    const isSrcP = !!(HL && HL.src === b.id && HL.tk === ctx.tk);
    let data = gr.keys.map(k => ({ __k: k, name: labelOf(k, t, b.cat, b.gran, b),
      value: agg(b.val ? gr.m.get(k).map(i => t.columns[b.val][i]) : gr.m.get(k), b.agg || (b.val ? 'sum' : 'count')) || 0 }));
    data.sort((a, c) => c.value - a.value);
    if (isSrcP) data.forEach(d => { if (d.__k !== HL.key) d.itemStyle = { opacity: 0.3 }; });
    if (b.topN && data.length > +b.topN) {
      const rest = data.slice(+b.topN).reduce((a, d) => a + d.value, 0);
      data = data.slice(0, +b.topN).concat([{ name: 'Autres', value: rest }]);
    }
    return { color: PALETTE, animation: false, textStyle: { fontSize: b.fontSize || 12 }, legend: legendOpt(b),
      tooltip: { trigger: 'item', valueFormatter: v => fmtNum(v, b) },
      __meta: { col: b.cat, gran: b.gran || '', pie: true },
      series: [{ type: 'pie', radius: b.donut === false ? [0, '70%'] : ['45%', '70%'], center: ['50%', b.legendPos === 'bottom' ? '45%' : '52%'], data,
        label: { show: b.showValues !== false, fontSize: b.labelSize || undefined, formatter: p => {
          const pc = (Math.round(p.percent * 10) / 10).toLocaleString('fr-FR') + ' %', va = fmtNum(p.value, { format: b.labelFmt || b.format, unit: b.labelUnit === '-' ? '' : (b.labelUnit || b.unit || '') });
          switch (b.pieLabel) { case 'name': return p.name; case 'val': return va; case 'pct': return pc; case 'nameval': return p.name + '\n' + va; case 'valpct': return va + '\n' + pc; case 'all': return p.name + '\n' + va + ' (' + pc + ')'; default: return p.name + '\n' + pc; }
        } }, itemStyle: { borderColor: '#fff', borderWidth: 2 } }] };
  }
  function gaugeOption(b, t, ctx) {
    if (b.val && !(b.val in t.columns)) return null;
    const idx = blockIdx(b, t, ctx);
    const v = agg(b.val ? idx.map(i => t.columns[b.val][i]) : idx, b.agg || 'sum', b.pv, b.pvDen);
    const min = b.min === '' || b.min == null ? 0 : +b.min, max = b.max === '' || b.max == null ? 100 : +b.max;
    return { animation: false, series: [{ type: 'gauge', min, max, progress: { show: true, width: 16, itemStyle: { color: b.color || PALETTE[0] } },
      axisLine: { lineStyle: { width: 16 } }, axisTick: { show: false }, splitLine: { length: 8 }, axisLabel: { distance: 22, fontSize: 11 },
      pointer: { width: 5 }, detail: { valueAnimation: false, fontSize: (b.fontSize || 12) * 2.2, offsetCenter: [0, '70%'], formatter: x => fmtNum(x, b) },
      data: [{ value: v == null ? 0 : v }] }] };
  }

  /* ---------- rendu d'un bloc ---------- */
  function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function dataTableHTML(b, t, ctx) {
    const idx0 = blockIdx(b, t, ctx);
    const cols0 = (b.columns && b.columns.length ? b.columns : Object.keys(t.columns)).filter(c => c in t.columns);
    const g1 = b.groupBy && b.groupBy in t.columns ? b.groupBy : null, g2 = g1 && b.groupBy2 && b.groupBy2 in t.columns && b.groupBy2 !== g1 ? b.groupBy2 : null;
    const cols = g1 && b.addCount ? [...cols0, '__n'] : cols0;  /* « __n » = colonne Nombre de lignes (regroupement) */
    let rows;
    if (g1) {
      const gr = groups(t, idx0, g1, b.gran), lines = [];
      gr.keys.forEach(k => {
        const ix = gr.m.get(k);
        if (!g2) return lines.push({ k, ix });
        const m2 = new Map(); ix.forEach(i => { const v = t.columns[g2][i], kk = v == null ? '' : String(v); (m2.get(kk) || m2.set(kk, []).get(kk)).push(i); });
        [...m2.keys()].sort().forEach(kk => lines.push({ k, ix: m2.get(kk) }));
      });
      rows = lines.map(L => cols.map(c => c === '__n' ? L.ix.length : c === g1 ? labelOf(L.k, t, c, b.gran, b) : c === g2 ? t.columns[g2][L.ix[0]]
        : agg(L.ix.map(i => t.columns[c][i]), t.types[c] === 'numeric' ? (b.agg || 'sum') : 'count')));
    } else rows = idx0.map(i => { const r = cols.map(c => t.columns[c][i]); r.__i = i; return r; });
    const hs = hlSet(b, t, ctx);
    if (b.sortCol && cols.includes(b.sortCol)) {
      const j = cols.indexOf(b.sortCol), d = b.sortDir === 'desc' ? -1 : 1;
      rows.sort((a, c) => ((a[j] ?? '') < (c[j] ?? '') ? -1 : (a[j] ?? '') > (c[j] ?? '') ? 1 : 0) * d);
    }
    rows = rows.slice(0, +b.limit || 20);
    const cf = c => ({ ...b, ...((b.colFmt || {})[c] || {}) });
    const f = (v, c) => typeof v === 'number' ? fmtNum(v, { format: cf(c).format, unit: (b.colFmt || {})[c] ? cf(c).unit : '' }) : (t.types[c] === 'date' && v ? esc(fmtDate(v, cf(c))) : esc(v));
    const nm = b.colNames || {}, dr = ctx && ctx.editable ? ' draggable="true" title="Glisse pour changer l\'ordre" style="cursor:grab"' : '';
    return '<table class="dt"><thead><tr>' + cols.map(c => `<th data-col="${esc(c)}"${dr}>${esc(nm[c] || (c === '__n' ? 'Nombre' : c))}</th>`).join('') + '</tr></thead><tbody>' +
      rows.map(r => `<tr${hs && r.__i != null && !hs.has(r.__i) ? ' style="opacity:.3"' : ''}>` + r.map((v, j) => { const rc = (typeof v === 'number' && (!b.ruleCol || b.ruleCol === cols[j])) ? ruleColor(b, v) : ''; return `<td class="${typeof v === 'number' ? 'n' : ''}"${rc ? ` style="color:${esc(rc)};font-weight:600"` : ''}>${f(v, cols[j])}</td>`; }).join('') + '</tr>').join('') + '</tbody></table>';
  }


  /* ---------- plannings (présence + sous-traitants), données = listes GS_Planning / GS_PlanningSst ---------- */
  const PL_CODES = { '0': ['0 — Présent', '#3498db', '#fff'], '1': ['1 — 10H-18H', '#5dade2', '#fff'], '2': ['2 — 8H-16H', '#2e86c1', '#fff'], '3': ['3 — 12H-20H', '#1a5276', '#fff'], '4': ['4 — 09H-17H', '#5dade2', '#fff'], '5': ['5 — 15H-22H', '#1a5276', '#fff'], '6': ['6 — 07H-15H', '#1a5276', '#fff'], '7': ['7 — 11H-19H', '#1a5276', '#fff'], '8': ['8 — 08H-12H', '#2e86c1', '#fff'], '9': ['9 — 08H-10H', '#2e86c1', '#fff'], '10': ['10 — Formation', '#f1c40f', '#333'], '20': ['20 — Congés', '#e67e22', '#333'], '30': ['30 — Maladie', '#27ae60', '#333'], '40': ['40 — Repos', '#bdc3c7', '#333'] };
  const SST_CODES = { P: ['P = Prévu', '#4CAF50', '#fff'], F: ['F = Fait', '#2196F3', '#fff'], R: ['R = Replanifié', '#FFC107', '#000'] };
  const JOURS_P = ['Di', 'Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa'], MOIS_C = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Jun', 'Jul', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc'];
  function isoWeek(d) { const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())), n = x.getUTCDay() || 7; x.setUTCDate(x.getUTCDate() + 4 - n); const y0 = new Date(Date.UTC(x.getUTCFullYear(), 0, 1)); return Math.ceil(((x - y0) / 86400000 + 1) / 7); }
  function weeksOfYear(year) { const w = []; const d = new Date(year, 0, 1); while (d.getDay() !== 1) d.setDate(d.getDate() + 1); while (d.getFullYear() <= year) { w.push({ num: isoWeek(d), start: new Date(d) }); d.setDate(d.getDate() + 7); } return w; }
  function planPick(map, b, ctx) {  // quel site du planning : choix du bloc, sinon celui du rapport (code bâtiment)
    map = map || {}; const keys = Object.keys(map);
    if (b.psite && map[b.psite]) return b.psite;
    const codes = (((ctx.report || {}).site) || {}).codes || [];
    if (codes.length) { const k = keys.find(k => codes.includes(siteCode(k))); if (k) return k; }
    return keys.length === 1 ? keys[0] : null;
  }
  function planRef(ctx) { const P = period(ctx.report || {}); return { P, to: P ? new Date(P.to + 'T12:00:00') : new Date() }; }
  function planLegend(codes, used) { return '<div class="plg">' + Object.keys(codes).filter(c => !used || used.has(c)).map(c => `<span style="background:${codes[c][1]};color:${codes[c][2]}">${esc(codes[c][0])}</span>`).join('') + '</div>'; }
  function drawPlan(body, b, ctx, kind) {
    const map = ((ctx.plans || {})[kind]) || {}, key = planPick(map, b, ctx);
    body.classList.add('scroll', 'plan');
    if (!key) { body.innerHTML = `<div class="empty">${Object.keys(map).length ? 'Choisis le site du planning (panneau de droite)' : 'Aucune donnée de planning (connecte-toi à SharePoint : liste ' + (kind === 'sst' ? 'GS_PlanningSst' : 'GS_Planning') + ')'}</div>`; return; }
    const d = map[key] || {}, cells = d.cells || {}, names = (kind === 'sst' ? d.ssts : d.employees) || [], { P, to } = planRef(ctx);
    const fs = b.fontSize || 11, rowH = Math.max(14, Math.min(34, Math.floor((b.h - (b.title ? 40 : 14) - 70) / (names.length + 2))));
    const th = 'background:#12295a;color:#fff;font-weight:700;text-align:center;border:1px solid #fff2;padding:1px 2px;';
    const lab = n => `<td style="white-space:nowrap;padding:0 6px;font-weight:500;background:#fafafa;border:1px solid #e5e5e5;position:sticky;left:0">${esc(n)}</td>`;
    let head = '', rows = '', used = new Set();
    if (kind === 'plan') {
      const y = to.getFullYear(), m = to.getMonth(), nd = new Date(y, m + 1, 0).getDate();
      head = `<tr><th style="${th}min-width:140px;text-align:left;padding-left:6px">Employé</th>` + [...Array(nd).keys()].map(i => { const dt = new Date(y, m, i + 1), we = [0, 6].includes(dt.getDay()); return `<th style="${th}${we ? 'color:#ffffff88' : ''}">${JOURS_P[dt.getDay()]}<br>${i + 1}</th>`; }).join('') + '</tr>';
      names.forEach((n, i) => { rows += `<tr style="height:${rowH}px">${lab(n)}` + [...Array(nd).keys()].map(j => { const c = cells[`${i}_${y}-${m + 1}-${j + 1}`], k = PL_CODES[c]; if (k) used.add(c); return `<td style="text-align:center;font-weight:700;border:1px solid #fff4;${k ? `background:${k[1]};color:${k[2]}` : ''}">${c ? esc(c) : ''}</td>`; }).join('') + '</tr>'; });
      body.innerHTML = `<div style="font-size:${fs}px">${planLegend(PL_CODES, used)}<div style="font-weight:600;margin:2px 0">${esc(key)} — ${to.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</div><table class="plt">${head}${rows}</table></div>`;
    } else {
      const y = to.getFullYear(), all = weeksOfYear(y), mode = b.smode || 'cumul';
      let lo = new Date(y, 0, 1), hi = new Date(y, 11, 31);
      if (mode === 'cumul' && P) lo = new Date(P.cumFrom + 'T12:00:00'), hi = to;
      if (mode === 'cumul' && !P) hi = to;
      if (mode === 'period' && P) lo = new Date(P.from + 'T12:00:00'), hi = to;
      const lo7 = new Date(lo); lo7.setDate(lo7.getDate() - 6);
      const wk = all.filter(w => w.start >= lo7 && w.start <= hi);
      const colw = (b.w - 40 - 175) / Math.max(1, wk.length), fsS = Math.max(6, Math.min(b.fontSize || 11, Math.floor(colw / 2.05)));
      body.firstElementChild && (body.dataset.fs = fsS);
      const groups = []; wk.forEach(w => { const mi = w.start.getMonth(); if (groups.length && groups[groups.length - 1].m === mi) groups[groups.length - 1].n++; else groups.push({ m: mi, n: 1 }); });
      head = `<tr><th rowspan="2" style="${th}text-align:left;padding-left:6px">Sous-traitant</th>` + groups.map(g2 => `<th colspan="${g2.n}" style="${th}">${MOIS_C[g2.m]}</th>`).join('') + '</tr><tr>' + wk.map(w => `<th style="${th}">S${w.num}</th>`).join('') + '</tr>';
      names.forEach((n, i) => { rows += `<tr style="height:${rowH}px">${lab(n)}` + wk.map(w => { const c = cells[`${i}_${y}_S${w.num}`], k = SST_CODES[c]; if (k) used.add(c); return `<td style="text-align:center;font-weight:700;border:1px solid #e5e5e5;${k ? `background:${k[1]};color:${k[2]}` : ''}">${c ? esc(c) : ''}</td>`; }).join('') + '</tr>'; });
      body.innerHTML = `<div style="font-size:${fsS}px">${planLegend(SST_CODES)}<div style="font-weight:600;margin:2px 0">${esc(key)} — ${y}</div><table class="plt" style="table-layout:fixed;width:100%"><colgroup><col style="width:170px">${wk.map(() => '<col>').join('')}</colgroup>${head}${rows}</table></div>`;
    }
  }

  function drawBlock(host, b, t, ctx) {
    ctx = ctx || {};
    const E = ctx.echarts || g.echarts;
    const old = host.querySelector('.bbody');
    if (old && E) { const inst = E.getInstanceByDom(old); if (inst) inst.dispose(); }
    [...host.children].forEach(c => { if (!c.classList.contains('ui')) c.remove(); });
    host.classList.toggle('card', b.card !== false && !['text', 'image'].includes(b.type) || b.card === true);
    host.style.background = b.bg || '';
    if (b.title && b.type !== 'kpi') {
      const h = el('div', 'btitle', esc(subst(b.title, ctx)));
      h.style.textAlign = b.titleAlign || 'left';
      if (b.titleSize) h.style.fontSize = b.titleSize + 'px';
      host.prepend(h);
    }
    const body = el('div', 'bbody');
    host.appendChild(body);
    const needData = ['chart', 'kpi', 'table'].includes(b.type) && !(b.type === 'table' && b.mode === 'manual');
    if (needData && !t) { body.innerHTML = '<div class="empty">Choisis une source de données</div>'; return; }
    try {
      if (needData && t) {
        const tr = timeRange(b, ctx.report || {}, 0);
        if (tr && blockIdx(b, t, ctx).length === 0) {
          const tc = timeCol(b, t), ds = tc ? t.columns[tc].filter(v => v).map(v => v.slice(0, 10)).sort() : [];
          body.innerHTML = `<div class="empty">Aucune donnée du ${frD(tr.from)} au ${frD(tr.to)}` + (ds.length ? `<br>(données disponibles du ${frD(ds[0])} au ${frD(ds[ds.length - 1])})` : '') + '<br>→ change la période (barre du haut)</div>';
          return;
        }
      }
      if (b.type === 'text' && b.comment && ctx.comm) {
        const rec = ctx.comm.get(b.id) || {}, editing = ctx.comm.editing(b.id) || !rec.valide;
        body.style.fontSize = (b.fontSize || 14) + 'px';
        const w = el('div', 'cmt'); body.appendChild(w);
        if (editing) {
          const ta = el('textarea'); ta.value = rec.texte || ''; ta.placeholder = 'Écris ton commentaire puis clique sur Valider';
          ta.addEventListener('mousedown', e => e.stopPropagation());
          const bt = el('button'); bt.textContent = 'Valider'; bt.className = 'pri';
          bt.addEventListener('click', () => ctx.comm.save(b.id, ta.value));
          const f = el('div', 'cf'); f.append(bt);
          w.append(ta, f);
        } else {
          const t2 = el('div', 'ct'); t2.textContent = rec.texte || ''; w.appendChild(t2);
          const f = el('div', 'cf'); const bt = el('button'); bt.textContent = 'Modifier'; bt.addEventListener('click', () => ctx.comm.edit(b.id));
          f.append(bt, document.createTextNode((rec.auteur ? 'par ' + rec.auteur : '') + (rec.date ? ' · ' + rec.date.slice(0, 10).split('-').reverse().join('/') : ''))); w.appendChild(f);
        }
      } else if (b.type === 'text') {
        body.classList.add('rich');
        body.innerHTML = ctx.editable ? (b.html || '') : subst(b.html || '', ctx);
        body.style.fontSize = (b.fontSize || 16) + 'px';
        body.style.textAlign = b.align || 'left';
        body.style.color = b.color || '';
        if (ctx.editable) {
          body.contentEditable = 'true';
          body.addEventListener('input', () => { b.html = body.innerHTML; ctx.onChange && ctx.onChange(); });
        }
      } else if (b.type === 'plan' || b.type === 'sst') {
        drawPlan(body, b, ctx, b.type);
      } else if (b.type === 'period') {
        const P = period(ctx.report || {}), f = b.pfmt || 'dates';
        const txt = !P ? 'Toutes les données' : f === 'mois' ? P.label : f === 'both' ? `${P.label} (${frD(P.from).slice(0, 5)} → ${frD(P.to).slice(0, 5)})` : f === 'cumul' ? `Cumul : du ${frD(P.cumFrom)} au ${frD(P.to)}` : `${frD(P.from)} → ${frD(P.to)}`;
        body.classList.add('rich');
        body.style.cssText += `display:flex;flex-direction:column;justify-content:center;align-items:${({ left: 'flex-start', center: 'center', right: 'flex-end' })[b.align || 'center']};font-size:${b.fontSize || 20}px;color:${b.color || ''};`;
        body.innerHTML = (b.label ? `<div style="font-size:.6em;opacity:.7">${esc(b.label)}</div>` : '') + `<div style="font-weight:600">${esc(txt)}</div>`;
      } else if (b.type === 'image') {
        body.innerHTML = b.data ? `<img src="${b.data}" style="width:100%;height:100%;object-fit:${b.fit || 'contain'}">` : '<div class="empty">Image : choisis un fichier</div>';
      } else if (b.type === 'kpi') {
        const hsK = hlSet(b, t, ctx);
        const val = o => { let ix = blockIdx(b, t, ctx, o); if (hsK) ix = ix.filter(i => hsK.has(i)); return agg(b.val ? ix.map(i => t.columns[b.val][i]) : ix, b.agg || 'sum', b.pv, b.pvDen); };
        const v = val();
        let cmp = '';
        if (!hsK && +b.cmp && timeRange(b, (ctx && ctx.report) || {}, 0)) {
          const pv = val({ shift: -(+b.cmp) });
          const dl = (pv != null && pv !== 0 && v != null) ? (v - pv) / Math.abs(pv) : null;
          cmp = `<div class="ks">N-${b.cmp} : ${fmtNum(pv, pctB(b, b.agg))}` + (dl == null ? '' : ` · ${dl >= 0 ? '▲ +' : '▼ '}${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(dl * 100)} %`) + '</div>';
        }
        body.classList.add('kpi');
        body.innerHTML = `<div class="kl">${esc(subst(b.title, ctx) || b.val || '')}</div><div class="kv" style="font-size:${b.fontSize || 40}px;color:${ruleColor(b, v) || b.color || 'var(--kpi,#2f6fed)'}">${fmtNum(v, pctB(b, b.agg))}</div>` + (b.sub ? `<div class="ks">${esc(subst(b.sub, ctx))}</div>` : '') + (hsK ? `<div class="ks">▸ Sélection : ${esc(labelOf(HL.key, t, HL.col, HL.gran, b))}</div>` : '') + cmp;
      } else if (b.type === 'table' && b.mode === 'manual') {
        const cells = b.cells || [['', ''], ['', '']];
        body.classList.add('scroll');
        const tb = el('table', 'dt manual');
        cells.forEach((r, i) => {
          const tr = el('tr'); tb.appendChild(tr);
          r.forEach((c, j) => {
            const td = el(i === 0 && b.header !== false ? 'th' : 'td', '', esc(c));
            if (ctx.editable) {
              td.contentEditable = 'true';
              td.addEventListener('input', () => { cells[i][j] = td.innerText; ctx.onChange && ctx.onChange(); });
            }
            tr.appendChild(td);
          });
        });
        body.style.fontSize = (b.fontSize || 13) + 'px';
        body.appendChild(tb);
      } else if (b.type === 'table') {
        body.classList.add('scroll');
        body.style.fontSize = (b.fontSize || 13) + 'px';
        body.innerHTML = dataTableHTML(b, t, ctx);
        if (ctx.editable) {  // glisser-déposer des en-têtes = ordre des colonnes
          let from = null;
          body.querySelectorAll('th[data-col]').forEach(th => {
            th.addEventListener('dragstart', e => { from = th.dataset.col; e.dataTransfer.setData('text/plain', from); });
            th.addEventListener('dragover', e => e.preventDefault());
            th.addEventListener('drop', e => {
              e.preventDefault(); const to = th.dataset.col; if (!from || from === to) return;
              const order = (b.columns && b.columns.length) ? b.columns.slice() : Object.keys(t.columns);
              const i = order.indexOf(from), j = order.indexOf(to); if (i < 0 || j < 0) return;
              order.splice(j, 0, order.splice(i, 1)[0]); b.columns = order; ctx.onColumns && ctx.onColumns();
            });
          });
        }
      } else if (b.type === 'chart') {
        const opt = b.kind === 'pie' ? pieOption(b, t, ctx) : b.kind === 'gauge' ? gaugeOption(b, t, ctx) : xyOption(b, t, ctx);
        if (!opt) { body.innerHTML = '<div class="empty">Choisis les colonnes du graphique</div>'; return; }
        const inst = E.init(body, null, { renderer: 'canvas' });
        const meta = opt.__meta; delete opt.__meta;
        inst.setOption(opt);
        if (meta && ctx.tk != null) {
          inst.on('click', p => {
            const key = meta.pie ? (p.data && p.data.__k) : meta.keys[p.dataIndex];
            if (key == null) return;
            if (HL && HL.src === b.id && HL.key === key) setHL(null); else setHL({ tk: ctx.tk, col: meta.col, gran: meta.gran, key, src: b.id });
          });
          inst.getZr().on('click', e => { if (!e.target && HL && HL.src === b.id) setHL(null); });
        }
        if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => inst.resize()).observe(body);
      }
    } catch (e) { body.innerHTML = `<div class="empty err">Erreur : ${esc(e.message)}</div>`; console.error(e); }
  }

  /* ---------- rapport complet (HTML autonome) ---------- */
  function addFooter(pg, cfg, i, n, logo) {
    const rep = cfg.report || {}; if (!rep.footer) return;
    const P = period(rep), d = el('div', 'pfoot');
    d.innerHTML = (logo ? `<img src="${logo}">` : '') + `<span>${esc(cfg.client || '')}${P ? ' · ' + esc(P.label) : ''}</span><span class="pf-r">Page ${i + 1} / ${n}</span>`;
    pg.appendChild(d);
  }
  function mountReport(root, cfg, tables, echarts) {
    root.innerHTML = '';
    const wraps = [], draws = [];
    cfg.pages.forEach((p, pi) => {
      const wrap = el('div', 'pagewrap'), pg = el('div', 'page');
      pg.style.width = PAGE_W + 'px'; pg.style.height = PAGE_H + 'px';
      p.blocks.forEach(b => {
        const h = el('div', 'blk blk-' + b.type);
        Object.assign(h.style, { left: b.left + 'px', top: b.top + 'px', width: b.w + 'px', height: b.h + 'px' });
        pg.appendChild(h);
        const dr = () => drawBlock(h, b, tables[tkey(b, cfg)], { echarts, plans: cfg._plans, report: cfg.report, client: cfg.client, tk: tkey(b, cfg) });
        draws.push(dr); dr();
      });
      addFooter(pg, cfg, pi, cfg.pages.length, cfg._logo);
      wrap.appendChild(pg); root.appendChild(wrap); wraps.push([wrap, pg]);
    });
    const fit = () => {
      const k = Math.min(1, (window.innerWidth - 24) / PAGE_W);
      wraps.forEach(([w, pg]) => { w.style.width = PAGE_W * k + 'px'; w.style.height = PAGE_H * k + 'px'; pg.style.transform = `scale(${k})`; });
    };
    g.Studio.onHl = () => draws.forEach(f => f());
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && HL) setHL(null); });
    window.addEventListener('resize', fit);
    window.addEventListener('beforeprint', () => { if (HL) setHL(null); wraps.forEach(([w, pg]) => { w.style.width = PAGE_W + 'px'; w.style.height = PAGE_H + 'px'; pg.style.transform = 'none'; }); });
    window.addEventListener('afterprint', fit);
    fit();
  }

  g.Studio = { addFooter, planPick, siteCode, PALETTE, PAGE_W, PAGE_H, drawBlock, mountReport, setHL, tkey, usedCols, fmtNum, period, frD, subst };
})(window);
