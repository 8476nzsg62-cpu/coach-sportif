// Où poser l'appareil et où te mettre, pour un exercice donné : dans ta chambre si elle est enregistrée,
// sinon dans une pièce type. Calcul pur, sans affichage.
import { figure, appuiDe } from './figures.js';
import { APPAREILS, solids, collision, viser, coupe } from './room-math.js';

const NOMS = { shoulder: 'epaule', elbow: 'coude', wrist: 'main', hip: 'hanche', knee: 'genou', ankle: 'cheville' };
const DEBOUT = { id: 'debout', cam: { a: 'curl' } };

/** Corps posé dans la pièce : [{ n, side, p: [x, y, z] }] en mètres. */
export function corps(ex, p, zs, b, H) {
  const c = Math.cos(b.a), s = Math.sin(b.a);
  return figure(ex, p, zs).map((j) => ({ n: j.n, side: j.side, p: [b.x + (c * j.q[0] - s * j.q[2]) * H, b.y + (s * j.q[0] + c * j.q[2]) * H, j.q[1] * H] }));
}
export const corpsDebout = (b, H) => corps(DEBOUT, 0, 0, b, H);

/** Ce que voit l'appareil au début ET à la fin du mouvement. */
export function voir(box, phases, besoins, face, b, cam, dev, seuil = -1) {
  const D = APPAREILS[dev], pts = phases.flat(), { yaw, pitch } = viser(cam, pts);
  const f = [Math.cos(yaw) * Math.cos(pitch), Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch)], r = [-Math.sin(yaw), Math.cos(yaw), 0];
  const u = [-Math.cos(yaw) * Math.sin(pitch), -Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch)];
  const tv = Math.tan(D.v * Math.PI / 360) * .9, th = tv * D.a, c0 = [cam.x, cam.y, cam.z];
  let ang = Math.abs(Math.atan2(Math.sin(yaw - b.a), Math.cos(yaw - b.a))) * 180 / Math.PI; // 180 = de face, 90 = profil
  const dos = ang < 90, ecart = face ? 180 - ang : Math.abs(90 - ang), dist = Math.hypot(b.x - cam.x, b.y - cam.y);
  const bien = face ? !dos && ecart <= 32 : ecart <= 46;
  const base = (bien ? (ecart <= 30 ? .5 : .3) : 0) + (1 - Math.min(90, ecart) / 90) * .35 + Math.min(dist, 2.4) * .04;
  const dans = (j) => { const d = j.p.map((v, i) => v - c0[i]), k = (w) => d[0] * w[0] + d[1] * w[1] + d[2] * w[2], z = k(f), m = j.n === 'tete' ? .11 : .03; return z > .2 && Math.abs(k(r)) + m < z * th && Math.abs(k(u)) + m < z * tv; };
  const test = (fn) => { const manque = new Set(); let tot = 0; for (const js of phases) for (const n of besoins) { tot++; const l = js.filter((j) => j.n === n).map(fn); if (!(face ? l.every(Boolean) : l.some(Boolean))) manque.add(n); } return { manque: [...manque], part: 1 - manque.size * phases.length / tot }; };
  let t = test(dans), score = base + t.part * 1.6 + (t.manque.length ? 0 : .6);
  if (score <= seuil) return { score };
  t = test((j) => dans(j) && !coupe(c0, j.p, box)); score = base + t.part * 1.6 + (t.manque.length ? 0 : .6);
  return { yaw, pitch, dist, ecart, bien, score, manque: t.manque, complet: !t.manque.length };
}

const dansMeuble = (js, box, sauf) => js.some((j) => !sauf.includes(j.n) && box.some((q) => j.p[0] > q[0] && j.p[0] < q[3] && j.p[1] > q[1] && j.p[1] < q[4] && j.p[2] > q[2] && j.p[2] < q[5]));
const VOISINS = { main: ['main', 'coude'], epaule: ['epaule', 'tete', 'coude', 'main'], cheville: ['cheville', 'genou'], hanche: ['hanche', 'main', 'coude'] };

/** Contour du meuble qui porte ce support : celui qui le recouvre le plus. */
function emprise(box, r) {
  const m = {};
  for (const q of box) {
    const s = Math.max(0, Math.min(q[3], r[2]) - Math.max(q[0], r[0])) * Math.max(0, Math.min(q[4], r[3]) - Math.max(q[1], r[1])); if (!s) continue;
    const e = (m[q[6]] = m[q[6]] || { s: 0, r: [9, 9, -9, -9] }); e.s = Math.max(e.s, s); e.r = [Math.min(e.r[0], q[0]), Math.min(e.r[1], q[1]), Math.max(e.r[2], q[3]), Math.max(e.r[3], q[4])];
  }
  return Object.values(m).sort((x, y) => y.s - x.s)[0]?.r || r;
}
/** Pour les lignes de vue : meubles un peu grossis, et on ne compte pas sur la vue sous un lit (trop sombre). */
const opaques = (box) => box.map((q) => [q[0] - .03, q[1] - .03, q[2] < .45 && (q[3] - q[0]) * (q[4] - q[1]) > .5 ? 0 : q[2] - .02, q[3] + .03, q[4] + .03, q[5] + .02, q[6]]);
/** Places possibles pour le corps. */
function places(room, box, ex, ap, H) {
  const out = [], z = room.zone, sol = ap?.mur ? [-9, -9, 9, 9] : room.sol.r, libre = (b, zs, bx, sauf) => {
    const p0 = corps(ex, 0, zs, b, H), p1 = corps(ex, 1, zs, b, H);
    if ([...p0, ...p1].some((j) => j.p[0] < sol[0] + .02 || j.p[1] < sol[1] + .02 || j.p[0] > sol[2] - .02 || j.p[1] > sol[3] - .02)) return;
    if (collision(room, bx, p0) || collision(room, bx, p1)) return;
    if (sauf && (dansMeuble(p0, box, sauf) || dansMeuble(p1, box, sauf))) return;
    out.push({ b, zs, phases: [p0, p1] });
  };
  if (!ap) {
    for (let x = z[0] + .15; x < z[2]; x += .12) for (let y = z[1] + .1; y < z[3]; y += .08) for (let k = 0; k < 24; k++) libre({ x, y, a: k * Math.PI / 12 }, 0, box);
    return out;
  }
  // bords contre lesquels s'appuyer : { p, n (vers l'extérieur du meuble), z }
  const bords = [];
  if (ap.mur) {
    for (const m of room.murs) {
      if (m.ciel || m.dessous || Math.abs(m.n[2]) > .1) continue;
      const [A, B] = m.p, L = Math.hypot(B[0] - A[0], B[1] - A[1]);
      for (let t = .25; t <= L - .25 + 1e-6; t += .1) bords.push({ p: [A[0] + (B[0] - A[0]) * t / L, A[1] + (B[1] - A[1]) * t / L], n: m.n, z: 0 });
    }
  } else for (const s of room.supports) {
    if (s.mobile || s.z / H < ap.z[0] / 1.78 - .02 || s.z / H > ap.z[1] / 1.78 + .02) continue;
    const [a, b, c, d] = emprise(box, s.r);
    for (let x = a + .25; x <= c - .2; x += .12) bords.push({ p: [x, b], n: [0, -1], z: s.z, s }, { p: [x, d], n: [0, 1], z: s.z, s });
    for (let y = b + .25; y <= d - .2; y += .12) bords.push({ p: [a, y], n: [-1, 0], z: s.z, s }, { p: [c, y], n: [1, 0], z: s.z, s });
  }
  for (const e of bords) {
    const zs = e.z / H, j = figure(ex, ap.bas ? 1 : 0, zs).filter((q) => q.n === ap.j && (!ap.cote || q.side === -ap.cote))[0] || figure(ex, 0, zs).find((q) => q.n === ap.j);
    const a = Math.atan2(e.n[1] * ap.sens, e.n[0] * ap.sens), dedans = ap.mur ? -.05 : ap.bas ? .12 : .08; // l'appui est posé un peu à l'intérieur du bord
    const dist = -j.q[0] * H * ap.sens - dedans, x = e.p[0] + e.n[0] * dist, y = e.p[1] + e.n[1] * dist;
    const bx = e.s ? box.filter((q) => !(q[0] < e.s.r[2] && q[3] > e.s.r[0] && q[1] < e.s.r[3] && q[4] > e.s.r[1])) : box;
    libre({ x, y, a }, zs, bx, VOISINS[ap.j]); if (out.length && e.s) out[out.length - 1].sur = out[out.length - 1].sur || e.s.nom;
  }
  return out;
}

const besoinsDe = (needs) => needs.map((n) => NOMS[n]);

/** Meilleure place dans la chambre, ou null si l'exercice n'y rentre pas. `avant` = dernière place de l'appareil (évite de le bouger pour rien). */
export function dansChambre(room, ex, needs, H, devs, avant) {
  const box = solids(room, true), vue = opaques(box), ap = appuiDe(ex), face = ex.cam.view === 'face', bes = besoinsDe(needs);
  const tous = places(room, box, ex, ap, H); if (!tous.length) return null;
  const pas = Math.max(1, tous.length / 180), choix = []; for (let i = 0; i < tous.length; i += pas) choix.push(tous[Math.floor(i)]);
  const cams = [];
  for (const s of room.supports) { if (s.mobile) continue; for (let x = s.r[0]; x <= s.r[2] + 1e-6; x += .22) for (let y = s.r[1]; y <= s.r[3] + 1e-6; y += .22) cams.push({ x, y, z0: s.z, sur: s.nom }); }
  if (avant) cams.unshift(avant);
  let best = null;
  for (const dev of devs) for (const c of cams) {
    const cam = { x: c.x, y: c.y, z0: c.z0, sur: c.sur, z: c.z0 + APPAREILS[dev].h }, bonus = avant && Math.hypot(c.x - avant.x, c.y - avant.y, c.z0 - avant.z0) < .1 ? .12 : 0;
    if (vue.some((q) => q[5] - q[2] > .03 && cam.x > q[0] && cam.x < q[3] && cam.y > q[1] && cam.y < q[4] && cam.z > q[2] && cam.z < q[5])) continue;
    for (const k of choix) {
      if (Math.hypot(k.b.x - c.x, k.b.y - c.y) < .75) continue;
      if (k.phases.some((js) => js.some((j) => Math.hypot(j.p[0] - cam.x, j.p[1] - cam.y) < .22))) continue; // ne pas marcher dessus
      const r = voir(vue, k.phases, bes, face, k.b, cam, dev, best ? best.score - bonus : -1);
      if (r.score + bonus > (best?.score ?? -1)) best = { ...k, r, cam, dev, score: r.score + bonus };
    }
  }
  if (!best || !best.r.bien) return null;
  return { ...best, room, perso: true };
}

/** Pièce type : l'appareil est reculé jusqu'à voir tout le mouvement. */
export function pieceType(ex, needs, H, devs) {
  const ap = appuiDe(ex), face = ex.cam.view === 'face', bes = besoinsDe(needs), zm = ap?.z ? (ap.z[0] + ap.z[1]) / 2 : 0, zs = zm / H;
  const b = { x: 0, y: 0, a: 0 }, phases = [corps(ex, 0, zs, b, H), corps(ex, 1, zs, b, H)], pts = phases.flat();
  const mx = pts.reduce((s, j) => s + j.p[0], 0) / pts.length, bas = Math.max(...pts.map((j) => j.p[2])) < 1.05, z0 = bas ? 0 : .7;
  let best = null;
  for (const dev of devs) for (let d = 1.4; d <= 4; d += .1) {
    const cam = { x: face ? d : mx, y: face ? 0 : -d, z0, z: z0 + APPAREILS[dev].h, sur: z0 ? 'une chaise ou une table' : 'le sol' };
    const r = voir([], phases, bes, face, b, cam, dev);
    if (r.complet) { if (!best || d < best.d) best = { b, zs, phases, r, cam, dev, d }; break; }
  }
  if (!best) return null;
  const objets = [], q = (n) => figure(ex, ap?.bas ? 1 : 0, zs).filter((j) => j.n === n && (!ap.cote || j.side === -ap.cote)).map((j) => j.q[0] * H)[0];
  if (ap?.mur) { const x = q('main') + .04; objets.push({ nom: 'Mur', s: [['b', x, -1, 0, x + .06, 1, 2.1, '#eef1f8']] }); }
  else if (ap) {
    const x = q(ap.j), table = /table/.test(ex.id), l = table ? .8 : .7, x0 = ap.sens < 0 ? x - .06 : x + (ap.bas ? .1 : .06) - l;
    if (table) objets.push({ nom: 'Table', s: [['b', x0, -.6, zm - .04, x0 + l, .6, zm, '#d9b48a', .01], ...[[x0 + .03, -.56], [x0 + .03, .52], [x0 + l - .07, -.56], [x0 + l - .07, .52]].map(([u, v]) => ['b', u, v, 0, u + .04, v + .04, zm - .04, '#b98f62'])] });
    else objets.push({ nom: 'Appui', s: [['b', x0, -.45, .06, x0 + l, .45, zm, '#c9d3f3', .05, 'tissu']] });
  }
  if (z0) objets.push({ nom: 'Tabouret', s: [['b', best.cam.x - .17, best.cam.y - .17, z0 - .04, best.cam.x + .17, best.cam.y + .17, z0, '#d9b48a', .012], ...[[-.14, -.14], [-.14, .11], [.11, -.14], [.11, .11]].map(([u, v]) => ['b', best.cam.x + u, best.cam.y + v, 0, best.cam.x + u + .03, best.cam.y + v + .03, z0 - .04, '#b98f62'])] });
  const m = face ? [-1.1, -1.4, best.d + .6, 1.4] : [mx - 1.6, -best.d - .6, mx + 1.6, 1.1], c = [(m[0] + m[2]) / 2, (m[1] + m[3]) / 2, .5];
  best.room = { sol: { r: m }, murs: [], objets, supports: [], pente: { y: 9, z: 9, a: 0 }, vue: { c, p: face ? [c[0] + 1.2, c[1] - 4, 2.2] : [c[0] + (ap?.mur ? -3 : 3), c[1] - 3.1, 2.4] } };
  return best;
}
