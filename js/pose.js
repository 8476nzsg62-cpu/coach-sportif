// Coach caméra : détection de pose en direct (MediaPipe, 100 % local dans le navigateur),
// comptage des répétitions et corrections de technique en temps réel.
import { byId } from './exercises.js';

const MP_VER = '0.10.21';
const MP_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const MODELS = {
  lite: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  full: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
};

let charge = null; // { cle, p (promesse), lm, perdu } : un seul modèle en mémoire à la fois
let surCPU = false;
export function loadLandmarker(quality = 'lite') {
  const cle = `${MODELS[quality] ? quality : 'lite'}${surCPU ? '-cpu' : ''}`;
  if (charge?.cle === cle && !contextePerdu(charge)) return charge.p;
  fermerModele();
  const c = (charge = { cle, perdu: false });
  c.p = (async () => {
    const { PoseLandmarker, FilesetResolver } = await import(`${MP_URL}/vision_bundle.mjs`);
    const fileset = await FilesetResolver.forVisionTasks(`${MP_URL}/wasm`);
    const make = (delegate) => {
      const canvas = (c.canvas = document.createElement('canvas'));
      // l'iPhone peut reprendre la mémoire graphique en pleine séance : on le note pour recharger le modèle
      canvas.addEventListener('webglcontextlost', () => { c.perdu = true; });
      return PoseLandmarker.createFromOptions(fileset, {
        canvas, baseOptions: { modelAssetPath: MODELS[quality] || MODELS.lite, delegate },
        runningMode: 'VIDEO', numPoses: 1,
        minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
    };
    let lm;
    if (surCPU) lm = await make('CPU');
    else try { lm = await make('GPU'); } catch (e) { console.warn('GPU indisponible, passage CPU', e); lm = await make('CPU'); }
    if (charge !== c) { try { lm.close(); } catch (e) { /* déjà fermé */ } throw new Error('remplacé'); }
    return (c.lm = lm);
  })();
  c.p.catch(() => { if (charge === c) charge = null; });
  return c.p;
}
// Après une perte de mémoire graphique, appeler le modèle (même pour le fermer) bloque la page : on l'abandonne simplement.
function contextePerdu(c) { if (!c.perdu && c.lm && /-cpu$/.test(c.cle) === false) { const g = c.canvas.getContext('webgl2'); if (g?.isContextLost()) c.perdu = true; } return c.perdu; }
function fermerModele() { const c = charge; charge = null; if (c?.lm && !contextePerdu(c)) try { c.lm.close(); } catch (e) { /* déjà fermé */ } }
const modelePerdu = () => !charge || contextePerdu(charge);
const delai = (p, ms, nom) => new Promise((ok, ko) => { const t = setTimeout(() => ko(new Error(nom)), ms); p.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); ko(e); }); });

// ───────────── Géométrie ─────────────
const J = {
  nose: 0, ear: [7, 8], shoulder: [11, 12], elbow: [13, 14], wrist: [15, 16],
  hip: [23, 24], knee: [25, 26], ankle: [27, 28], heel: [29, 30], foot: [31, 32],
};
const NOMS = { shoulder: 'épaules', elbow: 'coudes', wrist: 'poignets', hip: 'hanches', knee: 'genoux', ankle: 'chevilles' };
export const SUR_MAC = /Mac/.test(navigator.platform || '') && !(navigator.maxTouchPoints > 1);
const APPAREIL = SUR_MAC ? 'le Mac' : 'le téléphone';
const deg = (r) => (r * 180) / Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function ang3(a, b, c) {
  const v1 = [a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0)], v2 = [c.x - b.x, c.y - b.y, (c.z || 0) - (b.z || 0)];
  const d = v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2];
  const n = Math.hypot(...v1) * Math.hypot(...v2) || 1e-9;
  return deg(Math.acos(Math.max(-1, Math.min(1, d / n))));
}
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z || 0) + (b.z || 0)) / 2 });
/** distance signée de p à la droite (a,b), normalisée par |ab| ; positif = même côté que ref */
function sideOffset(p, a, b, ref) {
  const cross = (q) => ((b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x)) / (dist2(a, b) || 1e-9);
  const cp = cross(p), cr = cross(ref);
  return (Math.sign(cr) || 1) * cp / (dist2(a, b) || 1e-9);
}
/** angle (°) du segment bas→haut par rapport à la verticale */
function leanFromVertical(low, high) {
  const dx = high.x - low.x, dy = low.y - high.y; // y écran vers le bas
  return deg(Math.atan2(Math.abs(dx), dy));
}

// ───────────── Caractéristiques d'une image ─────────────
function features(lm2d, lmW, ar) {
  const P = (i) => ({ x: lm2d[i].x * ar, y: lm2d[i].y, v: lm2d[i].visibility ?? 1 });
  const W = (i) => lmW[i];
  const f = { P, W };
  const ls = P(11), rs = P(12), lh = P(23), rh = P(24);
  const ms = mid(ls, rs), mh = mid(lh, rh);
  const torso = dist2(ms, mh) || 1e-6;
  f.span = dist2(ls, rs) / torso;
  // Orientation : largeur des épaules à l'image, départagée par la profondeur (0° = de face, 90° = de profil)
  const ex3 = Math.abs(W(11).x - W(12).x) + Math.abs(W(23).x - W(24).x), ez3 = Math.abs(W(11).z - W(12).z) + Math.abs(W(23).z - W(24).z);
  f.tour = deg(Math.atan2(ez3, ex3 || 1e-6));
  f.view = f.span > 0.5 ? (f.tour > 52 ? '3/4' : 'face') : f.span < 0.33 ? 'profil' : '3/4';
  f.ms = ms; f.mh = mh; f.torso = torso;
  f.torsoLean = leanFromVertical(mh, ms);
  f.vis = (name, s) => { const i = Array.isArray(J[name]) ? J[name][s] : J[name]; return lm2d[i].visibility ?? 1; };
  f.idx = (name, s) => (Array.isArray(J[name]) ? J[name][s] : J[name]);
  f.sol = Math.max(P(27).y, P(28).y); f.haut = f.sol - mh.y; // hauteur des hanches au-dessus du pied le plus bas
  // Angles par côté (0 = gauche, 1 = droite). De profil, le mouvement est dans le plan de l'image :
  // l'angle vu à l'image est plus fiable que la profondeur devinée par le modèle, on lui donne plus de poids.
  const w2 = clamp((0.55 - f.span) / 0.25, 0, 1) * 0.7;
  const A = (a, b, c, s) => {
    const i = f.idx(a, s), j = f.idx(b, s), k = f.idx(c, s);
    return w2 * ang3(P(i), P(j), P(k)) + (1 - w2) * ang3(W(i), W(j), W(k));
  };
  f.knee = [0, 1].map((s) => A('hip', 'knee', 'ankle', s));
  f.hipK = [0, 1].map((s) => A('shoulder', 'hip', 'knee', s));
  f.hipA = [0, 1].map((s) => A('shoulder', 'hip', 'ankle', s));
  f.elbow = [0, 1].map((s) => A('shoulder', 'elbow', 'wrist', s));
  // Bras par rapport à l'axe du buste : 0° = le long du corps, 90° = à l'horizontale.
  // (l'angle hanche-épaule-coude donnait ~100° pour un bras horizontal, car les épaules sont plus larges que les hanches)
  const wm = (i, j) => mid(W(i), W(j)), a3 = wm(11, 12), h3 = wm(23, 24);
  const down2 = { x: mh.x - ms.x, y: mh.y - ms.y }, down3 = { x: h3.x - a3.x, y: h3.y - a3.y, z: h3.z - a3.z };
  const O = { x: 0, y: 0, z: 0 }, sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: (a.z || 0) - (b.z || 0) });
  f.arm2 = [0, 1].map((s) => ang3(sub(P(f.idx('elbow', s)), P(f.idx('shoulder', s))), O, down2));
  f.arm3 = [0, 1].map((s) => ang3(sub(W(f.idx('elbow', s)), W(f.idx('shoulder', s))), O, down3));
  // Hauteur de l'épaule par rapport au coude (° au-dessus de l'horizontale) : 0 = bras à l'horizontale
  f.upper = [0, 1].map((s) => deg(Math.asin(clamp((P(f.idx('elbow', s)).y - P(f.idx('shoulder', s)).y) / (0.6 * torso), -1, 1))));
  return f;
}

/** Angle du coude vu de face : l'avant-bras pointe vers la caméra, donc on regarde surtout la hauteur
 *  de la main par rapport au coude (longueur d'avant-bras apprise bras tendus), croisée avec l'angle 3D. */
function curlAngle(f, s, cal) {
  const el = f.P(f.idx('elbow', s)), wr = f.P(f.idx('wrist', s));
  if (wr.y > el.y) cal[s] = clamp(dist2(el, wr) / f.torso, cal[s] || 0.42, 0.62);
  const h = clamp((el.y - wr.y) / ((cal[s] || 0.5) * f.torso), -1, 1);
  return (deg(Math.acos(h)) + f.elbow[s]) / 2;
}

// ───────────── Analyseurs ─────────────
// dir 'down' : la phase de travail fait BAISSER la mesure (ex. angle du genou au squat)
// dir 'up'   : la phase de travail fait MONTER la mesure (ex. angle de hanche au pont)
// mesure : nom de l'angle affiché à l'écran · near : marge où la répétition compte avec un simple conseil
// faute.part : part minimale de la répétition où le défaut doit être vu (0,25 par défaut) avant d'en parler
const COMMUNES = {
  presque: { msg: 'Comptée ✔ Va juste un peu plus loin la prochaine fois.', minor: true, j: [] },
  retour: { msg: 'Comptée ✔ Reviens bien à la position de départ entre deux répétitions.', minor: true, j: [] },
};
export const ANALYZERS = {
  squat: {
    nom: 'Squat', mesure: 'Genou', kind: 'reps', view: 'profil', needs: ['shoulder', 'hip', 'knee', 'ankle'],
    dir: 'down', rest: 155, start: 142, work: 100, eccFirst: true, descend: 0.1,
    pose: (f) => f.torsoLean < 50 && f.haut > 0.5 * f.torso,
    metric: (f, s, cal, P) => (P.uneJambe ? Math.min(...f.knee) : f.view === 'face' ? (f.knee[0] + f.knee[1]) / 2 : f.knee[s]),
    frame(f, s, m, P) {
      const out = [];
      if (f.view !== 'face' && m < 125 && f.torsoLean > (P.lean || 56)) out.push('buste');
      if (f.view === 'face' && m < 135) {
        const kS = Math.abs(f.P(25).x - f.P(26).x), aS = Math.abs(f.P(27).x - f.P(28).x);
        if (kS < aS * 0.72) out.push('valgus');
      }
      return out;
    },
    end(r, P) { return r.ecc < (P.minEcc || 1.4) ? ['tempo'] : []; },
    faults: {
      partiel: { msg: 'Pas assez bas : vise les cuisses parallèles au sol.', j: ['hip', 'knee'] },
      buste: { msg: 'Ton buste plonge : garde la poitrine haute et le regard devant.', j: ['shoulder', 'hip'] },
      valgus: { msg: 'Tes genoux rentrent vers l’intérieur : pousse-les vers l’extérieur.', j: ['knee'] },
      tempo: { msg: 'Descente trop rapide : prends 3 secondes pour descendre.', minor: true, j: [] },
    },
  },
  lunge: {
    nom: 'Fente', mesure: 'Genou', kind: 'reps', view: 'profil', needs: ['shoulder', 'hip', 'knee', 'ankle'],
    dir: 'down', rest: 150, start: 138, work: 105, eccFirst: true, descend: 0.1,
    pose: (f) => f.torsoLean < 45 && f.haut > 0.5 * f.torso,
    // squat bulgare : le pied arrière est surélevé et son genou toujours plié, on suit la jambe posée au sol
    metric: (f, s, cal, P) => (P.bulgare ? f.knee[f.P(27).y > f.P(28).y ? 0 : 1] : Math.min(f.knee[0], f.knee[1])),
    frame(f, s, m, P) { return f.view !== 'face' && m < 125 && f.torsoLean > (P.lean || 35) ? ['buste'] : []; },
    end(r, P) { return r.ecc < (P.minEcc || 1.25) ? ['tempo'] : []; },
    faults: {
      partiel: { msg: 'Descends plus : le genou arrière doit frôler le sol.', j: ['knee'] },
      buste: { msg: 'Garde le buste plus droit.', j: ['shoulder', 'hip'] },
      tempo: { msg: 'Contrôle la descente, sans te laisser tomber.', minor: true, j: [] },
    },
  },
  rdl: {
    nom: 'Charnière de hanche', mesure: 'Hanche', kind: 'reps', view: 'profil', needs: ['shoulder', 'hip', 'knee'],
    dir: 'down', rest: 160, start: 150, work: 115, eccFirst: true,
    pose: (f) => f.torsoLean < 45,
    metric: (f, s) => f.hipK[s],
    frame(f, s, m) { return m < 145 && f.knee[s] < 122 ? ['genoux'] : []; },
    end(r, P) { return r.ecc < (P.minEcc || 1.5) ? ['tempo'] : []; },
    faults: {
      partiel: { msg: 'Va plus loin : pousse les fesses en arrière jusqu’à sentir l’étirement derrière les cuisses.', j: ['hip'] },
      genoux: { msg: 'Tu plies trop les genoux, ça devient un squat : genoux presque fixes, ce sont les hanches qui reculent.', j: ['knee'] },
      tempo: { msg: 'Descends plus lentement, dos bien plat.', minor: true, j: [] },
    },
  },
  bridge: {
    nom: 'Pont / hip thrust', mesure: 'Hanche', kind: 'reps', view: 'profil', needs: ['shoulder', 'hip', 'knee'],
    dir: 'up', rest: 143, start: 147, work: 164, eccFirst: false,
    pose: (f) => f.torsoLean > 35,
    setup(P) { if (P.thrust) { this.rest = 135; this.start = 145; } },
    metric: (f, s) => f.hipK[s],
    frame(f, s, m) {
      if (m < 140) return [];
      const sh = f.P(f.idx('shoulder', s)), hp = f.P(f.idx('hip', s)), kn = f.P(f.idx('knee', s));
      const floor = { x: hp.x, y: hp.y + 1 };
      return sideOffset(hp, sh, kn, floor) < -0.08 ? ['cambre'] : [];
    },
    end(r, P, f, s) {
      const out = [];
      if (r.reached && r.holdWork < (P.pause || 0.6)) out.push('pause');
      if (r.kneeAtPeak > 125) out.push('pieds_loin');
      else if (r.kneeAtPeak && r.kneeAtPeak < 60) out.push('pieds_pres');
      return out;
    },
    faults: {
      partiel: { msg: 'Monte plus haut : épaules, hanches et genoux alignés.', j: ['hip'] },
      cambre: { msg: 'Tu cambres le bas du dos : rentre les côtes et serre les fesses.', j: ['hip', 'shoulder'] },
      pause: { msg: 'Marque une vraie pause en haut en serrant les fesses.', minor: true, j: [] },
      pieds_loin: { msg: 'Rapproche un peu tes pieds de tes fesses.', minor: true, j: ['ankle'] },
      pieds_pres: { msg: 'Éloigne un peu tes pieds.', minor: true, j: ['ankle'] },
    },
  },
  pushup: {
    nom: 'Pompes', mesure: 'Coude', kind: 'reps', view: 'profil', needs: ['shoulder', 'elbow', 'wrist', 'hip', 'ankle'],
    dir: 'down', rest: 148, start: 135, work: 95, eccFirst: true,
    pose: (f, P) => P.mur || f.torsoLean > (P.incline ? 14 : 28), // debout, plier les bras n'est pas une pompe
    setup(P) { if (P.knees) this.needs = ['shoulder', 'elbow', 'wrist', 'hip', 'knee']; },
    metric: (f, s) => f.elbow[s],
    frame(f, s, m, P) {
      const line = P.knees ? f.hipK[s] : f.hipA[s];
      if (line >= 152) return [];
      const sh = f.P(f.idx('shoulder', s)), hp = f.P(f.idx('hip', s));
      const ft = f.P(f.idx(P.knees ? 'knee' : 'ankle', s)), wr = f.P(f.idx('wrist', s));
      return sideOffset(hp, sh, ft, wr) > 0 ? ['bassin'] : ['fesses'];
    },
    end(r, P) { return r.ecc < (P.minEcc || 1.25) ? ['tempo'] : []; },
    faults: {
      partiel: { msg: 'Descends plus bas : la poitrine près du sol (ou du support).', j: ['elbow'] },
      bassin: { msg: 'Ton bassin s’affaisse : serre les abdos et les fesses.', j: ['hip'] },
      fesses: { msg: 'Fesses trop hautes : aligne ton corps comme une planche.', j: ['hip'] },
      tempo: { msg: 'Descente trop rapide : 3 secondes pour descendre.', minor: true, j: [] },
    },
  },
  row: {
    nom: 'Rowing', mesure: 'Coude', kind: 'reps', view: 'profil', needs: ['shoulder', 'elbow', 'wrist', 'hip'],
    dir: 'down', rest: 145, start: 130, work: 90, eccFirst: false,
    pose: (f, P) => !P.hinge || f.torsoLean > 18,
    metric: (f, s) => f.elbow[s],
    frame(f, s, m, P) {
      if (P.hinge) return f.torsoLean < (P.minLean || 30) - 5 ? ['penche'] : [];
      return f.vis('ankle', s) > 0.5 && f.hipA[s] < 150 ? ['gainage'] : [];
    },
    end(r, P) {
      const out = [];
      if (P.hinge && r.leanRange > 18) out.push('elan');
      if (r.ecc < 1.0) out.push('tempo');
      return out;
    },
    faults: {
      partiel: { msg: 'Tire plus haut : le coude doit dépasser ton dos.', j: ['elbow'] },
      penche: { msg: 'Penche-toi davantage : buste vers 45°, dos plat.', j: ['shoulder', 'hip'] },
      elan: { msg: 'Ton buste bouge : reste immobile, seuls les bras travaillent.', j: ['shoulder', 'hip'] },
      gainage: { msg: 'Garde le corps gainé et aligné.', j: ['hip'] },
      tempo: { msg: 'Redescends lentement, contrôle la charge.', minor: true, j: [] },
    },
  },
  press: {
    nom: 'Développé épaules', mesure: 'Coude', kind: 'reps', view: 'face', needs: ['shoulder', 'elbow', 'wrist'], both: true,
    dir: 'up', rest: 115, start: 128, work: 158, eccFirst: false,
    metric: (f) => (f.elbow[0] + f.elbow[1]) / 2,
    frame(f) { return Math.abs(f.elbow[0] - f.elbow[1]) > 35 ? ['asym'] : []; },
    end(r) {
      const out = [];
      if (r.reached && r.armAtPeak && r.armAtPeak < 130) out.push('axe');
      if (r.ecc < 1.0) out.push('tempo');
      return out;
    },
    faults: {
      partiel: { msg: 'Tends complètement les bras au-dessus de la tête.', j: ['elbow'] },
      asym: { msg: 'Pousse les deux bras en même temps.', minor: true, j: ['wrist'] },
      axe: { msg: 'Pousse vers le plafond, pas devant toi.', j: ['elbow'] },
      tempo: { msg: 'Redescends plus lentement.', minor: true, j: [] },
    },
  },
  pike: {
    nom: 'Pompes piquées', mesure: 'Coude', kind: 'reps', view: 'profil', needs: ['shoulder', 'elbow', 'wrist', 'hip'],
    dir: 'down', rest: 150, start: 135, work: 105, eccFirst: true,
    pose: (f) => f.ms.y > f.mh.y - 0.55 * f.torso,
    metric: (f, s) => f.elbow[s],
    frame(f, s) { return f.vis('ankle', s) > 0.4 && f.hipA[s] > 135 ? ['hanches'] : []; },
    end(r) { return r.ecc < 1.25 ? ['tempo'] : []; },
    faults: {
      partiel: { msg: 'Descends plus : la tête doit aller vers le sol.', j: ['elbow'] },
      hanches: { msg: 'Garde les fesses hautes : forme un V inversé.', j: ['hip'] },
      tempo: { msg: 'Descente plus lente.', minor: true, j: [] },
    },
  },
  lateral: {
    nom: 'Élévations latérales', mesure: 'Bras', kind: 'reps', view: 'face', needs: ['shoulder', 'elbow', 'hip'], both: true,
    dir: 'up', rest: 30, start: 40, work: 72, eccFirst: false,
    metric: (f) => (f.arm2[0] + f.arm2[1]) / 2,
    frame(f, s, m, P, st) {
      const out = [];
      if (m > 112) out.push('haut'); // 90° = hauteur d'épaules, on ne dit rien tant que ce n'est pas net
      if (Math.abs(f.arm2[0] - f.arm2[1]) > 25) out.push('asym');
      const earSh = (f.P(11).y - f.P(7).y + f.P(12).y - f.P(8).y) / 2;
      if (st.base?.earSh && m > 50 && earSh < st.base.earSh * 0.62) out.push('shrug');
      return out;
    },
    onReady(f, st) { st.base = { earSh: (f.P(11).y - f.P(7).y + f.P(12).y - f.P(8).y) / 2 }; },
    end(r) { return r.ecc < 1.2 ? ['tempo'] : []; },
    faults: {
      partiel: { msg: 'Monte jusqu’à hauteur d’épaules.', j: ['elbow'] },
      haut: { msg: 'Un peu trop haut : arrête-toi à hauteur d’épaules.', minor: true, part: 0.1, j: ['elbow'] },
      asym: { msg: 'Monte les deux bras à la même hauteur.', minor: true, j: ['wrist'] },
      shrug: { msg: 'Ne hausse pas les épaules vers les oreilles.', minor: true, part: 0.35, j: ['shoulder'] },
      tempo: { msg: 'Redescends en 3 secondes.', minor: true, j: [] },
    },
  },
  curl: {
    nom: 'Curl biceps', mesure: 'Coude', kind: 'reps', view: 'face', needs: ['shoulder', 'elbow', 'wrist', 'hip'],
    dir: 'down', rest: 135, start: 118, work: 75, near: 18, eccFirst: false,
    // chaque bras est suivi : deux bras ensemble = 1 répétition, un bras après l'autre = une moitié chacun
    metric: (f, s, cal) => {
      if (f.view === 'profil') { f.bras = null; return f.elbow[s]; }
      f.bras = [curlAngle(f, 0, cal), curlAngle(f, 1, cal)];
      return Math.min(...f.bras);
    },
    frame(f, s, m) {
      const arm = f.view === 'profil' ? f.arm2[s] : Math.min(f.arm3[0], f.arm3[1]);
      return m < 110 && arm > 45 ? ['coudes'] : [];
    },
    end(r, P) {
      const out = [];
      if (r.leanRange > 15) out.push('elan');
      if (r.ecc < (P.minEcc || 1.5)) out.push('tempo');
      return out;
    },
    faults: {
      partiel: { msg: 'Monte les mains vers les épaules, au-delà de 90°.', j: ['elbow'] },
      coudes: { msg: 'Garde les coudes collés au corps.', part: 0.35, j: ['elbow'] },
      elan: { msg: 'Ne balance pas le buste.', j: ['shoulder', 'hip'] },
      tempo: { msg: 'Redescends plus lentement (3 secondes).', minor: true, j: [] },
    },
  },
  dips: {
    nom: 'Dips', mesure: 'Coude', kind: 'reps', view: 'profil', needs: ['shoulder', 'elbow', 'wrist'],
    dir: 'down', rest: 146, start: 134, work: 105, eccFirst: true,
    metric: (f, s) => f.elbow[s],
    // « trop bas » seulement si les épaules passent nettement sous les coudes ET que le coude est bien fermé
    frame: (f, s, m) => (m < 80 && f.upper[s] < -20 ? ['profond'] : []),
    end(r) { return r.ecc < 1.25 ? ['tempo'] : []; },
    faults: {
      partiel: { msg: 'Descends jusqu’à 90° aux coudes.', j: ['elbow'] },
      profond: { msg: 'Tes épaules passent sous tes coudes : arrête-toi un peu plus haut (90°).', part: 0.12, j: ['shoulder'] },
      tempo: { msg: 'Descente plus lente.', minor: true, j: [] },
    },
  },
  plank: {
    nom: 'Gainage', kind: 'hold', view: 'profil', needs: ['shoulder', 'hip', 'ankle'],
    setup(P) { if (P.knees) this.needs = ['shoulder', 'hip', 'knee']; },
    check(f, s, P) {
      const line = P.knees ? f.hipK[s] : f.hipA[s];
      if (f.torsoLean < 50) return { ok: false, faults: ['position'] };
      if (line >= 153) return { ok: true, faults: [] };
      const sh = f.P(f.idx('shoulder', s)), hp = f.P(f.idx('hip', s));
      const ft = f.P(f.idx(P.knees ? 'knee' : 'ankle', s)), el = f.P(f.idx('elbow', s));
      return { ok: false, faults: [sideOffset(hp, sh, ft, el) > 0 ? 'bassin' : 'fesses'] };
    },
    faults: {
      position: { msg: 'Mets-toi en position de planche (de profil face caméra).', j: [] },
      bassin: { msg: 'Ton bassin tombe : serre les fesses et rentre le nombril.', j: ['hip'] },
      fesses: { msg: 'Fesses trop hautes : aligne-toi.', j: ['hip'] },
    },
  },
};

const TOL = { strict: -6, normal: 0, tolerant: 10 };
const MARGE = { strict: 4, normal: 12, tolerant: 16 };
const CONNECTIONS = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [28, 30], [29, 31], [30, 32], [27, 31], [28, 32]];

// ───────────── Composant caméra ─────────────
export class CameraCoach {
  constructor(opts = {}) {
    this.opts = opts;
    this.placer = false; this.cadreFait = false;
    this.el = document.createElement('div');
    this.el.className = 'cam';
    this.el.innerHTML = `
      <div class="cam-stage">
        <video playsinline muted></video>
        <canvas></canvas>
        <div class="cam-hud">
          <div class="cam-count"><span class="n">0</span><span class="t"></span></div>
          <div class="cam-status">Caméra éteinte</div>
        </div>
        <div class="cam-cue"></div>
        <div class="cam-place" hidden></div>
        <div class="cam-overlay"></div>
      </div>
      <div class="cam-bar">
        <div class="cam-angle"></div>
        <div class="cam-reps"></div>
        <div class="cam-score"></div>
      </div>`;
    this.video = this.el.querySelector('video');
    this.canvas = this.el.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.$n = this.el.querySelector('.cam-count .n');
    this.$t = this.el.querySelector('.cam-count .t');
    this.$status = this.el.querySelector('.cam-status');
    this.$cue = this.el.querySelector('.cam-cue');
    this.$overlay = this.el.querySelector('.cam-overlay');
    this.$reps = this.el.querySelector('.cam-reps');
    this.$angle = this.el.querySelector('.cam-angle');
    this.$score = this.el.querySelector('.cam-score');
    this.$place = this.el.querySelector('.cam-place');
    this.$place.onclick = () => this.finPlacement();
    this.running = false;
    this.voulue = false;   // la caméra doit tourner : si elle s'arrête toute seule, on la relance
    this.demarrage = null; this.gen = 0; this.essais = 0; this.echecs = 0; this.vuA = 0;
    this.$overlay.addEventListener('click', () => { if (this.$overlay.dataset.relance) this.relancer(true); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && this.voulue) { this.vuA = performance.now(); this.essais = 0; this.reveiller(); } });
    this.paused = false;
    this.tolerance = opts.tolerance || 'normal';
    this.a = null;
    this.reset();
  }

  attach(container) { container.appendChild(this.el); this.vuA = performance.now(); if (this.running) this.reveiller(); }

  /** En pause (repos, pause eau, animation) : plus d'image ni de calcul, la batterie souffle. */
  get paused() { return this._pause; }
  set paused(v) {
    v = !!v; if (v === this._pause) return; this._pause = v;
    this.stream?.getVideoTracks().forEach((t) => { t.enabled = !v; });
    if (v) { this.video.pause(); this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); if (this.running) this.status('En pause'); this.lastT = null; }
    else { this.vuA = performance.now(); this.reveiller(); }
  }
  reveiller() { if (this.running && !this._pause) { if (this.video.paused) this.video.play().catch(() => {}); if (this.$status.textContent === 'En pause') this.status('Place-toi dans le champ de la caméra', 'warn'); } }


  /** Configure l'exercice analysé. */
  setExercise(exId, { target = 0, side = false, deja = 0, onRep, onTarget, onHold } = {}) {
    const ex = byId[exId];
    this.ex = ex;
    this.target = target;
    this.side = side;
    this.onRep = onRep; this.onTarget = onTarget; this.onHold = onHold;
    if (!ex?.cam) { this.a = null; this.reset(); this.overlay('Pas d’analyse caméra pour cet exercice — suis les consignes écrites.'); return false; }
    const base = ANALYZERS[ex.cam.a];
    this.P = { ...(ex.cam.p || {}) };
    this.a = Object.assign(Object.create(base), { needs: [...base.needs], faults: { ...COMMUNES, ...base.faults } });
    this.a.rest = base.rest; this.a.start = base.start; this.a.work = this.P.work || base.work;
    if (base.setup) base.setup.call(this.a, this.P);
    if (this.a.kind === 'reps') {
      const tol = TOL[this.tolerance] || 0;
      this.a.work = this.a.dir === 'down' ? this.a.work + tol : this.a.work - tol;
      // seuils orientés : le mouvement va toujours de REST (haut) vers WORK (bas)
      const d = this.a.dir === 'down' ? 1 : -1, REST = this.a.rest * d, WORK = this.a.work * d;
      const marge = this.tolerance === 'strict' ? MARGE.strict : Math.max(base.near || 0, MARGE[this.tolerance] || 12);
      this.lim = { d, REST, START: this.a.start * d, WORK, NEAR: WORK + Math.min(marge, 0.3 * (REST - WORK)) };
    }
    if (!this.$overlay.dataset.relance) this.overlay('');
    this.reset();
    if (deja) { this.count = deja; this.$n.textContent = String(deja); } // série reprise en cours de route
    return true;
  }

  reset() {
    this.st = { phase: 'idle', rep: null, base: null, haut: null, leg: null };

    this.count = 0; this.partials = 0; this.reps = []; this.faultCount = {};
    this.holdGood = 0; this.holdTotal = 0; this.lastT = null;
    this.goodStreak = 0; this.half = 0; this.hist = []; this.vue = null; this.vueDepuis = null; this.perdu = null; this.readyAt = 0; this.targetFired = false; this.announcedReady = false;
    this.smooth = {}; this.samples = {}; this.cal = []; this.missingSince = null; this.viewWarnAt = 0;
    this.sideLock = null; this.sideSince = null; this.badSince = null; this.angleAt = 0;
    if (this.$angle) this.$angle.textContent = '';
    if (this.$n) { this.$n.textContent = '0'; this.$t.textContent = this.target ? `/ ${this.target * (this.side ? 2 : 1)}` : ''; this.$reps.innerHTML = ''; this.$score.textContent = ''; this.cue(''); }
  }

  summary() {
    const good = this.reps.filter((r) => r.q === 'good').length;
    const ok = this.reps.filter((r) => r.q === 'ok').length;
    const total = this.reps.length;
    const top = Object.entries(this.faultCount).sort((a, b) => b[1] - a[1]).slice(0, 2)
      .map(([k, n]) => ({ k, n, msg: this.a?.faults?.[k]?.msg }));
    return { count: this.count, partials: this.partials, good, ok, total, score: total ? (good + ok * 0.5) / total : null, top, holdGood: Math.round(this.holdGood) };
  }

  overlay(txt, relance = false) { this.$overlay.textContent = txt; this.$overlay.dataset.relance = relance ? '1' : ''; this.$overlay.style.display = txt ? 'flex' : 'none'; }
  status(txt, lvl = '') { this.$status.textContent = txt; this.$status.dataset.lvl = lvl; }
  cue(txt, lvl = '') { this.$cue.textContent = txt; this.$cue.dataset.lvl = lvl; this.$cue.style.opacity = txt ? 1 : 0; }

  /** Démarre la caméra. Plusieurs appels en même temps partagent le même démarrage. */
  start() {
    this.voulue = true; this.veiller();
    if (this.running) { this.reveiller(); return Promise.resolve(true); }
    if (!this.demarrage) { const d = this.demarrer().finally(() => { if (this.demarrage === d) this.demarrage = null; }); this.demarrage = d; }
    return this.demarrage;
  }

  async demarrer() {
    const gen = ++this.gen, annule = () => gen !== this.gen || !this.voulue;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      const msg = 'Sur téléphone, la caméra a besoin de la connexion sécurisée : touche « Activer la caméra du téléphone » ci-dessous.';
      this.voulue = false;
      this.status('Caméra indisponible ici', 'bad');
      this.overlay(msg);
      window.dispatchEvent(new CustomEvent('coach:needsecure'));
      return false;
    }
    this.status('Démarrage de la caméra…');
    const flux = navigator.mediaDevices.getUserMedia({
      // 640 × 480 suffit au modèle (il réduit l'image à 256 pixels) et demande bien moins à la batterie
      video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 20, max: 30 }, facingMode: 'user' }, audio: false,
    });
    try {
      const [lm, stream] = await Promise.all([delai(loadLandmarker(this.leger ? 'lite' : this.opts.quality), 60000, 'modele'), delai(flux, 30000, 'camera')]);
      if (annule()) { stream.getTracks().forEach((t) => t.stop()); return false; }
      this.lm = lm; this.stream = stream;
      stream.getVideoTracks().forEach((t) => { t.enabled = !this._pause; });
      this.video.srcObject = stream;
      if (!this._pause) await delai(this.video.play(), 6000, 'lecture').catch((e) => console.warn('lecture', e)); // la surveillance réessaiera
      if (annule()) return false;
      this.running = true; this.echecs = 0; this.ms = []; this.vuA = performance.now();
      this.overlay(this.a || !this.ex ? '' : 'Pas d’analyse caméra pour cet exercice — suis les consignes écrites.');
      this.status(this._pause ? 'En pause' : 'Place-toi dans le champ de la caméra', 'warn');
      this.loop();
      return true;
    } catch (e) {
      flux.then((x) => { if (this.stream !== x) x.getTracks().forEach((t) => t.stop()); }, () => {});
      if (annule()) return false;
      console.error(e);
      const refus = e?.name === 'NotAllowedError', aucune = e?.name === 'NotFoundError';
      if (refus || aucune) this.voulue = false; // inutile d'insister sans toi
      this.status('Caméra arrêtée', 'bad');
      this.overlay(refus ? 'Accès caméra refusé. Autorise la caméra pour ce site, puis touche ici pour réessayer.'
        : aucune ? 'Aucune caméra trouvée. Touche ici pour réessayer.'
        : 'La caméra n’a pas démarré. Touche ici pour réessayer (Internet est nécessaire la première fois).', true);
      return false;
    }
  }

  /** Coupe le flux sans perdre le compte des répétitions. */
  couper() {
    this.gen++; this.running = false; this.demarrage = null;
    cancelAnimationFrame(this.raf);
    if (this.rvfc) this.video.cancelVideoFrameCallback?.(this.rvfc); this.rvfc = 0;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  stop() {
    this.voulue = false; clearInterval(this.veille); this.veille = null; this.essais = 0;
    this.couper(); this.overlay('');
    this.finPlacement();
    this.status('Caméra éteinte');
  }

  /** Relance la caméra (à la main ou toute seule) en gardant l'exercice et les répétitions déjà comptées. */
  relancer(main = false) {
    if (main) { this.essais = 0; if (modelePerdu()) fermerModele(); }
    this.couper();
    if (this.st.phase === 'moving') { this.st.phase = 'idle'; this.st.rep = null; }
    this.lastT = null; this.lastVT = null; this.smooth = {}; this.samples = {};
    const r = this.start(); this.status('Je relance la caméra…', 'warn');
    return r;
  }

  /** Surveillance : toutes les secondes, vérifie que des images arrivent et que l'analyse répond. */
  veiller() {
    if (this.veille) return;
    this.essais = 0; this.veille = setInterval(() => this.controle(), 1000);
  }
  controle() {
    if (!this.voulue || this._pause || document.hidden || this.demarrage) { this.controleA = 0; return; }
    const now = performance.now();
    if (now - (this.controleA || now) > 1900) this.vuA = now; // l'appareil était juste occupé (premier calcul long) : ce n'est pas une panne
    this.controleA = now;
    const sec = (now - this.vuA) / 1000;
    if (this.running && sec < 1.5 && !modelePerdu() && this.echecs < 5) { if (this.essais && now - this.relanceA > 15000) this.essais = 0; return; }
    const piste = this.stream?.getVideoTracks()[0];
    const morte = !this.running || !piste || piste.readyState === 'ended';
    if (this.running && !morte && (modelePerdu() || this.echecs >= 5)) { // l'analyse a planté, la caméra va bien
      if (this.echecs >= 5 && this.rechargeA && now - this.rechargeA < 60000) surCPU = true;
      this.rechargeA = now; this.echecs = 0; this.status('Je relance l’analyse…', 'warn'); fermerModele();
      const gen = this.gen, d = delai(loadLandmarker(this.leger ? 'lite' : this.opts.quality), 30000, 'modele')
        .then((lm) => { if (gen === this.gen) { this.lm = lm; this.vuA = performance.now(); } return true; }, (e) => { console.error(e); this.echecs = 5; return false; })
        .finally(() => { if (this.demarrage === d) this.demarrage = null; });
      this.demarrage = d; return;
    }
    if (!morte && sec < 5) { if (this.video.paused) this.video.play().catch(() => {}); return; }
    // plus d'image : trois relances rapprochées, puis une toutes les 15 s, et toujours la possibilité de toucher l'écran
    if (this.essais >= 3) this.overlay('La caméra ne répond plus. Touche ici pour la relancer : tes répétitions sont gardées.', true);
    if (this.relanceA && now - this.relanceA < (this.essais < 3 ? 3000 : 15000)) return;
    this.essais++; this.relanceA = now; this.relancer();
  }

  /** Attend la prochaine image de la caméra (sans réveiller l'appareil pour rien). */
  suivante() {
    if (!this.running) return;
    if (this.video.requestVideoFrameCallback) this.rvfc = this.video.requestVideoFrameCallback(() => { this.rvfc = 0; this.loop(); });
    else this.raf = requestAnimationFrame(() => this.loop());
  }

  loop() {
    if (!this.running) return;
    this.suivante();
    const v = this.video, t0 = performance.now();
    if (this._pause || v.readyState < 2 || v.currentTime === this.lastVT) return;
    this.vuA = t0;
    // Cadence : ~12 images/s en mouvement, 8 au repos, 4 quand il n'y a personne. Plus lent si l'appareil peine.
    const gap = Math.max(this.perdu && t0 / 1000 - this.perdu > 3 ? 240 : this.st.phase === 'moving' || this.a?.kind === 'hold' ? 78 : 115, (this.duree || 0) * 1.6);
    if (t0 - (this.calculA || 0) < gap - 12) return;
    this.calculA = t0; this.lastVT = v.currentTime;
    if (this.canvas.width !== v.videoWidth) { this.canvas.width = v.videoWidth; this.canvas.height = v.videoHeight; }
    if (modelePerdu()) return;
    let res;
    try { res = this.lm.detectForVideo(v, t0); this.echecs = 0; } catch (e) { if (!this.echecs++) console.warn('analyse', e); return; }
    this.vuA = performance.now();
    this.allure(this.vuA - t0);
    this.process(res, t0 / 1000);
  }

  /** Mesure la vitesse de l'analyse. Modèle précis trop lent : on passe au léger, sans couper la caméra. */
  allure(ms) {
    const m = (this.ms = this.ms || []); m.push(ms);
    if (m.length < 45) return;
    const med = m.slice(15).sort((a, b) => a - b)[15]; this.ms = []; this.duree = Math.min(med, 200);
    if (med < 110 || this.leger || this.opts.quality !== 'full') return;
    this.leger = true; const gen = this.gen;
    loadLandmarker('lite').then((lm) => { if (gen === this.gen) this.lm = lm; }).catch(() => {});
  }

  /** Filtre : médiane sur ~0,15 s (élimine les sauts d'une image) puis lissage indépendant du nombre d'images/s. */
  filter(key, val, t, dt, tau = 0.06) {
    const q = (this.samples[key] = (this.samples[key] || []).filter((x) => t - x.t < 0.17));
    q.push({ t, v: val });
    const sorted = q.map((x) => x.v).sort((a, b) => a - b), n = sorted.length;
    const med = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    const prev = this.smooth[key];
    return (this.smooth[key] = prev == null ? med : prev + (1 - Math.exp(-(dt || 0.033) / tau)) * (med - prev));
  }

  seuils() {
    const { REST, START, WORK } = this.lim, h = this.st.haut;
    if (h == null || h - 5 >= REST) return { REST, START };
    const r = Math.max(h - 5, WORK + 0.45 * (REST - WORK));
    return { REST: r, START: Math.min(START, r - 9) };
  }

  /** Après l'animation de placement : guide jusqu'à ce que tout le corps soit bien cadré. */
  verifier() { this.placer = true; this.cadreFait = false; this.cadreOk = 0; this.cadreMal = null; this.bandeau('Mets-toi en place, je vérifie…'); }
  finPlacement() { this.placer = false; clearTimeout(this.placeT); this.$place.hidden = true; }
  bandeau(txt, ok) {
    if (this.$place.textContent !== txt) this.$place.textContent = txt;
    this.$place.dataset.ok = ok ? '1' : ''; this.$place.hidden = false;
    if (ok) { clearTimeout(this.placeT); this.placeT = setTimeout(() => this.finPlacement(), 1600); }
  }
  conseil(txt) { if (this.placer && !this.cadreFait) this.bandeau(txt); }

  /** Contrôle du cadrage pendant la mise en place : corps entier, bonne distance, bonne orientation. */
  cadrage(f, s, lm, t) {
    if (!this.placer || this.cadreFait) return;
    const a = this.a, vus = (n) => (a.both ? Math.min(f.vis(n, 0), f.vis(n, 1)) : Math.max(f.vis(n, 0), f.vis(n, 1)));
    const pts = [0, ...a.needs.flatMap((n) => J[n])].map((i) => lm[i]);
    const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x)), y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
    const couche = f.torsoLean > 55, taille = Math.max(x1 - x0, y1 - y0), manque = a.needs.filter((n) => vus(n) < 0.5);
    let txt = '';
    if (x1 - x0 > 0.96 || y1 - y0 > 0.96) txt = 'Tu es trop près : recule un peu.';
    else if (y1 > 1) txt = `Le bas de ton corps sort de l’image : recule ou incline ${APPAREIL} vers le bas.`;
    else if (y0 < 0.01) txt = `Ta tête sort de l’image : recule ou incline ${APPAREIL} vers le haut.`;
    else if (x0 < 0.01 || x1 > 0.99) txt = 'Tu sors sur le côté : recentre-toi.';
    else if (taille < 0.28) txt = 'Tu es trop loin : rapproche-toi.';
    else if (manque.length) txt = `Je ne vois pas bien tes ${manque.map((m) => NOMS[m]).join(' et ')} : dégage la vue ou allume la lumière.`;
    else if (a.view === 'profil' && f.view === 'face' && f.tour < 40) txt = couche ? `Tourne-toi : ton corps doit être en travers de l’image, pas pointé vers ${APPAREIL}.` : `Tourne-toi d’un quart de tour : ${APPAREIL} doit te voir de côté.`;
    else if (a.view === 'face' && f.view === 'profil') txt = `Tourne-toi face à ${APPAREIL}.`;
    if (txt) { this.cadreOk = 0; this.cadreMal = this.cadreMal ?? t; if (t - this.cadreMal > 0.4) this.bandeau(txt); return; }
    this.cadreMal = null; this.cadreOk = this.cadreOk || t;
    if (t - this.cadreOk > 0.9) { this.cadreFait = true; this.bandeau('Parfait, je te vois bien ✔', true); }
  }

  /** Côté analysé : gardé pendant toute la répétition (en changer en plein mouvement faussait le compte). */
  pickSide(f, needs, t) {
    const score = (s) => Math.min(...needs.map((n) => f.vis(n, s)));
    const best = score(0) >= score(1) ? 0 : 1;
    if (this.sideLock == null) this.sideLock = best;
    else if (best !== this.sideLock && this.st.phase !== 'moving' && score(best) - score(this.sideLock) > 0.12) {
      this.sideSince = this.sideSince ?? t;
      if (t - this.sideSince > 0.4) { this.sideLock = best; this.sideSince = null; this.smooth = {}; this.samples = {}; }
    } else this.sideSince = null;
    return this.sideLock;
  }

  process(res, t) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const lm = res?.landmarks?.[0], lw = res?.worldLandmarks?.[0];
    const dt = this.lastT ? Math.min(0.2, t - this.lastT) : 0;
    this.lastT = t;
    if (!lm || !lw) {
      this.perdu = this.perdu ?? t;
      // un trou d'une fraction de seconde ne casse pas la répétition en cours
      if (t - this.perdu > 0.6) { this.status('Je ne te vois pas : place-toi dans le champ', 'warn'); this.conseil('Je ne te vois pas : mets-toi à la place montrée.'); }
      if (t - this.perdu > 1.5) { this.st.phase = 'idle'; this.st.rep = null; this.sideLock = null; this.smooth = {}; this.samples = {}; }
      return;
    }
    this.perdu = null;
    const a = this.a;
    if (!a) { this.draw(lm, []); this.status('Analyse non disponible pour cet exercice', ''); return; }

    const ar = this.canvas.width / this.canvas.height || 16 / 9;
    const f = features(lm, lw, ar);
    // l'orientation ne change pas en plein mouvement, ni sur une seule image : sinon la mesure sauterait
    if (this.vue == null || f.view === this.vue) { this.vue = f.view; this.vueDepuis = null; }
    else if (this.st.phase !== 'moving' && t - (this.vueDepuis = this.vueDepuis ?? t) > 0.35) { this.vue = f.view; this.vueDepuis = null; }
    f.view = this.vue;
    const s = this.pickSide(f, a.needs, t);
    this.cadrage(f, s, lm, t);
    // Visibilité
    const missing = a.needs.filter((n) => (a.both ? Math.min(f.vis(n, 0), f.vis(n, 1)) : f.vis(n, s)) < (n === 'wrist' ? 0.35 : 0.45));
    if (missing.length) {
      this.missingSince = this.missingSince ?? t;
      if (t - this.missingSince > 0.6) {
        const txt = `Je ne vois pas bien tes ${missing.map((m) => NOMS[m]).join(', ')} : recule ou ajuste ${APPAREIL}`;
        this.status(txt, 'warn');
      }
      if (t - this.missingSince > 1.5) { this.st.phase = 'idle'; this.st.rep = null; this.sideLock = null; }
      this.draw(lm, []);
      return;
    }
    this.missingSince = null;
    // Orientation
    if (a.view === 'profil' && f.view === 'face' && f.tour < 35 && this.ex.cam.a !== 'squat' && this.st.phase !== 'moving') {
      if (t - this.viewWarnAt > 1.2) this.status('Tourne-toi de PROFIL par rapport à la caméra', 'warn');
      this.draw(lm, []);
      return;
    }
    if (a.view === 'face' && f.view === 'profil' && a.both) {
      this.status('Mets-toi FACE à la caméra', 'warn');
      this.draw(lm, []);
      return;
    }

    if (a.kind === 'hold') return this.processHold(f, s, lm, t, dt);

    const m = this.filter('m', a.metric(f, s, this.cal, this.P), t, dt);
    const lean = this.filter('lean', f.torsoLean, t, dt);
    const { d, WORK, NEAR } = this.lim;
    const v = m * d;
    const st = this.st;
    // Seuils personnels : si tu ne tends pas complètement (souplesse, angle de la caméra), le départ s'adapte à toi.
    const { REST, START } = this.seuils();
    if (f.bras) f.bras = f.bras.map((x, i) => this.filter('b' + i, x, t, dt) * d);
    if (a.descend) f.haut = this.filter('haut', f.haut, t, dt);
    const enPose = !a.pose || a.pose(f, this.P);
    let frameFaults = [];
    if (t - this.angleAt > 0.15) { this.angleAt = t; this.$angle.textContent = `${a.mesure} ${Math.round(m)}° · objectif ${Math.round(a.work)}°`; }
    const newRep = (debut = t) => ({ t0: t, debut, peak: v, peakRaw: m, tPeak: t, ref: v, back: v, holdWork: 0, chute: 0, pieds: [f.P(27), f.P(28)], pas: [0, 0], bras: [0, 1].map(() => Infinity), frames: 0, ft: {}, leanMin: lean, leanMax: lean });

    if (st.phase === 'idle') {
      // départ : soit la position complète, soit une position tenue sans bouger, assez loin du bas du mouvement
      this.hist = this.hist.filter((h) => t - h.t < 0.8); this.hist.push({ t, v });
      const vs = this.hist.map((h) => h.v).sort((x, y) => x - y), n = vs.length - 1;
      const calme = t - this.hist[0].t > 0.6 && vs[Math.round(n * 0.85)] - vs[Math.round(n * 0.15)] < 7;
      if (enPose && (v >= this.lim.REST || (calme && v >= WORK + 0.5 * (this.lim.REST - WORK)))) {
        st.phase = 'ready'; st.haut = v; st.leg = f.haut; this.readyAt = t; this.hist = []; a.onReady?.(f, st);
      }
      this.status('Mets-toi en position de départ', '');
    } else if (st.phase === 'ready') {
      if (!this.announcedReady) {
        this.announcedReady = true;
        this.status('Je te vois ✔ Tu peux commencer', 'good');
      }
      st.top = Math.max(st.top ?? v, v);
      st.haut = Math.max(st.haut ?? v, v);
      st.leg = st.leg == null || v > st.haut - 8 ? f.haut : st.leg;
      if (!enPose && v >= START) { st.phase = 'idle'; st.top = null; }
      else
      if (v > st.top - 6) st.leftTop = t;
      if (v < START) {
        st.phase = 'moving';
        st.rep = newRep(st.leftTop ?? t); // vrai début du geste, pour juger la vitesse
        st.top = null;
        this.status('…', '');
      } else if (this.target && this.count >= this.target * (this.side ? 2 : 1) && !this.targetFired && t - this.readyAt > 2.5) {
        this.targetFired = true;
        this.onTarget?.(this.summary());
      }
    } else if (st.phase === 'moving') {
      const r = st.rep;
      r.frames++;
      if (v < r.peak) { r.peak = v; r.peakRaw = m; r.back = v; r.kneeAtPeak = f.knee[s]; r.armAtPeak = Math.max(f.arm2[0], f.arm2[1], f.arm3[0], f.arm3[1]); }
      r.back = Math.max(r.back, v);
      // la pause en bas (ou en haut) ne compte pas dans la vitesse
      if (a.eccFirst ? v < r.ref - 4 : v < r.peak + 4) { r.tPeak = t; r.ref = v; }
      if (v <= WORK) r.holdWork += dt;
      if (a.descend && st.leg) r.chute = Math.max(r.chute, 1 - f.haut / st.leg);
      if (a.descend) r.pas = r.pas.map((x, i) => Math.max(x, dist2(f.P(27 + i), r.pieds[i]) / (st.leg || f.torso)));
      if (f.bras) r.bras = r.bras.map((x, i) => Math.min(x, f.bras[i]));
      r.leanMin = Math.min(r.leanMin, lean); r.leanMax = Math.max(r.leanMax, lean);
      frameFaults = a.frame ? a.frame(f, s, m, this.P, st) : [];
      for (const k of frameFaults) r.ft[k] = (r.ft[k] || 0) + dt;
      // on ne parle d'un défaut en direct que s'il dure
      this.badSince = frameFaults.length ? this.badSince ?? t : null;
      if (this.badSince != null && t - this.badSince > 0.3) {
        const fz = a.faults[frameFaults[0]];
        this.status(fz.msg, fz.minor ? 'warn' : 'bad');
      } else this.status(r.peak <= WORK ? 'Bien ✔' : (a.eccFirst ? 'Descends…' : 'Monte…'), r.peak <= WORK ? 'good' : '');
      const amp = REST - r.peak;
      if (v >= REST) { st.phase = 'ready'; this.readyAt = t; this.finishRep(r, t, f, s); }
      else if (r.peak <= NEAR && r.back - r.peak > 0.55 * amp && r.back - v > Math.max(10, 0.2 * amp)) {
        // nouvelle répétition entamée sans être revenu tout au départ : on compte quand même la précédente
        this.finishRep(r, t, f, s, true);
        st.rep = newRep();
      } else if (t - r.t0 > 20) { st.phase = 'idle'; st.rep = null; }
    }
    this.draw(lm, frameFaults.flatMap((k) => (a.faults[k]?.j || []).map((n) => f.idx(n, s))).concat(frameFaults.length && a.both ? frameFaults.flatMap((k) => (a.faults[k]?.j || []).map((n) => f.idx(n, 1 - s))) : []));
  }

  finishRep(r, t, f, s, retour = false) {
    const a = this.a, { WORK, NEAR } = this.lim, { REST } = this.seuils();
    const dur = t - r.t0;
    // petit ajustement de position : ce n'est pas une répétition ratée, on n'en parle pas
    if (dur < 0.4 || REST - r.peak < 0.5 * (REST - WORK)) return;
    // marcher plie les genoux sans faire descendre les hanches, ou en déplaçant les deux pieds : ce n'est pas une répétition
    if (a.descend && (r.chute < a.descend || Math.min(...r.pas) > 0.22)) return;
    r.reached = r.peak <= NEAR;
    r.t1 = t;
    r.leanRange = r.leanMax - r.leanMin;
    // on ne voit pas les tout premiers et derniers degrés du geste : durée remise à l'échelle
    const toWork = (r.tPeak - r.debut) * 1.35, back = (t - r.tPeak) * 1.6;
    r.ecc = a.eccFirst ? toWork : back;
    const faults = Object.entries(r.ft).filter(([k, sec]) => sec >= Math.max(0.3, (a.faults[k].part ?? 0.25) * dur)).map(([k]) => k);
    if (a.end && r.reached) for (const k of a.end(r, this.P, f, s)) if (!faults.includes(k)) faults.push(k);
    if (r.reached && r.peak > WORK) faults.push('presque');
    if (retour) faults.push('retour');
    faults.sort((x, y) => !!a.faults[x].minor - !!a.faults[y].minor); // le plus important d'abord
    let q;
    if (!r.reached) { faults.unshift('partiel'); q = 'bad'; }
    else if (faults.some((k) => !a.faults[k]?.minor)) q = 'bad';
    else if (faults.length) q = 'ok';
    else q = 'good';
    // un seul bras a travaillé : c'est une demi-répétition, on attend l'autre bras
    if (r.reached && Number.isFinite(r.bras[0]) && Math.max(...r.bras) > NEAR + 0.5 * (REST - NEAR)) {
      const bras = r.bras[0] < r.bras[1] ? 1 : 2;
      if (this.half !== 3 - bras) { this.half = bras; this.cue('Un bras ✔ Au tour de l’autre', 'good'); return; }
    }
    this.half = 0;
    for (const k of faults) this.faultCount[k] = (this.faultCount[k] || 0) + 1;
    const counted = r.reached;
    if (counted) this.count++; else this.partials++;
    this.reps.push({ q, faults, counted });
    this.$n.textContent = String(this.count);
    const chip = document.createElement('span');
    chip.className = `chip q-${q}`;
    chip.textContent = counted ? (q === 'good' ? '✓' : '!') : '✗';
    chip.title = faults.map((k) => a.faults[k]?.msg).join(' · ') || 'Répétition propre';
    this.$reps.appendChild(chip);
    const sm = this.summary();
    if (sm.score != null) this.$score.textContent = `Technique ${Math.round(sm.score * 100)} %`;

    // Retour immédiat
    const main = faults[0] ? a.faults[faults[0]] : null;
    if (!counted) {
      this.cue(`Non comptée (${Math.round(r.peakRaw)}°, objectif ${Math.round(a.work)}°) — ${main.msg}`, 'bad');
      this.goodStreak = 0;
    } else if (main) {
      this.cue(main.msg, main.minor ? 'warn' : 'bad');
      this.goodStreak = 0;
    } else {
      this.goodStreak++;
      this.cue(this.goodStreak >= 3 ? 'Technique parfaite, continue comme ça 🔥' : 'Répétition propre ✔', 'good');
    }
    // Astuce si toutes les reps sont incomplètes de peu
    if (this.partials >= 3 && this.count === 0 && this.tolerance !== 'tolerant') {
      this.cue('Aucune rep validée : descends plus, ou passe la tolérance sur « Tolérant » si la caméra est mal placée.', 'warn');
    }
    if (this.placer && counted) this.finPlacement();
    this.onRep?.({ count: this.count, q, faults, summary: sm });
  }

  processHold(f, s, lm, t, dt) {
    const a = this.a;
    const seen = a.check(f, s, this.P);
    this.badSince = seen.ok ? null : this.badSince ?? t;
    const ok = seen.ok || (this.holdGood > 0 && t - this.badSince < 0.5), faults = seen.faults;
    this.holdTotal += dt;
    if (ok) {
      this.holdGood += dt;
      this.status('Position parfaite ✔ tiens bon', 'good');
      this.cue('');
    } else {
      const fz = a.faults[faults[0]];
      this.status(fz.msg, 'bad');
      this.cue(fz.msg, 'bad');
      for (const k of faults) this.faultCount[k] = (this.faultCount[k] || 0) + dt;
    }
    this.$n.textContent = `${Math.floor(this.holdGood)} s`;
    if (this.holdTotal > 1) this.$score.textContent = `Bonne position ${Math.round((this.holdGood / this.holdTotal) * 100)} % du temps`;
    this.onHold?.({ good: this.holdGood, ok });
    if (this.target && this.holdGood >= this.target && !this.targetFired) { this.targetFired = true; this.onTarget?.(this.summary()); }
    this.draw(lm, ok ? [] : faults.flatMap((k) => (a.faults[k]?.j || []).map((n) => f.idx(n, s))));
  }

  draw(lm, badIdx = []) {
    const c = this.ctx, w = this.canvas.width, h = this.canvas.height;
    const bad = new Set(badIdx);
    c.lineWidth = Math.max(3, w / 300);
    for (const [i, j] of CONNECTIONS) {
      const p = lm[i], q = lm[j];
      if ((p.visibility ?? 1) < 0.3 || (q.visibility ?? 1) < 0.3) continue;
      c.strokeStyle = bad.has(i) || bad.has(j) ? 'rgba(255,80,80,0.95)' : 'rgba(124,255,170,0.85)';
      c.beginPath(); c.moveTo(p.x * w, p.y * h); c.lineTo(q.x * w, q.y * h); c.stroke();
    }
    for (let i = 11; i < 33; i++) {
      const p = lm[i];
      if ((p.visibility ?? 1) < 0.3) continue;
      c.fillStyle = bad.has(i) ? '#ff5050' : '#ffffff';
      c.beginPath(); c.arc(p.x * w, p.y * h, bad.has(i) ? 9 : 5, 0, Math.PI * 2); c.fill();
    }
  }
}
