// Moteur du programme : calculs corporels, niveaux de départ, génération des séances,
// progression automatique (double progression + montée de niveau).
import { EXERCICES, PATTERNS, ECHAUFFEMENT, RETOUR_CALME, FINISHER, byId } from './exercises.js';

// ───────────── Dates ─────────────
export const pad = (n) => String(n).padStart(2, '0');
export const dateStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const isoDay = (d) => ((d.getDay() + 6) % 7) + 1; // 1 = lundi … 7 = dimanche
export const JOURS = ['', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
export const JOURS_COURT = ['', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
export function mondayOf(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - (isoDay(x) - 1)); return x; }
export function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }

// ───────────── Phases (cycle de 12 semaines) ─────────────
export function phaseFor(weekInCycle) {
  const w = weekInCycle;
  if (w === 1) return { id: 'fond', nom: 'Fondations', sets: 2, rir: '3', rest: 60, note: 'Semaine d’apprentissage : la technique avant tout. Termine chaque série en ayant encore ~3 répétitions en réserve.' };
  if (w <= 3) return { id: 'fond', nom: 'Fondations', sets: 3, rir: '2-3', rest: 60, note: 'On installe l’habitude et la technique. Garde 2–3 répétitions en réserve.' };
  if (w <= 7) return { id: 'constr', nom: 'Construction', sets: 3, rir: '1-2', rest: 60, note: 'On pousse plus près de l’échec : 1–2 répétitions en réserve. C’est là que tu prends du muscle.' };
  if (w === 8) return { id: 'deload', nom: 'Semaine allégée + tests', sets: 2, rir: '3-4', rest: 60, deload: true, tests: true, note: 'Volume réduit pour récupérer et surcompenser. Fais tes tests de progression cette semaine !' };
  if (w <= 11) return { id: 'intens', nom: 'Intensification', sets: 3, rir: '0-1', rest: 75, extra: true, note: 'Dernière série de chaque exercice jusqu’à l’échec technique (dernière rep propre). Repos un peu plus long.' };
  return { id: 'bilan', nom: 'Bilan & tests', sets: 2, rir: '2', rest: 60, deload: true, tests: true, note: 'Fin de cycle : tests, mensurations, photos. Le cycle suivant repart avec tes nouveaux niveaux.' };
}

export function programWeek(state, now = new Date()) {
  const start = state.program?.startDate ? mondayOf(parseDate(state.program.startDate)) : mondayOf(now);
  const diff = Math.floor((mondayOf(now) - start) / (7 * 864e5));
  const week = Math.max(1, diff + 1); // avant le début : semaine 1
  const cycle = Math.floor((week - 1) / 12) + 1;
  const weekInCycle = ((week - 1) % 12) + 1;
  return { week, cycle, weekInCycle, phase: phaseFor(weekInCycle) };
}

// ───────────── Calculs corporels ─────────────
export function computeBody(p = {}) {
  const poids = +p.poids || 0, taille = +p.taille || 0, age = +p.age || 25;
  const out = {};
  if (poids && taille) {
    const m = taille / 100;
    out.imc = poids / (m * m);
    out.imcLabel = out.imc < 18.5 ? 'Insuffisance pondérale' : out.imc < 25 ? 'Corpulence normale' : out.imc < 30 ? 'Surpoids' : 'Obésité';
    const s = p.sexe === 'homme' ? 5 : p.sexe === 'femme' ? -161 : -78;
    out.bmr = 10 * poids + 6.25 * taille - 5 * age + s;
    const f = { sedentaire: 1.2, leger: 1.375, modere: 1.55, actif: 1.725 }[p.activite] || 1.3;
    const jours = (p.joursSemaine || 3);
    out.tdee = out.bmr * f + (jours * 180) / 7;
    const plancher = p.sexe === 'femme' ? 1300 : 1600;
    const obj = p.objectif || 'forme';
    if (obj === 'perte') out.calories = Math.max(plancher, out.tdee * 0.8);
    else if (obj === 'muscle') out.calories = out.tdee + 250;
    else if (obj === 'recompo') out.calories = out.imc > 25 ? out.tdee - 250 : out.tdee;
    else out.calories = out.tdee;
    // Protéines : sur poids "de référence" si IMC élevé
    const poidsRef = out.imc > 28 ? 25 * m * m : poids;
    const gk = obj === 'perte' || obj === 'recompo' ? 2.0 : obj === 'muscle' ? 1.8 : 1.6;
    out.proteines = Math.round(poidsRef * gk);
    out.eau = Math.round(Math.min(4000, Math.max(1500, poids * 33)) / 50) * 50;
    out.eauSeance = 500;
    if (p.tourTaille) out.rth = p.tourTaille / taille;
    // Masse grasse (méthode US Navy)
    const tt = +p.tourTaille, cou = +p.tourCou, hanches = +p.tourHanches;
    if (tt && cou && tt > cou) {
      if (p.sexe === 'femme' && hanches) out.mg = 495 / (1.29579 - 0.35004 * Math.log10(tt + hanches - cou) + 0.221 * Math.log10(taille)) - 450;
      else if (p.sexe !== 'femme') out.mg = 495 / (1.0324 - 0.19077 * Math.log10(tt - cou) + 0.15456 * Math.log10(taille)) - 450;
      if (out.mg && (out.mg < 3 || out.mg > 60)) delete out.mg;
    }
  }
  out.pas = { sedentaire: 6000, leger: 8000, modere: 9000, actif: 10000 }[p.activite] || 7000;
  out.sommeil = age < 18 ? '8–10 h' : '7–9 h';
  return out;
}

// ───────────── Échelles de niveaux ─────────────
export function ctxFrom(state, extraPains = []) {
  return {
    equip: new Set(state.profile?.equipement || []),
    pains: new Set([...(state.profile?.douleurs || []), ...extraPains]),
  };
}
export function available(ex, ctx) {
  const ok = (ex.needs || []).every((req) => req.split('|').some((id) => ctx.equip.has(id)));
  const safe = !(ex.avoid || []).some((z) => ctx.pains.has(z));
  return ok && safe;
}
export function ladder(pattern, ctx) {
  const list = EXERCICES.filter((e) => e.pattern === pattern && available(e, ctx)).sort((a, b) => a.lvl - b.lvl);
  const seen = new Set(), out = [];
  for (const e of list) if (!seen.has(e.lvl)) { seen.add(e.lvl); out.push(e); }
  return out;
}
export function currentExercise(state, pattern, ctx) {
  const lad = ladder(pattern, ctx);
  if (!lad.length) return null;
  const lvl = state.program?.levels?.[pattern] ?? 1;
  const below = lad.filter((e) => e.lvl <= lvl);
  return below.length ? below[below.length - 1] : lad[0];
}

export function initialLevels(p = {}) {
  const exp = p.experience || 'jamais';
  const base = exp === 'ancien' ? 2 : 1;
  const L = {};
  // Pompes
  const t = p.testPompes || 'aucune', n = +p.testPompesMax || 0;
  L.push = t === 'mur' ? 1 : t === 'inclinees' ? (n < 10 ? 2 : 3) : t === 'genoux' ? 3 : t === 'classiques' ? (n < 5 ? 3 : n <= 15 ? 4 : 5) : base;
  // Squat
  const sq = +p.testSquats || 0;
  L.squat = sq === 0 ? base : sq < 10 ? 1 : sq < 25 ? 2 : 3;
  L.lunge = L.squat >= 3 ? 2 : 1;
  L.hinge = base;
  L.bridge = L.squat >= 3 ? 3 : L.squat >= 2 ? 2 : 1;
  L.pull = base;
  L.back = 1; L.press = 1; L.biceps = 1; L.triceps = base; L.delts = 1;
  const pl = +p.testPlanche || 0;
  L.coreA = pl === 0 ? 1 : pl < 20 ? 1 : pl < 45 ? 2 : 3;
  L.coreB = pl >= 30 ? 2 : 1;
  return L;
}

// ───────────── Modèles de séances ─────────────
export const TEMPLATES = {
  A: { titre: 'Séance A', sous: 'Squat · Pompes · Dos · Bras', blocs: [['squat', 'push'], ['hinge', 'pull'], ['biceps', 'coreA']] },
  B: { titre: 'Séance B', sous: 'Fentes · Tirage · Fessiers · Épaules', blocs: [['lunge', 'pull'], ['bridge', 'press'], ['triceps', 'coreB']] },
  C: { titre: 'Séance C', sous: 'Gainage · Posture · Cardio silencieux', blocs: [['coreA', 'back'], ['coreB', 'delts']] },
};

export function sessionSequence(days) { return days >= 5 ? ['A', 'B', 'C', 'A', 'B'] : ['A', 'B']; }

export function nextSessionKey(state) {
  const days = (state.settings?.days || [1, 3, 5]).length;
  const seq = sessionSequence(days);
  const done = (state.logs || []).filter((l) => l.complete !== false).length;
  return seq[done % seq.length];
}

function lastLogFor(state, exId) {
  const logs = state.logs || [];
  for (let i = logs.length - 1; i >= 0; i--) {
    const e = (logs[i].exercises || []).find((x) => x.id === exId && x.sets?.length);
    if (e) return e;
  }
  return null;
}

export function targetsFor(state, ex, nSets, phase) {
  const [lo, hi] = ex.range;
  const last = lastLogFor(state, ex.id);
  const out = [];
  for (let i = 0; i < nSets; i++) {
    let t;
    if (last) {
      const s = last.sets[i] || last.sets[last.sets.length - 1];
      const v = ex.type === 'hold' ? s.secs || s.reps : s.reps;
      const inc = ex.type === 'hold' ? 5 : 1;
      t = s.diff === 'echec' ? v : v + inc;
      if (s.diff === 'facile') t += inc;
      t = Math.min(hi, Math.max(lo, t));
    } else {
      t = ex.type === 'hold' ? lo + 5 : lo + Math.round((hi - lo) * 0.25);
      if (phase?.id === 'fond') t = Math.max(lo, t - 1);
    }
    if (phase?.deload) t = Math.max(lo, Math.round(t * 0.85));
    out.push(t);
  }
  return out;
}

const FOCUS_EXTRA = {
  bras: { A: 'triceps', B: 'biceps' },
  epaules: { A: 'delts', B: 'delts' },
  abdos: { A: 'coreB', B: 'coreA' },
  dos: { A: 'back', B: 'back' },
  fessiers: { A: 'bridge', B: 'hinge' },
  pecs: { A: null, B: 'push' },
};

/**
 * Construit la séance du jour.
 * opts: { energie: 'fatigue'|'normal'|'forme', douleurs: [] , key }
 */
export function buildSession(state, opts = {}) {
  const now = new Date();
  const { week, weekInCycle, phase, cycle } = programWeek(state, now);
  const key = opts.key || nextSessionKey(state);
  const tpl = TEMPLATES[key];
  const ctx = ctxFrom(state, opts.douleurs || []);
  const p = state.profile || {};
  const duree = +(state.settings?.duration || 30);
  const fatigue = opts.energie === 'fatigue';
  const focus = p.focus || [];

  // Blocs selon la durée
  let blocs = tpl.blocs.map((b) => [...b]);
  if (key !== 'C') {
    if (duree <= 20) { blocs = [blocs[0], [...blocs[1], blocs[2][1]]]; }
    else if (duree >= 45) {
      const extras = focus.map((f) => FOCUS_EXTRA[f]?.[key]).filter(Boolean);
      for (const x of extras) if (!blocs.flat().includes(x) && blocs[2].length < 3) blocs[2].push(x);
      if (blocs[2].length < 3 && !blocs.flat().includes('delts')) blocs[2].push('delts');
    } else {
      const ex1 = focus.map((f) => FOCUS_EXTRA[f]?.[key]).find((x) => x && !blocs.flat().includes(x));
      if (ex1 && phase.id !== 'fond') blocs[2].push(ex1);
    }
  }

  const steps = [];
  const exercises = [];
  const echauff = duree <= 20 ? ECHAUFFEMENT.filter((_, i) => [0, 2, 3, 4, 5].includes(i)) : ECHAUFFEMENT;
  steps.push({ type: 'warmup', moves: echauff });
  steps.push({ type: 'water', secs: 30, ml: 100, label: 'Quelques gorgées avant d’attaquer' });

  const restPair = duree <= 20 ? 25 : 30;
  const restRound = duree <= 20 ? 45 : phase.rest;
  const letters = ['A', 'B', 'C', 'D'];

  blocs.forEach((bloc, bi) => {
    const exs = bloc.map((pat) => currentExercise(state, pat, ctx)).filter(Boolean);
    const uniq = []; const ids = new Set();
    for (const e of exs) if (!ids.has(e.id)) { ids.add(e.id); uniq.push(e); }
    if (!uniq.length) return;
    let sets = phase.sets;
    if (duree <= 20) sets = bi === 0 ? Math.min(sets, 3) : 2;
    else if (duree < 45 && bi === 2) sets = Math.min(2, sets);
    if (phase.extra && duree >= 45 && bi === 0) sets += 1;
    if (key === 'C') sets = Math.min(3, phase.sets);
    if (fatigue) sets = Math.max(1, sets - 1);

    const entries = uniq.map((ex, i) => {
      const targets = targetsFor(state, ex, sets, phase);
      const slot = `${letters[bi]}${i + 1}`;
      const entry = { slot, id: ex.id, pattern: ex.pattern, sets, targets };
      exercises.push(entry);
      return entry;
    });
    for (let s = 0; s < sets; s++) {
      entries.forEach((en, i) => {
        const ex = byId[en.id];
        const lastOfRound = i === entries.length - 1;
        const lastOfBloc = lastOfRound && s === sets - 1;
        steps.push({ type: 'set', exId: en.id, slot: en.slot, set: s + 1, sets, target: en.targets[s], lastSetPhase: phase.extra && s === sets - 1 });
        if (!lastOfBloc) {
          const nextEn = lastOfRound ? entries[0] : entries[i + 1];
          let secs = lastOfRound ? restRound : restPair;
          if (ex.side && !lastOfRound) secs = Math.max(secs, 20);
          steps.push({ type: 'rest', secs, nextId: nextEn.id, nextSet: lastOfRound ? s + 2 : s + 1 });
        }
      });
    }
    steps.push({ type: 'water', secs: 45, ml: 150, label: bi === blocs.length - 1 ? 'Bien joué, on récupère' : 'Pause eau 💧 avant le bloc suivant' });
  });

  const wantFinisher = key === 'C' || (duree >= 45 && ['perte', 'forme', 'recompo'].includes(p.objectif)) || (duree >= 30 && p.objectif === 'perte' && phase.id !== 'fond');
  if (wantFinisher && !fatigue) {
    const rounds = key === 'C' ? 3 : 2;
    const moves = FINISHER.slice(0, 4);
    steps.push({ type: 'finisher', moves, work: 40, rest: 20, rounds });
    steps.push({ type: 'water', secs: 45, ml: 150, label: 'Hydrate-toi après l’effort' });
  }
  steps.push({ type: 'cooldown', moves: duree <= 20 ? RETOUR_CALME.slice(0, 3) : RETOUR_CALME });

  const est = Math.round(estimateSecs(steps) / 60);
  const equipNeeded = new Set();
  exercises.forEach((e) => (byId[e.id].needs || []).forEach((req) => {
    const opt = req.split('|').find((id) => ctx.equip.has(id));
    if (opt) equipNeeded.add(opt);
  }));
  return {
    key, titre: tpl.titre, sous: tpl.sous, week, weekInCycle, cycle, phase, steps, exercises, est,
    equipNeeded: [...equipNeeded], fatigue, createdAt: Date.now(),
  };
}

export function estimateSecs(steps) {
  let t = 0;
  for (const s of steps) {
    if (s.type === 'warmup' || s.type === 'cooldown') t += s.moves.reduce((a, m) => a + m.secs, 0);
    else if (s.type === 'water') t += s.secs;
    else if (s.type === 'rest') t += s.secs;
    else if (s.type === 'set') {
      const ex = byId[s.exId];
      const mult = ex.side ? 2 : 1;
      t += ex.type === 'hold' ? (s.target + 8) * mult : (s.target * 4 + 8) * mult;
    } else if (s.type === 'finisher') t += s.moves.length * s.rounds * (s.work + s.rest);
  }
  return t;
}

// ───────────── Progression ─────────────
export function applyProgression(state, log) {
  const msgs = [];
  const ctx = ctxFrom(state);
  state.program.levels = state.program.levels || {};
  state.program.strikes = state.program.strikes || {};
  const seen = new Set();
  for (const e of log.exercises || []) {
    if (!e.sets?.length || seen.has(e.pattern)) continue;
    seen.add(e.pattern);
    const ex = byId[e.id];
    const [lo, hi] = ex.range;
    const val = (s) => (ex.type === 'hold' ? s.secs ?? s.reps : s.reps);
    const allTop = e.sets.length >= Math.min(2, e.planned || 2) && e.sets.every((s) => val(s) >= hi);
    const anyFail = e.sets.some((s) => s.diff === 'echec');
    const tooHard = e.sets.filter((s) => val(s) < lo).length >= Math.ceil(e.sets.length / 2);
    const tech = e.cam && e.cam.total >= 3 ? e.cam.good / e.cam.total : null;
    const pain = (log.douleurs || []).length && e.douleur;
    const lad = ladder(e.pattern, ctx);
    const idx = lad.findIndex((x) => x.id === ex.id);

    if (pain) {
      if (idx > 0) { state.program.levels[e.pattern] = lad[idx - 1].lvl; msgs.push({ t: 'down', txt: `${PATTERNS[e.pattern]} : douleur signalée → on revient à « ${lad[idx - 1].nom} ».` }); }
      continue;
    }
    if (allTop && !anyFail) {
      if (tech !== null && tech < 0.6) {
        msgs.push({ t: 'tech', txt: `${ex.nom} : tu as les répétitions, mais technique à ${Math.round(tech * 100)} % à la caméra. On consolide avant de monter.` });
      } else if (idx >= 0 && idx < lad.length - 1) {
        const nx = lad[idx + 1];
        state.program.levels[e.pattern] = nx.lvl;
        state.program.strikes[e.pattern] = 0;
        msgs.push({ t: 'up', txt: `🔥 ${PATTERNS[e.pattern]} : niveau supérieur ! Prochaine fois → « ${nx.nom} ».` });
      } else {
        msgs.push({ t: 'max', txt: ex.charge
          ? `${ex.nom} : haut de fourchette atteint → ajoute 1 bouteille (+0,5 à 1,5 kg) dans ton sac/pack.`
          : `${ex.nom} : dernier niveau dispo avec ton matériel → ralentis la descente (4–5 s) pour continuer à progresser.` });
      }
    } else if (tooHard && anyFail) {
      const k = (state.program.strikes[e.pattern] || 0) + 1;
      state.program.strikes[e.pattern] = k;
      if (k >= 2 && idx > 0) {
        state.program.levels[e.pattern] = lad[idx - 1].lvl;
        state.program.strikes[e.pattern] = 0;
        msgs.push({ t: 'down', txt: `${PATTERNS[e.pattern]} : trop dur deux fois de suite → on reprend « ${lad[idx - 1].nom} » pour mieux remonter.` });
      } else msgs.push({ t: 'hold', txt: `${ex.nom} : séance difficile, on garde le même niveau. Vise la qualité.` });
    } else {
      state.program.strikes[e.pattern] = 0;
    }
  }
  return msgs;
}

// ───────────── Planning / notifications ─────────────
export function nextSessionDate(state, now = new Date()) {
  const s = state.settings || {};
  const days = s.days || [1, 3, 5];
  const [hh, mm] = (s.time || '18:30').split(':').map(Number);
  const doneToday = (state.logs || []).some((l) => l.date === dateStr(now));
  for (let i = 0; i < 14; i++) {
    const d = addDays(now, i); d.setHours(hh, mm, 0, 0);
    if (!days.includes(isoDay(d))) continue;
    if (i === 0 && doneToday) continue;
    if (i === 0 && now - d > 3 * 3600e3) continue;
    return d;
  }
  return null;
}

export function weekStats(state, now = new Date()) {
  const mon = mondayOf(now);
  const days = state.settings?.days || [1, 3, 5];
  const logs = (state.logs || []).filter((l) => parseDate(l.date) >= mon && l.complete !== false);
  return { done: logs.length, planned: days.length, logs };
}

export function streakWeeks(state, now = new Date()) {
  const days = (state.settings?.days || [1, 3, 5]).length;
  const logs = (state.logs || []).filter((l) => l.complete !== false);
  if (!logs.length) return 0;
  let streak = 0;
  let mon = mondayOf(now);
  // semaine en cours : compte si objectif atteint, sinon ne casse pas la série
  const count = (m) => logs.filter((l) => { const d = parseDate(l.date); return d >= m && d < addDays(m, 7); }).length;
  if (count(mon) >= days) streak++;
  for (let i = 1; i < 104; i++) {
    const m = addDays(mon, -7 * i);
    if (count(m) >= days) streak++; else break;
  }
  return streak;
}

export function badges(state) {
  const logs = (state.logs || []).filter((l) => l.complete !== false);
  const n = logs.length;
  const totalReps = logs.reduce((a, l) => a + (l.exercises || []).reduce((b, e) => b + e.sets.reduce((c, s) => c + (s.reps || 0), 0), 0), 0);
  const waterDays = Object.values(state.water || {}).filter((v) => v >= (computeBody(state.profile).eau || 2000)).length;
  const ups = (state.history || []).filter((h) => h.t === 'up').length;
  const camSets = logs.reduce((a, l) => a + (l.exercises || []).filter((e) => e.cam?.total).length, 0);
  const streak = streakWeeks(state);
  return [
    { e: '🌱', nom: 'Premier pas', desc: '1re séance terminée', ok: n >= 1 },
    { e: '🔁', nom: 'Habitude lancée', desc: '5 séances', ok: n >= 5 },
    { e: '💪', nom: 'Régulier', desc: '15 séances', ok: n >= 15 },
    { e: '🏆', nom: 'Machine', desc: '36 séances (un cycle complet)', ok: n >= 36 },
    { e: '📅', nom: 'Semaine parfaite', desc: 'Toutes les séances d’une semaine', ok: streak >= 1 },
    { e: '🔥', nom: 'Série de 4', desc: '4 semaines parfaites d’affilée', ok: streak >= 4 },
    { e: '⬆️', nom: 'Level up', desc: 'Premier niveau gagné', ok: ups >= 1 },
    { e: '🚀', nom: 'En pleine ascension', desc: '10 niveaux gagnés', ok: ups >= 10 },
    { e: '💧', nom: 'Bien hydraté', desc: 'Objectif d’eau atteint 7 jours', ok: waterDays >= 7 },
    { e: '🎥', nom: 'Sous l’œil du coach', desc: '10 séries analysées à la caméra', ok: camSets >= 10 },
    { e: '💯', nom: '1 000 répétitions', desc: 'Au total', ok: totalReps >= 1000 },
  ];
}
