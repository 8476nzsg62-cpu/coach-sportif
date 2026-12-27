// Construit la chambre en 3D (sol, murs, meubles). Partagé par la page « Ma chambre » et l'animation de placement.
export function batir(T, sc, room, lab) {
  const V = (x, y, z) => new T.Vector3(x, z, y); // pièce (x, y, z haut) → 3D
  const [x0, y0, x1, y1] = room.sol.r;
  sc.add(new T.HemisphereLight('#ffffff', '#ece4da', 2.9));
  const sun = new T.DirectionalLight('#fff3dd', 2.4); sun.position.copy(V(room.vue.c[0] + .6, y1 + 1.2, 4.6)); sun.target.position.copy(V(...room.vue.c));
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: .5, far: 9 }); sun.shadow.bias = -.0006; sun.shadow.normalBias = .02;
  sc.add(sun, sun.target);

  // sol : lames de parquet dessinées
  const px = 200, c2 = document.createElement('canvas'); c2.width = (x1 - x0) * px; c2.height = (y1 - y0) * px;
  const g = c2.getContext('2d'); let sd = 7; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const lw = (room.sol.lame || .19) * px;
  for (let i = 0; i * lw < c2.width; i++) for (let y = -rnd() * 200; y < c2.height;) {
    const h = 200 + rnd() * 60, t = rnd();
    g.fillStyle = `hsl(${30 + t * 4} ${34 + t * 8}% ${63 + t * 9}%)`; g.fillRect(i * lw, y, lw, h);
    g.strokeStyle = 'rgba(110,75,40,.13)'; for (let n = 0; n < 9; n++) { const u = i * lw + rnd() * lw; g.beginPath(); g.moveTo(u, y); g.bezierCurveTo(u + 5 * rnd(), y + h * .3, u - 5 * rnd(), y + h * .6, u, y + h); g.stroke(); }
    g.strokeStyle = 'rgba(80,50,25,.4)'; g.strokeRect(i * lw, y, lw, h); y += h;
  }
  const tex = new T.CanvasTexture(c2); tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 4;
  const sol = new T.Mesh(new T.PlaneGeometry(x1 - x0, y1 - y0), new T.MeshStandardMaterial({ map: tex, roughness: .62 }));
  sol.rotation.x = -Math.PI / 2; sol.position.copy(V((x0 + x1) / 2, (y0 + y1) / 2, 0)); sol.receiveShadow = true; sc.add(sol);

  const caches = []; // ce qui est accroché à un mur disparaît quand on regarde de derrière ce mur
  // murs : visibles seulement de l'intérieur, pour voir la pièce comme une maquette
  for (const m of room.murs) {
    const n = V(...m.n), P = m.p.map((p) => V(...p)), v = [];
    const ok = P[1].clone().sub(P[0]).cross(P[2].clone().sub(P[0])).dot(n) > 0;
    for (let i = 1; i < P.length - 1; i++) for (const q of ok ? [P[0], P[i], P[i + 1]] : [P[0], P[i + 1], P[i]]) v.push(q.x, q.y, q.z);
    const geo = new T.BufferGeometry(); geo.setAttribute('position', new T.Float32BufferAttribute(v, 3)); geo.computeVertexNormals();
    const w = new T.Mesh(geo, m.ciel ? new T.MeshBasicMaterial({ color: m.c }) : new T.MeshStandardMaterial({ color: m.c, roughness: .95 }));
    w.receiveShadow = true; sc.add(w); if (m.dessous) caches.push([w, (cam) => cam.position.y < room.pente.z + (room.pente.y - cam.position.z) * Math.tan(room.pente.a)]);
  }
  // objets
  const mats = {}, mat = (c, f = '') => mats[c + f] ||= new T.MeshStandardMaterial({ color: c, roughness: f === 'ecran' || f === 'verre' ? .18 : f === 'tissu' ? 1 : .7, metalness: f === 'verre' ? .1 : 0 });
  const arrondi = (w, h, d, r) => {
    r = Math.min(r || 0, w / 2.01, h / 2.01, d / 2.01);
    if (r < .004) return new T.BoxGeometry(w, h, d);
    const n = 4, G = new T.BoxGeometry(w, h, d, n * 2, n * 2, n * 2), p = G.attributes.position, N = G.attributes.normal, a = new T.Vector3(), b = new T.Vector3(), half = [w / 2, h / 2, d / 2];
    // resserre les mailles dans les arrondis, puis projette sur la forme arrondie
    for (let i = 0; i < p.count; i++) {
      const q = [p.getX(i), p.getY(i), p.getZ(i)].map((v, j) => { const t = Math.round((v / half[j]) * n), s = Math.sign(t), e = Math.abs(t); return e === 0 ? 0 : s * (half[j] - r + r * (e - 1) / (n - 1)); });
      a.set(...q); b.set(...q.map((v, j) => Math.max(-half[j] + r, Math.min(half[j] - r, v)))); a.sub(b);
      if (a.lengthSq() > 1e-10) { a.normalize(); N.setXYZ(i, a.x, a.y, a.z); b.addScaledVector(a, r); }
      p.setXYZ(i, b.x, b.y, b.z);
    }
    return G;
  };
  const mobiles = [], labs = [];
  for (const o of room.objets) {
    if (o.inv) continue;
    const G = new T.Group(); let lo = [9, 9, 9], hi = [-9, -9, -9];
    for (const p of o.s) {
      let ms;
      if (p[0] === 'b') {
        ms = new T.Mesh(arrondi(p[4] - p[1], p[6] - p[3], p[5] - p[2], p[8]), mat(p[7], p[9])); ms.position.copy(V((p[1] + p[4]) / 2, (p[2] + p[5]) / 2, (p[3] + p[6]) / 2));
        lo = lo.map((v, i) => Math.min(v, p[1 + i])); hi = hi.map((v, i) => Math.max(v, p[4 + i]));
      } else if (p[0] === 'c') {
        ms = new T.Mesh(new T.CylinderGeometry(p[6], p[5], p[4] - p[3], 28), mat(p[7])); ms.position.copy(V(p[1], p[2], (p[3] + p[4]) / 2));
        lo = lo.map((v, i) => Math.min(v, p[1 + i])); hi = hi.map((v, i) => Math.max(v, [p[1], p[2], p[4]][i]));
      } else { ms = new T.Mesh(new T.SphereGeometry(1, 28, 20), mat(p[7])); ms.scale.set(p[4], p[6], p[5]); ms.position.copy(V(p[1], p[2], p[3])); }
      ms.castShadow = ms.receiveShadow = true; G.add(ms);
    }
    if (o.mobile) mobiles.push(G);
    if (o.etiq && lab) { const e = document.createElement('span'); e.textContent = o.nom; lab.append(e); labs.push({ e, G, o, p: V((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, hi[2] + .06) }); }
    if (o.mur) caches.push([G, (cam) => cam.position.x * o.mur[0] + cam.position.z * o.mur[1] > o.mur[2]]);
    sc.add(G);
  }

  return { V, caches, mats, mat, arrondi, mobiles, labs, tex };
}
