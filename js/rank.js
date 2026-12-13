// Système de rangs : G (départ) → F → E → D → C → B → A → Z (sommet).
// Un score sur 1000 points calculé à partir de tes vraies performances :
//   Force (350)       : niveau atteint sur chaque échelle d'exercices + tes tests (pompes, squats, gainage)
//   Régularité (300)  : séances faites vs prévues sur 4 semaines, total de séances, semaines parfaites d'affilée
//   Technique (150)   : qualité des répétitions mesurée par le coach caméra
//   Progression (200) : niveaux gagnés + volume de travail des 4 dernières semaines
// Le rang monte dès que tu passes le seuil ; il ne redescend que si tu passes nettement en dessous (marge de 30 pts),
// et d'un seul cran par semaine au maximum.
import { ctxFrom, ladder, currentExercise, streakWeeks, parseDate, dateStr, addDays, isoDay } from './program.js';
import { byId } from './exercises.js';

export const RANKS = [
  { id: 'G', min: 0, nom: 'Recrue', c1: '#aab4cf', c2: '#7c87a8' },
  { id: 'F', min: 120, nom: 'Initié', c1: '#e8b48a', c2: '#b8714a' },
  { id: 'E', min: 220, nom: 'Apprenti', c1: '#6ee7a8', c2: '#16b673' },
  { id: 'D', min: 340, nom: 'Confirmé', c1: '#4fe0d6', c2: '#1490b8' },
  { id: 'C', min: 470, nom: 'Athlète', c1: '#6aa8ff', c2: '#3d55ff' },
  { id: 'B', min: 610, nom: 'Élite', c1: '#c08bff', c2: '#7a3dff' },
  { id: 'A', min: 760, nom: 'Champion', c1: '#ffd45e', c2: '#ff8a3d' },
  { id: 'Z', min: 900, nom: 'Légende', c1: '#ff5fa2', c2: '#8b5cff' },
];
const HYST = 30;
const MAIN = ['squat', 'lunge', 'hinge', 'bridge', 'push', 'pull', 'press', 'coreA'];
const PUSH_COEF = { mur: 0.25, inclinees: 0.5, genoux: 0.65, classiques: 1 };
const clamp = (x) => Math.max(0, Math.min(1, x || 0));

export const rankById = Object.fromEntries(RANKS.map((r) => [r.id, r]));
export const rankFor = (score) => [...RANKS].reverse().find((r) => score >= r.min) || RANKS[0];
const idx = (id) => RANKS.findIndex((r) => r.id === id);

/** Calcule le score détaillé (0–1000) à partir des données. */
export function computeScore(state, now = new Date()) {
  const ctx = ctxFrom(state);
  const logs = (state.logs || []).filter((l) => l.complete !== false);

  // ── Force (350) ──
  const lad = MAIN.map((pt) => {
    const l = ladder(pt, ctx); const cur = currentExercise(state, pt, ctx);
    if (l.length < 2 || !cur) return null;
    return Math.max(0, l.findIndex((e) => e.id === cur.id)) / (l.length - 1);
  }).filter((x) => x != null);
  const ladPts = (lad.length ? lad.reduce((a, b) => a + b, 0) / lad.length : 0) * 200;
  const t = [...(state.tests || [])].sort((a, b) => a.date.localeCompare(b.date)).pop();
  const pe = t ? (t.pompes || 0) * (PUSH_COEF[t.pompesType] ?? 0.5) : 0;
  const testPts = t ? clamp(pe / 40) * 60 + clamp((t.squats || 0) / 60) * 50 + clamp((t.planche || 0) / 150) * 40 : 0;
  const force = ladPts + testPts;

  // ── Régularité (300) ──
  const days = state.settings?.days || [1, 3, 5];
  const start = state.program?.startDate ? parseDate(state.program.startDate) : now;
  const from = new Date(Math.max(start, addDays(now, -27)));
  let planned = 0;
  for (let d = new Date(from); dateStr(d) <= dateStr(now); d = addDays(d, 1)) if (days.includes(isoDay(d))) planned++;
  const done28 = logs.filter((l) => parseDate(l.date) >= from).length;
  const adherence = planned ? clamp(done28 / planned) : 0;
  const confidence = clamp(planned / 12); // il faut ~4 semaines pour juger la régularité
  const regul = adherence * confidence * 150 + clamp(logs.length / 60) * 100 + clamp(streakWeeks(state, now) / 8) * 50;

  // ── Technique (150) ──
  const camLogs = logs.filter((l) => (l.exercises || []).some((e) => e.cam?.total)).slice(-10);
  let camRate = null;
  if (camLogs.length) {
    const tot = camLogs.reduce((a, l) => a + l.exercises.reduce((b, e) => b + (e.cam?.total || 0), 0), 0);
    const good = camLogs.reduce((a, l) => a + l.exercises.reduce((b, e) => b + (e.cam?.good || 0), 0), 0);
    camRate = tot ? good / tot : null;
  }
  const tech = camRate == null ? 75 : clamp(camRate) * 150;

  // ── Progression (200) ──
  const ups = (state.history || []).filter((h) => h.t === 'up').length;
  const reps28 = logs.filter((l) => parseDate(l.date) >= addDays(now, -27)).reduce((a, l) => a + (l.exercises || []).reduce((b, e) => b + e.sets.reduce((c, s) => c + (byId[e.id]?.type === 'hold' ? Math.round((s.secs || 0) / 3) : (s.reps || 0)), 0), 0), 0);
  const prog = clamp(ups / 25) * 120 + clamp(reps28 / 1500) * 80;

  const parts = [
    { id: 'force', nom: 'Force', pts: force, max: 350, tip: 'Monte de niveau sur tes exercices et refais tes tests (semaines 8 et 12).' },
    { id: 'regul', nom: 'Régularité', pts: regul, max: 300, tip: 'Fais toutes les séances prévues : c’est ce qui rapporte le plus.' },
    { id: 'tech', nom: 'Technique', pts: tech, max: 150, tip: camRate == null ? 'Fais tes séries avec le coach caméra (app du Mac) : une technique propre rapporte jusqu’à 150 pts.' : 'Corrige les remarques du coach caméra pour valider plus de reps « propres ».' },
    { id: 'prog', nom: 'Progression', pts: prog, max: 200, tip: 'Vise +1 répétition à chaque séance pour débloquer les niveaux suivants.' },
  ];
  const score = Math.round(parts.reduce((a, p) => a + p.pts, 0));
  return { score, parts, camRate };
}

/** Infos d'affichage : rang actuel, suivant, progression vers le suivant. */
export function rankInfo(state) {
  const s = computeScore(state);
  const curId = state.rank?.current || rankFor(s.score).id;
  const cur = rankById[curId];
  const next = RANKS[idx(curId) + 1] || null;
  const pct = next ? clamp((s.score - cur.min) / (next.min - cur.min)) : 1;
  const weakest = [...s.parts].sort((a, b) => a.pts / a.max - b.pts / b.max)[0];
  return { ...s, cur, next, pct, toNext: next ? Math.max(0, next.min - s.score) : 0, weakest };
}

/** Met à jour le rang enregistré. Renvoie { from, to, dir } si le rang a changé, sinon null. */
export function updateRank(state, reason = '', now = new Date()) {
  const { score } = computeScore(state, now);
  const target = rankFor(score);
  const r = state.rank || null;
  if (!r) {
    state.rank = { current: target.id, score, best: target.id, history: [{ date: dateStr(now), rank: target.id, score, t: 'start' }] };
    return { from: null, to: target.id, dir: 'start' };
  }
  r.score = score;
  if (typeof window !== 'undefined') setTimeout(() => window.dispatchEvent(new CustomEvent('coach:rank')), 0);
  const ci = idx(r.current);
  let ni = ci;
  if (idx(target.id) > ci) ni = idx(target.id);
  else if (score < RANKS[ci].min - HYST) {
    // on ne perd qu'un rang par semaine au maximum : le temps de se remettre en route
    const last = r.lastDown ? (now - new Date(r.lastDown)) / 864e5 : Infinity;
    if (last >= 7) ni = ci - 1;
  }
  if (ni === ci) return null;
  const from = r.current, to = RANKS[ni].id, dir = ni > ci ? 'up' : 'down';
  r.current = to;
  if (dir === 'down') r.lastDown = now.toISOString();
  if (idx(to) > idx(r.best || 'G')) r.best = to;
  r.history = [...(r.history || []), { date: dateStr(now), rank: to, from, score, t: dir, why: reason }].slice(-60);
  return { from, to, dir };
}

/** Badge de rang (HTML). */
export function rankBadge(id, size = 56) {
  const r = rankById[id] || RANKS[0];
  return `<span class="rank-badge rank-${r.id}" style="--rk1:${r.c1};--rk2:${r.c2};width:${size}px;height:${size}px;font-size:${Math.round(size * 0.52)}px;border-radius:${Math.round(size * 0.3)}px">${r.id}</span>`;
}

/** Carte complète du rang. */
export function rankCard(state, { compact = false } = {}) {
  const i = rankInfo(state);
  const ladderHTML = `<div class="rank-ladder">${RANKS.map((r) => `<span class="${r.id === i.cur.id ? 'cur' : idx(r.id) < idx(i.cur.id) ? 'past' : ''}" style="--rk1:${r.c1};--rk2:${r.c2}" title="${r.nom} · ${r.min} pts">${r.id}</span>`).join('')}</div>`;
  return `<div class="card rank-card">
    <div class="rank-top">
      ${rankBadge(i.cur.id, compact ? 64 : 76)}
      <div class="rank-txt">
        <div class="eyebrow">Ton rang</div>
        <h2>Rang ${i.cur.id} · ${i.cur.nom}</h2>
        <div class="muted small"><b>${i.score}</b> / 1000 pts${i.next ? ` · encore <b>${i.toNext} pts</b> pour le rang ${i.next.id}` : ' · rang maximum atteint 👑'}</div>
      </div>
    </div>
    <div class="bar rank-bar" style="--rk1:${(i.next || i.cur).c1};--rk2:${(i.next || i.cur).c2}"><div style="width:${Math.round(i.pct * 100)}%"></div></div>
    ${ladderHTML}
    ${compact ? '' : `<div class="rank-parts">${i.parts.map((p) => `<div><div class="row between" style="margin:0"><span>${p.nom}</span><small class="muted">${Math.round(p.pts)} / ${p.max}</small></div><div class="bar thin"><div style="width:${Math.round((p.pts / p.max) * 100)}%"></div></div></div>`).join('')}</div>`}
    <p class="tip" style="margin-top:12px">⬆️ <span><b>Pour monter :</b> ${i.weakest.tip}</span></p>
  </div>`;
}
