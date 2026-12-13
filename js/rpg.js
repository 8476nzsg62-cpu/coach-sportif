// Mode RPG : ton héros gagne de l'XP avec tes vraies répétitions.
// - Niveau et XP : chaque répétition (pondérée par la difficulté), séance terminée, records, quêtes, boss.
// - Caractéristiques : tirées de tes performances (rangs par discipline) : Force, Puissance, Endurance, Défense, Précision.
// - Classe : selon ta caractéristique dominante.
// - Quêtes du jour : 3 objectifs concrets, renouvelés chaque jour.
// - Arène : des boss à vaincre en temps limité ; chaque répétition validée par la caméra leur inflige des dégâts,
//   une répétition parfaite = coup critique, et les combos de reps propres multiplient les dégâts.
import { dateStr } from './program.js';
import { computeScore, coefOf, records, DISCIPLINES } from './rank.js';
import { byId } from './exercises.js';
import { CAN_CAM } from './env.js';

const today = () => dateStr();
export const need = (lvl) => Math.round(100 * Math.pow(lvl, 1.45));

export function rpg(state) {
  const r = (state.rpg = state.rpg || {});
  r.xp = r.xp || 0;
  r.bosses = r.bosses || {};
  r.camStats = r.camStats || [];
  r.trophies = r.trophies || [];
  if (!r.day || r.day.date !== today()) r.day = { date: today(), camReps: 0, camGood: 0, combo: 0, comboMax: 0, holdGood: 0, bossWins: 0, xp: 0, claimed: [] };
  return r;
}
export function levelOf(xp) {
  let lvl = 1, rest = Math.max(0, xp || 0);
  while (rest >= need(lvl) && lvl < 99) { rest -= need(lvl); lvl++; }
  return { lvl, cur: Math.round(rest), need: need(lvl), pct: rest / need(lvl) };
}
/** Ajoute de l'XP ; renvoie { gained, from, to } (niveaux avant / après). */
export function gain(state, xp) {
  const r = rpg(state);
  const from = levelOf(r.xp).lvl;
  r.xp += Math.max(0, Math.round(xp));
  r.day.xp += Math.max(0, Math.round(xp));
  return { gained: Math.round(xp), from, to: levelOf(r.xp).lvl };
}

// ── Héros ──
export const STATS = [
  { id: 'FOR', nom: 'Force', from: ['pousser', 'tirer'], cls: ['Titan', '💪'] },
  { id: 'PUI', nom: 'Puissance', from: ['jambes'], cls: ['Colosse', '🦵'] },
  { id: 'END', nom: 'Endurance', from: ['endurance'], cls: ['Rôdeur', '🏹'] },
  { id: 'DEF', nom: 'Défense', from: ['gainage'], cls: ['Paladin', '🛡️'] },
  { id: 'PRE', nom: 'Précision', from: ['technique'], cls: ['Maître d’armes', '🎯'] },
];
const TITLES = [[1, 'Novice'], [5, 'Écuyer'], [10, 'Chevalier'], [18, 'Champion'], [28, 'Héros'], [40, 'Légende vivante']];
export function heroInfo(state) {
  const r = rpg(state);
  const lv = levelOf(r.xp);
  const s = computeScore(state);
  const byD = Object.fromEntries(s.disc.map((d) => [d.id, d]));
  const stats = STATS.map((st) => {
    const ds = st.from.map((k) => byD[k]).filter((d) => d && d.evaluated);
    return { ...st, val: ds.length ? Math.round(ds.reduce((a, d) => a + d.score, 0) / ds.length / 10) : 0 };
  });
  const sorted = [...stats].sort((a, b) => b.val - a.val);
  const balanced = sorted[0].val - sorted[sorted.length - 1].val < 12;
  const cls = balanced ? ['Aventurier', '🧭'] : sorted[0].cls;
  const title = [...TITLES].reverse().find(([l]) => lv.lvl >= l)[1];
  return { ...lv, xp: r.xp, stats, classe: { nom: cls[0], em: cls[1] }, title, bosses: r.bosses, trophies: r.trophies };
}

// ── Répétitions vues par la caméra ──
const Q = { good: 1.5, ok: 1, bad: 0.25 };
// la caméra compte chaque côté séparément : pas de bonus « par côté » ici
const repCoef = (exId) => coefOf(exId) / (byId[exId]?.side && byId[exId]?.type !== 'hold' ? 1.5 : 1);
/** Une répétition analysée. arena = combat/entraînement libre (compte pour la Technique). */
export function camRep(state, { q = 'ok', exId, arena = false }) {
  const r = rpg(state);
  const d = r.day;
  d.camReps++;
  if (q === 'good') d.camGood++;
  d.combo = q === 'bad' ? 0 : d.combo + 1;
  d.comboMax = Math.max(d.comboMax, d.combo);
  if (arena) {
    let row = r.camStats.find((x) => x.date === today());
    if (!row) { row = { date: today(), good: 0, ok: 0, total: 0 }; r.camStats.push(row); r.camStats = r.camStats.slice(-90); }
    row.total++; if (q === 'good') row.good++; else if (q === 'ok') row.ok++;
  }
  const xp = Math.round((q === 'good' ? 3 : q === 'ok' ? 2 : 0) * repCoef(exId));
  const g = gain(state, xp);
  return { ...g, crit: q === 'good' && d.combo >= 3, combo: d.combo };
}
export function camHold(state, secs) { const r = rpg(state); r.day.holdGood += secs; return gain(state, secs / 4); }

// ── Quêtes du jour ──
function seeded(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) / 4294967296); }
function todayStats(state) {
  const r = rpg(state);
  const logs = (state.logs || []).filter((l) => l.date === today());
  let reps = 0, hold = 0, camGood = 0;
  for (const l of logs) for (const e of l.exercises || []) {
    const ex = byId[e.id];
    for (const s of e.sets || []) {
      if (ex?.type === 'hold') { if (['coreA', 'coreB'].includes(ex.pattern)) hold += s.secs || 0; } else reps += s.reps || 0;
      camGood += s.cam?.good || 0;
    }
  }
  return { sessions: logs.filter((l) => l.complete !== false).length, reps: reps + r.day.camReps, hold: hold + r.day.holdGood, camGood: camGood + r.day.camGood, comboMax: r.day.comboMax, boss: r.day.bossWins, water: state.water?.[today()] || 0 };
}
export function questsFor(state) {
  const lvl = levelOf(rpg(state).xp).lvl;
  const tier = Math.min(3, Math.floor(lvl / 6));
  const sessionDay = (state.settings?.days || []).includes(((new Date().getDay() + 6) % 7) + 1);
  const pool = [
    { id: 'volume', txt: (n) => `Fais ${n} répétitions dans la journée`, goal: [60, 90, 120, 160][tier], key: 'reps', xp: 50 },
    { id: 'gainage', txt: (n) => `Cumule ${n} s de gainage`, goal: [45, 60, 90, 120][tier], key: 'hold', xp: 40 },
    { id: 'eau', txt: () => 'Bois 2 L d’eau', goal: 2000, key: 'water', xp: 30, fmt: (v) => `${(v / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} L` },
    ...(CAN_CAM ? [
      { id: 'cam', txt: (n) => `Valide ${n} répétitions propres devant la caméra`, goal: [15, 25, 35, 50][tier], key: 'camGood', xp: 60 },
      { id: 'combo', txt: (n) => `Enchaîne un combo de ${n} reps sans faute`, goal: [5, 8, 10, 12][tier], key: 'comboMax', xp: 50 },
      { id: 'boss', txt: () => 'Bats un boss dans l’Arène', goal: 1, key: 'boss', xp: 70 },
    ] : []),
  ];
  const rnd = seeded(today());
  const picked = [];
  if (sessionDay) picked.push({ id: 'seance', txt: () => 'Termine ta séance du jour', goal: 1, key: 'sessions', xp: 80 });
  const rest = [...pool];
  while (picked.length < 3 && rest.length) picked.push(rest.splice(Math.floor(rnd() * rest.length), 1)[0]);
  const st = todayStats(state);
  const claimed = rpg(state).day.claimed;
  return picked.map((q) => { const v = st[q.key] || 0; return { ...q, label: q.txt(q.goal), prog: v, done: v >= q.goal, claimed: claimed.includes(q.id), progTxt: q.fmt ? `${q.fmt(Math.min(v, q.goal))} / ${q.fmt(q.goal)}` : `${Math.min(v, q.goal)} / ${q.goal}` }; });
}
/** Encaisse l'XP des quêtes terminées ; renvoie la liste des quêtes encaissées. */
export function claimQuests(state) {
  const out = [];
  for (const q of questsFor(state)) if (q.done && !q.claimed) { rpg(state).day.claimed.push(q.id); gain(state, q.xp); out.push(q); }
  return out;
}

// ── Séance terminée ──
export function sessionRewards(state, log, recBefore) {
  let vol = 0;
  for (const e of log.exercises || []) {
    const ex = byId[e.id]; const c = coefOf(e.id);
    for (const s of e.sets || []) vol += ex?.type === 'hold' ? ((s.secs || 0) / 3) * c : (s.reps || 0) * c;
  }
  const after = records(state);
  const prs = DISCIPLINES.filter((d) => recBefore[d.id] != null && after[d.id] > recBefore[d.id] && recBefore[d.id] > 0)
    .map((d) => ({ id: d.id, nom: d.nom, ic: d.ic, unit: d.unit, from: recBefore[d.id], to: after[d.id] }));
  const from = levelOf(rpg(state).xp).lvl;
  const base = Math.round(vol) + (log.complete !== false ? 60 : 20) + prs.length * 40;
  gain(state, base);
  const quests = claimQuests(state);
  return { xp: base + quests.reduce((a, q) => a + q.xp, 0), prs, quests, from, to: levelOf(rpg(state).xp).lvl };
}

// ── Arène ──
export const BOSSES = [
  { id: 'slime', nom: 'Slime de la Flemme', em: '🫠', hp: 150, secs: 120, c1: '#8ef0b4', c2: '#2fb36d', lore: 'Il colle au canapé. Quelques bonnes reps et il fond.' },
  { id: 'gobelin', nom: 'Gobelin du Canapé', em: '👺', hp: 260, secs: 150, c1: '#ffb08a', c2: '#e2553f', lore: 'Il te souffle « demain ». Prouve-lui le contraire.' },
  { id: 'golem', nom: 'Golem de la Procrastination', em: '🗿', hp: 400, secs: 180, c1: '#c8cfdf', c2: '#6f7a96', lore: 'Lent mais costaud : il faut de la régularité pour le fissurer.' },
  { id: 'spectre', nom: 'Spectre du Scroll', em: '👻', hp: 560, secs: 180, c1: '#cfd7ff', c2: '#7d8cff', lore: 'Il se nourrit de ton temps d’écran. Pose le téléphone et frappe.' },
  { id: 'hydre', nom: 'Hydre des Excuses', em: '🐍', hp: 750, secs: 210, c1: '#9ff0d0', c2: '#14a37f', lore: 'Une tête coupée, deux excuses repoussent. Garde ton combo.' },
  { id: 'dragon', nom: 'Dragon du Lundi', em: '🐉', hp: 980, secs: 240, c1: '#ffcf70', c2: '#ff6a3d', lore: 'Il crache la flemme du début de semaine. Technique parfaite exigée.' },
  { id: 'titan', nom: 'Titan de l’Abandon', em: '🦾', hp: 1250, secs: 270, c1: '#b9c4ff', c2: '#5a3dff', lore: 'Il attend que tu lâches. Ne lâche pas.' },
  { id: 'roi', nom: 'Le Roi Démon Z', em: '👹', hp: 1600, secs: 300, c1: '#ff7eb8', c2: '#8b5cff', lore: 'Le boss final. Seuls les rangs Z le font tomber du premier coup.' },
];
export const bossUnlocked = (state, i) => i === 0 || (rpg(state).bosses[BOSSES[i - 1].id]?.wins || 0) > 0;
export function damage(q, exId, combo) {
  return Math.max(1, Math.round(6 * repCoef(exId) * (Q[q] ?? 1) * (1 + 0.08 * Math.min(combo, 10))));
}
export const holdDamage = (secs, exId) => 2.5 * coefOf(exId) * secs;
export function bossWin(state, boss, secs) {
  const r = rpg(state);
  const prev = r.bosses[boss.id] || { wins: 0, best: null };
  const first = !prev.wins;
  r.bosses[boss.id] = { wins: prev.wins + 1, best: prev.best ? Math.min(prev.best, secs) : secs, last: today() };
  r.day.bossWins++;
  if (first) r.trophies.push({ id: boss.id, date: today() });
  const g = gain(state, Math.round(boss.hp / 2) + (first ? Math.round(boss.hp / 2) : 0));
  const quests = claimQuests(state);
  return { ...g, first, quests, xp: g.gained + quests.reduce((a, q) => a + q.xp, 0) };
}
