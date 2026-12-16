// =====================================================================
// Modèle thermique des parois — régime périodique 24 h (méthode des
// matrices de transfert, NF EN ISO 13786) et régime permanent (hiver).
// Les élèves ne voient jamais ces calculs : ils ne voient que les heures
// de retard, l'atténuation et les couleurs.
// =====================================================================
(function (G) {
  'use strict';
  const T24 = 86400, W = 2 * Math.PI / T24;

  // --- nombres complexes minimalistes ---
  const C = (re, im = 0) => ({ re, im });
  const add = (a, b) => C(a.re + b.re, a.im + b.im);
  const mul = (a, b) => C(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
  const div = (a, b) => { const d = b.re * b.re + b.im * b.im; return C((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d); };
  const sc = (a, s) => C(a.re * s, a.im * s);
  const abs = a => Math.hypot(a.re, a.im);
  const arg = a => Math.atan2(a.im, a.re);
  const cosh = z => C(Math.cosh(z.re) * Math.cos(z.im), Math.sinh(z.re) * Math.sin(z.im));
  const sinh = z => C(Math.sinh(z.re) * Math.cos(z.im), Math.cosh(z.re) * Math.sin(z.im));
  const mmul = (A, B) => [[add(mul(A[0][0], B[0][0]), mul(A[0][1], B[1][0])), add(mul(A[0][0], B[0][1]), mul(A[0][1], B[1][1]))],
                          [add(mul(A[1][0], B[0][0]), mul(A[1][1], B[1][0])), add(mul(A[1][0], B[0][1]), mul(A[1][1], B[1][1]))]];
  const mvec = (A, v) => [add(mul(A[0][0], v[0]), mul(A[0][1], v[1])), add(mul(A[1][0], v[0]), mul(A[1][1], v[1]))];

  // Matrice d'une couche homogène d'épaisseur d (m) : état [θ ; q] (q compté de l'extérieur vers l'intérieur)
  function layerM(lam, rho, c, d) {
    const delta = Math.sqrt(2 * lam / (W * rho * c));     // profondeur de pénétration périodique
    const k = C(1 / delta, 1 / delta);                    // k = (1+i)/δ
    const kd = sc(k, d), ch = cosh(kd), sh = sinh(kd), lk = sc(k, lam);
    return [[ch, sc(div(sh, lk), -1)], [sc(mul(lk, sh), -1), ch]];
  }
  const resM = R => [[C(1), C(-R)], [C(0), C(1)]];

  // Couches : [{nom, lam, rho, c, e (m)}], de l'extérieur vers l'intérieur.
  // Rse, Rsi : résistances superficielles.
  function analyse(couches, Rse, Rsi, nSub) {
    nSub = nSub || 8;
    let M = resM(Rse);
    for (const L of couches) M = mmul(layerM(L.lam, L.rho, L.c, L.e), M);
    M = mmul(resM(Rsi), M);
    const A = M[0][0], B = M[0][1];
    // Air intérieur à amplitude nulle ⇒ q_e = -A/B ; flux intérieur q_i = -1/B
    const qe = sc(div(A, B), -1);
    const qi = sc(div(C(1), B), -1);
    const Rtot = Rse + Rsi + couches.reduce((s, L) => s + L.e / L.lam, 0);
    const U = 1 / Rtot, Y = abs(qi);
    let lag = -arg(qi); while (lag < 0) lag += 2 * Math.PI; while (lag >= 2 * Math.PI) lag -= 2 * Math.PI;
    const dephasage = lag / W / 3600;                      // heures
    const f = Y / U;                                        // facteur d'amortissement (0..1)
    // Profil des amplitudes complexes dans l'épaisseur (pour l'animation)
    const pts = [];  // {x (m depuis la face ext.), amp:C, iCouche}
    let st = mvec(resM(Rse), [C(1), qe]); let x = 0;
    pts.push({ x, a: st[0], i: 0 });
    couches.forEach((L, i) => {
      const sub = Math.max(2, Math.round(nSub * Math.min(4, Math.max(0.5, L.e / 0.05))));
      const Ms = layerM(L.lam, L.rho, L.c, L.e / sub);
      for (let s = 0; s < sub; s++) { st = mvec(Ms, st); x += L.e / sub; pts.push({ x, a: st[0], i }); }
    });
    const ep = couches.reduce((s, L) => s + L.e, 0);
    // amplitude de la face intérieure (rapportée à 1 K d'amplitude extérieure)
    const surfI = pts[pts.length - 1].a;
    return { U, Rtot, Y, f, dephasage, pts, ep, surfI, qi };
  }

  // Profil permanent (hiver) : températures aux interfaces
  function permanent(couches, Rse, Rsi, Te, Ti) {
    const Rtot = Rse + Rsi + couches.reduce((s, L) => s + L.e / L.lam, 0);
    const q = (Ti - Te) / Rtot; // W/m² de l'intérieur vers l'extérieur
    const iface = []; let T = Te + q * Rse; let x = 0; iface.push({ x, T });
    for (const L of couches) { T += q * L.e / L.lam; x += L.e; iface.push({ x, T }); }
    return { q, Rtot, U: 1 / Rtot, Tse: iface[0].T, Tsi: iface[iface.length - 1].T, iface, ep: x };
  }

  // Température en un point (x en m depuis l'ext.) à l'heure h (0..24) :
  // moyenne permanente + oscillation. sc = {Tm, A, hMax, Ti}
  function tempAt(an, perm, x, h, s) {
    // partie moyenne : interpolation sur le profil permanent
    const I = perm.iface; let Tm = I[I.length - 1].T;
    for (let k = 1; k < I.length; k++) if (x <= I[k].x + 1e-9) { const a = I[k - 1], b = I[k]; Tm = a.T + (b.T - a.T) * (x - a.x) / Math.max(1e-9, b.x - a.x); break; }
    // amplitude complexe : interpolation
    const P = an.pts; let amp = P[P.length - 1].a;
    for (let k = 1; k < P.length; k++) if (x <= P[k].x + 1e-9) { const a = P[k - 1], b = P[k], t = (x - a.x) / Math.max(1e-9, b.x - a.x); amp = C(a.a.re + (b.a.re - a.a.re) * t, a.a.im + (b.a.im - a.a.im) * t); break; }
    const ph = W * (h - s.hMax) * 3600;
    return Tm + s.A * (amp.re * Math.cos(ph) - amp.im * Math.sin(ph));
  }
  // retard local (h) de la crête de chaleur à la profondeur x
  function retardAt(an, x) {
    const P = an.pts; let unwrap = 0, last = 0;   // référence : air extérieur, phase 0
    for (let k = 0; k < P.length; k++) {
      const g = arg(P[k].a); let d = g - last; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; unwrap += d; last = g;
      if (x <= P[k].x + 1e-9) return -unwrap / W / 3600;
    }
    return -unwrap / W / 3600;
  }

  G.THERMIQUE = { analyse, permanent, tempAt, retardAt };
})(window);
