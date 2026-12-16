// =====================================================================
// Scène 3D : maison issue de l'IFC (coupée), coupes thermiques des parois
// étudiées, ciel, sol, saisons, caméra.
// =====================================================================
(function (G) {
  'use strict';
  const ZC = -4.40;        // position du plan de coupe (m)
  const XMAX = 6.601;      // on ne garde que le volume principal de la maison
  const CAPZ = ZC + 0.004; // les coupes sont posées juste devant le plan

  // ---------- palette des températures (°C) ----------
  const STOPS = [[-5, 0x1f3a93], [3, 0x2f7fd6], [10, 0x8fd0ee], [15, 0xe9f4f2], [20, 0xffd88a], [27, 0xff9a3c], [35, 0xe2402b], [45, 0x7d0d1c]];
  const _ca = new THREE.Color(), _cb = new THREE.Color();
  function tempColor(T, out) {
    out = out || new THREE.Color();
    if (T <= STOPS[0][0]) return out.setHex(STOPS[0][1]);
    for (let i = 1; i < STOPS.length; i++) if (T <= STOPS[i][0]) {
      const t = (T - STOPS[i - 1][0]) / (STOPS[i][0] - STOPS[i - 1][0]);
      _ca.setHex(STOPS[i - 1][1]); _cb.setHex(STOPS[i][1]); return out.copy(_ca).lerp(_cb, t);
    }
    return out.setHex(STOPS[STOPS.length - 1][1]);
  }

  const S = {
    ready: false, ZC, tempColor, STOPS,
    caps: [], thermalCaps: [], rooms: {}, pickables: [], labels: [],
    season: 'ete', viewMode: 'temp'
  };

  // ---------------------------------------------------------------
  function init(container) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.localClippingEnabled = true;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
    container.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 400);
    camera.position.set(3.2, 4.2, 14.5);
    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.target.set(3.2, 3.2, -5.5); controls.enableDamping = true; controls.dampingFactor = 0.08;
    controls.minDistance = 1.2; controls.maxDistance = 45; controls.maxPolarAngle = Math.PI * 0.495;
    Object.assign(S, { renderer, scene, camera, controls, container });

    // Lumières
    S.hemi = new THREE.HemisphereLight(0xdfefff, 0x6b7a55, 0.55); scene.add(S.hemi);
    S.sun = new THREE.DirectionalLight(0xfff2dd, 1.4);
    S.sun.castShadow = true; S.sun.shadow.mapSize.set(2048, 2048);
    const sc = S.sun.shadow.camera; sc.left = -14; sc.right = 14; sc.top = 14; sc.bottom = -14; sc.near = 1; sc.far = 80;
    S.sun.shadow.bias = -0.0006; S.sun.target.position.set(3.2, 2, -4.5);
    scene.add(S.sun); scene.add(S.sun.target);
    S.fill = new THREE.DirectionalLight(0xffffff, 0.35); S.fill.position.set(3, 6, 20); scene.add(S.fill);

    // Ciel dégradé
    const skyGeo = new THREE.SphereGeometry(180, 32, 16);
    S.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: { top: { value: new THREE.Color(0x5d9bd8) }, bot: { value: new THREE.Color(0xdbe9f4) } },
      vertexShader: 'varying vec3 vP; void main(){ vP = (modelMatrix*vec4(position,1.)).xyz; gl_Position = projectionMatrix*viewMatrix*vec4(vP,1.); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 bot; varying vec3 vP; void main(){ float h = clamp(normalize(vP).y*1.6+0.15,0.,1.); gl_FragColor = vec4(mix(bot,top,h),1.); }'
    });
    S.sky = new THREE.Mesh(skyGeo, S.skyMat); S.sky.position.set(3, 0, -4); scene.add(S.sky);

    buildGround();
    buildSnow();
    onResize(); window.addEventListener('resize', onResize);
    return S;
  }

  function onResize() {
    const w = S.container.clientWidth, h = S.container.clientHeight;
    if (!w || !h) return;
    S.renderer.setSize(w, h); S.camera.aspect = w / h; S.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------
  // Matériaux : section "pochée" (faces arrière visibles à travers la coupe)
  // ---------------------------------------------------------------
  const PZ = new THREE.Plane(new THREE.Vector3(0, 0, -1), ZC);
  const PX = new THREE.Plane(new THREE.Vector3(-1, 0, 0), XMAX + 0.001);
  function mat(color, opts) {
    opts = opts || {};
    const m = new THREE.MeshStandardMaterial({
      color, roughness: opts.rough != null ? opts.rough : 0.85, metalness: 0,
      transparent: !!opts.transparent, opacity: opts.opacity != null ? opts.opacity : 1,
      side: THREE.DoubleSide, clippingPlanes: opts.noX ? [PZ] : [PZ, PX],
      depthWrite: opts.transparent ? false : true
    });
    const poche = new THREE.Color(opts.poche != null ? opts.poche : color);
    m.onBeforeCompile = sh => {
      sh.uniforms.uPoche = { value: poche };
      sh.fragmentShader = 'uniform vec3 uPoche;\n' + sh.fragmentShader.replace('#include <dithering_fragment>',
        '#include <dithering_fragment>\n if(!gl_FrontFacing){ gl_FragColor = vec4(uPoche*0.82, gl_FragColor.a); }');
    };
    return m;
  }

  // Couleurs par catégorie (l'IFC a des couleurs « Revit » peu lisibles)
  const CATCOL = {
    murExt: 0xe9e4d8, murNonIso: 0xe9e4d8, cloison: 0xf3f1ec, fondation: 0x9ea3a6, dalleRDC: 0xcfcac0, plancher: 0xcfcac0,
    dalle: 0xb9bcbf, terrasse: 0xb9bcbf, toit: 0xb5452e, plafond: 0xf6f4ef, plafondIso: 0xf3e9a8, semelle: 0x9ea3a6, escalier: 0xc4c6c6
  };

  function loadIFC(url, onProgress) {
    return fetch(url).then(r => r.json()).then(data => {
      const grp = new THREE.Group(); grp.name = 'maison';
      const dec = (s, T) => { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new T(u.buffer); };
      let n = 0;
      for (const g of data.meshes) {
        if (g.c === 'terrain' || g.c === 'rive') continue;
        const P = dec(g.p, Int16Array), I = dec(g.i, g.u32 ? Uint32Array : Uint16Array);
        let xmin = 1e9, xmax = -1e9;
        for (let i = 0; i < P.length; i += 3) { xmin = Math.min(xmin, P[i]); xmax = Math.max(xmax, P[i]); }
        if ((xmin + xmax) / 2000 > XMAX) continue;            // annexe : masquée
        const pos = new Float32Array(I.length * 3);
        for (let k = 0; k < I.length; k++) { const v = I[k] * 3; pos[k * 3] = P[v] / 1000; pos[k * 3 + 1] = P[v + 1] / 1000; pos[k * 3 + 2] = P[v + 2] / 1000; }
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.computeVertexNormals();
        const a = g.col[3];
        let col = CATCOL[g.c] != null ? CATCOL[g.c] : new THREE.Color(g.col[0], g.col[1], g.col[2]).getHex();
        const glass = a < 0.6;
        const m = mat(col, { transparent: glass, opacity: glass ? 0.28 : 1, noX: g.c === 'toit', rough: glass ? 0.1 : 0.85 });
        if (glass) m.color.setHex(0xa9cbe0);
        const mesh = new THREE.Mesh(geo, m); mesh.castShadow = !glass; mesh.receiveShadow = true;
        mesh.userData = { kind: 'ifc', c: g.c, n: g.n };
        grp.add(mesh); n++;
      }
      S.scene.add(grp); S.house = grp;
      buildCaps(); buildRooms();
      S.ready = true; return n;
    });
  }

  // ---------------------------------------------------------------
  // Sol, terre en coupe, neige
  // ---------------------------------------------------------------
  function buildGround() {
    const gmat = new THREE.MeshStandardMaterial({ color: 0x6fae4a, roughness: 1 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), gmat);
    ground.rotation.x = -Math.PI / 2; ground.position.set(3, 0.15, -4); ground.receiveShadow = true;
    ground.material.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, 0, -1), ZC)];
    S.scene.add(ground); S.ground = ground;
    // devant la coupe : terrain plus bas, la maison est posée comme une maquette sur son socle de terre
    const front = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x6fae4a, roughness: 1 }));
    front.rotation.x = -Math.PI / 2; front.position.set(3, -1.45, -4); front.receiveShadow = true;
    front.material.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, 0, 1), -ZC)];
    S.scene.add(front); S.groundFront = front;
    // sol en coupe (terre)
    const soil = new THREE.Mesh(new THREE.BoxGeometry(22, 1.6, 0.01), new THREE.MeshStandardMaterial({ color: 0x5b3b22, roughness: 1 }));
    soil.position.set(3.2, 0.15 - 0.8, ZC + 0.002); S.scene.add(soil);
    // bande d'herbe/neige sur la tranche
    const lip = new THREE.Mesh(new THREE.BoxGeometry(22, 0.06, 0.012), new THREE.MeshStandardMaterial({ color: 0x5f9c3c, roughness: 1 }));
    lip.position.set(3.2, 0.12, ZC + 0.003); S.scene.add(lip); S.lip = lip;
  }
  function buildSnow() {
    const N = 2500, p = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) { p[i * 3] = -10 + Math.random() * 26; p[i * 3 + 1] = Math.random() * 14; p[i * 3 + 2] = -16 + Math.random() * 30; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    S.snow = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 0.06, transparent: true, opacity: 0.9, depthWrite: false }));
    S.snow.visible = false; S.scene.add(S.snow);
  }

  // ---------------------------------------------------------------
  // Coupes (« caps ») : couches dessinées à l'épaisseur de la maquette
  // ---------------------------------------------------------------
  // Une coupe rectangulaire entre x0 et x1 (sens extérieur -> intérieur), y0..y1,
  // ou horizontale (axe 'y'). Les couches sont réparties selon leur épaisseur IFC.
  function capMesh(spec) {
    // spec: {id, axis:'x'|'y', from, to (coord. ext -> int), a0, a1 (autre axe), layers:[{key, e}], thermal}
    const tot = spec.layers.reduce((s, L) => s + L.e, 0);
    const cols = []; let acc = 0;
    spec.layers.forEach((L, li) => {
      const n = spec.thermal ? Math.max(3, Math.round(40 * L.e / tot)) : 1;
      for (let k = 0; k <= n; k++) { if (k === 0 && cols.length) continue; cols.push({ u: (acc + L.e * k / n) / tot, li, xi: k / n }); }
      acc += L.e;
    });
    // un quad par intervalle, couleurs par sommet
    const quads = cols.length - 1;
    const pos = new Float32Array(quads * 6 * 3), colA = new Float32Array(quads * 6 * 3);
    const P = u => spec.from + (spec.to - spec.from) * u;
    let q = 0;
    for (let i = 0; i < quads; i++) {
      const c0 = cols[i], c1 = cols[i + 1];
      // si on change de couche dans l'intervalle (bord de couche), pas de lissage : géré par la duplication des colonnes
      const u0 = P(c0.u), u1 = P(c1.u);
      const pts = spec.axis === 'x'
        ? [[u0, spec.a0], [u1, spec.a0], [u1, spec.a1], [u0, spec.a0], [u1, spec.a1], [u0, spec.a1]]
        : [[spec.a0, u0], [spec.a0, u1], [spec.a1, u1], [spec.a0, u0], [spec.a1, u1], [spec.a1, u0]];
      for (const [x, y] of pts) { pos[q * 3] = x; pos[q * 3 + 1] = y; pos[q * 3 + 2] = CAPZ; q++; }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colA, 3));
    geo.computeVertexNormals();
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false });
    const mesh = new THREE.Mesh(geo, m);
    mesh.userData = { kind: 'cap', id: spec.id, spec, cols, tot };
    // fines lignes de séparation entre couches
    const lines = [];
    let a = 0;
    spec.layers.forEach((L, i) => { if (i > 0) { const u = P(a / tot); if (spec.axis === 'x') lines.push(u, spec.a0, CAPZ + 0.001, u, spec.a1, CAPZ + 0.001); else lines.push(spec.a0, u, CAPZ + 0.001, spec.a1, u, CAPZ + 0.001); } a += L.e; });
    const out = [[spec.from, spec.a0], [spec.to, spec.a0], [spec.to, spec.a1], [spec.from, spec.a1]];
    for (let i = 0; i < 4; i++) { const p0 = out[i], p1 = out[(i + 1) % 4]; const f = v => spec.axis === 'x' ? [v[0], v[1]] : [v[1], v[0]]; const A = f(p0), B = f(p1); lines.push(A[0], A[1], CAPZ + 0.001, B[0], B[1], CAPZ + 0.001); }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    mesh.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x1b1f24, transparent: true, opacity: 0.75 })));
    S.scene.add(mesh); S.caps.push(mesh); S.pickables.push(mesh);
    if (spec.thermal) S.thermalCaps.push(mesh);
    return mesh;
  }
  // colorie une coupe : fn(li, xi) -> THREE.Color
  function paintCap(mesh, fn) {
    const { cols } = mesh.userData; const c = mesh.geometry.attributes.color; const arr = c.array;
    const tmp = new THREE.Color();
    let q = 0;
    for (let i = 0; i < cols.length - 1; i++) {
      const c0 = fn(cols[i].li, cols[i].xi, tmp).clone();
      // à la frontière de couche, la colonne suivante appartient à la couche suivante : on prend xi=0 de la couche i+1
      const nx = cols[i + 1]; const c1 = (nx.li !== cols[i].li) ? fn(cols[i].li, 1, tmp).clone() : fn(nx.li, nx.xi, tmp).clone();
      const seq = [c0, c1, c1, c0, c1, c0];
      for (const cc of seq) { arr[q * 3] = cc.r; arr[q * 3 + 1] = cc.g; arr[q * 3 + 2] = cc.b; q++; }
    }
    c.needsUpdate = true;
  }

  // Pentes de toiture (polygone en coupe)
  function roofCap(x0, x1, yEave, yRidge, thick, dir) {
    // dir = +1 : monte de x0 vers x1
    const L = [{ c: 0xb5452e, e: 0.05 }, { c: 0x9c7a4f, e: 0.04 }, { c: 0x8a6a42, e: 0.04 }, { c: 0xc89d62, e: 0.11 }];
    const run = Math.abs(x1 - x0); let tv = thick;
    for (let k = 0; k < 6; k++) { const ang = Math.atan((yRidge - yEave - tv) / run); tv = thick / Math.cos(ang); }
    const group = new THREE.Group();
    let off = 0;
    for (const l of L) {
      const t0 = off / thick * tv, t1 = (off + l.e) / thick * tv; off += l.e;
      // ligne haute : eave (x0, yEave+tv) -> ridge (x1, yRidge) ; on descend de t
      const shape = [[x0, yEave + tv - t0], [x1, yRidge - t0], [x1, yRidge - t1], [x0, yEave + tv - t1]];
      const g = new THREE.BufferGeometry();
      const v = [shape[0], shape[1], shape[2], shape[0], shape[2], shape[3]].flatMap(p => [p[0], p[1], CAPZ]);
      g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      group.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: l.c, side: THREE.DoubleSide, toneMapped: false })));
    }
    S.scene.add(group); return group;
  }

  const M = () => G.DATA.MAT;
  function buildCaps() {
    // ----- couches statiques (non étudiées) -----
    const st = (id, axis, from, to, a0, a1, layers) => { const m = capMesh({ id, axis, from, to, a0, a1, layers: layers.map(l => ({ e: l[1], key: l[0], col: l[2], nom: l[3] })) }); paintCap(m, (li, xi, o) => o.setHex(m.userData.spec.layers[li].col)); return m; };
    // dalle RDC (de bas en haut : hérisson, isolant, béton, carrelage)
    S.capDalle = st('dalle', 'y', 0.0, 0.530, 0.0, 6.401, [['herisson', 0.30, 0x8d8a83, 'Hérisson (cailloux)'], ['isoSol', 0.06, 0xf0d34a, 'Isolant sous dalle'], ['beton', 0.15, 0xb6b8b9, 'Dalle béton'], ['carrelage', 0.02, 0x6c7078, 'Carrelage']]);
    // plancher étage + plafond RDC
    S.capPlancher = st('plancher', 'y', 3.230, 3.410, 0.140, 6.261, [['beton', 0.16, 0xb6b8b9, 'Dalle béton'], ['parquet', 0.02, 0xc79a5b, 'Parquet']]);
    st('plafondRdc', 'y', 3.030, 3.050, 0.140, 6.261, [['platre', 0.02, 0xf3f1ea, 'Plafond plâtre']]);
    // cloison étage
    st('cloison', 'x', 3.481, 3.551, 3.410, 5.910, [['platre', 0.01, 0xf3f1ea, 'Plâtre'], ['isoCl', 0.05, 0xf3e6b0, 'Isolant de cloison'], ['platre', 0.01, 0xf3f1ea, 'Plâtre']]);
    // semelles (principe)
    st('semelleG', 'x', -0.280, 0.220, -0.50, 0.0, [['beton', 0.5, 0xa4a7a9, 'Semelle béton']]);
    st('semelleD', 'x', 6.681, 6.181, -0.50, 0.0, [['beton', 0.5, 0xa4a7a9, 'Semelle béton']]);
    // toiture (deux pans, ferme au faîtage x = 3,2 m)
    roofCap(-0.60, 3.20, 5.990, 7.769, 0.24, 1);
    roofCap(7.001, 3.20, 5.990, 7.769, 0.24, -1);

    // ----- couches étudiées (thermiques) -----
    const murLayers = id => [{ key: 'enduit', e: 0.005 }, { key: 'parpaing', e: 0.195 }, { key: 'iso', e: 0.130 }, { key: 'platre', e: 0.010 }];
    S.capMurG = capMesh({ id: 'murG', paroi: 'mur', axis: 'x', from: -0.200, to: 0.140, a0: 0.530, a1: 6.150, layers: murLayers(), thermal: true });
    S.capMurD = capMesh({ id: 'murD', paroi: 'mur', axis: 'x', from: 6.601, to: 6.261, a0: 0.530, a1: 6.150, layers: murLayers(), thermal: true });
    S.capMurGb = capMesh({ id: 'murGb', paroi: 'mur', axis: 'x', from: -0.200, to: 0.0, a0: 0.0, a1: 0.530, layers: [{ key: 'enduit', e: 0.005 }, { key: 'parpaing', e: 0.195 }], thermal: false });
    S.capMurDb = capMesh({ id: 'murDb', paroi: 'mur', axis: 'x', from: 6.601, to: 6.401, a0: 0.0, a1: 0.530, layers: [{ key: 'enduit', e: 0.005 }, { key: 'parpaing', e: 0.195 }], thermal: false });
    [S.capMurGb, S.capMurDb].forEach(m => paintCap(m, (li, xi, o) => o.setHex(li === 0 ? 0xd9d2c3 : 0x9aa0a6)));
    S.capCombles = capMesh({ id: 'combles', paroi: 'combles', axis: 'y', from: 6.220, to: 5.910, a0: 0.140, a1: 6.261, layers: [{ key: 'iso', e: 0.300 }, { key: 'platre', e: 0.010 }], thermal: true });
  }

  // Volumes d'air des pièces et des combles (teinte = indicateur)
  function buildRooms() {
    const box = (x0, x1, y0, y1, z0, z1) => {
      const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
      const m = new THREE.MeshBasicMaterial({ color: 0xffb060, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, clippingPlanes: [PZ] });
      const b = new THREE.Mesh(g, m); b.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); b.renderOrder = 5; S.scene.add(b); return b;
    };
    S.rooms.rdc = box(0.15, 6.25, 0.54, 3.02, -8.40, ZC);
    S.rooms.etage = box(0.15, 6.25, 3.42, 5.90, -8.40, ZC);
    // combles : prisme sous la toiture
    const shape = new THREE.Shape(); shape.moveTo(-0.15, 6.23); shape.lineTo(3.2, 7.50); shape.lineTo(6.55, 6.23); shape.lineTo(-0.15, 6.23);
    const g = new THREE.ExtrudeGeometry(shape, { depth: 3.6, bevelEnabled: false }); g.translate(0, 0, -8.0);
    const m = new THREE.MeshBasicMaterial({ color: 0xff7040, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide, clippingPlanes: [PZ] });
    S.rooms.combles = new THREE.Mesh(g, m); S.rooms.combles.renderOrder = 5; S.scene.add(S.rooms.combles);
  }

  // ---------------------------------------------------------------
  // Saisons, heure, ciel
  // ---------------------------------------------------------------
  function setSeason(s) {
    S.season = s;
    const winter = s === 'hiver';
    S.ground.material.color.setHex(winter ? 0xf4f6f8 : 0x6fae4a);
    S.groundFront.material.color.setHex(winter ? 0xf4f6f8 : 0x6fae4a);
    S.lip.material.color.setHex(winter ? 0xffffff : 0x5f9c3c);
    S.snow.visible = winter;
    if (winter) setSky(0x8fb2d6, 0xe8eef4, 0.9, 0.55, [-6, 9, 8]);
  }
  function setSky(top, bot, sunI, hemiI, sunPos) {
    S.skyMat.uniforms.top.value.setHex(top); S.skyMat.uniforms.bot.value.setHex(bot);
    S.sun.intensity = sunI; S.hemi.intensity = hemiI;
    if (sunPos) S.sun.position.set(sunPos[0] + 3.2, sunPos[1], sunPos[2] - 4.5);
  }
  // heure d'été 0..24 : soleil, ciel
  function setHour(h) {
    const day = Math.sin(Math.PI * (h - 6) / 15);           // lever 6 h, coucher 21 h
    const d = Math.max(0, day);
    const az = Math.PI * (h - 6) / 15;                       // est -> ouest
    S.sun.position.set(3.2 - 14 * Math.cos(az), 2 + 16 * d, -4.5 + 10);
    const c = new THREE.Color(), top = new THREE.Color(0x0d1630).lerp(new THREE.Color(0x4f95d8), Math.min(1, d * 1.6 + 0.05));
    const bot = new THREE.Color(0x26314f).lerp(new THREE.Color(0xe6eef5), Math.min(1, d * 1.8 + 0.05));
    if (day > -0.25 && day < 0.25) bot.lerp(new THREE.Color(0xf0a36a), 0.55 * (1 - Math.abs(day) / 0.25));
    S.skyMat.uniforms.top.value.copy(top); S.skyMat.uniforms.bot.value.copy(bot);
    S.sun.intensity = 0.15 + 1.35 * d; S.hemi.intensity = 0.25 + 0.35 * d;
    S.fill.intensity = 0.25 + 0.15 * d;
  }

  // ---------------------------------------------------------------
  // Caméra : vols doux
  // ---------------------------------------------------------------
  const VIEWS = {
    coupe:   { p: [3.2, 4.0, 13.8], t: [3.2, 3.1, -5.0] },
    mur:     { p: [2.3, 3.0, 0.2], t: [0.3, 2.4, -4.4] },
    combles: { p: [2.9, 6.6, -0.6], t: [2.3, 6.0, -4.4] },
    trois4:  { p: [12.5, 7.5, 9.5], t: [3.0, 2.8, -4.8] }
  };
  let fly = null;
  function flyTo(name, dur) {
    const v = VIEWS[name]; if (!v) return;
    fly = { p0: S.camera.position.clone(), t0: S.controls.target.clone(), p1: new THREE.Vector3(...v.p), t1: new THREE.Vector3(...v.t), t: 0, d: dur || 1.4 };
  }
  function update(dt) {
    if (fly) {
      fly.t += dt / fly.d; const k = Math.min(1, fly.t), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      S.camera.position.lerpVectors(fly.p0, fly.p1, e); S.controls.target.lerpVectors(fly.t0, fly.t1, e);
      if (k >= 1) fly = null;
    }
    if (S.snow.visible) {
      const p = S.snow.geometry.attributes.position; const a = p.array;
      for (let i = 1; i < a.length; i += 3) { a[i] -= dt * 0.9; if (a[i] < 0.15) a[i] = 14; a[i - 1] += Math.sin(a[i] * 1.3 + i) * dt * 0.05; }
      p.needsUpdate = true;
    }
    S.controls.update();
    S.renderer.render(S.scene, S.camera);
  }

  // ---------------------------------------------------------------
  // Sélection au clic
  // ---------------------------------------------------------------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pick(clientX, clientY) {
    const r = S.renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, S.camera);
    const hit = ray.intersectObjects(S.pickables, false)[0];
    if (!hit) return null;
    const m = hit.object, sp = m.userData.spec; const P = hit.point;
    const coord = sp.axis === 'x' ? P.x : P.y;
    const u = (coord - sp.from) / (sp.to - sp.from);
    let acc = 0, tot = m.userData.tot;
    for (let i = 0; i < sp.layers.length; i++) { acc += sp.layers[i].e; if (u * tot <= acc + 1e-6) return { cap: sp.id, paroi: sp.paroi, layer: sp.layers[i], li: i, point: P }; }
    return { cap: sp.id, paroi: sp.paroi, layer: sp.layers[sp.layers.length - 1], li: sp.layers.length - 1, point: P };
  }
  // position écran d'un point 3D
  const _v = new THREE.Vector3();
  function toScreen(x, y, z) {
    _v.set(x, y, z).project(S.camera);
    const r = S.renderer.domElement;
    return { x: (_v.x + 1) / 2 * r.clientWidth, y: (1 - _v.y) / 2 * r.clientHeight, vis: _v.z < 1 };
  }

  Object.assign(S, { init, loadIFC, paintCap, setSeason, setSky, setHour, flyTo, update, pick, toScreen, VIEWS, CAPZ });
  G.SCENE = S;
})(window);
