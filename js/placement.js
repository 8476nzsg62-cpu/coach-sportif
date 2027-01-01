// Animation de placement : montre en 3D où poser l'appareil, où te mettre et le mouvement à faire.
// Silencieuse : rien ne coupe ta musique.
import { store } from './store.js';
import { byId } from './exercises.js';
import { ANALYZERS, SUR_MAC } from './pose.js';
import { corps, corpsDebout, dansChambre, pieceType } from './placement-math.js';
import { APPAREILS, valide } from './room-math.js';
import { batir } from './room-scene.js';
import { icon } from './icons.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const metres = (v) => `${(Math.round(v * 10) / 10).toFixed(1).replace('.', ',')} m`;
const memo = new Map(); let avant = null, chambreVue = null;

/** Calcule (et retient) la place pour un exercice. */
export function trouver(exId) {
  const ex = byId[exId], room = valide(store.data.chambre) ? store.data.chambre : null, k = room?.echelle || 1;
  if (room !== chambreVue) { memo.clear(); avant = null; chambreVue = room; }
  const T = (store.data.profile?.taille || 175) / 100, cle = `${exId}|${T}|${k}`;
  if (memo.has(cle)) return memo.get(cle);
  let needs = ANALYZERS[ex.cam.a].needs; if (ex.cam.p?.knees) needs = needs.map((n) => (n === 'ankle' ? 'knee' : n));
  const devs = SUR_MAC ? ['mac'] : ['tel', 'telc'];
  const ici = room && dansChambre(room, ex, needs, T / k, devs, avant), p = ici || pieceType(ex, needs, T, devs);
  if (p) {
    p.H = ici ? T / k : T; p.k = ici ? k : 1; p.sansPlace = !!room && !ici; if (ici) avant = p.cam;
    const l = p.phases.flat(), c = [0, 1].map((i) => l.reduce((s, j) => s + j.p[i], 0) / l.length);
    p.loin = Math.hypot(c[0] - p.cam.x, c[1] - p.cam.y) * p.k; p.c = c;
  }
  memo.set(cle, p); return p;
}

/** Consignes écrites, dans l'ordre. */
export function consignes(ex, p) {
  const nom = SUR_MAC ? 'ton Mac' : 'ton téléphone', face = ex.cam.view === 'face', pl = p.r.pitch * 180 / Math.PI;
  const sens = p.dev === 'mac' ? '' : p.dev === 'telc' ? ' <b>couché</b> (à l’horizontale)' : ' <b>debout</b>';
  const inc = pl > 7 ? ', un peu incliné vers le haut' : pl < -7 ? ', un peu incliné vers le bas' : ', bien droit';
  let regard = '';
  if (p.perso) { // meuble que tu as en face de toi
    let b = .75; for (const o of p.room.objets) { if (!o.etiq || o.mobile) continue; const q = o.s[0], x = (q[1] + q[4]) / 2 - p.c[0], y = (q[2] + q[5]) / 2 - p.c[1], d = Math.hypot(x, y) || 1, v = (x * Math.cos(p.b.a) + y * Math.sin(p.b.a)) / d; if (v > b) { b = v; regard = o.nom.toLowerCase(); } }
  }
  const range = p.perso ? p.room.objets.filter((o) => o.mobile).map((o) => o.nom.toLowerCase()) : [];
  return [
    `Pose ${nom}${sens} sur <b>${esc(p.cam.sur || 'le sol')}</b>, écran vers toi${inc}.`,
    `Mets-toi à <b>${metres(p.loin)}</b>, ${face ? '<b>face à l’écran</b>' : `<b>de côté</b>${p.r.ecart > 25 ? ', un peu en biais,' : ''} par rapport à l’écran`}${regard && !face ? ` (devant toi : ${esc(regard)})` : ''}.`,
    `Fais le mouvement comme le bonhomme${range.length ? `. À ranger avant : ${esc(range.join(', '))}` : ''}.`,
  ];
}

/** Affiche l'animation. Résout 'ok' (en place), 'sans' (sans caméra) ou null (fermée). */
export function placement(exId, { sans = true, bouton = 'C’est en place' } = {}) {
  const ex = byId[exId]; if (!ex?.cam) return Promise.resolve('ok');
  document.querySelector('.plc')?.fermer?.(null);
  return new Promise((res) => {
    const el = document.createElement('div'); el.className = 'plc'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Où te placer');
    el.innerHTML = `<div class="plc-box">
      <div class="plc-top"><div><small>Où te placer</small><h2>${esc(ex.nom)}</h2></div><button class="btn ghost sm" data-r="" aria-label="Fermer">${icon('x', 18)}</button></div>
      <div class="plc-3d"><canvas></canvas><div class="r3-load">Je cherche la meilleure place…</div><div class="r3-pip" hidden><span>Ce que voit ${SUR_MAC ? 'le Mac' : 'le téléphone'}</span></div></div>
      <div class="plc-bas"><p class="plc-note" hidden></p><ol class="plc-et"></ol>
      <div class="row"><button class="btn primary big" data-r="ok">${esc(bouton)}</button><button class="btn" data-a="re">${icon('refresh', 16)} Revoir</button>${sans ? '<button class="btn ghost" data-r="sans">Sans caméra pour celui-ci</button>' : ''}</div></div></div>`;
    const $ = (s) => el.querySelector(s); let stop = null, fini = false; const focus = document.activeElement;
    el.fermer = (r) => { if (fini) return; fini = true; stop?.(); removeEventListener('hashchange', quitter); document.removeEventListener('keydown', touche, true); el.remove(); focus?.focus?.({ preventScroll: true }); res(r || null); };
    const quitter = () => el.fermer(null);
    const touche = (e) => { if (e.key === 'Escape') { e.preventDefault(); quitter(); } else if (e.key === ' ' || e.key === 'Enter') { e.stopPropagation(); if (!e.target.closest?.('.plc button')) { e.preventDefault(); el.fermer('ok'); } } };
    el.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => el.fermer(b.dataset.r); });
    addEventListener('hashchange', quitter); document.addEventListener('keydown', touche, true);
    document.body.append(el); $('[data-r="ok"]').focus({ preventScroll: true });
    // laisse la fenêtre s'afficher avant le calcul
    setTimeout(() => {
      if (fini) return;
      let p = null; try { p = trouver(exId); } catch (e) { console.error(e); }
      const li = p ? consignes(ex, p) : [esc(ex.cam.tip)], et = $('.plc-et');
      et.innerHTML = li.map((t) => `<li><span>${t}</span></li>`).join('');
      if (p?.sansPlace) { $('.plc-note').hidden = false; $('.plc-note').textContent = 'Dans ta chambre, je n’ai pas trouvé de place où la caméra te voit bien pour cet exercice. Voici la disposition à reproduire ailleurs, ou fais-le sans caméra.'; }
      const etape = (n) => [...et.children].forEach((x, i) => { x.classList.toggle('on', i === n); x.classList.toggle('fait', i < n); });
      etape(0);
      const rate = (e) => { console.error(e); const l = $('.r3-load'); if (l) l.textContent = 'Suis les étapes écrites ci-dessous.'; etape(-1); };
      if (!p) return rate('aucune place');
      import('./three.min.js').then((T) => { if (!fini) stop = jouer(T, el, ex, p, etape); }).catch(rate);
    }, 60);
  });
}

const doux = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
const OS = [['epaule', 'coude', .023], ['coude', 'main', .02], ['hanche', 'genou', .036], ['genou', 'cheville', .027]];

function jouer(T, el, ex, p, etape) {
  const box = el.querySelector('.plc-3d'), cv = box.querySelector('canvas'), pip = box.querySelector('.r3-pip'), { H, room, b, zs, dev } = p, D = APPAREILS[dev];
  const gl = new T.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
  gl.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75)); gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFSoftShadowMap; gl.toneMapping = T.ACESFilmicToneMapping; gl.toneMappingExposure = 1.05; gl.autoClear = false;
  const sc = new T.Scene(), { V, caches, mobiles, arrondi, mat, tex } = batir(T, sc, room, null); mobiles.forEach((g) => { g.visible = false; });

  // bonhomme : les mêmes pièces sont déplacées à chaque image
  const bon = new T.Group(); sc.add(bon);
  const peau = new T.MeshStandardMaterial({ color: '#5b7cff', roughness: .45 }), nez = new T.MeshStandardMaterial({ color: '#f59e0b', roughness: .45 });
  const cyl = new T.CylinderGeometry(1, 1, 1, 18), bou = new T.SphereGeometry(1, 20, 14), pieces = new Map(), Y = new T.Vector3(0, 1, 0);
  const piece = (k, g, m = peau) => { let x = pieces.get(k); if (!x) { x = new T.Mesh(g, m); x.castShadow = true; bon.add(x); pieces.set(k, x); } return x; };
  const boule = (k, q, r, m) => { const x = piece(k, bou, m); x.position.copy(q); x.scale.setScalar(r * H); };
  const os = (k, a, c, r) => { const x = piece(k, cyl), d = c.clone().sub(a), l = d.length(); x.position.copy(a).lerp(c, .5); x.scale.set(r * H, Math.max(l, .001), r * H); if (l > 1e-4) x.quaternion.setFromUnitVectors(Y, d.divideScalar(l)); boule(k + 'a', a, r); boule(k + 'b', c, r); };
  const pts = (js) => Object.fromEntries(js.map((j) => [j.n + j.side, V(...j.p)]));
  const assis = pts(corpsDebout(b, H));
  function poser(pose, m = 1) { // m : 0 = debout, 1 = en position
    const q = pts(corps(ex, pose, zs, b, H)); if (m < 1) for (const k in q) if (assis[k]) q[k].lerpVectors(assis[k], q[k], m);
    for (const s of [1, -1]) for (const [a, c, r] of OS) os(a + c + s, q[a + s], q[c + s], r);
    const mil = (n) => q[n + 1].clone().lerp(q[n + -1], .5), ep = mil('epaule'), ha = mil('hanche'), t = q.tete0;
    os('tronc', ep, ha, .066); os('epaules', q.epaule1, q['epaule-1'], .036); os('bassin', q.hanche1, q['hanche-1'], .048); os('cou', ep, t, .028); boule('tete', t, .064);
    // nez : perpendiculaire au cou, dans le sens du regard
    const cou = t.clone().sub(ep).normalize(), dr = q['epaule-1'].clone().sub(q.epaule1).normalize(), av = new T.Vector3().crossVectors(cou, dr); boule('nez', t.clone().addScaledVector(av, .062 * H), .017, nez);
  }

  // appareil
  const cp = V(p.cam.x, p.cam.y, p.cam.z), dir = V(Math.cos(p.r.yaw) * Math.cos(p.r.pitch), Math.sin(p.r.yaw) * Math.cos(p.r.pitch), Math.sin(p.r.pitch));
  const tel = new T.Group(), coque = new T.Mesh(arrondi(D.t[0], D.t[1], .009, .004), mat('#23252b')), ecran = new T.Mesh(new T.PlaneGeometry(D.t[0] * .92, D.t[1] * .92), new T.MeshBasicMaterial({ color: '#7f9bff' }));
  ecran.position.z = .0056; tel.add(coque, ecran); tel.lookAt(dir); sc.add(tel);
  const bleu = (o) => new T.MeshBasicMaterial({ color: '#4f6bff', side: T.DoubleSide, transparent: true, opacity: o, depthWrite: false });
  const halo = new T.Mesh(new T.RingGeometry(.09, .115, 40), bleu(.85)); halo.rotation.x = -Math.PI / 2; halo.position.copy(V(p.cam.x, p.cam.y, p.cam.z0 + .008)); sc.add(halo);
  const place = new T.Mesh(new T.RingGeometry(.3, .34, 48), bleu(.8)); place.rotation.x = -Math.PI / 2; place.position.copy(V(p.c[0], p.c[1], .012)); sc.add(place);
  const oc = new T.PerspectiveCamera(D.v, D.a, .03, 20); oc.position.copy(cp); oc.lookAt(cp.clone().add(dir)); oc.updateMatrixWorld();
  const L = Math.min(1.3, p.r.dist * .7), hv = Math.tan(D.v * Math.PI / 360) * L, hh = hv * D.a, co = [[-hh, -hv], [hh, -hv], [hh, hv], [-hh, hv]].map(([x, y]) => new T.Vector3(x, y, -L).applyQuaternion(oc.quaternion).add(cp)), pc = [];
  co.forEach((c, i) => pc.push(cp, c, c, co[(i + 1) % 4])); const cone = new T.LineSegments(new T.BufferGeometry().setFromPoints(pc), new T.LineBasicMaterial({ color: '#4f6bff', transparent: true })); sc.add(cone);
  const sol0 = V(p.cam.x, p.cam.y, .02), sol1 = V(p.c[0], p.c[1], .02), trait = new T.Line(new T.BufferGeometry().setFromPoints([sol0, sol1]), new T.LineDashedMaterial({ color: '#4f6bff', dashSize: .07, gapSize: .05, transparent: true })); trait.computeLineDistances(); sc.add(trait);

  // vues : ensemble → appareil → toi
  const cam = new T.PerspectiveCamera(42, 1, .05, 40), c0 = V(...room.vue.c), v0 = V(...room.vue.p).sub(c0), s0 = new T.Spherical().setFromVector3(v0);
  const milieu = V((p.cam.x + p.c[0]) / 2, (p.cam.y + p.c[1]) / 2, .55 * H * .8), ecartCam = Math.hypot(p.cam.x - p.c[0], p.cam.y - p.c[1]);
  const vues = [{ t: c0, r: s0.radius }, { t: cp.clone(), r: 1.75 }, { t: p.perso ? milieu.clone().lerp(c0, .35) : milieu, r: Math.max(p.perso ? 3.9 : 3.1, ecartCam * 1.75) }];
  // recule la vue finale jusqu'à voir l'appareil et tout le corps, même sur un écran étroit
  const vus = [cp, ...p.phases.flat().map((j) => V(...j.p)), ...Object.values(assis)];
  let aDroite = false; // la petite image va du côté où tu n'es pas
  function ajuster() {
    const o = new T.PerspectiveCamera(42, cam.aspect, .05, 40), larg = Math.max(1, .95 / cam.aspect);
    for (let r = p.perso ? 3 : 2.6; r < 12; r += .2) {
      vues[2].r = r / larg; let ok = true;
      for (const tour of [-.3, 0, .3]) { o.position.copy(vues[2].t).add(new T.Vector3().setFromSpherical(new T.Spherical(r, s0.phi, s0.theta + tour))); o.lookAt(vues[2].t); o.updateMatrixWorld(); if (vus.some((q) => { const v = q.clone().project(o); return Math.abs(v.x) > .88 || v.y > .86 || v.y < -.92; })) ok = false; }
      if (ok || r > 11.7) { o.position.copy(vues[2].t).add(new T.Vector3().setFromSpherical(new T.Spherical(r, s0.phi, s0.theta))); o.lookAt(vues[2].t); o.updateMatrixWorld(); aDroite = V(p.c[0], p.c[1], .8).project(o).x > 0; return; }
    }
  }
  const calme = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, HH = 0, t0 = performance.now(), n = -1, raf = 0, dernier = 0;
  const ro = new ResizeObserver(() => { W = box.clientWidth; HH = box.clientHeight; if (!W || !HH) return; gl.setSize(W, HH, false); cam.aspect = W / HH; cam.updateProjectionMatrix(); ajuster(); }); ro.observe(box);
  const T1 = .5, T2 = 3.1, T3 = 5.4, dynamique = ex.type !== 'hold';
  el.querySelector('[data-a="re"]').onclick = () => { t0 = performance.now(); n = -1; };
  el.querySelector('.r3-load')?.remove();

  function image() {
    raf = requestAnimationFrame(image); if (!cv.isConnected) return fin(); if (!W || document.hidden) return;
    // 30 images/s suffisent, et l'image se fige après 35 s pour économiser la batterie (« Revoir » la relance)
    const ici = performance.now(); if (ici - dernier < 30 || (ici - t0 > 35000 && dernier)) return; dernier = ici;
    const t = calme ? T3 + 2 : (performance.now() - t0) / 1000, e = t < T2 ? 0 : t < T3 ? 1 : 2; if (e !== n) etape(n = e);
    const a = doux((t - T1) / 1.3), c = doux((t - T2) / 1.4), v = (i) => vues[0][i] + (vues[1][i] - vues[0][i]) * a, r = v('r') + (vues[2].r - v('r')) * c;
    const but = vues[0].t.clone().lerp(vues[1].t, a).lerp(vues[2].t, c), tour = calme ? 0 : Math.sin(Math.max(0, t - T3) * .35) * .3;
    cam.position.copy(but).add(new T.Vector3().setFromSpherical(new T.Spherical(r * Math.max(1, .95 / cam.aspect), s0.phi, s0.theta + tour))); cam.lookAt(but);
    // le téléphone descend sur son support
    const d = doux((t - T1 - .5) / 1.1); tel.visible = t > T1; tel.position.copy(cp).addScaledVector(dir, -.012); tel.position.y += (1 - d) * .55;
    const gros = 1 + (1 - c) * .5; tel.scale.setScalar(gros);
    halo.scale.setScalar(1 + .16 * Math.sin(t * 5)); halo.material.opacity = d * .85;
    // toi
    const m = doux((t - T2 - .5) / .7); bon.visible = place.visible = m > .01; place.material.opacity = m * .8; cone.visible = trait.visible = c > .05; cone.material.opacity = c * .6; trait.material.opacity = c;
    const cycle = 4.2, q = dynamique && t > T3 + .4 ? (t - T3 - .4) % cycle : 0, g = q < 1.9 ? doux(q / 1.9) : q < 2.4 ? 1 : 1 - doux((q - 2.4) / 1.3);
    poser(g, doux((t - T2 - 1.4) / .9)); bon.position.y = (1 - m) * .35;
    for (const [o, f] of caches) o.visible = f(cam);
    gl.setScissorTest(false); gl.setViewport(0, 0, W, HH); gl.clear(); gl.render(sc, cam);
    // petite image : ce que voit l'appareil
    pip.hidden = c < .9; if (pip.hidden) return;
    const h = D.a < 1 ? Math.min(150, HH * .42) : Math.min(92, HH * .27), w = h * D.a, g2 = aDroite, x = g2 ? 12 : W - w - 12, y = 12; pip.classList.toggle('gauche', g2); pip.style.cssText = `width:${w}px;height:${h}px;top:${y}px;${g2 ? 'left:12px;right:auto' : ''}`;
    for (const [o] of caches) o.visible = true; tel.visible = halo.visible = place.visible = cone.visible = trait.visible = false;
    gl.setScissorTest(true); gl.setScissor(x, HH - y - h, w, h); gl.setViewport(x, HH - y - h, w, h); gl.setClearColor('#dfe6f5', 1); gl.clear(); gl.render(sc, oc); gl.setClearColor('#000', 0); halo.visible = true;
  }
  image();
  function fin() { cancelAnimationFrame(raf); ro.disconnect(); sc.traverse((o) => { o.geometry?.dispose(); for (const m of [].concat(o.material || [])) m.dispose(); o.shadow?.map?.dispose(); }); tex.dispose(); gl.dispose(); gl.forceContextLoss(); }
  return fin;
}
