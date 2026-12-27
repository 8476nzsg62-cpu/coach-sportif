// Calculs de « Ma chambre » : place pour bouger, ce que voit l'appareil, meilleure position.
// Repère en mètres : x vers la droite quand on regarde la télé, y en s'éloignant de la télé, z vers le haut.

/** Positions du corps, en fraction de la taille : u = devant, z = hauteur, s = demi-écart gauche/droite. */
export const POSES = {
  debout: { nom: 'Debout', ex: 'Curls, élévations, montées sur pointes', vue: 'face ou profil', j: { tete: [0, .94, 0], epaule: [0, .82, .11], coude: [.02, .63, .14], main: [.05, .47, .15], hanche: [0, .53, .06], genou: [0, .28, .06], cheville: [0, .04, .06] } },
  squat: { nom: 'Squat', ex: 'Squats, bonjour, tirages', vue: 'profil', j: { tete: [.13, .66, 0], epaule: [.06, .55, .11], coude: [.21, .55, .12], main: [.36, .56, .1], hanche: [-.12, .31, .06], genou: [.12, .28, .09], cheville: [0, .04, .08] } },
  fente: { nom: 'Fente', ex: 'Fentes, split squats', vue: 'profil', j: { tete: [.06, .72, 0], epaule: [.04, .6, .11], coude: [.04, .42, .14], main: [.12, .32, .1], hanche: [.02, .31, .06], genou: [.25, .29, .05], cheville: [.26, .04, .05], genou2: [-.06, .07, .05], cheville2: [-.29, .06, .05] } },
  pompes: { nom: 'Pompes', ex: 'Pompes, planche', vue: 'profil', j: { tete: [.45, .37, 0], epaule: [.33, .34, .11], coude: [.31, .18, .15], main: [.33, .02, .13], hanche: [.06, .23, .06], genou: [-.18, .14, .05], cheville: [-.42, .06, .05] } },
  sol: { nom: 'Allongé', ex: 'Ponts, crunchs, dead bug', vue: 'profil', j: { tete: [.47, .06, 0], epaule: [.35, .06, .11], coude: [.2, .03, .16], main: [.05, .03, .16], hanche: [.1, .2, .06], genou: [-.11, .29, .06], cheville: [-.13, .04, .06] } },
};
export const APPAREILS = {
  tel: { nom: 'Téléphone debout', v: 62, a: 9 / 16, h: .11, t: [.072, .15] },
  telc: { nom: 'Téléphone couché', v: 37, a: 16 / 9, h: .045, t: [.15, .072] },
  mac: { nom: 'Mac', v: 40, a: 16 / 9, h: .2, t: [.3, .21] },
};

const mm = (a, b) => [Math.min(a, b), Math.max(a, b)];
/** Boîtes pleines de la pièce. `ranger` retire les objets faciles à déplacer. */
export function solids(room, ranger) {
  const out = [];
  for (const o of room.objets) {
    if (o.fin || (ranger && o.mobile)) continue;
    for (const p of o.s) {
      if (p[0] === 'b') { const [x0, x1] = mm(p[1], p[4]), [y0, y1] = mm(p[2], p[5]), [z0, z1] = mm(p[3], p[6]); out.push([x0, y0, z0, x1, y1, z1, o.nom]); }
      else if (p[0] === 'c') { const r = Math.max(p[5], p[6]); out.push([p[1] - r, p[2] - r, p[3], p[1] + r, p[2] + r, p[4], o.nom]); }
      else if (p[0] === 'e') out.push([p[1] - p[4], p[2] - p[5], p[3] - p[6], p[1] + p[4], p[2] + p[5], p[3] + p[6], o.nom]);
    }
  }
  return out;
}
export function plafond(room, y) { const p = room.pente; return Math.min(room.plafond, p.z + Math.max(0, p.y - y) * Math.tan(p.a)); }

/** Articulations en mètres dans la pièce. a = direction du regard (0 = vers le placard, 90 = dos à la télé). */
export function joints(pose, H, b) {
  const c = Math.cos(b.a), s = Math.sin(b.a), out = [];
  const at = (u, z, v) => [b.x + (c * u - s * v) * H, b.y + (s * u + c * v) * H, z * H];
  for (const [n, [u, z, v]] of Object.entries(POSES[pose].j)) {
    const un = pose === 'fente' && /^(genou|cheville)/.test(n);
    if (!v) out.push({ n, side: 0, p: at(u, z, 0) });
    else if (un) out.push({ n, side: n.endsWith('2') ? -1 : 1, p: at(u, z, n.endsWith('2') ? -v : v) });
    else out.push({ n, side: 1, p: at(u, z, v) }, { n, side: -1, p: at(u, z, -v) });
  }
  return out;
}
const LIENS = [['epaule', 'coude'], ['coude', 'main'], ['epaule', 'hanche'], ['hanche', 'genou'], ['genou', 'cheville'], ['tete', 'epaule']];
/** Premier meuble touché par le corps, ou null. */
export function collision(room, box, js) {
  const pts = js.map((j) => [j.p, /tete|epaule|hanche/.test(j.n) ? .1 : .05]);
  for (const side of [1, -1]) for (const [a, b] of LIENS) {
    const g = (n) => js.find((j) => (j.n === n || j.n === n + '2') && (j.side === side || j.side === 0));
    const A = g(a), B = g(b);
    if (A && B) for (const t of [.33, .66]) pts.push([A.p.map((v, i) => v + (B.p[i] - v) * t), .06]);
  }
  for (const [p, r] of pts) {
    if (p[0] < r * .6 || p[1] < r * .6 || p[0] > room.zone[2] - r * .6) return 'Mur';
    if (p[2] + r > plafond(room, p[1])) return 'Plafond en pente';
    for (const b of box) if (p[0] > b[0] - r && p[0] < b[3] + r && p[1] > b[1] - r && p[1] < b[4] + r && p[2] > b[2] - r && p[2] < b[5] + r) return b[6];
  }
  return null;
}
export function coupe(a, b, box) { // le segment a→b traverse-t-il un meuble ?
  for (const q of box) {
    let t0 = .005, t1 = .985, ok = true;
    for (let i = 0; i < 3 && ok; i++) {
      const d = b[i] - a[i];
      if (Math.abs(d) < 1e-9) { if (a[i] < q[i] || a[i] > q[i + 3]) ok = false; continue; }
      let u = (q[i] - a[i]) / d, v = (q[i + 3] - a[i]) / d; if (u > v) [u, v] = [v, u];
      t0 = Math.max(t0, u); t1 = Math.min(t1, v); if (t0 > t1) ok = false;
    }
    if (ok) return q[6];
  }
  return null;
}
/** Oriente l'appareil au mieux vers le corps : { yaw, pitch }. */
export function viser(cam, js) {
  let y0 = 0; const c = js.reduce((s, j) => [s[0] + j.p[0], s[1] + j.p[1]], [0, 0]).map((v) => v / js.length);
  y0 = Math.atan2(c[1] - cam.y, c[0] - cam.x);
  let a = [9, -9], e = [9, -9];
  for (const { p } of js) {
    const dx = p[0] - cam.x, dy = p[1] - cam.y; let h = Math.atan2(dy, dx) - y0; h = Math.atan2(Math.sin(h), Math.cos(h));
    const v = Math.atan2(p[2] - cam.z, Math.hypot(dx, dy));
    a = [Math.min(a[0], h), Math.max(a[1], h)]; e = [Math.min(e[0], v), Math.max(e[1], v)];
  }
  return { yaw: y0 + (a[0] + a[1]) / 2, pitch: Math.max(-.5, Math.min(.5, (e[0] + e[1]) / 2)) };
}
/** Ce que voit l'appareil. */
export function analyse(room, box, pose, H, b, cam, dev) {
  const js = joints(pose, H, b), D = APPAREILS[dev], { yaw, pitch } = viser(cam, js);
  const f = [Math.cos(yaw) * Math.cos(pitch), Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch)], r = [-Math.sin(yaw), Math.cos(yaw), 0];
  const u = [-Math.cos(yaw) * Math.sin(pitch), -Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch)];
  const tv = Math.tan(D.v * Math.PI / 360) * .87, th = tv * D.a, c0 = [cam.x, cam.y, cam.z];
  const parts = {}; let cache = null, hors = 0;
  for (const j of js) {
    const d = j.p.map((v, i) => v - c0[i]), k = (w) => d[0] * w[0] + d[1] * w[1] + d[2] * w[2], z = k(f);
    const dans = z > .15 && Math.abs(k(r)) + (j.n === 'tete' ? .07 * H : 0) < z * th && Math.abs(k(u)) + (j.n === 'tete' ? .07 * H : 0) < z * tv;
    const q = dans ? coupe(c0, j.p, box) : null, ok = dans && !q;
    if (!dans) hors++; if (q) cache = q;
    parts[j.n] = parts[j.n] || ok; j.ok = ok;
  }
  const noms = Object.keys(parts), vus = noms.filter((n) => parts[n]).length;
  let ang = Math.abs(Math.atan2(Math.sin(yaw - b.a), Math.cos(yaw - b.a))) * 180 / Math.PI;
  ang = Math.min(ang, 180 - ang); // 90 = profil parfait, 0 = de face
  const dist = Math.hypot(b.x - cam.x, b.y - cam.y);
  const profil = POSES[pose].vue !== 'profil' || ang >= 50;
  return { js, yaw, pitch, pct: vus / noms.length, hors, cache, ang, dist, profil, manque: noms.filter((n) => !parts[n]), score: vus / noms.length + (POSES[pose].vue === 'profil' ? ang / 90 * .4 + (profil ? .4 : 0) : .3) + Math.min(dist, 2.2) * .04 };
}
/** Cherche la meilleure place pour toi et pour l'appareil. */
export function meilleure(room, ranger, pose, H, devs) {
  const box = solids(room, ranger), z = room.zone, corps = [], cams = [];
  for (let x = z[0] + .15; x < z[2]; x += .12) for (let y = z[1] + .1; y < z[3]; y += .08) for (let k = 0; k < 16; k++) {
    const b = { x, y, a: k * Math.PI / 8 }; if (!collision(room, box, joints(pose, H, b))) corps.push(b);
  }
  if (!corps.length) return null;
  const pas = Math.max(1, corps.length / 220), choix = [];
  for (let i = 0; i < corps.length; i += pas) choix.push(corps[Math.floor(i)]);
  for (const s of room.supports) {
    if (ranger && s.mobile) continue;
    for (let x = s.r[0]; x <= s.r[2] + 1e-6; x += .22) for (let y = s.r[1]; y <= s.r[3] + 1e-6; y += .22) cams.push({ x, y, z0: s.z, sur: s.nom });
  }
  let best = null;
  for (const dev of devs) for (const c of cams) {
    const cam = { ...c, z: c.z0 + APPAREILS[dev].h };
    if (box.some((q) => cam.x > q[0] && cam.x < q[3] && cam.y > q[1] && cam.y < q[4] && cam.z > q[2] && cam.z < q[5])) continue;
    for (const b of choix) {
      if (Math.hypot(b.x - c.x, b.y - c.y) < .7) continue;
      const r = analyse(room, box, pose, H, b, cam, dev);
      if (!best || r.score > best.r.score) best = { r, b, cam, dev };
    }
  }
  return best;
}
/** Vérifie qu'un fichier est bien une chambre. */
export function valide(j) { return !!(j && j.type === 'chambre' && Array.isArray(j.objets) && Array.isArray(j.murs) && j.pente && j.zone && Array.isArray(j.supports)); }
