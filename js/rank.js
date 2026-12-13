// Rangs G → F → E → D → C → B → A → Z, centrés sur tes PERFORMANCES réelles.
//
// 6 disciplines, chacune avec son propre rang, calculé sur tes meilleures perfs des 8 dernières semaines :
//   Poussée   : meilleure série de pompes / dips / épaules, convertie en « pompes classiques équivalentes »
//   Jambes    : meilleure série de squats / fentes / ponts, en « squats au poids du corps équivalents »
//   Tirage    : meilleure série de rowing / tirage, en « rowings équivalents »
//   Gainage   : meilleur temps de planche (ou équivalent)
//   Endurance : plus gros volume de travail dans une séance (répétitions équivalentes)
//   Technique : part de répétitions « propres » validées par le coach caméra (300 dernières)
// Une répétition d'un exercice plus dur vaut plus (×1,3 par niveau au-dessus de la référence).
// Les barèmes tiennent compte du sexe et de l'âge.
//
// Le rang global (sur 1000) est la moyenne pondérée des disciplines, avec des épreuves de promotion :
//   - pas de point faible : aucune discipline à plus de 2 rangs sous le rang visé
//   - activité : assez de séances sur les 4 dernières semaines
//   - à partir de B : un test récent (Progrès → Tests) et la technique évaluée à la caméra
// Chaque rang a 3 divisions (III → II → I). On ne descend que nettement sous le seuil, d'un rang par semaine max.
import { dateStr, parseDate, addDays } from './program.js';
import { byId } from './exercises.js';
import { CAN_CAM } from './env.js';

const STEP = 125;
export const RANKS = [
  { id: 'G', nom: 'Recrue', c1: '#aab4cf', c2: '#7c87a8' },
  { id: 'F', nom: 'Initié', c1: '#e8b48a', c2: '#b8714a' },
  { id: 'E', nom: 'Apprenti', c1: '#6ee7a8', c2: '#16b673' },
  { id: 'D', nom: 'Confirmé', c1: '#4fe0d6', c2: '#1490b8' },
  { id: 'C', nom: 'Athlète', c1: '#6aa8ff', c2: '#3d55ff' },
  { id: 'B', nom: 'Élite', c1: '#c08bff', c2: '#7a3dff' },
  { id: 'A', nom: 'Champion', c1: '#ffd45e', c2: '#ff8a3d' },
  { id: 'Z', nom: 'Légende', c1: '#ff5fa2', c2: '#8b5cff' },
].map((r, i) => ({ ...r, i, min: i * STEP }));
export const rankById = Object.fromEntries(RANKS.map((r) => [r.id, r]));
const HYST = 30;
const WINDOW = 56; // jours pris en compte pour les perfs
const DIVS = ['III', 'II', 'I'];
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x || 0));
const idxOf = (id) => Math.max(0, RANKS.findIndex((r) => r.id === id));

// ── Disciplines et barèmes (homme adulte ; ajustés selon le profil) ──
export const DISCIPLINES = [
  { id: 'pousser', nom: 'Poussée', ic: '💪', unit: 'pompes éq.', w: 0.22, std: [0, 3, 8, 15, 25, 35, 50, 70], patterns: ['push', 'press', 'triceps'],
    tip: 'Va au maximum PROPRE sur ta dernière série de pompes, ou passe à la variante plus dure.' },
  { id: 'jambes', nom: 'Jambes', ic: '🦵', unit: 'squats éq.', w: 0.22, std: [0, 12, 22, 32, 45, 60, 80, 110], patterns: ['squat', 'lunge', 'hinge', 'bridge'],
    tip: 'Ajoute de la charge (pack d’eau, sac) ou passe au squat pause / fentes bulgares.' },
  { id: 'tirer', nom: 'Tirage', ic: '🧗', unit: 'rowings éq.', w: 0.14, std: [0, 6, 10, 15, 20, 28, 36, 48], patterns: ['pull', 'back', 'biceps'],
    tip: 'Charge ton sac pour le rowing et tiens 1 s en haut de chaque répétition.' },
  { id: 'gainage', nom: 'Gainage', ic: '🛡️', unit: 's', w: 0.14, std: [0, 20, 35, 55, 80, 110, 150, 210], patterns: ['coreA', 'coreB', 'delts'],
    tip: 'Refais le test de planche (Progrès → Mes tests) et gagne 10 s à chaque fois.' },
  { id: 'endurance', nom: 'Endurance', ic: '🔋', unit: 'reps éq. / séance', w: 0.18, std: [0, 60, 120, 190, 270, 360, 470, 620], patterns: null,
    tip: 'Fais toutes les séries prévues et le finisher : c’est le volume de la séance qui compte.' },
  { id: 'technique', nom: 'Technique', ic: '🎯', unit: '% propres', w: 0.10, std: [0, 40, 55, 65, 75, 83, 90, 95], patterns: null,
    tip: 'Active le coach caméra pendant tes séries (ou combats dans l’Arène) et corrige ses remarques.' },
];
const REF = { push: 4, press: 3, triceps: 2, squat: 2, lunge: 2, hinge: 2, bridge: 1, pull: 2, back: 2, biceps: 2, coreA: 2, coreB: 3, delts: 2 };
const PUSH_TEST = { mur: 0.25, inclinees: 0.5, genoux: 0.65, classiques: 1 };
const SEX = { homme: {}, femme: { pousser: 0.55, jambes: 0.85, tirer: 0.75, gainage: 0.9, endurance: 0.9 }, autre: { pousser: 0.75, jambes: 0.92, tirer: 0.85, gainage: 0.95, endurance: 0.95 } };
const ageFactor = (a) => (!a || a <= 35 ? 1 : a <= 45 ? 0.92 : a <= 55 ? 0.84 : a <= 65 ? 0.75 : 0.65);

/** Coefficient de difficulté d'un exercice (1 = exercice de référence de sa famille). */
export function coefOf(exId) {
  const ex = byId[exId];
  if (!ex) return 1;
  return Math.pow(1.3, (ex.lvl || 1) - (REF[ex.pattern] ?? 2)) * (ex.side && ex.type !== 'hold' ? 1.5 : 1);
}
function standards(state, d) {
  const p = state.profile || {};
  const f = (SEX[p.sexe] || SEX.autre)[d.id] ?? 1;
  const a = d.id === 'technique' ? 1 : ageFactor(+p.age);
  return d.std.map((v) => v * f * a);
}
/** Score 0–1000 d'une valeur sur un barème (chaque palier vaut 125 pts). */
function scoreOn(v, std) {
  if (!(v > 0)) return 0;
  for (let i = std.length - 1; i >= 1; i--) {
    if (v >= std[i]) {
      if (i === std.length - 1) return Math.min(1000, i * STEP + STEP * clamp((v - std[i]) / (std[i] * 0.4)));
      return i * STEP + STEP * clamp((v - std[i]) / (std[i + 1] - std[i]));
    }
  }
  return STEP * clamp(v / std[1]);
}

/** Meilleures performances (8 dernières semaines, ou depuis toujours avec allTime). */
export function bests(state, { now = new Date(), allTime = false } = {}) {
  const from = allTime ? '0000' : dateStr(addDays(now, -WINDOW));
  const logs = (state.logs || []).filter((l) => (l.date || '') >= from);
  const tests = (state.tests || []).filter((t) => (t.date || '') >= from);
  const best = { pousser: null, jambes: null, tirer: null, gainage: null, endurance: null, technique: null };
  const consider = (k, v, date, src) => { if (v > 0 && (!best[k] || v > best[k].v)) best[k] = { v: Math.round(v * 10) / 10, date, src }; };
  for (const t of tests) {
    consider('pousser', (t.pompes || 0) * (PUSH_TEST[t.pompesType] ?? 0.5), t.date, 'test de pompes');
    consider('jambes', t.squats || 0, t.date, 'test de squats');
    consider('gainage', t.planche || 0, t.date, 'test de planche');
  }
  let wGood = 0, total = 0;
  for (const l of [...logs].reverse()) {
    let vol = 0;
    for (const e of l.exercises || []) {
      const ex = byId[e.id];
      if (!ex) continue;
      const disc = DISCIPLINES.find((d) => d.patterns?.includes(ex.pattern));
      const c = coefOf(e.id);
      for (const s of e.sets || []) {
        const v = ex.type === 'hold' ? (s.secs || 0) * c : (s.reps || 0) * c;
        vol += ex.type === 'hold' ? v / 3 : v;
        // gainage : une série en répétitions (dead bug, taps…) compte ~2 s par rep
        if (disc) consider(disc.id, disc.id === 'gainage' && ex.type !== 'hold' ? v * 2 : v, l.date, ex.nom);
        if (s.cam?.total && total < 300) { total += s.cam.total; wGood += (s.cam.score ?? (s.cam.good || 0) / s.cam.total) * s.cam.total; }
      }
    }
    consider('endurance', vol, l.date, 'séance');
  }
  for (const a of (state.rpg?.camStats || []).filter((x) => (x.date || '') >= from)) { total += a.total || 0; wGood += (a.good || 0) + (a.ok || 0) * 0.5; }
  if (total) best.technique = { v: total >= 20 ? Math.round((wGood / total) * 100) : null, total, src: `${total} reps analysées` };
  return best;
}

/** Calcule tout : disciplines, score global, activité. */
export function computeScore(state, now = new Date()) {
  const b = bests(state, { now });
  const disc = DISCIPLINES.map((d) => {
    const std = standards(state, d);
    const raw = b[d.id];
    const evaluated = d.id === 'technique' ? raw?.v != null : true;
    const value = raw?.v ?? 0;
    let sc = evaluated ? scoreOn(value, std) : 0;
    if (d.id === 'technique' && evaluated) sc *= clamp(raw.total / 150, 0.6, 1); // il faut assez de reps analysées
    sc = Math.round(sc);
    const ri = Math.min(7, Math.floor(sc / STEP));
    const next = ri < 7 ? std[ri + 1] : null;
    return { ...d, std, value, raw, evaluated, score: sc, rank: RANKS[ri], next: next != null ? Math.ceil(next * 10) / 10 : null };
  });
  const used = disc.filter((d) => d.evaluated);
  const wsum = used.reduce((a, d) => a + d.w, 0) || 1;
  const score = Math.round(used.reduce((a, d) => a + d.score * d.w, 0) / wsum);
  const from28 = dateStr(addDays(now, -27));
  const sessions28 = (state.logs || []).filter((l) => (l.date || '') >= from28).length;
  const lastTest = [...(state.tests || [])].sort((a, c) => a.date.localeCompare(c.date)).pop();
  const testAge = lastTest ? Math.round((now - parseDate(lastTest.date)) / 864e5) : Infinity;
  // depuis quand tu t'entraînes : l'exigence d'activité est réduite les 4 premières semaines
  const start = state.program?.startDate || (state.createdAt || '').slice(0, 10) || dateStr(now);
  const daysIn = Math.max(0, Math.round((now - parseDate(start)) / 864e5));
  return { score, disc, sessions28, testAge, daysIn, bests: b };
}

const ACT = [0, 0, 1, 3, 4, 6, 8, 10];
/** Épreuves de promotion pour atteindre le rang d'indice i. */
export function gatesFor(s, i, { tolerant = false } = {}) {
  const need = Math.max(0, Math.round(ACT[i] * clamp((s.daysIn ?? 28) / 28)) - (tolerant ? 1 : 0));
  const weak = s.disc.filter((d) => d.evaluated && d.id !== 'technique' && d.rank.i < i - 2);
  const g = [
    { id: 'score', ok: s.score >= RANKS[i].min - (tolerant ? HYST : 0), txt: `${RANKS[i].min} pts au score global (tu as ${s.score})` },
    { id: 'weak', ok: !weak.length, txt: weak.length ? `Pas de point faible : remonte ${weak.map((d) => `${d.nom} (${d.rank.id})`).join(', ')} au rang ${RANKS[Math.max(0, i - 2)].id}` : 'Pas de point faible (aucune discipline à plus de 2 rangs en dessous)' },
    { id: 'act', ok: s.sessions28 >= need, txt: `${need} séance${need > 1 ? 's' : ''} sur les 4 dernières semaines (tu en as ${s.sessions28})` },
  ];
  if (i >= 5) {
    g.push({ id: 'test', ok: s.testAge <= 70, txt: 'Un test récent, de moins de 10 semaines (Progrès → Mes tests)' });
    if (CAN_CAM) {
      const t = s.disc.find((d) => d.id === 'technique');
      g.push({ id: 'tech', ok: t.evaluated && t.rank.i >= i - 2, txt: `Technique évaluée à la caméra, au moins rang ${RANKS[i - 2].id}` });
    }
  }
  return g;
}
const eligible = (s, i, tolerant) => i === 0 || gatesFor(s, i, { tolerant }).every((g) => g.ok);
const targetIndex = (s) => { let i = 0; for (let k = 1; k < RANKS.length; k++) { if (eligible(s, k)) i = k; else break; } return i; };
const division = (score, i) => (i >= 7 ? '' : DIVS[Math.min(2, Math.floor(clamp((score - RANKS[i].min) / STEP) * 3))]);

export const rankFor = (score) => [...RANKS].reverse().find((r) => score >= r.min) || RANKS[0];

/** Infos d'affichage : rang actuel, division, suivant, épreuves, point faible. */
export function rankInfo(state, now = new Date()) {
  const s = computeScore(state, now);
  const curId = state.rank?.v === 2 && state.rank.current ? state.rank.current : RANKS[targetIndex(s)].id;
  const cur = rankById[curId];
  const next = RANKS[cur.i + 1] || null;
  const pct = next ? clamp((s.score - cur.min) / STEP) : 1;
  const gates = next ? gatesFor(s, next.i) : [];
  const blocked = !!next && s.score >= next.min && gates.some((g) => !g.ok);
  const weakest = [...s.disc].sort((a, b) => a.score - b.score)[0];
  const div = division(s.score, cur.i);
  return { ...s, cur, div, next, pct, toNext: next ? Math.max(0, next.min - s.score) : 0, gates, blocked, weakest, label: `${cur.id}${div ? ` ${div}` : ''}` };
}

/** Met à jour le rang enregistré. Renvoie { from, to, dir } si le rang a changé, sinon null. */
export function updateRank(state, reason = '', now = new Date()) {
  const s = computeScore(state, now);
  const ti = targetIndex(s);
  const r = state.rank || null;
  if (typeof window !== 'undefined') setTimeout(() => window.dispatchEvent(new CustomEvent('coach:rank')), 0);
  if (!r || r.v !== 2) {
    // première fois, ou passage au nouveau système de rangs : on reclasse directement
    const prev = r?.current || null;
    state.rank = { v: 2, current: RANKS[ti].id, score: s.score, best: RANKS[ti].id,
      history: [...(r?.history || []), { date: dateStr(now), rank: RANKS[ti].id, from: prev, score: s.score, t: r ? 'reset' : 'start', why: r ? 'Nouveau système de rangs (performances)' : reason }].slice(-60) };
    return { from: prev, to: RANKS[ti].id, dir: r ? 'reset' : 'start' };
  }
  r.score = s.score;
  const ci = idxOf(r.current);
  let ni = ci;
  if (ti > ci) ni = ti;
  else if (ti < ci && !eligible(s, ci, true)) {
    const last = r.lastDown ? (now - new Date(r.lastDown)) / 864e5 : Infinity;
    if (last >= 7) ni = ci - 1;
  }
  if (ni === ci) return null;
  const from = r.current, to = RANKS[ni].id, dir = ni > ci ? 'up' : 'down';
  r.current = to;
  if (dir === 'down') r.lastDown = now.toISOString();
  if (ni > idxOf(r.best || 'G')) r.best = to;
  r.history = [...(r.history || []), { date: dateStr(now), rank: to, from, score: s.score, t: dir, why: reason }].slice(-60);
  return { from, to, dir };
}

/** Records personnels depuis le début (pour détecter les nouveaux records). */
export function records(state) {
  const b = bests(state, { allTime: true });
  return Object.fromEntries(['pousser', 'jambes', 'tirer', 'gainage', 'endurance'].map((k) => [k, b[k]?.v || 0]));
}

// ───────────── Affichage ─────────────
export function rankBadge(id, size = 56, div = '') {
  const r = rankById[id] || RANKS[0];
  return `<span class="rank-badge rank-${r.id}" style="--rk1:${r.c1};--rk2:${r.c2};width:${size}px;height:${size}px;font-size:${Math.round(size * 0.52)}px;border-radius:${Math.round(size * 0.3)}px">${r.id}${div ? `<i>${div}</i>` : ''}</span>`;
}
const fmt = (v) => (v == null ? '—' : Number(v).toLocaleString('fr-FR', { maximumFractionDigits: 1 }));

/** Radar des disciplines (SVG). */
export function radar(disc, size = 260) {
  const c = size / 2, R = size / 2 - 40, n = disc.length;
  const pt = (i, f) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [c + Math.cos(a) * R * f, c + Math.sin(a) * R * f]; };
  const P = (i, f) => pt(i, f).map((x) => x.toFixed(1)).join(',');
  const rings = [0.25, 0.5, 0.75, 1].map((f) => `<polygon points="${disc.map((_, i) => P(i, f)).join(' ')}" class="rd-ring"/>`).join('');
  const axes = disc.map((_, i) => `<line x1="${c}" y1="${c}" x2="${pt(i, 1)[0].toFixed(1)}" y2="${pt(i, 1)[1].toFixed(1)}" class="rd-ax"/>`).join('');
  const poly = disc.map((d, i) => P(i, Math.max(0.05, d.score / 1000))).join(' ');
  const labels = disc.map((d, i) => { const [x, y] = pt(i, 1.24); return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" class="rd-lb" text-anchor="middle" dominant-baseline="middle">${d.ic}<tspan class="rd-rk" dx="3">${d.evaluated ? d.rank.id : '?'}</tspan></text>`; }).join('');
  return `<svg viewBox="0 0 ${size} ${size}" class="radar" role="img" aria-label="Profil de performances">${rings}${axes}<polygon points="${poly}" class="rd-val"/>${labels}</svg>`;
}

/** Carte du rang. compact = accueil ; sinon carte complète (Progrès). */
export function rankCard(state, { compact = false } = {}) {
  const i = rankInfo(state);
  const ladderHTML = `<div class="rank-ladder">${RANKS.map((r) => `<span class="${r.id === i.cur.id ? 'cur' : r.i < i.cur.i ? 'past' : ''}" style="--rk1:${r.c1};--rk2:${r.c2}" title="${r.nom} · ${r.min} pts">${r.id}</span>`).join('')}</div>`;
  const discList = `<div class="disc-list">${i.disc.map((d) => `<div class="disc">
      ${rankBadge(d.evaluated ? d.rank.id : 'G', 36)}
      <div class="disc-txt"><div class="row between" style="margin:0"><b>${d.ic} ${d.nom}</b><small class="muted">${d.evaluated ? `${d.score} pts` : 'non évalué'}</small></div>
        <div class="bar thin" style="--rk1:${d.rank.c1};--rk2:${d.rank.c2}"><div style="width:${d.evaluated ? Math.round(((d.score % STEP) / STEP) * 100) : 0}%"></div></div>
        <small class="muted">${d.evaluated && d.value > 0 ? `Meilleure perf : <b>${fmt(d.value)}</b> ${d.unit}${d.next != null ? ` · rang ${RANKS[d.rank.i + 1].id} à <b>${fmt(d.next)}</b>` : ' · sommet 👑'}`
          : d.id === 'technique' ? (CAN_CAM ? `Fais au moins 20 répétitions avec le coach caméra${d.raw?.total ? ` (${d.raw.total} pour l’instant)` : ''}` : 'Disponible avec la caméra') : `Pas encore de série enregistrée · rang ${RANKS[1].id} à ${fmt(d.std[1])} ${d.unit}`}</small></div>
    </div>`).join('')}</div>`;
  const gatesHTML = i.next ? `<div class="gates"><b>Épreuves pour le rang ${i.next.id} · ${i.next.nom}</b>${i.gates.map((g) => `<div class="gate ${g.ok ? 'ok' : ''}"><span>${g.ok ? '✓' : '○'}</span>${g.txt}</div>`).join('')}</div>` : '';
  return `<div class="card rank-card">
    <div class="rank-top">
      ${rankBadge(i.cur.id, compact ? 64 : 76, i.div)}
      <div class="rank-txt">
        <div class="eyebrow">Ton rang</div>
        <h2>Rang ${i.label} · ${i.cur.nom}</h2>
        <div class="muted small"><b>${i.score}</b> / 1000 pts${i.next ? (i.blocked ? ` · <b>score atteint</b> pour ${i.next.id} : réussis les épreuves` : ` · encore <b>${i.toNext} pts</b> pour le rang ${i.next.id}`) : ' · rang maximum atteint 👑'}</div>
      </div>
    </div>
    <div class="bar rank-bar" style="--rk1:${(i.next || i.cur).c1};--rk2:${(i.next || i.cur).c2}"><div style="width:${Math.round(i.pct * 100)}%"></div></div>
    ${ladderHTML}
    ${compact ? `<div class="disc-chips">${i.disc.map((d) => `<span title="${d.nom}" style="--rk1:${d.rank.c1};--rk2:${d.rank.c2}" class="${d.evaluated ? '' : 'off'}">${d.ic}<b>${d.evaluated ? d.rank.id : '–'}</b></span>`).join('')}</div>`
      : `<div class="rank-body">${radar(i.disc)}${discList}</div>${gatesHTML}`}
    <p class="tip" style="margin-top:12px">⬆️ <span><b>Pour monter :</b> ${i.blocked ? (i.gates.find((g) => !g.ok)?.txt || '') : `${i.weakest.nom} est ton point faible. ${i.weakest.tip}`}</span></p>
  </div>`;
}
