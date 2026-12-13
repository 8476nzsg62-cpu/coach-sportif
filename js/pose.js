// Coach caméra : détection de pose en direct (MediaPipe, 100 % local dans le navigateur),
// comptage des répétitions et corrections de technique en temps réel.
import { say } from './coach.js';
import { byId } from './exercises.js';

const MP_VER = '0.10.21';
const MP_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const MODELS = {
  lite: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  full: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
};

let lmPromise = null;
export function loadLandmarker(quality = 'full') {
  if (!lmPromise) {
    lmPromise = (async () => {
      const { PoseLandmarker, FilesetResolver } = await import(`${MP_URL}/vision_bundle.mjs`);
      const fileset = await FilesetResolver.forVisionTasks(`${MP_URL}/wasm`);
      const make = (delegate) => PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODELS[quality] || MODELS.full, delegate },
        runningMode: 'VIDEO', numPoses: 1,
        minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
      try { return await make('GPU'); } catch (e) { console.warn('GPU indisponible, passage CPU', e); return await make('CPU'); }
    })();
    lmPromise.catch(() => { lmPromise = null; });
  }
  return lmPromise;
}

// ───────────── Géométrie ─────────────
const J = {
  nose: 0, ear: [7, 8], shoulder: [11, 12], elbow: [13, 14], wrist: [15, 16],
  hip: [23, 24], knee: [25, 26], ankle: [27, 28], heel: [29, 30], foot: [31, 32],
};
const NOMS = { shoulder: 'épaules', elbow: 'coudes', wrist: 'poignets', hip: 'hanches', knee: 'genoux', ankle: 'chevilles' };
const deg = (r) => (r * 180) / Math.PI;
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
  f.view = f.span > 0.5 ? 'face' : f.span < 0.33 ? 'profil' : '3/4';
  f.ms = ms; f.mh = mh; f.torso = torso;
  f.torsoLean = leanFromVertical(mh, ms);
  f.vis = (name, s) => { const i = Array.isArray(J[name]) ? J[name][s] : J[name]; return lm2d[i].visibility ?? 1; };
  f.idx = (name, s) => (Array.isArray(J[name]) ? J[name][s] : J[name]);
  // angles 3D par côté (0 = gauche, 1 = droite)
  const A = (a, b, c, s) => ang3(W(f.idx(a, s)), W(f.idx(b, s)), W(f.idx(c, s)));
  f.knee = [0, 1].map((s) => A('hip', 'knee', 'ankle', s));
  f.hipK = [0, 1].map((s) => A('shoulder', 'hip', 'knee', s));
  f.hipA = [0, 1].map((s) => A('shoulder', 'hip', 'ankle', s));
  f.elbow = [0, 1].map((s) => A('shoulder', 'elbow', 'wrist', s));
  f.abd = [0, 1].map((s) => A('hip', 'shoulder', 'elbow', s));
  return f;
}

function pickSide(f, needs) {
  const score = (s) => Math.min(...needs.map((n) => f.vis(n, s)));
  return score(0) >= score(1) ? 0 : 1;
}

// ───────────── Analyseurs ─────────────
// dir 'down' : la phase de travail fait BAISSER la mesure (ex. angle du genou au squat)
// dir 'up'   : la phase de travail fait MONTER la mesure (ex. angle de hanche au pont)
export const ANALYZERS = {
  squat: {
    nom: 'Squat', kind: 'reps', view: 'profil', needs: ['shoulder', 'hip', 'knee', 'ankle'],
    dir: 'down', rest: 155, start: 142, work: 100, eccFirst: true,
    metric: (f, s) => (f.view === 'face' ? (f.knee[0] + f.knee[1]) / 2 : f.knee[s]),
    frame(f, s, m, P) {
      const out = [];
      if (f.view !== 'face' && m < 125 && f.torsoLean > (P.lean || 52)) out.push('buste');
      if (f.view === 'face' && m < 135) {
        const kS = Math.abs(f.P(25).x - f.P(26).x), aS = Math.abs(f.P(27).x - f.P(28).x);
        if (kS < aS * 0.8) out.push('valgus');
      }
      return out;
    },
    end(r, P) { return r.ecc < (P.minEcc || 1.2) ? ['tempo'] : []; },
    faults: {
      partiel: { msg: 'Pas assez bas : vise les cuisses parallèles au sol.', voice: 'Plus bas', j: ['hip', 'knee'] },
      buste: { msg: 'Ton buste plonge : garde la poitrine haute et le regard devant.', voice: 'Poitrine haute', j: ['shoulder', 'hip'] },
      valgus: { msg: 'Tes genoux rentrent vers l’intérieur : pousse-les vers l’extérieur.', voice: 'Genoux vers l’extérieur', j: ['knee'] },
      tempo: { msg: 'Descente trop rapide : prends 3 secondes pour descendre.', voice: 'Plus lent', minor: true, j: [] },
    },
  },
  lunge: {
    nom: 'Fente', kind: 'reps', view: 'profil', needs: ['shoulder', 'hip', 'knee', 'ankle'],
    dir: 'down', rest: 150, start: 138, work: 105, eccFirst: true,
    metric: (f) => Math.min(f.knee[0], f.knee[1]),
    frame(f, s, m, P) { return f.view !== 'face' && m < 125 && f.torsoLean > (P.lean || 30) ? ['buste'] : []; },
    end(r, P) { return r.ecc < (P.minEcc || 1.0) ? ['tempo'] : []; },
    faults: {
      partiel: { msg: 'Descends plus : le genou arrière doit frôler le sol.', voice: 'Plus bas', j: ['knee'] },
      buste: { msg: 'Garde le buste plus droit.', voice: 'Buste droit', j: ['shoulder', 'hip'] },
      tempo: { msg: 'Contrôle la descente, sans te laisser tomber.', voice: 'Contrôle', minor: true, j: [] },
    },
  },
  rdl: {
    nom: 'Charnière de hanche', kind: 'reps', view: 'profil', needs: ['shoulder', 'hip', 'knee'],
    dir: 'down', rest: 160, start: 150, work: 115, eccFirst: true,
    metric: (f, s) => f.hipK[s],
    frame(f, s, m) { return m < 145 && f.knee[s] < 128 ? ['genoux'] : []; },
    end(r, P) { return r.ecc < (P.minEcc || 1.5) ? ['tempo'] : []; },
    faults: {
      partiel: { msg: 'Va plus loin : pousse les fesses en arrière jusqu’à sentir l’étirement derrière les cuisses.', voice: 'Fesses en arrière', j: ['hip'] },
      genoux: { msg: 'Tu plies trop les genoux, ça devient un squat : genoux presque fixes, ce sont les hanches qui reculent.', voice: 'Moins de genoux', j: ['knee'] },
      tempo: { msg: 'Descends plus lentement, dos bien plat.', voice: 'Plus lent', minor: true, j: [] },
    },
  },
  bridge: {
    nom: 'Pont / hip thrust', kind: 'reps', view: 'profil', needs: ['shoulder', 'hip', 'knee'],
    dir: 'up', rest: 143, start: 147, work: 166, eccFirst: false,
    setup(P) { if (P.thrust) { this.rest = 135; this.start = 145; } },
    metric: (f, s) => f.hipK[s],
    frame(f, s, m) {
      if (m < 140) return [];
      const sh = f.P(f.idx('shoulder', s)), hp = f.P(f.idx('hip', s)), kn = f.P(f.idx('knee', s));
      const floor = { x: hp.x, y: hp.y + 1 };
      return sideOffset(hp, sh, kn, floor) < -0.045 ? ['cambre'] : [];
    },
    end(r, P, f, s) {
      const out = [];
      if (r.reached && r.holdWork < (P.pause || 0.6)) out.push('pause');
      if (r.kneeAtPeak > 125) out.push('pieds_loin');
      else if (r.kneeAtPeak && r.kneeAtPeak < 60) out.push('pieds_pres');
      return out;
    },
    faults: {
      partiel: { msg: 'Monte plus haut : épaules, hanches et genoux alignés.', voice: 'Plus haut', j: ['hip'] },
      cambre: { msg: 'Tu cambres le bas du dos : rentre les côtes et serre les fesses.', voice: 'Rentre les côtes', j: ['hip', 'shoulder'] },
      pause: { msg: 'Marque une vraie pause en haut en serrant les fesses.', voice: 'Pause en haut', minor: true, j: [] },
      pieds_loin: { msg: 'Rapproche un peu tes pieds de tes fesses.', voice: 'Pieds plus près', minor: true, j: ['ankle'] },
      pieds_pres: { msg: 'Éloigne un peu tes pieds.', voice: 'Pieds plus loin', minor: true, j: ['ankle'] },
    },
  },
  pushup: {
    nom: 'Pompes', kind: 'reps', view: 'profil', needs: ['shoulder', 'elbow', 'wrist', 'hip', 'ankle'],
    dir: 'down', rest: 148, start: 135, work: 95, eccFirst: true,
    setup(P) { if (P.knees) this.needs = ['shoulder', 'elbow', 'wrist', 'hip', 'knee']; },
    metric: (f, s) => f.elbow[s],
    frame(f, s, m, P) {
      const line = P.knees ? f.hipK[s] : f.hipA[s];
      if (line >= 158) return [];
      const sh = f.P(f.idx('shoulder', s)), hp = f.P(f.idx('hip', s));
      const ft = f.P(f.idx(P.knees ? 'knee' : 'ankle', s)), wr = f.P(f.idx('wrist', s));
      return sideOffset(hp, sh, ft, wr) > 0 ? ['bassin'] : ['fesses'];
    },
    end(r, P) { return r.ecc < (P.minEcc || 1.0) ? ['tempo'] : []; },
    faults: {
      partiel: { msg: 'Descends plus bas : la poitrine près du sol (ou du support).', voice: 'Plus bas', j: ['elbow'] },
      bassin: { msg: 'Ton bassin s’affaisse : serre les abdos et les fesses.', voice: 'Serre les abdos', j: ['hip'] },
      fesses: { msg: 'Fesses trop hautes : aligne ton corps comme une planche.', voice: 'Descends les fesses', j: ['hip'] },
      tempo: { msg: 'Descente trop rapide : 3 secondes pour descendre.', voice: 'Plus lent', minor: true, j: [] },
    },
  },
  row: {
    nom: 'Rowing', kind: 'reps', view: 'profil', needs: ['shoulder', 'elbow', 'wrist', 'hip'],
    dir: 'down', rest: 145, start: 130, work: 90, eccFirst: false,
    metric: (f, s) => f.elbow[s],
    frame(f, s, m, P) {
      if (P.hinge) return f.torsoLean < (P.minLean || 30) ? ['penche'] : [];
      return f.vis('ankle', s) > 0.5 && f.hipA[s] < 155 ? ['gainage'] : [];
    },
    end(r, P) {
      const out = [];
      if (P.hinge && r.leanRange > 15) out.push('elan');
      if (r.ecc < 1.0) out.push('tempo');
      return out;
    },
    faults: {
      partiel: { msg: 'Tire plus haut : le coude doit dépasser ton dos.', voice: 'Tire plus haut', j: ['elbow'] },
      penche: { msg: 'Penche-toi davantage : buste vers 45°, dos plat.', voice: 'Penche-toi', j: ['shoulder', 'hip'] },
      elan: { msg: 'Ton buste bouge : reste immobile, seuls les bras travaillent.', voice: 'Buste immobile', j: ['shoulder', 'hip'] },
      gainage: { msg: 'Garde le corps gainé et aligné.', voice: 'Gainage', j: ['hip'] },
      tempo: { msg: 'Redescends lentement, contrôle la charge.', voice: 'Contrôle', minor: true, j: [] },
    },
  },
  press: {
    nom: 'Développé épaules', kind: 'reps', view: 'face', needs: ['shoulder', 'elbow', 'wrist'], both: true,
    dir: 'up', rest: 115, start: 128, work: 158, eccFirst: false,
    metric: (f) => (f.elbow[0] + f.elbow[1]) / 2,
    frame(f) { return Math.abs(f.elbow[0] - f.elbow[1]) > 30 ? ['asym'] : []; },
    end(r) {
      const out = [];
      if (r.reached && r.abdAtPeak && r.abdAtPeak < 135) out.push('axe');
      if (r.ecc < 1.0) out.push('tempo');
      return out;
    },
    faults: {
      partiel: { msg: 'Tends complètement les bras au-dessus de la tête.', voice: 'Bras tendus', j: ['elbow'] },
      asym: { msg: 'Pousse les deux bras en même temps.', voice: 'Les deux bras ensemble', minor: true, j: ['wrist'] },
      axe: { msg: 'Pousse vers le plafond, pas devant toi.', voice: 'Vers le plafond', j: ['elbow'] },
      tempo: { msg: 'Redescends plus lentement.', voice: 'Contrôle', minor: true, j: [] },
    },
  },
  pike: {
    nom: 'Pompes piquées', kind: 'reps', view: 'profil', needs: ['shoulder', 'elbow', 'wrist', 'hip'],
    dir: 'down', rest: 150, start: 135, work: 105, eccFirst: true,
    metric: (f, s) => f.elbow[s],
    frame(f, s) { return f.vis('ankle', s) > 0.4 && f.hipA[s] > 125 ? ['hanches'] : []; },
    end(r) { return r.ecc < 1.0 ? ['tempo'] : []; },
    faults: {
      partiel: { msg: 'Descends plus : la tête doit aller vers le sol.', voice: 'Plus bas', j: ['elbow'] },
      hanches: { msg: 'Garde les fesses hautes : forme un V inversé.', voice: 'Fesses hautes', j: ['hip'] },
      tempo: { msg: 'Descente plus lente.', voice: 'Plus lent', minor: true, j: [] },
    },
  },
  lateral: {
    nom: 'Élévations latérales', kind: 'reps', view: 'face', needs: ['shoulder', 'elbow', 'hip'], both: true,
    dir: 'up', rest: 35, start: 45, work: 72, eccFirst: false,
    metric: (f) => (f.abd[0] + f.abd[1]) / 2,
    frame(f, s, m, P, st) {
      const out = [];
      if (m > 105) out.push('haut');
      if (Math.abs(f.abd[0] - f.abd[1]) > 22) out.push('asym');
      const earSh = (f.P(11).y - f.P(7).y + f.P(12).y - f.P(8).y) / 2;
      if (st.base?.earSh && m > 50 && earSh < st.base.earSh * 0.72) out.push('shrug');
      return out;
    },
    onReady(f, st) { st.base = { earSh: (f.P(11).y - f.P(7).y + f.P(12).y - f.P(8).y) / 2 }; },
    end(r) { return r.ecc < 1.2 ? ['tempo'] : []; },
    faults: {
      partiel: { msg: 'Monte jusqu’à hauteur d’épaules.', voice: 'Plus haut', j: ['elbow'] },
      haut: { msg: 'Pas plus haut que les épaules.', voice: 'Pas plus haut', minor: true, j: ['elbow'] },
      asym: { msg: 'Monte les deux bras à la même hauteur.', voice: 'Symétrique', minor: true, j: ['wrist'] },
      shrug: { msg: 'Ne hausse pas les épaules vers les oreilles.', voice: 'Épaules basses', j: ['shoulder'] },
      tempo: { msg: 'Redescends en 3 secondes.', voice: 'Plus lent', minor: true, j: [] },
    },
  },
  curl: {
    nom: 'Curl biceps', kind: 'reps', view: 'face', needs: ['shoulder', 'elbow', 'wrist', 'hip'],
    dir: 'down', rest: 140, start: 125, work: 65, eccFirst: false,
    metric: (f, s) => (f.view === 'face' ? (f.elbow[0] + f.elbow[1]) / 2 : f.elbow[s]),
    frame(f, s, m) {
      const abd = f.view === 'face' ? Math.max(f.abd[0], f.abd[1]) : f.abd[s];
      return m < 110 && abd > 40 ? ['coudes'] : [];
    },
    end(r, P) {
      const out = [];
      if (r.leanRange > 12) out.push('elan');
      if (r.ecc < (P.minEcc || 1.5)) out.push('tempo');
      return out;
    },
    faults: {
      partiel: { msg: 'Monte complètement, jusqu’à la contraction.', voice: 'Plus haut', j: ['elbow'] },
      coudes: { msg: 'Garde les coudes collés au corps.', voice: 'Coudes fixes', j: ['elbow'] },
      elan: { msg: 'Ne balance pas le buste.', voice: 'Pas d’élan', j: ['shoulder', 'hip'] },
      tempo: { msg: 'Redescends plus lentement (3 secondes).', voice: 'Plus lent', minor: true, j: [] },
    },
  },
  dips: {
    nom: 'Dips', kind: 'reps', view: 'profil', needs: ['shoulder', 'elbow', 'wrist'],
    dir: 'down', rest: 150, start: 138, work: 105, eccFirst: true,
    metric: (f, s) => f.elbow[s],
    end(r) {
      const out = [];
      if (r.peakRaw < 72) out.push('profond');
      if (r.ecc < 1.0) out.push('tempo');
      return out;
    },
    faults: {
      partiel: { msg: 'Descends jusqu’à 90° aux coudes.', voice: 'Plus bas', j: ['elbow'] },
      profond: { msg: 'Trop bas : arrête-toi à 90° pour protéger tes épaules.', voice: 'Pas si bas', j: ['shoulder'] },
      tempo: { msg: 'Descente plus lente.', voice: 'Plus lent', minor: true, j: [] },
    },
  },
  plank: {
    nom: 'Gainage', kind: 'hold', view: 'profil', needs: ['shoulder', 'hip', 'ankle'],
    setup(P) { if (P.knees) this.needs = ['shoulder', 'hip', 'knee']; },
    check(f, s, P) {
      const line = P.knees ? f.hipK[s] : f.hipA[s];
      if (f.torsoLean < 50) return { ok: false, faults: ['position'] };
      if (line >= 160) return { ok: true, faults: [] };
      const sh = f.P(f.idx('shoulder', s)), hp = f.P(f.idx('hip', s));
      const ft = f.P(f.idx(P.knees ? 'knee' : 'ankle', s)), el = f.P(f.idx('elbow', s));
      return { ok: false, faults: [sideOffset(hp, sh, ft, el) > 0 ? 'bassin' : 'fesses'] };
    },
    faults: {
      position: { msg: 'Mets-toi en position de planche (de profil face caméra).', voice: 'En position', j: [] },
      bassin: { msg: 'Ton bassin tombe : serre les fesses et rentre le nombril.', voice: 'Remonte le bassin', j: ['hip'] },
      fesses: { msg: 'Fesses trop hautes : aligne-toi.', voice: 'Descends les fesses', j: ['hip'] },
    },
  },
};

const MOTS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf', 'vingt'];
const nombre = (n) => MOTS[n] || String(n);
const TOL = { strict: -6, normal: 0, tolerant: 10 };
const CONNECTIONS = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [28, 30], [29, 31], [30, 32], [27, 31], [28, 32]];

// ───────────── Composant caméra ─────────────
export class CameraCoach {
  constructor(opts = {}) {
    this.opts = opts;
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
        <div class="cam-overlay"></div>
      </div>
      <div class="cam-bar">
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
    this.$score = this.el.querySelector('.cam-score');
    this.running = false;
    this.paused = false;
    this.tolerance = opts.tolerance || 'normal';
    this.voice = opts.voice !== false;
    this.a = null;
    this.reset();
  }

  attach(container) { container.appendChild(this.el); if (this.running) this.video.play().catch(() => {}); }

  /** Configure l'exercice analysé. */
  setExercise(exId, { target = 0, side = false, onRep, onTarget, onHold } = {}) {
    const ex = byId[exId];
    this.ex = ex;
    this.target = target;
    this.side = side;
    this.onRep = onRep; this.onTarget = onTarget; this.onHold = onHold;
    if (!ex?.cam) { this.a = null; this.overlay('Pas d’analyse caméra pour cet exercice — suis les consignes écrites.'); return false; }
    const base = ANALYZERS[ex.cam.a];
    this.P = { ...(ex.cam.p || {}) };
    this.a = Object.assign(Object.create(base), { needs: [...base.needs] });
    this.a.rest = base.rest; this.a.start = base.start; this.a.work = this.P.work || base.work;
    if (base.setup) base.setup.call(this.a, this.P);
    if (this.a.kind === 'reps') {
      const tol = TOL[this.tolerance] || 0;
      this.a.work = this.a.dir === 'down' ? this.a.work + tol : this.a.work - tol;
    }
    this.overlay('');
    this.reset();
    return true;
  }

  reset() {
    this.st = { phase: 'idle', rep: null, base: null };
    this.count = 0; this.partials = 0; this.reps = []; this.faultCount = {};
    this.holdGood = 0; this.holdTotal = 0; this.lastT = null; this.lastCueAt = 0;
    this.goodStreak = 0; this.readyAt = 0; this.targetFired = false; this.announcedReady = false;
    this.smooth = {}; this.missingSince = null; this.viewWarnAt = 0; this.lastVoiceWarn = 0;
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

  overlay(txt) { this.$overlay.textContent = txt; this.$overlay.style.display = txt ? 'flex' : 'none'; }
  status(txt, lvl = '') { this.$status.textContent = txt; this.$status.dataset.lvl = lvl; }
  cue(txt, lvl = '') { this.$cue.textContent = txt; this.$cue.dataset.lvl = lvl; this.$cue.style.opacity = txt ? 1 : 0; }

  async start() {
    if (this.running) return;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      const msg = 'Sur téléphone, la caméra a besoin de la connexion sécurisée : touche « Activer la caméra du téléphone » ci-dessous.';
      this.status('Caméra indisponible ici', 'bad');
      this.overlay(msg);
      window.dispatchEvent(new CustomEvent('coach:needsecure'));
      return false;
    }
    this.status('Chargement du modèle de détection…');
    try {
      const [lm, stream] = await Promise.all([
        loadLandmarker(this.opts.quality || 'full'),
        navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false }),
      ]);
      this.lm = lm; this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play();
      this.running = true;
      this.status('Place-toi dans le champ de la caméra', 'warn');
      this.loop();
      return true;
    } catch (e) {
      console.error(e);
      const msg = e?.name === 'NotAllowedError' ? 'Accès caméra refusé. Autorise la caméra pour ce site (icône à gauche de l’adresse) puis réessaie.'
        : e?.name === 'NotFoundError' ? 'Aucune caméra trouvée.'
        : 'Impossible de démarrer le coach caméra (connexion internet nécessaire la 1re fois pour charger le modèle).';
      this.status(msg, 'bad');
      this.overlay(msg);
      return false;
    }
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.status('Caméra éteinte');
  }

  loop() {
    if (!this.running) return;
    this.raf = requestAnimationFrame(() => this.loop());
    const v = this.video;
    if (v.readyState < 2 || v.currentTime === this.lastVT) return;
    this.lastVT = v.currentTime;
    if (this.paused) {
      if (this.$status.textContent !== 'En pause') { this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); this.status('En pause'); }
      this.lastT = null;
      return;
    }
    if (this.canvas.width !== v.videoWidth) { this.canvas.width = v.videoWidth; this.canvas.height = v.videoHeight; }
    let res;
    try { res = this.lm.detectForVideo(v, performance.now()); } catch (e) { return; }
    this.process(res, performance.now() / 1000);
  }

  ema(key, val, alpha = 0.5) {
    const prev = this.smooth[key];
    const v = prev == null ? val : prev + alpha * (val - prev);
    this.smooth[key] = v; return v;
  }

  process(res, t) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const lm = res?.landmarks?.[0], lw = res?.worldLandmarks?.[0];
    const dt = this.lastT ? Math.min(0.2, t - this.lastT) : 0;
    this.lastT = t;
    if (!lm || !lw) { this.status('Je ne te vois pas : place-toi dans le champ', 'warn'); return; }
    const a = this.a;
    if (!a) { this.draw(lm, []); this.status('Analyse non disponible pour cet exercice', ''); return; }

    const ar = this.canvas.width / this.canvas.height || 16 / 9;
    const f = features(lm, lw, ar);
    const s = pickSide(f, a.needs);
    // Visibilité
    const missing = a.needs.filter((n) => (a.both ? Math.min(f.vis(n, 0), f.vis(n, 1)) : f.vis(n, s)) < 0.45);
    if (missing.length) {
      this.missingSince = this.missingSince ?? t;
      if (t - this.missingSince > 0.6) {
        const txt = `Je ne vois pas bien tes ${missing.map((m) => NOMS[m]).join(', ')} : recule ou ajuste le Mac`;
        this.status(txt, 'warn');
        if (this.voice && t - this.lastVoiceWarn > 9) { say('Recule un peu, je ne te vois pas en entier', { ifIdle: true }); this.lastVoiceWarn = t; }
      }
      this.draw(lm, []);
      return;
    }
    this.missingSince = null;
    // Orientation
    if (a.view === 'profil' && f.view === 'face' && this.ex.cam.a !== 'squat' && this.st.phase !== 'moving') {
      if (t - this.viewWarnAt > 1.2) this.status('Tourne-toi de PROFIL par rapport à la caméra', 'warn');
      if (this.voice && t - this.lastVoiceWarn > 10) { say('Mets-toi de profil', { ifIdle: true }); this.lastVoiceWarn = t; }
      this.draw(lm, []);
      return;
    }
    if (a.view === 'face' && f.view === 'profil' && a.both) {
      this.status('Mets-toi FACE à la caméra', 'warn');
      if (this.voice && t - this.lastVoiceWarn > 10) { say('Mets-toi face à la caméra', { ifIdle: true }); this.lastVoiceWarn = t; }
      this.draw(lm, []);
      return;
    }

    if (a.kind === 'hold') return this.processHold(f, s, lm, t, dt);

    const raw = a.metric(f, s);
    const m = this.ema('m', raw, 0.55);
    const lean = this.ema('lean', f.torsoLean, 0.5);
    const d = a.dir === 'down' ? 1 : -1;
    const v = m * d, REST = a.rest * d, START = a.start * d, WORK = a.work * d;
    const st = this.st;
    let frameFaults = [];

    if (st.phase === 'idle') {
      if (v >= REST) { st.phase = 'ready'; this.readyAt = t; a.onReady?.(f, st); }
      this.status('Mets-toi en position de départ', '');
    } else if (st.phase === 'ready') {
      if (!this.announcedReady) {
        this.announcedReady = true;
        this.status('Je te vois ✔ Tu peux commencer', 'good');
        if (this.voice) say('C’est bon, je te vois. Vas-y.', { ifIdle: true });
      }
      if (v < START) {
        st.phase = 'moving';
        st.rep = { t0: t, peak: v, peakRaw: m, tPeak: t, reached: false, holdWork: 0, frames: 0, ff: {}, leanMin: lean, leanMax: lean };
        this.status('…', '');
      } else if (this.target && this.count >= this.target * (this.side ? 2 : 1) && !this.targetFired && t - this.readyAt > 2.5) {
        this.targetFired = true;
        this.onTarget?.(this.summary());
      }
    } else if (st.phase === 'moving') {
      const r = st.rep;
      r.frames++;
      if (v < r.peak) { r.peak = v; r.peakRaw = m; r.tPeak = t; r.kneeAtPeak = f.knee[s]; r.abdAtPeak = (f.abd[0] + f.abd[1]) / 2; }
      if (v <= WORK) { if (!r.reached) { r.reached = true; } r.holdWork += dt; }
      r.leanMin = Math.min(r.leanMin, lean); r.leanMax = Math.max(r.leanMax, lean);
      frameFaults = a.frame ? a.frame(f, s, m, this.P, st) : [];
      for (const k of frameFaults) r.ff[k] = (r.ff[k] || 0) + 1;
      if (frameFaults.length) {
        const fz = a.faults[frameFaults[0]];
        this.status(fz.msg, fz.minor ? 'warn' : 'bad');
      } else this.status(r.reached ? 'Bien ✔' : (a.eccFirst ? 'Descends…' : 'Monte…'), r.reached ? 'good' : '');
      if (v >= REST) { st.phase = 'ready'; this.readyAt = t; this.finishRep(r, t, f, s); }
      else if (t - r.t0 > 15) { st.phase = 'idle'; st.rep = null; }
    }
    this.draw(lm, frameFaults.flatMap((k) => (a.faults[k]?.j || []).map((n) => f.idx(n, s))).concat(frameFaults.length && a.both ? frameFaults.flatMap((k) => (a.faults[k]?.j || []).map((n) => f.idx(n, 1 - s))) : []));
  }

  finishRep(r, t, f, s) {
    const a = this.a;
    r.t1 = t;
    r.leanRange = r.leanMax - r.leanMin;
    const toWork = r.tPeak - r.t0, back = t - r.tPeak;
    r.ecc = a.eccFirst ? toWork : back;
    const faults = Object.entries(r.ff).filter(([, n]) => n >= Math.max(3, r.frames * 0.2)).map(([k]) => k);
    if (a.end && r.reached) for (const k of a.end(r, this.P, f, s)) if (!faults.includes(k)) faults.push(k);
    if (r.t1 - r.t0 < 0.35) return; // bruit
    let q;
    if (!r.reached) { faults.unshift('partiel'); q = 'bad'; }
    else if (faults.some((k) => !a.faults[k]?.minor)) q = 'bad';
    else if (faults.length) q = 'ok';
    else q = 'good';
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
      this.cue(`Non comptée — ${main.msg}`, 'bad');
      if (this.voice) say(`Pas comptée. ${main.voice}`, { interrupt: true });
      this.goodStreak = 0;
    } else if (main) {
      this.cue(main.msg, main.minor ? 'warn' : 'bad');
      if (this.voice) say(`${nombre(this.count)}. ${main.voice}`, { interrupt: true });
      this.goodStreak = 0;
    } else {
      this.goodStreak++;
      this.cue(this.goodStreak >= 3 ? 'Technique parfaite, continue comme ça 🔥' : 'Répétition propre ✔', 'good');
      if (this.voice) say(this.goodStreak === 3 || this.goodStreak === 6 ? `${nombre(this.count)}. Parfait` : nombre(this.count), { interrupt: true, rate: 1.15 });
    }
    // Astuce si toutes les reps sont incomplètes de peu
    if (this.partials >= 3 && this.count === 0 && this.tolerance !== 'tolerant') {
      this.cue('Aucune rep validée : descends plus, ou passe la tolérance sur « Tolérant » si la caméra est mal placée.', 'warn');
    }
    this.onRep?.({ count: this.count, q, faults, summary: sm });
  }

  processHold(f, s, lm, t, dt) {
    const a = this.a;
    const { ok, faults } = a.check(f, s, this.P);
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
      if (this.voice && t - this.lastCueAt > 4) { say(fz.voice, { ifIdle: true }); this.lastCueAt = t; }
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
