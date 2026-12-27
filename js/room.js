// Page « Ma chambre » : la pièce en 3D, où te mettre et où poser l'appareil.
// La pièce vient d'un fichier importé par l'utilisateur : elle reste avec ses données, sur l'appareil.
import { store, save } from './store.js';
import { icon } from './icons.js';
import { toast, ask } from './views.js';
import { POSES, APPAREILS, solids, joints, collision, analyse, meilleure, valide } from './room-math.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const m2 = (v) => v.toFixed(2).replace('.', ',') + ' m';
let stop = null;
export function leaveRoom() { stop?.(); stop = null; }

export function roomPage(root) {
  leaveRoom();
  if (!store.data.chambre) return importRoom(root);
  const room = store.data.chambre, k = room.echelle || 1;
  root.innerHTML = `<div class="page">
    <div class="eyebrow">${icon('home', 14)} En 3D</div><h1>${esc(room.nom || 'Ma chambre')}</h1>
    <div class="room3d card"><canvas></canvas><div class="r3-lab"></div><div class="r3-load">Chargement de la 3D…</div>
      <div class="r3-pip"><span>Ce que voit l’appareil</span></div>
      <div class="r3-views"><button class="btn sm" data-v="iso">3D</button><button class="btn sm" data-v="haut">Dessus</button><button class="btn sm" data-v="oeil">Mes yeux</button></div></div>
    <p class="hint">Tourne avec un doigt, zoome avec deux. Tu peux aussi faire glisser le bonhomme ou l’appareil.</p>
    <div class="grid two">
      <div class="card"><h3>Où me mettre ?</h3>
        <div class="field"><span>Position</span><div class="r3-chips" data-g="pose">${Object.entries(POSES).map(([id, p]) => `<button class="pill" data-id="${id}">${p.nom}</button>`).join('')}</div></div>
        <p class="hint" id="rex"></p>
        <div class="field"><span>Appareil</span><div class="r3-chips" data-g="dev">${Object.entries(APPAREILS).map(([id, p]) => `<button class="pill" data-id="${id}">${p.nom}</button>`).join('')}</div></div>
        <label class="check r3-rng"><input type="checkbox" id="rng"><span>Ranger ce qui se déplace (${esc(room.objets.filter((o) => o.mobile).map((o) => o.nom.toLowerCase()).join(', '))})</span></label>
        <div class="row"><button class="btn primary" data-a="best">${icon('sparkle', 16)} Trouver la meilleure place</button><button class="btn" data-a="turn">${icon('refresh', 16)} Tourner le bonhomme</button></div>
      </div>
      <div class="card"><h3>Résultat</h3><div id="rres"></div></div>
      <div class="card"><h3>Les mesures</h3><ul class="list">${(room.infos || []).map(([a, b]) => `<li>${esc(a)} : <b>${esc(b)}</b></li>`).join('')}</ul>
        <p class="hint">Mesures calculées d’après tes photos, à environ ${+room.precision || 5} % près.${k !== 1 ? ` Échelle corrigée avec ta mesure (× ${k.toFixed(2).replace('.', ',')}) : les chiffres ci-dessus datent d’avant.` : ''}</p>
        <label class="field"><span>${esc(room.mesure?.nom || 'Largeur de la pièce')}</span><div class="inunit"><input id="rmes" type="number" inputmode="numeric" min="50" max="1500" value="${Math.round((room.mesure?.m || 1) * k * 100)}"><em>cm</em></div></label>
        <div class="row"><button class="btn sm" data-a="scale">Corriger avec ma mesure</button></div></div>
      <div class="card"><h3>Vie privée</h3><p class="muted">Ta chambre est enregistrée avec tes données, sur cet appareil uniquement. Elle fait partie de ton Export.</p>
        <div class="row"><button class="btn sm" data-a="imp">Remplacer</button><button class="btn sm danger" data-a="del">Supprimer</button></div></div>
    </div></div>`;
  const $ = (s) => root.querySelector(s);
  $('[data-a="imp"]').onclick = () => { leaveRoom(); importRoom(root, true); };
  $('[data-a="del"]').onclick = async () => { if (await ask('Supprimer la chambre de cet appareil ?', { ok: 'Supprimer', danger: true })) { delete store.data.chambre; save(true); roomPage(root); } };
  $('[data-a="scale"]').onclick = () => {
    const v = +$('#rmes').value / 100, e = v / (room.mesure?.m || 1);
    if (!(e > .6 && e < 1.6)) return toast('Cette mesure est trop loin de l’estimation. Vérifie-la.');
    room.echelle = e; save(true); toast('Échelle corrigée ✓'); roomPage(root);
  };
  let dead = false; stop = () => { dead = true; };
  import('./three.min.js').then((T) => { if (!dead) stop = scene(T, root, room, k); })
    .catch((e) => { console.error(e); const l = $('.r3-load'); if (l) l.textContent = 'La 3D ne peut pas s’afficher sur cet appareil.'; });
}

function importRoom(root, back) {
  root.innerHTML = `<div class="page narrow"><h1>Ma chambre en 3D</h1><div class="card">
    <p>Importe le fichier de ta chambre pour voir où te mettre et où poser ton téléphone.</p>
    <p class="muted">Le fichier reste sur cet appareil, avec tes données. Rien n’est envoyé.</p>
    <div class="row"><label class="btn primary">${icon('upload', 16)} Choisir le fichier<input type="file" accept="application/json,.json" hidden></label>${back ? '<button class="btn ghost" data-a="no">Annuler</button>' : ''}</div>
    <div class="err"></div></div></div>`;
  root.querySelector('[data-a="no"]')?.addEventListener('click', () => roomPage(root));
  root.querySelector('input').onchange = async (e) => {
    try {
      const j = JSON.parse(await e.target.files[0].text());
      if (!valide(j)) throw 0;
      store.data.chambre = j; save(true); toast('Chambre importée ✓'); roomPage(root);
    } catch (x) { root.querySelector('.err').textContent = 'Ce n’est pas un fichier de chambre valide.'; }
  };
}

function scene(T, root, room, k) {
  const $ = (s) => root.querySelector(s), box = $('.room3d'), cv = box.querySelector('canvas'), pip = $('.r3-pip');
  const V = (x, y, z) => new T.Vector3(x, z, y); // pièce (x, y, z haut) → 3D
  const gl = new T.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
  gl.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFSoftShadowMap;
  gl.toneMapping = T.ACESFilmicToneMapping; gl.toneMappingExposure = 1.05; gl.autoClear = false;
  const sc = new T.Scene();
  const [x0, y0, x1, y1] = room.sol.r, H = (store.data.profile?.taille || 175) / 100 / k; // la pièce reste en unités du fichier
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
    w.receiveShadow = true; sc.add(w); if (m.dessous) caches.push([w, () => cam.position.y < room.pente.z + (room.pente.y - cam.position.z) * Math.tan(room.pente.a)]);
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
    if (o.etiq) { const e = document.createElement('span'); e.textContent = o.nom; $('.r3-lab').append(e); labs.push({ e, G, o, p: V((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, hi[2] + .06) }); }
    if (o.mur) caches.push([G, () => cam.position.x * o.mur[0] + cam.position.z * o.mur[1] > o.mur[2]]);
    sc.add(G);
  }

  // bonhomme et appareil
  const st = { pose: 'squat', dev: 'tel', ranger: true, b: { x: (room.zone[0] + room.zone[2]) / 2, y: (room.zone[1] + room.zone[3]) / 2, a: 0 }, cam: null, ...(room.choix || {}) };
  if (!POSES[st.pose]) st.pose = 'squat'; if (!APPAREILS[st.dev]) st.dev = 'tel';
  const corps = new T.Group(), app = new T.Group(); sc.add(corps, app);
  const peau = new T.MeshStandardMaterial({ color: '#5b7cff', roughness: .45 }), rate = new T.MeshStandardMaterial({ color: '#f59e0b', roughness: .45 });
  const cone = new T.LineSegments(new T.BufferGeometry(), new T.LineBasicMaterial({ color: '#4f6bff', transparent: true, opacity: .55 })); sc.add(cone);
  let R = null, Bx = null, choc = null;
  const boite = () => { Bx = solids(room, st.ranger); mobiles.forEach((g2) => { g2.visible = !st.ranger; }); };
  const videG = (G) => { G.traverse((o) => o.geometry?.dispose()); G.clear(); };
  function poser() {
    if (!st.cam) { const s = room.supports[0]; st.cam = { x: (s.r[0] + s.r[2]) / 2, y: s.r[1], z0: s.z, sur: s.nom }; }
    st.cam.z = st.cam.z0 + APPAREILS[st.dev].h;
    R = analyse(room, Bx, st.pose, H, st.b, st.cam, st.dev); choc = collision(room, Bx, R.js);
    videG(corps); videG(app);
    const at = (n, s) => R.js.find((j) => j.n === n && (j.side === s || j.side === 0));
    const os = (A, B, r) => { if (!A || !B) return; const a = V(...A.p), b = V(...B.p), l = a.distanceTo(b), m = new T.Mesh(new T.CapsuleGeometry(r * H, l, 5, 14), peau); m.position.copy(a).lerp(b, .5); m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), b.clone().sub(a).normalize()); m.castShadow = true; corps.add(m); };
    for (const s of [1, -1]) {
      const deux = s < 0 && at('genou2', -1) ? '2' : '';
      os(at('epaule', s), at('coude', s), .023); os(at('coude', s), at('main', s), .02); os(at('hanche', s), at('genou' + deux, s), .036); os(at('genou' + deux, s), at('cheville' + deux, s), .027);
    }
    const mil = (n) => ({ p: at(n, 1).p.map((v, i) => (v + at(n, -1).p[i]) / 2) });
    os(mil('epaule'), mil('hanche'), .068); os(at('epaule', 1), at('epaule', -1), .038); os(at('hanche', 1), at('hanche', -1), .05); os(mil('epaule'), at('tete', 0), .028);
    for (const j of R.js) { const tete = j.n === 'tete', m = new T.Mesh(new T.SphereGeometry((tete ? .062 : .03) * H, 20, 16), j.ok ? peau : rate); m.position.copy(V(...j.p)); m.castShadow = true; corps.add(m); }
    // nez : montre où tu regardes
    const t = at('tete', 0).p, nz = new T.Mesh(new T.SphereGeometry(.018 * H, 10, 8), rate), d0 = st.pose === 'sol' ? [0, 0, .062] : [Math.cos(st.b.a) * .062, Math.sin(st.b.a) * .062, 0];
    nz.position.copy(V(t[0] + d0[0] * H, t[1] + d0[1] * H, t[2] + d0[2] * H)); corps.add(nz);
    const D = APPAREILS[st.dev], cp = V(st.cam.x, st.cam.y, st.cam.z), dir = V(Math.cos(R.yaw) * Math.cos(R.pitch), Math.sin(R.yaw) * Math.cos(R.pitch), Math.sin(R.pitch));
    const p = new T.Mesh(arrondi(D.t[0], D.t[1], .009, .004), mat('#23252b')), e = new T.Mesh(new T.PlaneGeometry(D.t[0] * .92, D.t[1] * .92), new T.MeshBasicMaterial({ color: '#7f9bff' }));
    e.position.z = .0056; p.add(e); p.position.copy(cp).addScaledVector(dir, -.012); p.lookAt(cp.clone().add(dir)); app.add(p);
    const halo = new T.Mesh(new T.RingGeometry(.09, .115, 32), new T.MeshBasicMaterial({ color: '#4f6bff', side: T.DoubleSide, transparent: true, opacity: .8 })); halo.rotation.x = -Math.PI / 2; halo.position.copy(V(st.cam.x, st.cam.y, st.cam.z0 + .006)); app.add(halo);
    oc.fov = D.v; oc.aspect = D.a; oc.updateProjectionMatrix(); oc.position.copy(cp); oc.lookAt(cp.clone().add(dir));
    const L = Math.min(1.1, R.dist * .55), hv = Math.tan(D.v * Math.PI / 360) * L, hh = hv * D.a, co = [[-hh, -hv], [hh, -hv], [hh, hv], [-hh, hv]].map(([x, y]) => new T.Vector3(x, y, -L).applyQuaternion(oc.quaternion).add(cp)), pt = [];
    co.forEach((c, i) => pt.push(cp, c, c, co[(i + 1) % 4])); cone.geometry.dispose(); cone.geometry = new T.BufferGeometry().setFromPoints(pt);
    texte(); dirty = true;
  }
  const NOMS = { tete: 'la tête', epaule: 'les épaules', coude: 'les coudes', main: 'les mains', hanche: 'les hanches', genou: 'les genoux', cheville: 'les chevilles', genou2: 'le genou arrière', cheville2: 'le pied arrière' };
  function texte() {
    const li = [], o = (ok, t) => li.push(`<li class="${ok ? 'ok' : 'ko'}">${icon(ok ? 'check' : 'x', 16)}<span>${t}</span></li>`);
    o(!choc, choc ? `Tu touches : <b>${esc(choc)}</b>. Déplace le bonhomme.` : 'Tu as la place de bouger.');
    o(R.pct === 1, R.pct === 1 ? 'Tout ton corps est visible.' : `L’appareil ne voit pas ${R.manque.map((n) => NOMS[n]).join(', ')}${R.cache ? ` (caché par : ${esc(R.cache.toLowerCase())})` : ''}.`);
    if (POSES[st.pose].vue === 'profil') o(R.profil, R.profil ? 'Tu es bien de profil.' : 'L’appareil te voit trop de face : le coach peut mal compter. Tourne le bonhomme, ou compte tes répétitions toi-même.');
    li.push(`<li>${icon('phone', 16)}<span>${st.cam.sur ? `Appareil posé sur <b>${esc(st.cam.sur)}</b>, à` : 'Appareil à'} <b>${m2(R.dist * k)}</b> de toi, objectif à <b>${m2(st.cam.z * k)}</b> du sol.</span></li>`);
    $('#rres').innerHTML = `<ul class="r3-res">${li.join('')}</ul>`;
    $('#rex').textContent = POSES[st.pose].ex;
    root.querySelectorAll('.r3-chips').forEach((c) => c.querySelectorAll('.pill').forEach((b) => b.classList.toggle('on', b.dataset.id === st[c.dataset.g])));
    $('#rng').checked = st.ranger;
  }
  const garder = () => { room.choix = { pose: st.pose, dev: st.dev, ranger: st.ranger, b: st.b, cam: st.cam }; save(); };

  // caméra d'observation
  const cam = new T.PerspectiveCamera(42, 1, .05, 40), oc = new T.PerspectiveCamera(60, 1, .03, 20);
  const c0 = V(...room.vue.c), v0 = V(...room.vue.p).sub(c0), s0 = new T.Spherical().setFromVector3(v0);
  const orb = { t: c0.clone(), r: s0.radius, th: s0.theta, ph: s0.phi, oeil: false }; let but = null, dirty = true;
  const loin = () => Math.max(1, 1.05 / cam.aspect);
  function vue(v) {
    if (v === 'oeil') { orb.oeil = true; orb.fov = 70; const a = st.b.a; orb.t = V(st.b.x, st.b.y, H * .93); orb.th = Math.atan2(-Math.cos(a), -Math.sin(a)); orb.ph = Math.PI / 2 - .12; but = null; }
    else { orb.oeil = false; orb.t = c0.clone(); but = v === 'haut' ? { r: s0.radius * .95, th: 0, ph: .02 } : { r: s0.radius, th: s0.theta, ph: s0.phi }; }
    dirty = true;
  }
  function placer() {
    const d = new T.Vector3().setFromSpherical(new T.Spherical(1, orb.ph, orb.th));
    cam.fov = orb.oeil ? 70 : 42;
    if (orb.oeil) { cam.position.copy(orb.t); cam.lookAt(orb.t.clone().sub(d)); } else { cam.position.copy(orb.t).addScaledVector(d, orb.r * loin()); cam.lookAt(orb.t); }
    cam.updateProjectionMatrix();
  }
  let W = 0, HH = 0;
  const taille = () => { W = box.clientWidth; HH = box.clientHeight; if (!W || !HH) return; gl.setSize(W, HH, false); cam.aspect = W / HH; dirty = true; };
  const ro = new ResizeObserver(taille); ro.observe(box);
  function dessiner() {
    placer(); for (const [q, f] of caches) q.visible = f(); gl.setScissorTest(false); gl.setViewport(0, 0, W, HH); gl.clear();
    corps.visible = !orb.oeil; app.visible = cone.visible = !orb.oeil; gl.render(sc, cam);
    // petite image : ce que voit l'appareil
    const a = APPAREILS[st.dev].a, h = a < 1 ? Math.min(170, HH * .36) : Math.min(100, HH * .24), w = h * a, x = W - w - 12, y = 12;
    pip.style.cssText = `width:${w}px;height:${h}px;top:${y}px`;
    for (const [q] of caches) q.visible = true; corps.visible = true; app.visible = cone.visible = false; gl.setScissorTest(true); gl.setScissor(x, HH - y - h, w, h); gl.setViewport(x, HH - y - h, w, h);
    gl.setClearColor('#dfe6f5', 1); gl.clear(); gl.render(sc, oc); gl.setClearColor('#000', 0); gl.setScissorTest(false);
    app.visible = cone.visible = true;
    for (const l of labs) {
      const q = l.p.clone().project(cam), X = (q.x + 1) / 2 * W, Y = (1 - q.y) / 2 * HH;
      const vis = l.G.visible && (!l.o.mur || caches.find((c) => c[0] === l.G)[1]()) && !orb.oeil && q.z < 1 && X > 30 && X < W - 30 && Y > 14 && Y < HH - 60 && !(X > x - 40 && Y < y + h + 12);
      l.e.style.cssText = vis ? `transform:translate(-50%,-50%) translate(${X}px,${Y}px)` : 'display:none';
    }
  }
  let raf = 0;
  const boucle = () => {
    raf = requestAnimationFrame(boucle);
    if (!cv.isConnected) return fin();
    if (but) { for (const q of ['r', 'th', 'ph']) orb[q] += (but[q] - orb[q]) * .16; if (Math.abs(but.ph - orb.ph) + Math.abs(but.th - orb.th) + Math.abs(but.r - orb.r) < .004) but = null; dirty = true; }
    if (dirty && W && !document.hidden) { dirty = false; dessiner(); }
  };

  // gestes
  const ray = new T.Raycaster(), P = new Map(); let prise = null, ecart = 0;
  const viseur = (e) => { const r = cv.getBoundingClientRect(); ray.setFromCamera(new T.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), cam); return r; };
  const plan = (z) => { const o = ray.ray.origin, d = ray.ray.direction, t = (z - o.y) / d.y; return t > 0 ? [o.x + d.x * t, o.z + d.z * t] : null; };
  const pres = (p, e, r, d) => { const q = p.clone().project(cam); return Math.hypot((q.x + 1) / 2 * r.width - (e.clientX - r.left), (1 - q.y) / 2 * r.height - (e.clientY - r.top)) < d; };
  cv.onpointerdown = (e) => {
    cv.setPointerCapture(e.pointerId); P.set(e.pointerId, [e.clientX, e.clientY]); but = null; ecart = 0; prise = null;
    if (P.size === 1 && !orb.oeil) {
      const r = viseur(e);
      if (pres(V(st.cam.x, st.cam.y, st.cam.z), e, r, 26)) prise = { k: 'cam' };
      else { const h = ray.intersectObject(corps, true)[0]; if (h) { const q = plan(h.point.y); prise = { k: 'b', z: h.point.y, dx: st.b.x - q[0], dy: st.b.y - q[1] }; } }
    }
  };
  cv.onpointermove = (e) => {
    const a = P.get(e.pointerId); if (!a) return;
    const dx = e.clientX - a[0], dy = e.clientY - a[1]; P.set(e.pointerId, [e.clientX, e.clientY]);
    if (P.size === 2) { const [p, q] = [...P.values()], d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (ecart && !orb.oeil) orb.r = Math.max(1.2, Math.min(9, orb.r * ecart / d)); ecart = d; dirty = true; return; }
    if (prise?.k === 'b') { viseur(e); const q = plan(prise.z); if (q) { st.b.x = Math.max(room.zone[0] + .1, Math.min(room.zone[2] - .1, q[0] + prise.dx)); st.b.y = Math.max(.1, Math.min(y1 - .4, q[1] + prise.dy)); poser(); } return; }
    if (prise?.k === 'cam') {
      viseur(e); let best = null; // le support le plus haut sous le doigt
      for (const s of room.supports) { if (s.mobile && st.ranger) continue; const q = plan(s.z); if (q && q[0] >= s.r[0] - .06 && q[0] <= s.r[2] + .06 && q[1] >= s.r[1] - .06 && q[1] <= s.r[3] + .06 && (!best || s.z > best.s.z)) best = { s, q }; }
      if (best) { const { s, q } = best; st.cam = { x: Math.max(s.r[0], Math.min(s.r[2], q[0])), y: Math.max(s.r[1], Math.min(s.r[3], q[1])), z0: s.z, sur: s.nom }; poser(); }
      return;
    }
    const s = orb.oeil ? -.004 : .007; orb.th -= dx * s; orb.ph = Math.max(.02, Math.min(orb.oeil ? 2.6 : 1.52, orb.ph - dy * s)); dirty = true;
  };
  cv.onpointerup = cv.onpointercancel = (e) => { P.delete(e.pointerId); ecart = 0; if (prise) garder(); prise = null; };
  cv.onwheel = (e) => { if (orb.oeil) return; e.preventDefault(); but = null; orb.r = Math.max(1.2, Math.min(9, orb.r * Math.exp(e.deltaY * .001))); dirty = true; };

  root.querySelectorAll('[data-v]').forEach((b) => { b.onclick = () => vue(b.dataset.v); });
  const chercher = (devs = /^tel/.test(st.dev) ? ['tel', 'telc'] : [st.dev]) => {
    const m = meilleure(room, st.ranger, st.pose, H, devs);
    if (!m) { poser(); return toast('Pas assez de place pour cette position.'); }
    st.b = m.b; st.cam = m.cam; st.dev = m.dev; poser(); garder();
  };
  root.querySelectorAll('.r3-chips .pill').forEach((b) => { b.onclick = () => { st[b.parentNode.dataset.g] = b.dataset.id; chercher(b.parentNode.dataset.g === 'dev' ? [st.dev] : undefined); }; });
  $('#rng').onchange = (e) => { st.ranger = e.target.checked; boite(); poser(); garder(); };
  $('[data-a="best"]').onclick = () => { chercher(); toast('Meilleure place trouvée ✓'); };
  $('[data-a="turn"]').onclick = () => { st.b.a = (st.b.a + Math.PI / 8) % (Math.PI * 2); poser(); garder(); };
  boite(); taille(); if (room.choix) poser(); else chercher();
  $('.r3-load').remove(); boucle();
  function fin() { cancelAnimationFrame(raf); ro.disconnect(); sc.traverse((o) => { o.geometry?.dispose(); }); tex.dispose(); gl.dispose(); }
  return fin;
}
