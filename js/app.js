// =====================================================================
// Application : chapitres, modèle thermique branché sur la 3D, loupe,
// graphiques, fiches isolants, banc d'essai, évaluation.
// =====================================================================
(function () {
  'use strict';
  const { MAT, PAROIS, ISO, FAMILLES, PRIX } = DATA;
  const TH = THERMIQUE, SC = SCENE;
  const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
  const fr = (v, d = 1) => v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const hhmm = h => { h = ((h % 24) + 24) % 24; let H = Math.floor(h), M = Math.round((h - H) * 60 / 5) * 5; if (M === 60) { H = (H + 1) % 24; M = 0; } return String(H).padStart(2, '0') + ' h ' + String(M).padStart(2, '0'); };
  const ISOB = ISO.filter(i => !i.horsBanc);
  const isoById = id => ISO.find(i => i.id === id);

  // ---------------- état ----------------
  const APP = window.APP = {
    ch: 'accueil', niv: 'd', paroi: 'combles', isoEte: 'lv', isoBanc: 'lv', isoFiche: 'lv', sans: false,
    hour: 6, playing: false, speed: 1, mode: 'temp', essais: [], pickQ: null
  };

  // ---------------- modèle ----------------
  const cache = {};
  function eIso(p, iso) { return Math.round(PAROIS[p].Rcible * iso.lam / 0.005) * 0.005; }
  function model(p, isoId, sans) {
    const k = p + '|' + isoId + '|' + (sans ? 1 : 0); if (cache[k]) return cache[k];
    const P = PAROIS[p], iso = isoById(isoId), L = [];
    P.ext.forEach((m, i) => L.push({ key: m, nom: MAT[m].nom, lam: MAT[m].lam, rho: MAT[m].rho, c: MAT[m].c, e: P.epExt[i], couleur: MAT[m].couleur }));
    const e = eIso(p, iso);
    if (!sans) L.push({ key: 'iso', nom: iso.nom, lam: iso.lam, rho: iso.rho[p], c: iso.c, e, couleur: iso.couleur });
    P.int.forEach((m, i) => L.push({ key: m, nom: MAT[m].nom, lam: MAT[m].lam, rho: MAT[m].rho, c: MAT[m].c, e: P.epInt[i], couleur: MAT[m].couleur }));
    const an = TH.analyse(L, P.Rse, P.Rsi);
    const pw = TH.permanent(L, P.Rse, P.Rsi, P.hiver.Te, P.hiver.Ti);
    const ps = TH.permanent(L, P.Rse, P.Rsi, P.ete.Tm, P.ete.Ti);
    const x0 = []; let acc = 0; const idx = {}; L.forEach((l, i) => { x0.push(acc); acc += l.e; idx[l.key] = i; });
    const lag = an.dephasage, hIn = P.ete.hMax + lag;
    return (cache[k] = { p, iso, L, an, pw, ps, x0, idx, e, lag, hIn, ep: acc });
  }
  const tExt = (p, h) => { const s = PAROIS[p].ete; return s.Tm + s.A * Math.cos(2 * Math.PI * (h - s.hMax) / 24); };
  const tempX = (D, x, h, season) => season === 'hiver' ? TH.tempAt(D.an, D.pw, x, 0, { A: 0, hMax: 0 }) : TH.tempAt(D.an, D.ps, x, h, PAROIS[D.p].ete);
  function fluxIn(D, h) { const s = PAROIS[D.p].ete; const ph = 2 * Math.PI * (h - s.hMax) / 24; return D.an.U * (s.Tm - s.Ti) + s.A * (D.an.qi.re * Math.cos(ph) - D.an.qi.im * Math.sin(ph)); }
  function verdict(h) { return h < 5 ? [0, 'Faible'] : h < 8 ? [1, 'Moyen'] : h < 10 ? [2, 'Bon'] : [3, 'Très bon']; }

  // iso affiché selon le chapitre
  function curIso() { return APP.ch === 'ete' ? APP.isoEte : APP.ch === 'banc' ? APP.isoBanc : APP.ch === 'iso' ? APP.isoFiche : 'lv'; }
  function season() { return APP.ch === 'hiver' ? 'hiver' : 'ete'; }

  // ---------------- 3D ----------------
  SC.init($('#gl'));
  SC.loadIFC('data/maison.json').then(() => { $('#loading').remove(); go('accueil'); }).catch(e => { $('#loading').textContent = 'Erreur de chargement de la maquette : ' + e.message; });

  // légende
  (function () { const st = SC.STOPS; const g = st.map(s => '#' + s[1].toString(16).padStart(6, '0') + ' ' + ((s[0] + 5) / 50 * 100).toFixed(0) + '%'); $('#legBar').style.background = 'linear-gradient(90deg,' + g.join(',') + ')'; })();

  const ROOM_N = new THREE.Color(0xeef3f5), ROOM_W = new THREE.Color(0xff9a3c), ROOM_H = new THREE.Color(0xd9302a);
  function roomHeat(q, out) { // q en W/m² reçus par la pièce
    if (q <= 0) return out.copy(ROOM_N).lerp(new THREE.Color(0x9fd0ee), Math.min(1, -q / 2));
    const t = Math.min(1, q / 2.6); return t < 0.5 ? out.copy(ROOM_N).lerp(ROOM_W, t * 2) : out.copy(ROOM_W).lerp(ROOM_H, (t - 0.5) * 2);
  }

  function paintAll() {
    if (!SC.ready) return;
    const s = season(), h = APP.hour, isoId = curIso();
    for (const cap of SC.thermalCaps) {
      const p = cap.userData.spec.paroi; const sans = APP.ch === 'hiver' && APP.sans && p === APP.paroi;
      const D = model(p, isoId, sans); const sp = cap.userData.spec;
      SC.paintCap(cap, (li, xi, o) => {
        const key = sp.layers[li].key, i = D.idx[key];
        if (i == null) return o.setHex(0xd8d8d8);                     // isolant retiré
        if (APP.mode === 'mat') return o.set(D.L[i].couleur);
        return SC.tempColor(tempX(D, D.x0[i] + xi * D.L[i].e, h, s), o);
      });
    }
    // pièces et combles
    const R = SC.rooms, c = new THREE.Color();
    const Dm = model('mur', isoId, APP.ch === 'hiver' && APP.sans && APP.paroi === 'mur');
    const Dc = model('combles', isoId, APP.ch === 'hiver' && APP.sans && APP.paroi === 'combles');
    const showRooms = APP.mode === 'temp';
    [R.rdc, R.etage, R.combles].forEach(m => m.visible = showRooms);
    if (s === 'hiver') {
      R.rdc.material.color.copy(SC.tempColor(Dm.pw.Tsi, c)); R.rdc.material.opacity = 0.22;
      R.etage.material.color.copy(SC.tempColor(Math.min(Dm.pw.Tsi, Dc.pw.Tsi), c)); R.etage.material.opacity = 0.22;
      R.combles.material.color.copy(SC.tempColor(PAROIS.combles.hiver.Te, c)); R.combles.material.opacity = 0.16;
      $('#legRoom').textContent = 'Pièces : température de la face intérieure des parois';
    } else {
      roomHeat(fluxIn(Dm, h), c); R.rdc.material.color.copy(c); R.rdc.material.opacity = 0.2;
      roomHeat(fluxIn(Dc, h) + 0.4 * fluxIn(Dm, h), c); R.etage.material.color.copy(c); R.etage.material.opacity = 0.24;
      R.combles.material.color.copy(SC.tempColor(tExt('combles', h), c)); R.combles.material.opacity = 0.22;
      $('#legRoom').innerHTML = 'Pièces : <span style="color:#e2402b">chaleur qui arrive</span> par les parois';
    }
    $('#legend').classList.toggle('hidden', APP.mode !== 'temp');
  }

  // étiquettes flottantes
  function tags() {
    const box = $('#tags'); if (!SC.ready) return;
    const s = season(), h = APP.hour, list = [];
    if (APP.mode === 'temp') {
      if (s === 'hiver') {
        const D = model(APP.paroi, 'lv', APP.sans);
        list.push([-1.3, 2.2, SC.ZC, 'Dehors <b>' + fr(PAROIS.mur.hiver.Te, 0) + ' °C</b>', 1]);
        list.push([2.0, 1.9, SC.ZC, 'Pièce chauffée <b>20 °C</b>', 1]);
        list.push([0.4, 4.8, SC.ZC, 'Face intérieure du mur <b>' + fr(model('mur', 'lv', APP.sans && APP.paroi === 'mur').pw.Tsi) + ' °C</b>', 0]);
      } else {
        list.push([-1.4, 2.4, SC.ZC, 'Façade au soleil <b>' + fr(tExt('mur', h), 0) + ' °C</b>', 1]);
        list.push([3.2, 6.75, SC.ZC, 'Air des combles <b>' + fr(tExt('combles', h), 0) + ' °C</b>', 1]);
      }
    } else {
      const iso = isoById(curIso());
      list.push([3.2, 6.75, SC.ZC, 'Isolant : <b>' + iso.nom + '</b>', 1]);
    }
    box.innerHTML = list.map(([x, y, z, t, big]) => { const p = SC.toScreen(x, y, z); return p.vis ? `<div class="tag${big ? ' big' : ''}" style="left:${p.x}px;top:${p.y}px">${t}</div>` : ''; }).join('');
  }

  // ---------------- loupe ----------------
  function drawLoupe() {
    const cv = $('#loupe'); const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight; if (!W) return;
    if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const s = season(), h = APP.hour, p = APP.paroi; const sans = s === 'hiver' && APP.sans;
    const D = model(p, curIso(), sans);
    const css = getComputedStyle(document.body), ink = css.getPropertyValue('--ink'), mute = css.getPropertyValue('--mute');
    const airW = 54, top = 30, bot = H - 18, x0 = airW, x1 = W - airW;
    // largeurs affichées (couches minces élargies pour rester lisibles)
    const minW = 16, tot = D.ep; let widths = D.L.map(l => l.e / tot * (x1 - x0));
    const thin = widths.map(w => w < minW); const extra = widths.reduce((s, w, i) => s + (thin[i] ? minW - w : 0), 0);
    const big = widths.reduce((s, w, i) => s + (thin[i] ? 0 : w), 0);
    widths = widths.map((w, i) => thin[i] ? minW : w * (big - extra) / big);
    const xs = [x0]; widths.forEach(w => xs.push(xs[xs.length - 1] + w));
    const Tof = (i, xi) => tempX(D, D.x0[i] + xi * D.L[i].e, h, s);
    const Tmin = -5, Tmax = 45, yT = T => bot - (T - Tmin) / (Tmax - Tmin) * (bot - top);
    // air ext / int
    const Text = s === 'hiver' ? PAROIS[p].hiver.Te : tExt(p, h), Tint = s === 'hiver' ? PAROIS[p].hiver.Ti : PAROIS[p].ete.Ti;
    g.fillStyle = '#' + SC.tempColor(Text).getHexString(); g.globalAlpha = 0.35; g.fillRect(0, top, airW - 2, bot - top);
    g.fillStyle = '#' + SC.tempColor(Tint).getHexString(); g.fillRect(x1 + 2, top, airW - 2, bot - top); g.globalAlpha = 1;
    g.fillStyle = ink; g.font = '600 12px Barlow'; g.textAlign = 'center';
    g.fillText(p === 'combles' ? 'Combles' : 'Dehors', airW / 2, top + 14); g.fillText(fr(Text, 0) + ' °C', airW / 2, top + 30);
    g.fillText('Pièce', x1 + airW / 2, top + 14); g.fillText(fr(Tint, 0) + ' °C', x1 + airW / 2, top + 30);
    // couches
    D.L.forEach((L, i) => {
      const a = xs[i], b = xs[i + 1];
      if (APP.mode === 'mat') { g.fillStyle = L.couleur; g.fillRect(a, top, b - a, bot - top); }
      else { const n = Math.max(2, Math.ceil(b - a)); for (let k = 0; k < n; k++) { g.fillStyle = '#' + SC.tempColor(Tof(i, (k + 0.5) / n)).getHexString(); g.fillRect(a + (b - a) * k / n, top, (b - a) / n + 0.6, bot - top); } }
      g.strokeStyle = '#1c2026'; g.lineWidth = 1; g.strokeRect(a + 0.5, top + 0.5, b - a - 1, bot - top - 1);
      // nom
      g.save(); g.fillStyle = ink; g.font = (L.key === 'iso' ? '600 ' : '') + '11px Barlow'; g.textAlign = 'center';
      const short = L.key === 'iso' ? (sans ? '' : 'Isolant') : L.key === 'parpaing' ? 'Parpaing' : L.key === 'enduit' ? 'Enduit' : 'Plâtre';
      const mid = (a + b) / 2;
      if (b - a > 40) { g.fillText(short + ' ' + Math.round(L.e * 1000) + ' mm', mid, top - 16); g.fillStyle = mute; g.fillText('λ ' + fr(L.lam, L.lam < 0.1 ? 3 : 2) + (APP.niv === 'a' ? ' · ρ ' + Math.round(L.rho) : ''), mid, top - 4); }
      else { g.translate(mid, top - 4); g.rotate(-Math.PI / 4); g.textAlign = 'left'; g.font = '10px Barlow'; g.fillText(short, 0, 0); }
      g.restore();
    });
    if (sans) { g.fillStyle = mute; g.font = 'italic 11px Barlow'; g.textAlign = 'center'; g.fillText('(isolant retiré)', (x0 + x1) / 2, bot + 13); }
    // courbe de température
    g.beginPath(); g.lineWidth = 2.2; g.strokeStyle = '#111';
    g.moveTo(0, yT(Text)); g.lineTo(x0, yT(Tof(0, 0)));
    D.L.forEach((L, i) => { const a = xs[i], b = xs[i + 1]; for (let k = 0; k <= 12; k++) g.lineTo(a + (b - a) * k / 12, yT(Tof(i, k / 12))); });
    g.lineTo(W, yT(Tint)); g.stroke();
    g.strokeStyle = '#fff'; g.lineWidth = 0.8; g.stroke();
    // échelle
    g.fillStyle = mute; g.font = '10px Barlow'; g.textAlign = 'left';
    [0, 20, 40].forEach(T => { g.fillText(T + '°', 2, yT(T) + 3); });
    // vague (été) : position de la crête
    let r = '';
    if (s === 'ete' && APP.mode === 'temp') {
      const target = ((h - PAROIS[p].ete.hMax) % 24 + 24) % 24; // heures écoulées depuis le pic extérieur
      const P = D.an.pts; let found = null;
      for (let k = 1; k < P.length; k++) { const r0 = TH.retardAt(D.an, P[k - 1].x), r1 = TH.retardAt(D.an, P[k].x); if (target >= r0 && target <= r1) { found = P[k - 1].x + (P[k].x - P[k - 1].x) * (target - r0) / Math.max(1e-6, r1 - r0); break; } }
      if (found != null) {
        // position écran
        let i = D.L.length - 1; for (let k = 0; k < D.L.length; k++) if (found <= D.x0[k] + D.L[k].e) { i = k; break; }
        const xi = (found - D.x0[i]) / D.L[i].e, X = xs[i] + (xs[i + 1] - xs[i]) * xi;
        g.strokeStyle = '#fff'; g.lineWidth = 3; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(X, top); g.lineTo(X, bot); g.stroke(); g.setLineDash([]);
        g.fillStyle = '#fff'; g.font = '600 11px Barlow'; g.textAlign = 'center'; g.fillText('vague de chaleur', Math.min(Math.max(X, 50), W - 50), bot - 4);
        r = 'La chaleur de ' + hhmm(PAROIS[p].ete.hMax) + ' est ici';
      } else if (target > D.lag && target < D.lag + 3) r = 'La vague est arrivée dans la pièce';
    }
    $('#loupeR').textContent = r;
    $('#loupeT').textContent = 'Loupe : ' + PAROIS[p].nom.toLowerCase() + (s === 'hiver' ? ' — hiver' : ' — été, ' + hhmm(h));
  }

  // ---------------- graphique 24 h ----------------
  function drawChart(cv, D) {
    if (!cv || !cv.clientWidth) return;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const css = getComputedStyle(document.body), ink = css.getPropertyValue('--ink'), mute = css.getPropertyValue('--mute');
    const L = 34, R = W - 12, T = 26, B = H - 24, X = h => L + (R - L) * h / 24;
    const s = PAROIS[D.p].ete; const yT = t => B - (t - 10) / 40 * (B - T);
    // nuit
    g.fillStyle = 'rgba(40,60,110,.12)'; g.fillRect(X(0), T, X(6) - X(0), B - T); g.fillRect(X(21), T, X(24) - X(21), B - T);
    g.strokeStyle = mute; g.lineWidth = 0.5; g.fillStyle = mute; g.font = '10px Barlow'; g.textAlign = 'center';
    for (let h = 0; h <= 24; h += 3) { g.beginPath(); g.moveTo(X(h), T); g.lineTo(X(h), B); g.stroke(); g.fillText(h + ' h', X(h), B + 13); }
    g.textAlign = 'right'; [10, 20, 30, 40, 50].forEach(t => g.fillText(t + '°', L - 4, yT(t) + 3));
    // température extérieure
    g.strokeStyle = '#e2402b'; g.lineWidth = 2.2; g.beginPath();
    for (let k = 0; k <= 96; k++) { const h = k / 4; const y = yT(tExt(D.p, h)); k ? g.lineTo(X(h), y) : g.moveTo(X(h), y); } g.stroke();
    // flux entrant (échelle propre, relative au pire cas laine de verre)
    const ref = model(D.p, 'lv', false); const qmax = Math.max(...Array.from({ length: 97 }, (_, k) => fluxIn(ref, k / 4))) * 1.1;
    const yQ = q => B - (q / qmax) * (B - T) * 0.95 - 2;
    g.strokeStyle = '#ff9a3c'; g.lineWidth = 2.6; g.beginPath();
    for (let k = 0; k <= 96; k++) { const h = k / 4; const y = yQ(Math.max(-qmax * 0.05, fluxIn(D, h))); k ? g.lineTo(X(h), y) : g.moveTo(X(h), y); } g.stroke();
    // pics et flèche du déphasage
    const hE = s.hMax, hI = D.hIn % 24; const yE = yT(s.Tm + s.A), yI = yQ(fluxIn(D, D.hIn));
    g.fillStyle = '#e2402b'; g.beginPath(); g.arc(X(hE), yE, 4, 0, 7); g.fill();
    g.fillStyle = '#ff9a3c'; g.beginPath(); g.arc(X(hI), yI, 4, 0, 7); g.fill();
    const yA = T - 10; g.strokeStyle = ink; g.fillStyle = ink; g.lineWidth = 1.4;
    const arrow = (a, b) => { g.beginPath(); g.moveTo(X(a), yA); g.lineTo(X(b), yA); g.stroke(); g.beginPath(); g.moveTo(X(b), yA); g.lineTo(X(b) - 6, yA - 4); g.lineTo(X(b) - 6, yA + 4); g.fill(); };
    if (hE + D.lag <= 24) arrow(hE, hE + D.lag); else { arrow(hE, 24); arrow(0, hE + D.lag - 24); }
    g.setLineDash([3, 3]); g.beginPath(); g.moveTo(X(hE), yA); g.lineTo(X(hE), yE); g.moveTo(X(hI), yA); g.lineTo(X(hI), yI); g.stroke(); g.setLineDash([]);
    g.font = '600 11px Barlow'; g.textAlign = 'left';
    g.fillText('déphasage ' + fr(D.lag) + ' h', Math.min(X(hE) + 4, R - 90), yA - 4);
    // curseur heure
    g.strokeStyle = ink; g.lineWidth = 1; g.beginPath(); g.moveTo(X(APP.hour), T); g.lineTo(X(APP.hour), B); g.stroke();
  }

  // ---------------- boucle ----------------
  let last = performance.now(), lastPaint = -1;
  function loop(t) {
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    if (APP.playing) { APP.hour += dt * 0.6667 * APP.speed; if (APP.hour >= 24) APP.hour -= 24; $('#hour').value = APP.hour; }
    if (SC.ready) {
      if (season() === 'ete') SC.setHour(APP.hour);
      paintAll(); tags(); drawLoupe();
      $('#clockH').textContent = hhmm(APP.hour).replace(' h ', ':');
      const k = Math.round(APP.hour * 20);
      if (k !== lastPaint) { lastPaint = k; refreshCharts(); }
    }
    SC.update(dt);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  function refreshCharts() {
    if (APP.ch === 'ete') drawChart($('#eteChart'), model(APP.paroi, APP.isoEte));
    if (APP.ch === 'banc') drawChart($('#bancChart'), model(APP.paroi, APP.isoBanc));
  }

  // ---------------- interactions 3D ----------------
  let down = null;
  const cvs = () => SC.renderer.domElement;
  $('#gl').addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  $('#gl').addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) { down = null; return; } down = null;
    const hit = SC.pick(e.clientX, e.clientY); onPick(hit);
  });
  function layerInfo(hit) {
    const k = hit.layer.key;
    if (k === 'iso' && hit.paroi) { const D = model(hit.paroi, curIso(), APP.ch === 'hiver' && APP.sans && hit.paroi === APP.paroi); if (D.idx.iso == null) return 'Emplacement de l’isolant (retiré)'; const L = D.L[D.idx.iso]; return `<b>Isolant : ${L.nom}</b> — λ ${fr(L.lam, 3)} W/m.K` + (APP.niv === 'a' ? ` · ρ ${L.rho} kg/m³ · c ${L.c} J/kg.K` : '') + ` · épaisseur ${Math.round(L.e * 1000)} mm`; }
    if (MAT[k]) { const m = MAT[k]; return `<b>${m.nom}</b> — λ ${fr(m.lam, 2)} W/m.K` + (APP.niv === 'a' ? ` · ρ ${m.rho} kg/m³` : '') + (m.note ? ' · ' + m.note : ''); }
    return '<b>' + (hit.layer.nom || k) + '</b>';
  }
  let hintT = 0;
  function hint(html, ms) { const h = $('#hint'); h.innerHTML = html; h.style.opacity = 1; clearTimeout(hintT); hintT = setTimeout(() => h.style.opacity = 0, ms || 4500); }
  function onPick(hit) {
    if (APP.pickQ) { APP.pickQ(hit); return; }
    if (!hit) return;
    hint(layerInfo(hit) + (hit.paroi ? ' <span style="opacity:.7">(' + PAROIS[hit.paroi].nom.toLowerCase() + ')</span>' : ''));
    if (hit.paroi && hit.paroi !== APP.paroi && ['hiver', 'ete', 'banc'].includes(APP.ch)) setParoi(hit.paroi);
  }

  // vues / modes
  $$('#vbtn [data-v]').forEach(b => b.onclick = () => { $$('#vbtn [data-v]').forEach(x => x.classList.toggle('on', x === b)); SC.flyTo(b.dataset.v); });
  $$('#vbtn [data-m]').forEach(b => b.onclick = () => setMode(b.dataset.m));
  function setMode(m) { APP.mode = m; $$('#vbtn [data-m]').forEach(x => x.classList.toggle('on', x.dataset.m === m)); }
  function setView(v) { $$('#vbtn [data-v]').forEach(x => x.classList.toggle('on', x.dataset.v === v)); SC.flyTo(v); }

  // lecture
  $('#bPlay').onclick = () => setPlay(!APP.playing);
  function setPlay(on) { APP.playing = on; $('#bPlay').textContent = on ? '⏸' : '▶'; }
  $('#hour').oninput = e => { APP.hour = +e.target.value; };
  const SPEEDS = [0.5, 1, 2, 4];
  $('#bSpeed').onclick = () => { APP.speed = SPEEDS[(SPEEDS.indexOf(APP.speed) + 1) % SPEEDS.length]; $('#bSpeed').textContent = '×' + String(APP.speed).replace('.', ','); };

  // niveau
  $$('.niv button').forEach(b => b.onclick = () => {
    APP.niv = b.dataset.niv; document.body.className = 'niv-' + APP.niv;
    $$('.niv button').forEach(x => x.classList.toggle('on', x === b));
    refreshPanel(); if (APP.ch === 'eval') buildQuiz();
  });

  // ---------------- chapitres ----------------
  $$('#chap button').forEach(b => b.onclick = () => go(b.dataset.ch));
  document.addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go); });
  function go(ch) {
    APP.ch = ch; APP.pickQ = null;
    $$('#chap button').forEach(b => b.classList.toggle('on', b.dataset.ch === ch));
    $$('#panel .ch').forEach(d => d.classList.toggle('hidden', d.dataset.ch !== ch));
    $('#panel').scrollTop = 0;
    const ete = ch !== 'hiver';
    SC.setSeason(ete ? 'ete' : 'hiver');
    $('#clock').classList.toggle('hidden', !ete || ch === 'iso' || ch === 'eval');
    $('#ctrl').classList.toggle('hidden', !['ete', 'banc', 'accueil'].includes(ch));
    $('#loupeBox').classList.toggle('hidden', !['hiver', 'ete', 'banc', 'iso'].includes(ch));
    setPlay(false);
    if (ch === 'accueil') { setMode('temp'); APP.hour = 9; setView('trois4'); setTimeout(() => { if (APP.ch === 'accueil') { setView('coupe'); setPlay(true); } }, 2600); }
    if (ch === 'hiver') { setMode('temp'); APP.sans = false; $('#bSans').textContent = 'Retirer l’isolant'; setParoi('mur'); setView('coupe'); }
    if (ch === 'ete') { setMode('temp'); setParoi('combles'); APP.hour = 6; setView('coupe'); setTimeout(() => { if (APP.ch === 'ete') setPlay(true); }, 1500); }
    if (ch === 'iso') { setMode('mat'); setView('combles'); buildIso(); APP.hour = 15; }
    if (ch === 'banc') { setMode('temp'); setParoi(APP.paroi); APP.hour = 6; fillBanc(); setView('coupe'); }
    if (ch === 'retenir') { setMode('temp'); APP.hour = 15; setView('coupe'); }
    if (ch === 'eval') { setMode('mat'); APP.hour = 15; setView('coupe'); buildQuiz(); }
    $('#hour').value = APP.hour;
    refreshPanel();
  }
  function setParoi(p) {
    APP.paroi = p; $$('[data-paroi]').forEach(b => b.classList.toggle('on', b.dataset.paroi === p));
    refreshPanel();
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-paroi]'); if (b) { setParoi(b.dataset.paroi); if (APP.ch !== 'iso') setView(b.dataset.paroi === 'mur' ? 'mur' : 'combles'); } });
  document.addEventListener('click', e => { const b = e.target.closest('[data-isoq]'); if (b) { APP.isoEte = b.dataset.isoq; $$('[data-isoq]').forEach(x => x.classList.toggle('on', x === b)); refreshPanel(); } });

  function kpi(list) { return list.map(([l, v, cls]) => `<div><small>${l}</small><b class="${cls || ''}">${v}</b></div>`).join(''); }
  function refreshPanel() {
    const p = APP.paroi;
    if (APP.ch === 'hiver') {
      const D = model(p, 'lv', APP.sans), D0 = model(p, 'lv', false), Ds = model(p, 'lv', true);
      $('#hivCompo').innerHTML = (p === 'mur'
        ? 'Dans la maquette, de l’extérieur vers l’intérieur : <b>enduit</b> 5 mm, <b>parpaing</b> 20 cm, <b>isolant</b> 13 cm, <b>plaque de plâtre</b> 1 cm.'
        : 'Sur le plafond de l’étage : <b>isolant</b> 30 cm posé sur une <b>plaque de plâtre</b>. Au-dessus, les combles ne sont pas chauffés.');
      const lams = D0.L.map(l => [l.key === 'iso' ? 'Isolant (laine de verre)' : l.nom, l.lam, l.couleur]);
      const mx = Math.log10(1.2), mn = Math.log10(0.02);
      $('#lambBars').innerHTML = lams.map(([n, v, c]) => `<span>${n}</span><span class="b" style="width:${Math.max(4, (Math.log10(v) - mn) / (mx - mn) * 100)}%;background:${c};border:1px solid #0003"></span><span>${fr(v, v < 0.1 ? 3 : 2)}</span>`).join('');
      $('#lambTxt').innerHTML = p === 'mur' ? 'Le parpaing (λ ≈ 0,90) laisse passer la chaleur environ <b>' + Math.round(0.9 / 0.035) + ' fois plus</b> que la laine de verre (λ ≈ 0,035). <span style="color:var(--mute);font-size:.85rem">Barres à échelle logarithmique.</span>' : 'La plaque de plâtre (λ ≈ 0,25) laisse passer la chaleur environ <b>7 fois plus</b> que la laine de verre (λ ≈ 0,035).';
      $('#hivKpi').innerHTML = kpi([['Face intérieure', fr(D.pw.Tsi) + ' °C', D.pw.Tsi < 17 ? 'v0' : 'v2'], ['Chaleur perdue', fr(D.pw.q, 0) + ' W/m²', APP.sans ? 'v0' : 'v2'], ['Avec isolant', fr(D0.pw.q, 1) + ' W/m²'], ['Sans isolant', fr(Ds.pw.q, 0) + ' W/m²']]);
      $('#hivSans').classList.toggle('hidden', !APP.sans); $('#tsiSans').textContent = fr(Ds.pw.Tsi, 0) + ' °C';
    }
    if (APP.ch === 'ete') {
      const D = model(p, APP.isoEte), v = verdict(D.lag);
      $('#eteKpi').innerHTML = kpi([['Épaisseur d’isolant', Math.round(D.e * 1000) + ' mm'], ['Déphasage', fr(D.lag) + ' h', 'v' + v[0]], ['Pic dehors', hhmm(PAROIS[p].ete.hMax)], ['Pic dans la pièce', hhmm(D.hIn), 'v' + v[0]], ['Reste de la vague', Math.round(D.an.f * 100) + ' %']]);
      drawChart($('#eteChart'), D);
    }
    if (APP.ch === 'banc') bancUpdate();
  }

  // ---------------- hiver : retirer l'isolant ----------------
  $('#bSans').onclick = () => { APP.sans = !APP.sans; $('#bSans').textContent = APP.sans ? 'Remettre l’isolant' : 'Retirer l’isolant'; $('#bSans').classList.toggle('on', APP.sans); refreshPanel(); };

  // ---------------- isolants ----------------
  $('#famDefs').innerHTML = Object.entries(FAMILLES).filter(([k]) => k !== 'mince').map(([k, f]) => `<p style="margin:.2rem 0"><span class="pill f-${k}">${f.nom}</span> ${f.def}</p>`).join('');
  let filt = 'all';
  $$('#filters button').forEach(b => b.onclick = () => { filt = b.dataset.f; $$('#filters button').forEach(x => x.classList.toggle('on', x === b)); buildIso(); });
  function buildIso() {
    $('#gridIso').innerHTML = ISO.filter(i => filt === 'all' || i.fam === filt).map(i => {
      const dc = i.horsBanc ? '—' : fr(model('combles', i.id).lag) + ' h';
      return `<button class="card-iso${i.id === APP.isoFiche ? ' on' : ''}" data-iso="${i.id}"><div class="sw" style="background:${i.couleur}"></div><b>${i.nom}</b><span class="pill f-${i.fam}">${FAMILLES[i.fam].nom}</span><div style="font-size:.78rem;margin-top:3px">λ ${i.lam ? fr(i.lam, 3) : '—'} · déphasage ${dc}</div></button>`;
    }).join('');
    $$('#gridIso [data-iso]').forEach(b => b.onclick = () => { APP.isoFiche = b.dataset.iso; buildIso(); showFiche(); $('#fiche').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    showFiche();
  }
  function showFiche() {
    const i = isoById(APP.isoFiche), f = FAMILLES[i.fam];
    const ok = !i.horsBanc, Dm = ok && model('mur', i.id), Dc = ok && model('combles', i.id);
    const vc = ok ? verdict(Dc.lag) : null;
    $('#fiche').innerHTML = `<h3>${i.nom} <span class="pill f-${i.fam}">${f.nom}</span></h3>
      <dl>
        <dt>Origine</dt><dd>${i.origine}</dd>
        <dt class="approf">Fabrication</dt><dd class="approf">${i.fab}</dd>
        <dt>Formes</dt><dd>${i.formes}</dd>
        <dt>Où l’utiliser</dt><dd>${i.usages}</dd>
        <dt>λ</dt><dd>${i.lam ? fr(i.lam, 3) + ' W/m.K' : 'non comparable (dépend des lames d’air)'}</dd>
        <dt class="approf">ρ et c</dt><dd class="approf">${i.rho ? 'ρ ≈ ' + (i.rho.mur === i.rho.combles ? i.rho.mur : i.rho.combles + ' (vrac en combles) à ' + i.rho.mur) + ' kg/m³ · c ≈ ' + i.c + ' J/kg.K' : '—'}</dd>
        ${ok ? `<dt>Pour isoler autant</dt><dd>${Math.round(Dc.e * 1000)} mm sous les combles, ${Math.round(Dm.e * 1000)} mm dans le mur</dd>
        <dt>Déphasage</dt><dd><b class="v${vc[0]}">${fr(Dc.lag)} h</b> sous les combles (${vc[1].toLowerCase()}), ${fr(Dm.lag)} h dans le mur</dd>` : ''}
        <dt class="approf">Feu</dt><dd class="approf">${i.feu}</dd>
        <dt class="approf">Eau et vapeur</dt><dd class="approf">${i.eau} <span style="color:var(--mute)">(μ ≈ ${i.mu})</span></dd>
        <dt class="approf">Acoustique</dt><dd class="approf">${i.acou}</dd>
        <dt class="approf">Environnement</dt><dd class="approf">${i.env}</dd>
        <dt>Sécurité</dt><dd>${i.sante}</dd>
        <dt>Prix</dt><dd>${PRIX[i.prix]} <span style="color:var(--mute);font-size:.85rem">(repère : € bon marché, €€€ cher)</span></dd>
      </dl>
      <div class="pm"><div><b style="color:var(--ok)">Points forts</b><ul>${i.plus.map(x => '<li>' + x + '</li>').join('')}</ul></div><div><b style="color:var(--ko)">Limites</b><ul>${i.moins.map(x => '<li>' + x + '</li>').join('')}</ul></div></div>
      ${i.noteBanc ? '<div class="vig">' + i.noteBanc + '</div>' : ''}
      ${ok ? `<div class="row"><button class="btn pri" id="bTry">Essayer dans le banc d’essai →</button></div>` : ''}`;
    const t = $('#bTry'); if (t) t.onclick = () => { APP.isoBanc = i.id; go('banc'); };
  }

  // ---------------- banc d'essai ----------------
  function fillBanc() {
    const sel = $('#selIso');
    if (!sel.options.length) {
      sel.innerHTML = ['mineral', 'bio', 'synth'].map(f => `<optgroup label="${FAMILLES[f].nom}">${ISOB.filter(i => i.fam === f).map(i => `<option value="${i.id}">${i.nom}</option>`).join('')}</optgroup>`).join('');
      sel.onchange = () => { APP.isoBanc = sel.value; APP.hour = 6; $('#hour').value = 6; bancUpdate(); setPlay(true); };
    }
    sel.value = APP.isoBanc; bancUpdate();
  }
  function bancUpdate() {
    const D = model(APP.paroi, APP.isoBanc), v = verdict(D.lag);
    $('#bancKpi').innerHTML = kpi([['Épaisseur nécessaire', Math.round(D.e * 1000) + ' mm'], ['Déphasage', fr(D.lag) + ' h', 'v' + v[0]], ['Pic dans la pièce', hhmm(D.hIn), 'v' + v[0]], ['Confort d’été', v[1], 'v' + v[0]], ['Reste de la vague', Math.round(D.an.f * 100) + ' %']]);
    const n = $('#bancNote'); n.classList.toggle('hidden', !D.iso.noteBanc); n.textContent = D.iso.noteBanc || '';
    const key = APP.paroi + '|' + APP.isoBanc;
    if (!APP.essais.find(e => e.k === key)) APP.essais.push({ k: key, D });
    $('#tabEssais tbody').innerHTML = APP.essais.map(({ D }) => { const v = verdict(D.lag); return `<tr><td><span class="pill f-${D.iso.fam}">&nbsp;</span> ${D.iso.nom}</td><td>${PAROIS[D.p].court}</td><td>${Math.round(D.e * 1000)} mm</td><td><b>${fr(D.lag)} h</b></td><td>${hhmm(D.hIn)}</td><td class="approf">${Math.round(D.an.f * 100)} %</td><td class="verdict v${v[0]}">${v[1]}</td></tr>`; }).join('');
    $('#bClass').disabled = APP.essais.length < 3;
    drawChart($('#bancChart'), D);
    if (!$('#classement').classList.contains('hidden') && $('#classement').innerHTML) showClass();
  }
  $('#bClass').onclick = showClass;
  function showClass() {
    const list = ISOB.map(i => model(APP.paroi, i.id)).sort((a, b) => b.lag - a.lag); const mx = list[0].lag;
    $('#classement').innerHTML = `<h3>Classement — ${PAROIS[APP.paroi].nom.toLowerCase()}</h3>` + list.map(D => `<div style="display:grid;grid-template-columns:150px 1fr 48px;gap:6px;align-items:center;font-size:.84rem;margin:2px 0"><span>${D.iso.nom}</span><span style="height:12px;border-radius:3px;width:${D.lag / mx * 100}%;background:var(--${D.iso.fam === 'mineral' ? 'min' : D.iso.fam === 'bio' ? 'bio' : 'syn'})"></span><b>${fr(D.lag)} h</b></div>`).join('') +
      `<p style="font-size:.84rem;color:var(--mute)">Tous ces isolants donnent la même isolation l’hiver. Couleurs : <span class="pill f-mineral">minéral</span> <span class="pill f-bio">biosourcé</span> <span class="pill f-synth">synthétique</span></p>`;
  }

  // ---------------- évaluation ----------------
  const dc = id => model('combles', id).lag;
  function Qs() {
    const famQ = (items) => ({ t: 'assoc', q: 'Associe chaque isolant à sa famille.', items, opts: ['mineral', 'bio', 'synth'] });
    if (APP.niv === 'd') return [
      { t: 'qcm', q: 'Que mesure le déphasage d’une paroi ?', c: ['Le temps que met la chaleur pour traverser la paroi', 'L’épaisseur de l’isolant', 'La température dans la maison', 'Le prix de l’isolation'], ok: 0, ex: 'Le déphasage est un temps, en heures : le retard entre le pic de chaleur dehors et son arrivée dedans.' },
      { t: 'qcm', q: 'λ (lambda) d’un matériau : plus il est petit…', c: ['plus le matériau isole', 'plus le matériau est lourd', 'plus le matériau est épais', 'plus le matériau laisse passer la chaleur'], ok: 0, ex: 'λ mesure la facilité à laisser passer la chaleur : un λ petit freine la chaleur, donc isole.' },
      { t: 'click', q: 'Dans la maquette, clique sur la couche du mur qui isole (λ le plus petit).', view: 'mur', test: h => h && h.paroi === 'mur' && h.layer.key === 'iso', ex: 'C’est l’isolant, côté intérieur, entre le parpaing et la plaque de plâtre.' },
      { t: 'vf', q: 'En hiver, c’est surtout dans l’isolant que la température chute.', ok: true, ex: 'Oui : dans le mur, on passe d’environ 1 °C côté parpaing à 19 °C côté plâtre en traversant l’isolant.' },
      { t: 'qcm', q: 'La ouate de cellulose est un isolant…', c: ['minéral', 'biosourcé (papier recyclé)', 'synthétique', 'mince réfléchissant'], ok: 1, ex: 'Elle est fabriquée avec du papier journal recyclé : c’est un biosourcé.' },
      { t: 'qcm', q: 'Sous les combles, à isolation égale l’hiver, quel isolant donne le plus grand déphasage ?', c: ['Laine de verre', 'Polystyrène expansé', 'Fibre de bois souple', 'Laine de mouton'], ok: 2, ex: `Fibre de bois : ${fr(dc('fbs'))} h, contre ${fr(dc('lv'))} h pour la laine de verre et ${fr(dc('pse'))} h pour le polystyrène.` },
      { t: 'vf', q: 'Deux isolants qui isolent autant l’hiver ont forcément le même déphasage l’été.', ok: false, ex: 'Faux : c’est tout l’intérêt du banc d’essai. La masse et la capacité à stocker la chaleur changent tout.' },
      { t: 'qcm', q: 'Pourquoi un grand déphasage améliore-t-il le confort d’été ?', c: ['La chaleur du jour arrive la nuit, quand on peut aérer', 'Il empêche le soleil de chauffer les tuiles', 'Il refroidit l’air de la maison', 'Il rend l’isolant plus mince'], ok: 0, ex: 'Avec 8 à 12 h de retard, la chaleur de l’après-midi arrive au milieu de la nuit et on l’évacue en ouvrant.' },
      famQ(['lr', 'chanvre', 'xps', 'liege']),
      { t: 'qcm', q: 'Pour poser de la laine de verre, il faut :', c: ['Rien de particulier', 'Des gants seulement', 'Gants, lunettes, masque FFP2 et manches longues', 'Un casque antibruit'], ok: 2, ex: 'Les fibres irritent la peau, les yeux et les voies respiratoires.' }
    ];
    return [
      { t: 'qcm', q: 'Le déphasage d’une paroi dépend :', c: ['seulement de λ', 'de λ, de la masse volumique ρ, de la capacité thermique c et de l’épaisseur', 'seulement de l’épaisseur', 'de la couleur de l’isolant'], ok: 1, ex: 'λ freine la chaleur, ρ × c la stocke, l’épaisseur allonge le trajet.' },
      { t: 'rank', q: 'Sous les combles, classe ces isolants du plus petit au plus grand déphasage (même isolation l’hiver).', items: ['fbs', 'lv', 'ouate', 'pse'] },
      { t: 'click', q: 'Clique sur la couche qui apporte le plus de masse au mur (celle qui stocke le plus de chaleur).', view: 'mur', test: h => h && (h.cap === 'murG' || h.cap === 'murD' || h.cap === 'murGb' || h.cap === 'murDb') && h.layer.key === 'parpaing', ex: 'Le parpaing : 20 cm de béton, environ 220 kg par m² de mur. Dans un mur lourd, c’est lui qui fait l’essentiel du déphasage.' },
      { t: 'vf', q: 'Le polyuréthane est le plus mince à isolation égale, mais il déphase peu.', ok: true, ex: `Vrai : λ = 0,022, donc ${Math.round(model('combles', 'pur').e * 1000)} mm suffisent sous les combles, mais déphasage ${fr(dc('pur'))} h seulement.` },
      { t: 'qcm', q: 'Pourquoi utilise-t-on le polystyrène extrudé (XPS) sous les dalles et contre les murs enterrés ?', c: ['Il est biosourcé', 'Il n’absorbe presque pas d’eau et résiste à l’écrasement', 'Il a le meilleur déphasage', 'Il est incombustible'], ok: 1, ex: 'Ses cellules fermées le rendent presque insensible à l’eau du sol.' },
      { t: 'qcm', q: 'Un isolant biosourcé :', c: ['vient toujours du pétrole', 'stocke du carbone et régule l’humidité, mais doit être protégé de l’eau liquide', 'est toujours incombustible (A1)', 'ne demande aucune protection à la pose'], ok: 1, ex: 'Il est hygroscopique : il absorbe et rend la vapeur d’eau. Frein-vapeur côté chauffé et protection contre la pluie.' },
      { t: 'qcm', q: 'En hiver (0 °C dehors, 20 °C dedans), sans isolant, la face intérieure du mur est à environ :', c: ['20 °C', '19 °C', '14 °C', '0 °C'], ok: 2, ex: `Environ ${fr(model('mur', 'lv', true).pw.Tsi, 0)} °C : la paroi est froide, on a froid près du mur et il y a un risque de condensation.` },
      { t: 'vf', q: 'Un isolant mince réfléchissant de 2 cm remplace 20 cm de laine minérale.', ok: false, ex: 'Faux : sa performance dépend des lames d’air et reste bien inférieure. Il ne s’utilise qu’en complément.' },
      { t: 'qcm', q: 'À isolation égale, pourquoi la fibre de bois déphase-t-elle plus que la laine de verre ?', c: ['Son λ est plus petit', 'Elle est plus lourde et stocke plus de chaleur (ρ et c plus grands)', 'Elle est plus mince', 'Elle est de couleur plus foncée'], ok: 1, ex: 'Fibre de bois : environ 50 kg/m³ et c ≈ 2 100 J/kg.K. Laine de verre : environ 12 kg/m³ et c ≈ 1 030 J/kg.K.' },
      famQ(['vc', 'coton', 'pseg', 'paille'])
    ];
  }
  let QZ = null;
  function buildQuiz() {
    APP.pickQ = null;
    const list = Qs(); QZ = { list, pts: list.map(() => null) };
    const sh = a => { const r = a.map((x, i) => [Math.random(), i]); r.sort((x, y) => x[0] - y[0]); return r.map(x => x[1]); };
    $('#quiz').innerHTML = `<div class="row"><span>Score :</span><span class="score" id="qScore">0 / 20</span></div>` + list.map((q, n) => {
      let body = '';
      if (q.t === 'qcm') body = `<div class="qch">${sh(q.c).map(i => `<button data-i="${i}">${q.c[i]}</button>`).join('')}</div>`;
      if (q.t === 'vf') body = `<div class="qch"><button data-i="1">Vrai</button><button data-i="0">Faux</button></div>`;
      if (q.t === 'click') body = `<div class="row"><button class="btn pri" data-click>Répondre dans la maquette</button><span class="st" style="font-size:.85rem"></span></div>`;
      if (q.t === 'assoc') body = q.items.map(id => `<div class="row"><span style="min-width:150px">${isoById(id).nom}</span><select data-a="${id}"><option value="">…</option>${q.opts.map(o => `<option value="${o}">${FAMILLES[o].nom}</option>`).join('')}</select></div>`).join('') + `<button class="btn" data-val>Valider</button>`;
      if (q.t === 'rank') body = [1, 2, 3, 4].map(r => `<div class="row"><span style="min-width:80px">${r === 1 ? 'Le plus petit' : r === 4 ? 'Le plus grand' : r + 'e'}</span><select data-r="${r}"><option value="">…</option>${sh(q.items).map(i => `<option value="${q.items[i]}">${isoById(q.items[i]).nom}</option>`).join('')}</select></div>`).join('') + `<button class="btn" data-val>Valider</button>`;
      return `<div class="q" data-n="${n}"><div class="n">Question ${n + 1} · 2 points</div><b>${q.q}</b>${body}<div class="ex hidden"></div></div>`;
    }).join('') + `<div id="qEnd"></div>`;
    $$('#quiz .q').forEach(el => wireQ(el, list[+el.dataset.n], +el.dataset.n));
  }
  function done(n, pts, txt) {
    QZ.pts[n] = pts; const el = $(`#quiz .q[data-n="${n}"]`); const ex = el.querySelector('.ex');
    ex.classList.remove('hidden'); ex.innerHTML = (pts === 2 ? '<b style="color:var(--ok)">Bonne réponse.</b> ' : pts > 0 ? `<b style="color:#d68a00">${fr(pts, 1)} point.</b> ` : '<b style="color:var(--ko)">Ce n’est pas ça.</b> ') + (txt || '');
    el.querySelectorAll('button,select').forEach(b => b.disabled = true);
    const tot = QZ.pts.reduce((s, p) => s + (p || 0), 0); $('#qScore').textContent = fr(tot, tot % 1 ? 1 : 0) + ' / 20';
    if (QZ.pts.every(p => p != null)) {
      const a = tot >= 16 ? 'Excellent : tu maîtrises le déphasage et les isolants.' : tot >= 12 ? 'Bien : relis les fiches des isolants pour aller plus loin.' : tot >= 8 ? 'Assez bien : refais le banc d’essai et relis « À retenir ».' : 'À retravailler : reprends les chapitres 1 à 4.';
      $('#qEnd').innerHTML = `<div class="retenir"><b>Note finale : ${fr(tot, tot % 1 ? 1 : 0)} / 20</b>${a}</div>`;
      $('#qEnd').scrollIntoView({ behavior: 'smooth' });
    }
  }
  function wireQ(el, q, n) {
    if (q.t === 'qcm' || q.t === 'vf') el.querySelectorAll('.qch button').forEach(b => b.onclick = () => {
      const i = +b.dataset.i, good = q.t === 'qcm' ? i === q.ok : (i === 1) === q.ok;
      b.classList.add(good ? 'ok' : 'ko');
      if (!good) el.querySelectorAll('.qch button').forEach(x => { const j = +x.dataset.i; if (q.t === 'qcm' ? j === q.ok : (j === 1) === q.ok) x.classList.add('ok'); });
      done(n, good ? 2 : 0, q.ex);
    });
    if (q.t === 'click') {
      const st = el.querySelector('.st'); let tries = 0;
      el.querySelector('[data-click]').onclick = () => {
        setView(q.view); setMode('mat'); st.textContent = 'Clique sur la couche dans la maquette… (2 essais)';
        hint('Clique sur la bonne couche dans la maquette', 4000);
        APP.pickQ = hit => {
          if (!hit) return;
          tries++;
          if (q.test(hit)) { APP.pickQ = null; st.textContent = ''; done(n, tries === 1 ? 2 : 1, q.ex); hint('Bonne réponse : ' + layerInfo(hit)); }
          else if (tries >= 2) { APP.pickQ = null; st.textContent = ''; done(n, 0, 'Tu as cliqué sur : ' + layerInfo(hit) + '. ' + q.ex); }
          else { st.textContent = 'Non, c’est : ' + layerInfo(hit).replace(/<[^>]+>/g, '') + '. Encore un essai.'; hint('Pas celle-ci : encore un essai'); }
        };
      };
    }
    if (q.t === 'assoc') el.querySelector('[data-val]').onclick = () => {
      let g = 0; const parts = q.items.map(id => { const s = el.querySelector(`[data-a="${id}"]`), ok = s.value === isoById(id).fam; if (ok) g++; s.style.borderColor = ok ? 'var(--ok)' : 'var(--ko)'; return `${isoById(id).nom} : ${FAMILLES[isoById(id).fam].nom.toLowerCase()}`; });
      done(n, g * 0.5, parts.join(' · ') + '.');
    };
    if (q.t === 'rank') el.querySelector('[data-val]').onclick = () => {
      const good = [...q.items].sort((a, b) => dc(a) - dc(b)); let g = 0;
      [1, 2, 3, 4].forEach(r => { const s = el.querySelector(`[data-r="${r}"]`), ok = s.value === good[r - 1]; if (ok) g++; s.style.borderColor = ok ? 'var(--ok)' : 'var(--ko)'; });
      done(n, g * 0.5, 'Ordre : ' + good.map(id => `${isoById(id).nom} (${fr(dc(id))} h)`).join(' < ') + '.');
    };
  }
  $('#bRestart').onclick = buildQuiz;
  $('#bLoupe').onclick = () => { const b = $('#loupeBox'); b.classList.toggle('mini'); $('#bLoupe').textContent = b.classList.contains('mini') ? '▴ agrandir' : '▾ réduire'; };

  // ---------------- règles de calcul (niveau Approfondi) ----------------
  // formule simplifiée du déphasage (isolant seul), c en kJ/kg.K
  function simple(id, p) { p = p || 'combles'; const i = isoById(id), D = model(p, id); return 1.38 * D.e * Math.sqrt(i.rho[p] * (i.c / 1000) / (3.6 * i.lam)); }
  const f2 = (v, d) => fr(v, d);
  function buildCalc() {
    // ----- Bloc 1 : résistance thermique -----
    const D = model('mur', 'lv'), P = PAROIS.mur, Pc = PAROIS.combles;
    const rows = D.L.map(l => ({ n: l.key === 'iso' ? 'Isolant (laine de verre)' : l.nom, e: l.e, lam: l.lam, R: l.e / l.lam }));
    const Rp = rows.reduce((s, r) => s + r.R, 0), U = 1 / Rp, Rs = P.Rse + P.Rsi, Ur = 1 / (Rp + Rs);
    const R0 = rows.filter((r, i) => D.L[i].key !== 'iso').reduce((s, r) => s + r.R, 0);
    const ecart = P.hiver.Ti - P.hiver.Te;
    const ex = ['lv', 'pur', 'paille'].map(id => { const i = isoById(id); return [i.nom, i.lam, Pc.Rcible * i.lam, model('combles', id).e]; });
    $('#calcR').innerHTML = `<h3>Règle de calcul n°1 : la résistance thermique R</h3>
      <div class="calc-steps">
        <p><b>Étape 1 — chaque couche :</b> <span class="frm">R = e / λ</span><br>e = épaisseur <b>en mètres</b> (13 cm = 0,13 m), λ en W/m.K, R en m².K/W. Plus R est grand, plus la couche isole.</p>
        <p><b>Étape 2 — toute la paroi :</b> on additionne les couches : <span class="frm">R paroi = R₁ + R₂ + R₃ + …</span></p>
        <p><b>Étape 3 — le coefficient U :</b> <span class="frm">U = 1 / R paroi</span> en W/m².K. C’est la chaleur perdue par m² de paroi et par degré d’écart. <b>Plus U est petit, mieux c’est.</b></p>
      </div>
      <p><b>Exemple : le mur de la maquette</b></p>
      <table class="calc-t"><thead><tr><th>Couche</th><th>e (m)</th><th>λ</th><th>R = e / λ</th></tr></thead><tbody>
        ${rows.map(r => `<tr><td>${r.n}</td><td>${f2(r.e, 3)}</td><td>${f2(r.lam, r.lam < 0.1 ? 3 : 2)}</td><td>${f2(r.e, 3)} / ${f2(r.lam, r.lam < 0.1 ? 3 : 2)} = <b>${f2(r.R, 3)}</b></td></tr>`).join('')}
        <tr><td colspan="3"><b>R du mur</b> (on additionne)</td><td><b>${f2(Rp, 2)}</b> m².K/W</td></tr>
        <tr><td colspan="3"><b>U du mur</b> = 1 / ${f2(Rp, 2)}</td><td><b>${f2(U, 2)}</b> W/m².K</td></tr>
      </tbody></table>
      <p>L’isolant apporte à lui seul <b>${Math.round(rows[2].R / Rp * 100)} %</b> de la résistance du mur. Sans lui, R ne vaut plus que ${f2(R0, 2)} : environ <b>${Math.round(Rp / R0)} fois moins</b>.</p>
      <p><b>Ce que ça donne en hiver :</b> écart de ${ecart} °C (${P.hiver.Ti} °C dedans, ${P.hiver.Te} °C dehors), donc chaleur perdue ≈ U × écart = ${f2(U, 2)} × ${ecart} ≈ <b>${f2(U * ecart, 1)} W par m²</b> de mur.</p>
      <p><b>La règle du banc d’essai :</b> on retourne la formule, <span class="frm">e = R × λ</span>. Pour isoler les combles avec R = ${f2(Pc.Rcible, 1)} :</p>
      <ul>${ex.map(([n, l, e, er]) => `<li>${n} : ${f2(Pc.Rcible, 1)} × ${f2(l, 3)} = ${f2(e, 4)} m → <b>${Math.round(er * 1000)} mm</b></li>`).join('')}</ul>
      <p class="petitplus"><b>Le petit plus dans la vraie vie :</b> on ajoute aussi les résistances des surfaces intérieure et extérieure, Rsi et Rse (environ ${f2(Rs, 2)} pour un mur). Le mur passe alors à R ≈ ${f2(Rp + Rs, 2)}, U ≈ ${f2(Ur, 2)}, soit ${f2(Ur * ecart, 1)} W/m² : c’est la valeur affichée plus bas, dans « Et sans isolant ? ». Tu n’as pas à le calculer.</p>`;

    // ----- Bloc 2 : formule simplifiée du déphasage -----
    const step = (id) => {
      const i = isoById(id), e = model('combles', id).e, rho = i.rho.combles, c = i.c / 1000, lam = i.lam;
      const a = rho * c, b = 3.6 * lam, q = a / b, s = Math.round(Math.sqrt(q) * 10) / 10, res = 1.38 * e * s;
      return { i, e, rho, c, lam, a, b, q, s, res };
    };
    const ex2 = ['fbs', 'lv'].map(step);
    const cmp = ['lv', 'pse', 'ouate', 'fbs', 'liege'].map(id => ({ i: isoById(id), f: simple(id), c: dc(id) }));
    const ordF = [...cmp].sort((a, b) => a.f - b.f).map(x => x.i.id).join(), ordC = [...cmp].sort((a, b) => a.c - b.c).map(x => x.i.id).join();
    $('#calcD').innerHTML = `<h3>Règle de calcul n°2 : estimer le déphasage</h3>
      <p>Les fabricants et les documents techniques utilisent une formule simplifiée, pour <b>une seule couche</b> :</p>
      <p class="frm big">déphasage (h) ≈ <span class="t-k">1,38</span> × <span class="t-e">e</span> × √( <span class="t-r">ρ</span> × <span class="t-c">c</span> / (<span class="t-k">3,6</span> × <span class="t-l">λ</span>) )</p>
      <p><b>Que veut dire chaque lettre ?</b></p>
      <div class="legende">
        <div><span class="t-e">e</span><p><b>L’épaisseur de l’isolant</b>, toujours <b>en mètres</b>. On la lit sur le plan, dans la maquette ou sur l’emballage. Exemple : 285 mm = 0,285 m (on divise par 1 000).</p></div>
        <div><span class="t-r">ρ</span><p><b>La masse volumique</b>, en kg/m³ : combien pèse 1 m³ d’isolant. Attention, ce n’est pas un « P » : c’est la lettre grecque <b>rhô</b>. <b>Où la trouver ?</b> Sur la fiche technique du fabricant, à la ligne « masse volumique » ou « densité ». Dans ce cours : fiche de l’isolant (chapitre 3), ligne « ρ et c ».</p></div>
        <div><span class="t-c">c</span><p><b>La capacité thermique massique</b> : l’énergie qu’il faut pour chauffer 1 kg de matériau de 1 °C. Plus c est grand, plus le matériau <b>stocke</b> de chaleur. <b>Où la trouver ?</b> Sur la fiche technique, à la ligne « capacité thermique » ou « chaleur spécifique », souvent en J/kg.K. Dans la formule, on la met en <b>kJ</b> : on divise par 1 000 (2 100 J = 2,1 kJ).</p></div>
        <div><span class="t-l">λ</span><p><b>La conductivité thermique</b>, en W/m.K, la même que dans la règle n°1. Elle est sur la fiche technique et sur le certificat ACERMI.</p></div>
        <div><span class="t-k">1,38</span><p><b>Un nombre fixe</b> qui ne change jamais. Il vient de la durée d’une journée (24 h), car la chaleur du soleil revient chaque jour.</p></div>
        <div><span class="t-k">3,6</span><p><b>Un autre nombre fixe</b>, qui sert à mettre les unités d’accord (1 heure = 3 600 secondes) pour que le résultat sorte directement en heures.</p></div>
        <div><span class="t-k">√</span><p><b>La racine carrée</b> : c’est le nombre qui, multiplié par lui-même, donne le nombre sous la racine. Exemple : √25 = 5, car 5 × 5 = 25. Sur la calculatrice, c’est la touche <b>√</b>. On calcule d’abord <b>tout ce qui est sous la racine</b>, puis on prend la racine.</p></div>
      </div>
      <div class="calc-steps"><p><b>Dans quel ordre calculer ?</b></p>
        <ol><li>En haut de la fraction : <span class="t-r">ρ</span> × <span class="t-c">c</span>.</li><li>En bas de la fraction : <span class="t-k">3,6</span> × <span class="t-l">λ</span>.</li><li>On divise le haut par le bas.</li><li>On prend la racine carrée du résultat.</li><li>On multiplie par <span class="t-k">1,38</span> et par <span class="t-e">e</span> : c’est le déphasage, en heures.</li></ol></div>
      <p>La formule confirme ce qu’on a vu : l’épaisseur <span class="t-e">e</span> et le produit <span class="t-r">ρ</span> × <span class="t-c">c</span> (lourd et qui stocke) <b>augmentent</b> le retard ; <span class="t-l">λ</span> est sous la fraction, donc un λ plus grand le diminue.</p>
      ${ex2.map(x => `<div class="calc-steps"><p><b>Exemple : ${x.i.nom.toLowerCase()} sous les combles</b></p>
        <p style="font-size:.9rem">Les valeurs, lues sur la fiche de l’isolant : <span class="t-e">e</span> = ${Math.round(x.e * 1000)} mm = ${f2(x.e, 3)} m · <span class="t-r">ρ</span> = ${x.rho} kg/m³ · <span class="t-c">c</span> = ${x.i.c} J/kg.K = ${f2(x.c, 2)} kJ/kg.K · <span class="t-l">λ</span> = ${f2(x.lam, 3)} W/m.K</p>
        <ol>
          <li>Haut de la fraction : <span class="t-r">ρ</span> × <span class="t-c">c</span> = ${x.rho} × ${f2(x.c, 2)} = ${f2(x.a, x.a % 1 ? 2 : 0)}</li>
          <li>Bas de la fraction : <span class="t-k">3,6</span> × <span class="t-l">λ</span> = 3,6 × ${f2(x.lam, 3)} = ${f2(x.b, 4)}</li>
          <li>On divise : ${f2(x.a, x.a % 1 ? 2 : 0)} / ${f2(x.b, 4)} = ${f2(x.q, 1)}</li>
          <li>Racine carrée : √${f2(x.q, 1)} ≈ ${f2(x.s, 1)} <span style="color:var(--mute)">(vérification : ${f2(x.s, 1)} × ${f2(x.s, 1)} ≈ ${f2(x.s * x.s, 0)})</span></li>
          <li>On multiplie : <span class="t-k">1,38</span> × ${f2(x.e, 3)} × ${f2(x.s, 1)} ≈ <b>${f2(x.res, 1)} h</b></li>
        </ol></div>`).join('')}
      <p><b>Formule simplifiée ou calcul complet du cours ?</b></p>
      <table class="calc-t"><thead><tr><th>Isolant (combles)</th><th>Formule simplifiée</th><th>Calcul complet (banc d’essai)</th></tr></thead><tbody>
        ${cmp.map(x => `<tr><td>${x.i.nom}</td><td>${f2(x.f, 1)} h</td><td><b>${f2(x.c, 1)} h</b></td></tr>`).join('')}
      </tbody></table>
      <p>${ordF === ordC ? 'Les deux méthodes donnent <b>le même classement</b>' : 'Les deux méthodes donnent <b>presque le même classement</b>'}, mais la formule donne des valeurs <b>plus élevées</b>. Elle ne regarde que l’isolant, comme s’il était seul et très épais. Le banc d’essai calcule <b>toute la paroi</b> (isolant, plâtre et surfaces), avec la méthode de la norme NF EN ISO 13786. C’est plus juste, surtout pour les isolants légers.</p>
      <p class="petitplus"><b>À retenir :</b> la formule sert à comparer des isolants entre eux et à comprendre ce qui compte (e, ρ, c, λ). Pour une vraie valeur de paroi, on utilise un logiciel de calcul.</p>`;
  }
  buildCalc();
  document.addEventListener('click', e => { if (e.target.matches('[data-close]') || e.target.classList.contains('modal')) e.target.closest('.modal').classList.add('hidden'); });
  document.addEventListener('click', e => { const im = e.target.closest('[data-zoom]'); if (im) { $('#zoomImg').src = im.src; $('#zoomImg').alt = im.alt; $('#mZoom').classList.remove('hidden'); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') $$('.modal').forEach(m => m.classList.add('hidden')); });
  window.addEventListener('resize', () => { refreshCharts(); });
})();
