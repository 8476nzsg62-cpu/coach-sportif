// Pages : accueil, programme, progrès, nutrition, coach caméra, réglages.
import { placement } from './placement.js';
import { store, save, api, saveFile, defaults, canLock, hasCode, unlock, setCode, removeCode, forgetLocked } from './store.js';
import { CLOUD, WEB, NOSERVER, CAN_CAM, LOCAL_URL, CLOUD_URL, WEB_URL, VAPID_PUBLIC } from './env.js';
import { EXERCICES, PATTERNS, EQUIPEMENT, ZONES, byId } from './exercises.js';
import {
  computeBody, programWeek, phaseFor, nextSessionDate, nextSessionKey, TEMPLATES, weekStats, streakWeeks, badges,
  ctxFrom, ladder, currentExercise, available, dateStr, parseDate, mondayOf, addDays, isoDay, JOURS, JOURS_COURT, buildSession,
} from './program.js';
import { CameraCoach, ANALYZERS } from './pose.js';
import { armSound, beepEnd, beepRest } from './coach.js';
import { icon, ring } from './icons.js';
import { rankCard, rankBadge, rankInfo, updateRank, rankById, RANKS, coefOf } from './rank.js';
import { heroInfo, questsFor, claimQuests, camRep, camHold, BOSSES, bossUnlocked, damage, holdDamage, bossWin, rpg } from './rpg.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fr = (n, dec = 0) => (n == null || isNaN(n) ? '—' : Number(n).toLocaleString('fr-FR', { maximumFractionDigits: dec, minimumFractionDigits: dec }));
const fmtDate = (s) => parseDate(s).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });

export function modal(html) {
  const m = document.createElement('div');
  m.className = 'modal';
  m.innerHTML = `<div class="modal-box"><button class="modal-x" aria-label="Fermer">${icon('x', 16)}</button>${html}</div>`;
  document.body.appendChild(m);
  const close = () => m.remove();
  m.addEventListener('click', (e) => { if (e.target === m || e.target.classList.contains('modal-x')) close(); });
  document.addEventListener('keydown', function k(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', k); } });
  return { el: m, close };
}

/** Remplace confirm() (bloqué dans les pages Claude) par une fenêtre de l'app. */
export function ask(message, { ok = 'Confirmer', cancel = 'Annuler', danger = false } = {}) {
  return new Promise((resolve) => {
    const { el, close } = modal(`<h3 style="margin-top:4px">${esc(message)}</h3>
      <div class="row end"><button class="btn ghost" data-a="no">${esc(cancel)}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-a="yes">${esc(ok)}</button></div>`);
    let done = false;
    const end = (v) => { if (done) return; done = true; close(); resolve(v); };
    el.querySelector('[data-a="yes"]').onclick = () => end(true);
    el.querySelector('[data-a="no"]').onclick = () => end(false);
    new MutationObserver((_, o) => { if (!el.isConnected) { o.disconnect(); end(false); } }).observe(document.body, { childList: true });
  });
}
export function toast(t) {
  if (!t) return;
  const n = document.createElement('div'); n.className = 'toast'; n.textContent = t;
  document.body.appendChild(n); setTimeout(() => n.remove(), 2800);
}
/** Remplace toutes les données par celles d'un export (fichier ou texte collé). */
async function replaceAll(j) {
  if (!j || !j.version) throw new Error('format');
  const { rev, ...rest } = j;
  const chambre = rest.chambre || store.data?.chambre; // un export sans chambre n'efface pas celle de l'appareil
  store.data = { ...defaults(), ...rest, ...(chambre ? { chambre } : {}) };
  await save(true, { force: true });
  window.dispatchEvent(new CustomEvent('coach:reload'));
}
/** Fenêtre d'import : coller les données copiées depuis l'app du Mac, ou choisir un fichier. */
export function importDialog(after) {
  const { el, close } = modal(`<h2>Importer mes données</h2>
    <ol class="list small">
      <li>Sur ton Mac, ouvre l’app <b>Coach Sportif</b> → <b>Réglages</b> → <b>Copier mes données</b>.</li>
      <li>Colle-les ici, puis <b>Importer</b>. Sur iPhone, le copier-coller passe du Mac au téléphone si Handoff est activé (même compte Apple).</li>
    </ol>
    <p class="hint">Autre façon : sur le Mac, <b>Exporter</b>, envoie le fichier sur ton téléphone par AirDrop (il va dans Fichiers), puis <b>Choisir un fichier</b> ici.</p>
    <textarea id="paste" rows="6" placeholder="Colle ici tes données…" style="width:100%;font-size:13px"></textarea>
    <div class="err" id="perr"></div>
    <div class="row between" style="margin-top:6px"><label class="btn sm ghost">Choisir un fichier<input type="file" accept="application/json,.json" hidden id="pfile"></label>
    <button class="btn primary" data-a="go">Importer</button></div>`);
  const run = async (text) => {
    try {
      const j = JSON.parse(text);
      if (store.data.profile && !(await ask('Remplacer toutes tes données actuelles par celles-ci ?', { ok: 'Remplacer', danger: true }))) return;
      close(); await replaceAll(j); toast('Données importées ✓'); after?.();
    } catch (e) { el.querySelector('#perr').textContent = 'Ce n’est pas un export Coach Sportif valide.'; }
  };
  el.querySelector('[data-a="go"]').onclick = () => run(el.querySelector('#paste').value.trim());
  el.querySelector('#pfile').onchange = async (e) => { const f = e.target.files[0]; if (f) run(await f.text()); };
}
// ───────────── Verrou par code ─────────────
const codeInput = (id, label, auto) => `<label class="field"><span>${label}</span><input id="${id}" type="password" inputmode="numeric" autocomplete="${auto}" minlength="6" maxlength="32"></label>`;
/** Écran affiché à l'ouverture quand un code est posé. Se termine une fois le bon code entré. */
export function lockScreen(root) {
  return new Promise((resolve) => {
    root.innerHTML = `<form class="lock card"><div class="lock-ico">${icon('lock', 34)}</div><h1>Coach verrouillé</h1>
      ${codeInput('lcode', 'Ton code', 'current-password')}<div class="err" id="lerr"></div>
      <button class="btn primary big">Ouvrir</button><button type="button" class="btn ghost sm" data-a="forgot">Code oublié ?</button></form>`;
    const f = root.querySelector('form'), inp = f.querySelector('#lcode'), err = f.querySelector('#lerr'), b = f.querySelector('.btn.primary');
    let tries = 0;
    inp.focus();
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (b.disabled || !inp.value) return;
      b.disabled = true; b.textContent = 'Ouverture…'; err.textContent = '';
      if (await unlock(inp.value)) return resolve();
      tries++; inp.value = ''; err.textContent = 'Ce n’est pas le bon code.';
      if (tries >= 5) { err.textContent = 'Trop d’essais : attends 30 secondes.'; await new Promise((r) => setTimeout(r, 30000)); err.textContent = ''; }
      b.disabled = false; b.textContent = 'Ouvrir'; inp.focus();
    };
    f.querySelector('[data-a="forgot"]').onclick = async () => {
      if (!(await ask('Sans le code, personne ne peut lire tes données. Tu peux seulement repartir de zéro, puis importer un export si tu en as un. Effacer les données de cet appareil ?', { ok: 'Tout effacer', danger: true }))) return;
      if (!(await ask('Vraiment sûr ? C’est définitif.', { ok: 'Effacer', danger: true }))) return;
      forgetLocked(); location.reload();
    };
  });
}
function lockCard() {
  if (!canLock()) return '';
  return `<div class="card" id="lockc"><h3>${icon('lock', 18)} Confidentialité</h3>
    <ul class="list small"><li>Ton profil, tes séances et tes mesures sont enregistrés <b>uniquement sur cet appareil</b>. Aucun compte, aucun serveur.</li>
      <li>L’image de la caméra est analysée <b>sur l’appareil</b> : elle n’est ni envoyée, ni enregistrée.</li></ul>
    ${hasCode() ? `<p class="ok">${icon('check', 15)} Verrouillé par ton code : tes données sont chiffrées.</p>
      <div class="row"><button class="btn" data-act="lockset">Changer le code</button><button class="btn ghost" data-act="lockoff">Retirer le code</button></div>`
    : `<p class="muted">Ajoute un code pour que personne ne puisse ouvrir l’appli, même avec ton téléphone déverrouillé en main.</p>
      <button class="btn primary" data-act="lockset">${icon('lock', 16)} Verrouiller avec un code</button>`}</div>`;
}
function bindLock(root, redraw) {
  root.querySelector('[data-act="lockset"]')?.addEventListener('click', () => {
    const { el, close } = modal(`<form><h2>Ton code</h2>
      <p class="muted">6 chiffres minimum. Il n’est enregistré nulle part : <b>si tu l’oublies, tes données sont perdues</b>. Fais d’abord un <b>Export</b> et garde-le en lieu sûr.</p>
      ${codeInput('c1', 'Nouveau code', 'new-password')}${codeInput('c2', 'Encore une fois', 'new-password')}
      <div class="err" id="cerr"></div><div class="row end"><button class="btn primary">Verrouiller</button></div></form>`);
    const f = el.querySelector('form'), v = (id) => f.querySelector(id).value;
    f.onsubmit = async (e) => {
      e.preventDefault();
      const err = f.querySelector('#cerr'), b = f.querySelector('.btn.primary');
      if (v('#c1').length < 6) { err.textContent = 'Il faut au moins 6 chiffres.'; return; }
      if (v('#c1') !== v('#c2')) { err.textContent = 'Les deux codes sont différents.'; return; }
      b.disabled = true;
      await setCode(v('#c1')); close(); toast('Appli verrouillée par ton code ✓'); redraw();
    };
  });
  root.querySelector('[data-act="lockoff"]')?.addEventListener('click', async () => {
    if (!(await ask('Retirer le code ? Toute personne qui a ton appareil déverrouillé pourra ouvrir l’appli.', { ok: 'Retirer le code' }))) return;
    await removeCode(); toast('Code retiré'); redraw();
  });
}

/** Calendrier .ics (rappels sur le téléphone, même Mac éteint). */
function icsText(d) {
  const s = d.settings, [hh, mm] = s.time.split(':').map(Number);
  const codes = ['', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
  const now = new Date();
  let first = null;
  for (let i = 0; i < 8 && !first; i++) { const day = addDays(now, i); if (s.days.includes(isoDay(day))) { first = new Date(day); first.setHours(hh, mm, 0, 0); } }
  first = first || now;
  const p = (n) => String(n).padStart(2, '0');
  const local = (x) => `${x.getFullYear()}${p(x.getMonth() + 1)}${p(x.getDate())}T${p(x.getHours())}${p(x.getMinutes())}00`;
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const rb = +s.remindBefore || 15;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Coach Sportif//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:coach-sportif-${stamp}@coach`, `DTSTAMP:${stamp}`, `DTSTART:${local(first)}`, `DURATION:PT${+s.duration}M`,
    `RRULE:FREQ=WEEKLY;BYDAY=${[...s.days].sort().map((x) => codes[x]).join(',')}`,
    'SUMMARY:Séance Coach Sportif', `DESCRIPTION:Ouvre Coach Sportif : ${CLOUD ? CLOUD_URL : WEB ? location.href.split('#')[0] : 'app du Mac'}. Pense à ta bouteille d’eau.`,
    'BEGIN:VALARM', `TRIGGER:-PT${rb}M`, 'ACTION:DISPLAY', `DESCRIPTION:Séance dans ${rb} min`, 'END:VALARM',
    'BEGIN:VALARM', 'TRIGGER:PT0M', 'ACTION:DISPLAY', 'DESCRIPTION:C’est l’heure de ta séance !', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n';
}

export function exerciseModal(id) {
  const ex = byId[id];
  const { el, close } = modal(`
    <div class="eyebrow">${PATTERNS[ex.pattern]} · niveau ${ex.lvl}</div>
    <h2>${esc(ex.nom)}</h2>
    <p class="muted">${esc(ex.muscles)} · ${ex.type === 'hold' ? `${ex.range[0]}–${ex.range[1]} s` : `${ex.range[0]}–${ex.range[1]} reps`}${ex.side ? ' par côté' : ''} · tempo ${ex.tempo}</p>
    <h4>Comment faire</h4><ol>${ex.how.map((h) => `<li>${esc(h)}</li>`).join('')}</ol>
    <h4>Points clés</h4><ul>${ex.cues.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
    <h4>Erreurs fréquentes</h4><ul>${ex.erreurs.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
    ${ex.charge ? `<h4>Charge maison</h4><p>${esc(ex.charge)}</p>` : ''}
    ${(ex.needs || []).length ? `<p class="muted">Matériel : ${ex.needs.map((r) => r.split('|').map((id) => EQUIPEMENT.find((e) => e.id === id)?.nom).join(' ou ')).join(' + ')}</p>` : '<p class="muted">Aucun matériel.</p>'}
    <div class="row">
      <a class="btn" href="https://www.youtube.com/results?search_query=${encodeURIComponent(ex.demo)}" target="_blank" rel="noopener">▶︎ Démo vidéo</a>
      ${ex.cam && CAN_CAM ? `<a class="btn primary" href="#camera?ex=${ex.id}" data-close>📷 M’entraîner avec la caméra</a>` : ''}
    </div>`);
  el.querySelector('[data-close]')?.addEventListener('click', close);
}

// ───────────── Graphiques SVG simples ─────────────
function lineChart(points, { unit = '', h = 160, color = 'var(--accent)' } = {}) {
  if (points.length < 2) return `<div class="empty">Ajoute au moins 2 mesures pour voir la courbe.</div>`;
  const w = 560, pad = 30;
  const ys = points.map((p) => p.y), min = Math.min(...ys), max = Math.max(...ys);
  const span = max - min || 1;
  const X = (i) => pad + (i * (w - pad * 2)) / (points.length - 1);
  const Y = (v) => h - pad - ((v - min) / span) * (h - pad * 2);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" class="chart">
    <path d="${path}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    ${points.map((p, i) => `<circle cx="${X(i)}" cy="${Y(p.y)}" r="4" fill="${color}"><title>${p.label} : ${fr(p.y, 1)} ${unit}</title></circle>`).join('')}
    <text x="${pad}" y="14" class="ax">${fr(max, 1)} ${unit}</text><text x="${pad}" y="${h - 6}" class="ax">${fr(min, 1)} ${unit}</text>
    <text x="${w - pad}" y="${h - 6}" class="ax" text-anchor="end">${points[points.length - 1].label}</text></svg>`;
}
function barChart(bars, { h = 150 } = {}) {
  const w = 560, pad = 24, max = Math.max(1, ...bars.map((b) => b.y));
  const bw = (w - pad * 2) / bars.length;
  return `<svg viewBox="0 0 ${w} ${h}" class="chart">${bars.map((b, i) => {
    const bh = (b.y / max) * (h - pad * 2);
    return `<rect x="${pad + i * bw + 3}" y="${h - pad - bh}" width="${bw - 6}" height="${bh}" rx="4" fill="${b.cur ? 'var(--accent)' : 'var(--accent-dim)'}"><title>${b.label} : ${b.y}</title></rect>
      <text x="${pad + i * bw + bw / 2}" y="${h - 8}" text-anchor="middle" class="ax">${b.label}</text>`;
  }).join('')}</svg>`;
}

const TIPS = [
  '🥩 Mets une source de protéines à chaque repas : œufs, skyr, poulet, thon, lentilles, tofu.',
  '😴 Le muscle se construit pendant le sommeil : vise 7–9 h, téléphone loin du lit.',
  '🚶 Les pas comptent énormément pour la perte de gras : marche pendant tes appels.',
  '📈 Le secret : +1 répétition par rapport à la dernière fois. Petit à petit, énorme à la fin.',
  '🐢 Descendre lentement (3 s) rend un exercice sans matériel deux fois plus efficace.',
  '💧 Garde une bouteille d’eau sur ton bureau : ce que tu vois, tu le bois.',
  '🎯 Si tu n’as pas envie : promets-toi juste l’échauffement. 9 fois sur 10 tu feras toute la séance.',
  '📸 Prends une photo de face/profil toutes les 4 semaines : le miroir ment, les photos non.',
  '🧂 Courbatures ? Normal les 2 premières semaines. Bouge doucement, elles passent plus vite.',
  '🍌 Pas faim avant la séance ? Une banane ou un yaourt 30–60 min avant suffit.',
  '🧠 La régularité bat l’intensité : 3 séances moyennes > 1 séance parfaite.',
  '🎒 Ton sac à dos est ta salle de sport : chaque bouteille ajoutée = +0,5 à 1,5 kg.',
];

// ───────────── Accueil ─────────────
// ───────────── RPG : héros et quêtes ─────────────
function heroCard(h) {
  return `<div class="card hero-card">
    <div class="hero-top"><div class="avatar">${h.classe.em}</div>
      <div style="min-width:0"><div class="eyebrow">Ton héros</div><h3 style="margin:2px 0">${h.title} · ${h.classe.nom}</h3>
      <small class="muted">Niveau <b>${h.lvl}</b> · ${h.xp.toLocaleString('fr-FR')} XP${h.trophies.length ? ` · ${h.trophies.length} boss vaincu${h.trophies.length > 1 ? 's' : ''}` : ''}</small></div>
      <div class="lvl">${h.lvl}</div></div>
    <div class="bar xpbar"><div style="width:${Math.round(h.pct * 100)}%"></div></div>
    <small class="muted">${h.cur} / ${h.need} XP pour le niveau ${h.lvl + 1}</small>
    <div class="stats5">${h.stats.map((st) => `<div title="${st.nom}"><b>${st.val}</b><small>${st.id}</small><i style="--v:${st.val}%"></i></div>`).join('')}</div>
    ${CAN_CAM ? `<div class="row" style="margin-bottom:0"><a class="btn sm primary" href="#camera?mode=arene">⚔️ Entrer dans l’Arène</a></div>` : ''}
  </div>`;
}
function questsCard(qs) {
  return `<div class="card quests">
    <h3>🗺️ Quêtes du jour</h3>
    ${qs.map((q) => `<div class="quest ${q.done ? 'done' : ''}">
      <div class="row between" style="margin:0;flex-wrap:nowrap"><span>${q.done ? '✅' : '◻️'} ${esc(q.label)}</span><b class="xp">+${q.xp} XP</b></div>
      <div class="bar thin"><div style="width:${Math.round(Math.min(1, q.prog / q.goal) * 100)}%"></div></div>
      <small class="muted">${q.progTxt}</small></div>`).join('')}
    <p class="small muted" style="margin-bottom:0">Nouvelles quêtes chaque jour. L’XP fait monter ton héros ; le rang, lui, ne bouge qu’avec tes performances.</p>
  </div>`;
}

export function dashboard(root) {
  const d = store.data, p = d.profile, b = computeBody(p);
  const pw = programWeek(d);
  const nx = nextSessionDate(d);
  const key = nextSessionKey(d);
  const tpl = TEMPLATES[key];
  const ws = weekStats(d);
  const streak = streakWeeks(d);
  const today = dateStr();
  const doneToday = d.logs.some((l) => l.date === today);
  const isTrainDay = d.settings.days.includes(isoDay(new Date()));
  const waterTarget = (b.eau || 2000) + (isTrainDay ? 500 : 0);
  const water = d.water[today] || 0;
  const active = d.meta?.active;
  const sess = buildSession(d, { key });
  const dayLabel = (dt) => {
    if (!dt) return '—';
    const diff = Math.round((mondayOf(dt) - mondayOf(new Date())) / 864e5) + isoDay(dt) - isoDay(new Date());
    const h = `${String(dt.getHours()).padStart(2, '0')}h${String(dt.getMinutes()).padStart(2, '0')}`;
    return diff === 0 ? `Aujourd’hui à ${h}` : diff === 1 ? `Demain à ${h}` : `${JOURS[isoDay(dt)]} à ${h}`;
  };
  const mon = mondayOf(new Date());
  const weekDots = [1, 2, 3, 4, 5, 6, 7].map((k) => {
    const day = addDays(mon, k - 1), ds = dateStr(day);
    const planned = d.settings.days.includes(k);
    const done = d.logs.some((l) => l.date === ds && l.complete !== false);
    const past = ds < today && ds >= (d.program.startDate || today);
    const cls = done ? 'done' : planned ? (past ? 'miss' : 'plan') : 'off';
    return `<div class="wd ${cls} ${ds === today ? 'today' : ''}"><small>${JOURS_COURT[k]}</small><span>${done ? '✓' : planned ? (past ? '✕' : '') : ''}</span></div>`;
  }).join('');
  const ctx = ctxFrom(d);
  const tip = TIPS[Math.floor(Date.now() / 864e5) % TIPS.length];
  const bs = badges(d);

  const doneN = d.logs.filter((l) => l.complete !== false).length;
  const rc = updateRank(d, 'mise à jour');
  const claimed = claimQuests(d);
  if (rc || claimed.length) save();
  if (claimed.length) setTimeout(() => toast(`Quête accomplie ! +${claimed.reduce((a, q) => a + q.xp, 0)} XP`), 300);
  const ri = rankInfo(d);
  const hero = heroInfo(d);
  const quests = questsFor(d);
  const dateTxt = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  root.innerHTML = `
    <div class="page">
      <div class="hello">
        <div><div class="date">${dateTxt}</div><h1>Salut ${esc(p.prenom)} 👋</h1>
        <p class="muted">Semaine ${pw.week} · Cycle ${pw.cycle} · <b>${pw.phase.nom}</b></p></div>
        <a href="#progres" title="Rang ${ri.label} · ${ri.cur.nom} — ${ri.score} pts">${rankBadge(ri.cur.id, 54, ri.div)}</a>
      </div>
      ${p.pourquoi ? `<div class="why" style="margin:-6px 0 18px">« ${esc(p.pourquoi)} »<small>ton pourquoi</small></div>` : ''}
      <div class="tiles">
        ${CAN_CAM ? `<a class="tile" href="#camera?mode=arene"><span class="ic blue">${icon('camera', 20)}</span>Arène ⚔️<small>Combats à la caméra</small></a>` : `<a class="tile" href="#progres"><span class="ic blue">${icon('trophy', 20)}</span>Mon rang<small>Progrès, badges</small></a>`}
        <a class="tile" href="#programme"><span class="ic mint">${icon('calendar', 20)}</span>Programme<small>Tes 12 semaines</small></a>
        <a class="tile" href="#nutrition"><span class="ic sun">${icon('leaf', 20)}</span>Nutrition<small>Repas, sommeil</small></a>
      </div>
      <div class="grid">
        <div class="card hero">
          ${active ? `<div class="eyebrow">${icon('pause', 14)} Séance en cours</div><h2>${esc(active.session.titre)} — à reprendre</h2>
            <p class="muted">Tu t’étais arrêté·e à l’étape ${active.idx + 1} / ${active.session.steps.length}.</p>
            <div class="row"><a class="btn white big" href="#seance">${icon('play', 18)} Reprendre</a><button class="btn ghost" data-act="drop">Abandonner</button></div>`
          : doneToday ? `<div class="eyebrow">${icon('check', 14)} Séance du jour faite</div><h2>Bien joué ! Récupère bien.</h2>
            <p class="muted">Prochaine : <b>${tpl.titre}</b> · ${dayLabel(nx)}</p>
            <div class="row"><a class="btn white" href="#progres">${icon('chart', 18)} Voir mes progrès</a></div>`
          : `<div class="eyebrow">${icon('clock', 14)} Prochaine séance · ${dayLabel(nx)}</div>
            <h2>${tpl.titre} <span class="muted">— ${tpl.sous}</span></h2>
            <p class="muted">~${sess.est} min · ${sess.exercises.length} exercices · zéro saut · pauses eau incluses</p>
            <div class="chips">${sess.exercises.map((e) => `<span class="tag" data-ex="${e.id}">${esc(byId[e.id].nom)}</span>`).join('')}</div>
            <div class="row"><a class="btn white big" href="#seance">${icon('play', 18)} Commencer la séance</a></div>`}
          ${pw.phase.tests ? '<div class="alert soft">🧪 Semaine de tests : refais tes tests (pompes, squats, planche) dans l’onglet Progrès.</div>' : ''}
        </div>
        ${rankCard(d, { compact: true })}
        ${heroCard(hero)}
        ${questsCard(quests)}
        <div class="card">
          <h3>${icon('calendar', 18)} Cette semaine</h3>
          <div class="ringcard">
            ${ring(ws.planned ? ws.done / ws.planned : 0, { size: 92, inner: `<div><b>${ws.done}/${ws.planned}</b><small>séances</small></div>` })}
            <div class="info kpis" style="margin:0;grid-template-columns:1fr">
              <div><b>${streak} 🔥</b><small>semaine${streak > 1 ? 's' : ''} parfaite${streak > 1 ? 's' : ''} d’affilée</small></div>
              <div><b>${doneN}</b><small>séances au total</small></div>
            </div>
          </div>
          <div class="week">${weekDots}</div>
        </div>
        <div class="card water-card">
          <h3>${icon('drop', 18)} Eau aujourd’hui</h3>
          <div class="ringcard">
            ${ring(water / waterTarget, { size: 92, grad: 'gWater', inner: `<div><b>${fr(water / 1000, 1)}</b><small>/ ${fr(waterTarget / 1000, 1)} L</small></div>` })}
            <div class="info">
              <p class="muted small" style="margin:0 0 10px">${water >= waterTarget ? 'Objectif atteint, bravo ! 🎉' : `Encore ${fr((waterTarget - water) / 1000, 2)} L, soit environ ${Math.ceil((waterTarget - water) / 250)} verres.`}</p>
              <div class="row" style="margin:0"><button class="btn water sm" data-w="250">${icon('plus', 14)} 1 verre</button><button class="btn sm" data-w="500">+ 50 cl</button><button class="btn sm ghost" data-w="-250">${icon('minus', 14)}</button></div>
            </div>
          </div>
        </div>
        <div class="card">
          <h3>${icon('target', 18)} Tes objectifs quotidiens</h3>
          <div class="kpis four">
            <div>${icon('flame', 18)}<b>${fr(b.calories)}</b><small>kcal</small></div>
            <div>${icon('bolt', 18)}<b>${fr(b.proteines)} g</b><small>protéines</small></div>
            <div>${icon('steps', 18)}<b>${fr(b.pas)}</b><small>pas</small></div>
            <div>${icon('moon', 18)}<b>${b.sommeil}</b><small>sommeil</small></div>
          </div>
          <p class="tip">${tip}</p>
        </div>
        <div class="card">
          <h3>${icon('dumbbell', 18)} Tes niveaux</h3>
          <div class="levels">${Object.keys(PATTERNS).filter((pt) => ['squat', 'lunge', 'hinge', 'bridge', 'push', 'pull', 'press', 'coreA'].includes(pt)).map((pt) => {
            const lad = ladder(pt, ctx); const cur = currentExercise(d, pt, ctx); const i = lad.findIndex((x) => x.id === cur?.id);
            return `<div class="lvl" data-ex="${cur?.id}"><div class="row between"><span>${PATTERNS[pt]}</span><small class="muted">${i + 1}/${lad.length}</small></div>
              <div class="bar thin"><div style="width:${((i + 1) / lad.length) * 100}%"></div></div><small class="muted">${esc(cur?.nom)}</small></div>`;
          }).join('')}</div>
        </div>
        <div class="card">
          <div class="row between"><h3>${icon('trophy', 18)} Badges</h3><span class="muted small">${bs.filter((x) => x.ok).length}/${bs.length}</span></div>
          <div class="badges">${bs.map((x) => `<div class="badge ${x.ok ? 'ok' : ''}" title="${esc(x.desc)}"><span>${x.e}</span><small>${esc(x.nom)}</small></div>`).join('')}</div>
        </div>
      </div>
    </div>`;
  root.querySelectorAll('[data-w]').forEach((btn) => btn.onclick = () => {
    d.water[today] = Math.max(0, (d.water[today] || 0) + +btn.dataset.w); save(); dashboard(root);
  });
  root.querySelectorAll('[data-ex]').forEach((el) => el.onclick = () => el.dataset.ex && exerciseModal(el.dataset.ex));
  root.querySelector('[data-act="drop"]')?.addEventListener('click', () => {
    ask('Abandonner la séance en cours sans l’enregistrer ?', { ok: 'Abandonner', danger: true }).then((y) => { if (y) { d.meta.active = null; save(true); dashboard(root); } });
  });
}

// ───────────── Programme ─────────────
export function programme(root) {
  const d = store.data, ctx = ctxFrom(d), pw = programWeek(d);
  const phases = Array.from({ length: 12 }, (_, i) => ({ w: i + 1, ...phaseFor(i + 1) }));
  const sessHTML = (k) => {
    const s = buildSession(d, { key: k });
    return `<div class="card"><h3>${s.titre} <span class="muted">— ${s.sous}</span></h3><p class="muted">~${s.est} min</p>
      <ol class="plan">${s.exercises.map((e) => { const ex = byId[e.id]; return `<li data-ex="${e.id}"><span><b class="slot">${e.slot}</b> ${esc(ex.nom)}</span><small>${e.sets} × ${ex.range[0]}–${ex.range[1]}${ex.type === 'hold' ? ' s' : ''}${ex.side ? ' /côté' : ''}</small></li>`; }).join('')}</ol></div>`;
  };
  const keys = d.settings.days.length >= 5 ? ['A', 'B', 'C'] : ['A', 'B'];
  root.innerHTML = `
    <div class="page">
      <div class="eyebrow">${icon('calendar', 14)} Plan de 12 semaines</div>
      <h1>Ton programme</h1>
      <p class="muted">Full-body ${d.settings.days.length}×/semaine (${d.settings.days.map((x) => JOURS[x]).join(', ')}), ${d.settings.duration} min, 100 % silencieux, dans ta chambre.</p>
      <div class="card">
        <h3>Cycle de 12 semaines</h3>
        <div class="timeline">${phases.map((ph) => `<div class="tw ph-${ph.id} ${ph.w === pw.weekInCycle ? 'cur' : ph.w < pw.weekInCycle ? 'past' : ''}" title="${esc(ph.note)}"><small>S${ph.w}</small><span>${ph.nom.split(' ')[0]}</span></div>`).join('')}</div>
        <p><b>Cette semaine : ${pw.phase.nom}.</b> ${pw.phase.note}</p>
      </div>
      <div class="grid two">${keys.map(sessHTML).join('')}</div>
      <div class="card">
        <h3>Pourquoi ce plan te fait progresser vite</h3>
        <ul class="list">
          <li><b>Full-body 3×/semaine</b> : chaque muscle est stimulé 2–3 fois par semaine, la fréquence idéale pour un débutant.</li>
          <li><b>Double progression</b> : tu ajoutes des répétitions jusqu’au haut de la fourchette, puis tu passes à une variante plus dure ou tu ajoutes une bouteille dans le sac. Le coach le fait pour toi.</li>
          <li><b>Tempo lent (3 s en descente)</b> : sans haltères lourds, c’est le temps sous tension qui fait le travail.</li>
          <li><b>Proche de l’échec, mais pas trop</b> : 2–3 répétitions en réserve au début, puis 0–1 en intensification.</li>
          <li><b>Supersets antagonistes</b> (jambes + haut du corps, pousser + tirer) : séance courte sans perdre en qualité.</li>
          <li><b>Semaines allégées</b> (S8 et S12) : pour récupérer, éviter la stagnation et mesurer tes progrès.</li>
          <li><b>Zéro saut</b> : tout est silencieux, rien ne tape au sol.</li>
        </ul>
      </div>
      <h2>Bibliothèque d’exercices</h2>
      <p class="muted">Chaque famille est une échelle : ✅ passé · ▶︎ niveau actuel · 🔒 à venir · ⛔ indisponible (matériel/douleur). Clique pour les détails.</p>
      <div class="grid two">${Object.entries(PATTERNS).map(([pt, nom]) => {
        const cur = currentExercise(d, pt, ctx);
        const all = EXERCICES.filter((e) => e.pattern === pt).sort((a, b) => a.lvl - b.lvl);
        return `<div class="card"><h3>${nom}</h3><ul class="ladder">${all.map((e) => {
          const av = available(e, ctx);
          const st = !av ? '⛔' : e.id === cur?.id ? '▶︎' : e.lvl < (cur?.lvl || 1) ? '✅' : '🔒';
          return `<li class="${e.id === cur?.id ? 'cur' : ''} ${av ? '' : 'na'}" data-ex="${e.id}"><span>${st}</span> ${esc(e.nom)} ${e.cam ? '<small title="Analyse caméra">📷</small>' : ''}</li>`;
        }).join('')}</ul></div>`;
      }).join('')}</div>
    </div>`;
  root.querySelectorAll('[data-ex]').forEach((el) => el.onclick = () => exerciseModal(el.dataset.ex));
}

// ───────────── Progrès ─────────────
export function progres(root) {
  const d = store.data;
  const ms = [...(d.measurements || [])].sort((a, b) => a.date.localeCompare(b.date));
  const series = (k) => ms.filter((m) => m[k]).map((m) => ({ label: fmtDate(m.date), y: +m[k] }));
  const mon = mondayOf(new Date());
  const vol = Array.from({ length: 10 }, (_, i) => {
    const m = addDays(mon, -7 * (9 - i));
    const logs = d.logs.filter((l) => { const x = parseDate(l.date); return x >= m && x < addDays(m, 7); });
    const reps = logs.reduce((a, l) => a + (l.exercises || []).reduce((b, e) => b + e.sets.reduce((c, s) => c + (byId[e.id]?.type === 'hold' ? 0 : (s.reps || 0)), 0), 0), 0);
    return { label: `${m.getDate()}/${m.getMonth() + 1}`, y: reps, cur: i === 9 };
  });
  const first = ms[0], last = ms[ms.length - 1];
  const delta = (k) => (first && last && first[k] && last[k] && first !== last ? last[k] - first[k] : null);
  const tests = d.tests || [];
  root.innerHTML = `
    <div class="page">
      <div class="eyebrow">${icon('chart', 14)} Suivi</div>
      <h1>Tes progrès</h1>
      <div class="grid two" style="margin:16px 0">
        ${rankCard(d)}
        <div class="card">
          <h3>${icon('trophy', 18)} Historique de rang</h3>
          <p class="muted small">Ton rang vient de tes <b>performances</b> des 8 dernières semaines dans 6 disciplines (barèmes adaptés à ton sexe et ton âge). Pour monter : le score, <b>pas de point faible</b>, assez de séances, et à partir de B un test récent et la technique validée à la caméra. Il ne redescend que nettement sous le seuil, d’un cran par semaine au maximum.</p>
          <ul class="rank-hist">${[...(d.rank?.history || [])].reverse().slice(0, 8).map((h) => `<li>${rankBadge(h.rank, 34)}<div><b>${h.t === 'start' ? 'Classement de départ' : h.t === 'reset' ? 'Reclassement (nouveau système)' : h.t === 'up' ? `Promotion : ${h.from} → ${h.rank}` : `Rétrogradé : ${h.from} → ${h.rank}`}</b><br><small class="muted">${fmtDate(h.date)} · ${h.score} pts · ${rankById[h.rank].nom}</small></div></li>`).join('') || '<li class="muted">Ton classement apparaîtra ici.</li>'}</ul>
          <h4>Les seuils</h4>
          <div class="small muted">${RANKS.map((r) => `<b>${r.id}</b> ${r.nom} ${r.min}`).join(' · ')}</div>
          <p class="small muted">Chaque rang a 3 divisions : III → II → I.</p>
        </div>
      </div>
      <div class="stats">
        <div><b>${last?.poids ? `${fr(last.poids, 1)} kg` : '—'}</b><small>Poids ${delta('poids') != null ? `(${delta('poids') > 0 ? '+' : ''}${fr(delta('poids'), 1)})` : ''}</small></div>
        <div><b>${last?.tourTaille ? `${fr(last.tourTaille, 1)} cm` : '—'}</b><small>Tour de taille ${delta('tourTaille') != null ? `(${delta('tourTaille') > 0 ? '+' : ''}${fr(delta('tourTaille'), 1)})` : ''}</small></div>
        <div><b>${last?.tourBras ? `${fr(last.tourBras, 1)} cm` : '—'}</b><small>Tour de bras ${delta('tourBras') != null ? `(${delta('tourBras') > 0 ? '+' : ''}${fr(delta('tourBras'), 1)})` : ''}</small></div>
        <div><b>${d.logs.filter((l) => l.complete !== false).length}</b><small>Séances</small></div>
      </div>
      <div class="grid two">
        <div class="card"><h3>Poids</h3>${lineChart(series('poids'), { unit: 'kg' })}</div>
        <div class="card"><h3>Tour de taille</h3>${lineChart(series('tourTaille'), { unit: 'cm', color: 'var(--accent2)' })}</div>
        <div class="card"><h3>Répétitions par semaine</h3>${barChart(vol)}</div>
        <div class="card">
          <h3>Nouvelle mesure</h3>
          <p class="hint">Pèse-toi le matin à jeun, 1×/semaine. Mesures tous les 15 jours.</p>
          <form class="grid3 mform">
            ${[['poids', 'Poids', 'kg'], ['tourTaille', 'Taille', 'cm'], ['tourHanches', 'Hanches', 'cm'], ['tourBras', 'Bras', 'cm'], ['tourCuisse', 'Cuisse', 'cm'], ['tourPoitrine', 'Poitrine', 'cm']].map(([k, l, u]) => `<label class="field"><span>${l}</span><div class="inunit"><input type="number" step="0.1" name="${k}"><em>${u}</em></div></label>`).join('')}
            <button class="btn primary">Enregistrer</button>
          </form>
        </div>
      </div>
      <div class="card" id="tests">
        <h3>Tests de niveau</h3>
        <p class="muted">À refaire en semaine 8 et 12 (le coach te prévient). Fais-les avec la caméra pour un comptage honnête 😉</p>
        <table class="tbl"><thead><tr><th>Date</th><th>Pompes</th><th>Squats</th><th>Planche</th></tr></thead><tbody>
          ${tests.map((t) => `<tr><td>${fmtDate(t.date)}</td><td>${t.pompes} <small class="muted">${esc(t.pompesType || '')}</small></td><td>${t.squats}</td><td>${t.planche} s</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Aucun test pour l’instant.</td></tr>'}
        </tbody></table>
        <form class="grid4 tform">
          <label class="field"><span>Type de pompes</span><select name="pompesType"><option value="mur">Mur</option><option value="inclinees">Inclinées</option><option value="genoux">Genoux</option><option value="classiques" selected>Classiques</option></select></label>
          <label class="field"><span>Pompes max</span><input type="number" name="pompes" min="0"></label>
          <label class="field"><span>Squats max</span><input type="number" name="squats" min="0"></label>
          <label class="field"><span>Planche (s)</span><input type="number" name="planche" min="0"></label>
          <button class="btn primary">Ajouter le test</button>
        </form>
      </div>
      <div class="card">
        <h3>Historique des séances</h3>
        ${d.logs.length ? `<table class="tbl"><thead><tr><th>Date</th><th>Séance</th><th>Durée</th><th>Séries</th><th>Ressenti</th><th>Technique</th></tr></thead><tbody>
          ${[...d.logs].reverse().map((l) => {
            const ct = (l.exercises || []).reduce((a, e) => a + (e.cam?.total || 0), 0), cg = (l.exercises || []).reduce((a, e) => a + (e.cam?.good || 0), 0);
            return `<tr data-log="${l.id}"><td>${fmtDate(l.date)}</td><td>${esc(l.titre)} ${l.complete === false ? '<small class="muted">(partielle)</small>' : ''}</td><td>${l.durationMin ?? '—'} min</td><td>${(l.exercises || []).reduce((a, e) => a + e.sets.length, 0)}</td><td>${['', '😫', '😕', '🙂', '😃', '🤩'][l.feeling] || ''}</td><td>${ct ? `${Math.round((cg / ct) * 100)} %` : '—'}</td></tr>`;
          }).join('')}</tbody></table>` : '<div class="empty">Ta première séance apparaîtra ici.</div>'}
      </div>
      ${(d.history || []).length ? `<div class="card"><h3>Montées de niveau</h3><ul class="list">${[...d.history].reverse().slice(0, 30).map((h) => `<li class="lv-${h.t}"><small class="muted">${fmtDate(h.date)}</small> ${esc(h.txt)}</li>`).join('')}</ul></div>` : ''}
    </div>`;
  root.querySelector('.mform').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target); const m = { date: dateStr() };
    let any = false;
    for (const [k, v] of fd.entries()) if (v !== '') { m[k] = +v; any = true; }
    if (!any) return;
    d.measurements = (d.measurements || []).filter((x) => x.date !== m.date || Object.keys(m).some((k) => k !== 'date' && x[k] == null));
    d.measurements.push(m);
    if (m.poids) d.profile.poids = m.poids;
    if (m.tourTaille) d.profile.tourTaille = m.tourTaille;
    save(); progres(root);
  };
  root.querySelector('.tform').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    d.tests = [...(d.tests || []), { date: dateStr(), pompesType: fd.get('pompesType'), pompes: +fd.get('pompes') || 0, squats: +fd.get('squats') || 0, planche: +fd.get('planche') || 0 }];
    const rc = updateRank(d, 'test');
    save(); progres(root);
    if (rc?.dir === 'up') modal(`<div class="rank-up">${rankBadge(rc.to, 96)}<h2>Rang ${rc.to} débloqué !</h2><p class="muted">Tes nouveaux tests te font passer de ${rc.from} à ${rc.to} — ${rankById[rc.to].nom}.</p></div>`);
  };
  root.querySelectorAll('[data-log]').forEach((tr) => tr.onclick = () => {
    const l = d.logs.find((x) => x.id === tr.dataset.log);
    modal(`<h2>${esc(l.titre)} — ${fmtDate(l.date)}</h2><p class="muted">Semaine ${l.week} · ${esc(l.phase)} · ${l.durationMin} min · ${l.water_ml} ml d’eau</p>
      <table class="tbl">${(l.exercises || []).map((e) => `<tr><td><b>${e.slot}</b> ${esc(byId[e.id]?.nom)}</td><td>${e.sets.map((s) => (byId[e.id]?.type === 'hold' ? `${s.secs}s` : s.reps)).join(' · ')}</td><td>${e.cam?.total ? `🎥 ${Math.round((e.cam.good / e.cam.total) * 100)} %` : ''}</td></tr>`).join('')}</table>
      ${l.notes ? `<p>📝 ${esc(l.notes)}</p>` : ''}${(l.levelMsgs || []).map((m) => `<p>${esc(m.txt)}</p>`).join('')}`);
  });
}

// ───────────── Nutrition & récup ─────────────
export function nutrition(root) {
  const d = store.data, p = d.profile, b = computeBody(p);
  const obj = { perte: 'perdre du gras', muscle: 'prendre du muscle', recompo: 'te recomposer', forme: 'être en forme' }[p.objectif] || '';
  const perMeal = Math.round((b.proteines || 100) / Math.max(3, p.repas || 3));
  root.innerHTML = `
    <div class="page">
      <div class="eyebrow">${icon('leaf', 14)} Hors séance</div>
      <h1>Nutrition & récupération</h1>
      <p class="muted">L’entraînement donne le signal, l’alimentation et le sommeil construisent le résultat. Repères pour ${obj} (estimations, pas un avis médical).</p>
      <div class="stats">
        <div><b>${fr(b.calories)} kcal</b><small>par jour (${p.objectif === 'perte' ? 'déficit ~20 %' : p.objectif === 'muscle' ? 'léger surplus' : 'maintien'})</small></div>
        <div><b>${fr(b.proteines)} g</b><small>protéines / jour ≈ ${perMeal} g par repas</small></div>
        <div><b>${fr(b.eau / 1000, 1)} L</b><small>eau / jour (+0,5 L les jours de séance)</small></div>
        <div><b>${fr(b.pas)}</b><small>pas / jour (+1 000 toutes les 2 semaines)</small></div>
        <div><b>${b.sommeil}</b><small>de sommeil</small></div>
        <div><b>${fr(b.bmr)} kcal</b><small>métabolisme de base</small></div>
      </div>
      <div class="grid two">
        <div class="card"><h3>🥩 Atteindre tes ${fr(b.proteines)} g de protéines</h3>
          <table class="tbl"><tbody>
            <tr><td>3 œufs</td><td>≈ 18 g</td></tr><tr><td>Skyr / fromage blanc 0 % (200 g)</td><td>≈ 20 g</td></tr>
            <tr><td>Blanc de poulet / dinde (150 g)</td><td>≈ 35 g</td></tr><tr><td>Boîte de thon (140 g égoutté)</td><td>≈ 30 g</td></tr>
            <tr><td>Steak haché 5 % (125 g)</td><td>≈ 26 g</td></tr><tr><td>Lentilles / pois chiches cuits (250 g)</td><td>≈ 20 g</td></tr>
            <tr><td>Tofu (150 g)</td><td>≈ 20 g</td></tr><tr><td>Lait (250 ml)</td><td>≈ 8 g</td></tr><tr><td>Whey (1 dose 30 g, facultatif)</td><td>≈ 24 g</td></tr>
          </tbody></table></div>
        <div class="card"><h3>🍽️ Les règles simples</h3><ul class="list">
          <li>Une <b>source de protéines à chaque repas</b> (la paume de ta main, 1 à 2 fois).</li>
          <li><b>La moitié de l’assiette en légumes</b> : volume, fibres, satiété.</li>
          <li>Féculents <b>autour des séances</b> : riz, pâtes, pommes de terre, pain complet.</li>
          <li><b>Boissons sucrées → eau</b> : la modification la plus rentable.</li>
          <li>${p.objectif === 'perte' ? 'Vise <b>−0,5 à −1 % de ton poids par semaine</b>. Plus vite = perte de muscle.' : p.objectif === 'muscle' ? 'Vise <b>+0,25 à +0,5 kg par mois</b>. Plus = surtout du gras.' : 'Surveille le <b>tour de taille</b> : s’il baisse et que tes perfs montent, tout va bien.'}</li>
          <li>Après la séance : un repas avec protéines dans les 2 h (pas besoin de shaker).</li></ul></div>
        <div class="card"><h3>💧 Hydratation</h3><ul class="list">
          <li>Objectif : <b>${fr(b.eau / 1000, 1)} L par jour</b>, réparti du réveil à 20 h.</li>
          <li>Un grand verre au réveil, un à chaque repas, et les <b>pauses eau</b> pendant la séance.</li>
          <li>Repère : urine jaune clair = bien hydraté.</li>
          <li>Les rappels d’eau dans la journée s’activent dans Réglages.</li></ul></div>
        <div class="card"><h3>😴 Récupération</h3><ul class="list">
          <li><b>${b.sommeil} de sommeil</b> : c’est la nuit que tu construis du muscle.</li>
          <li>Écrans coupés 30 min avant de dormir, chambre fraîche et sombre.</li>
          <li>Les jours sans séance : marche, étirements légers. Le repos fait partie du plan.</li>
          ${p.stress >= 4 ? '<li>Ton stress est élevé : 5 min de respiration lente (inspire 4 s, expire 6 s) le soir aident vraiment.</li>' : ''}
          ${p.tabac === 'oui' ? '<li>Le tabac freine la récupération et le cardio : chaque cigarette en moins se sent à l’entraînement.</li>' : ''}</ul></div>
      </div>
    </div>`;
}

// ───────────── Coach caméra (mode libre) ─────────────
let freeCam = null;
let camSumTimer = null;
let fightTimer = null;
export function leaveCamera() { clearInterval(camSumTimer); clearInterval(fightTimer); delete window.__arena; document.body.classList.remove('fighting'); if (freeCam) { freeCam.stop(); } }
const modeTabs = (mode) => `<div class="seg"><a class="${mode === 'libre' ? 'on' : ''}" href="#camera">🎥 Entraînement libre</a><a class="${mode === 'arene' ? 'on' : ''}" href="#camera?mode=arene">⚔️ Arène</a><a href="#chambre">🛏️ Ma chambre</a></div>`;
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, '0')}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const camExerciseOptions = (list, sel) => Object.entries(PATTERNS).map(([pt, nom]) => {
  const items = list.filter((e) => e.pattern === pt);
  return items.length ? `<optgroup label="${nom}">${items.map((e) => `<option value="${e.id}" ${e.id === sel ? 'selected' : ''}>${esc(e.nom)} · ×${coefOf(e.id).toFixed(1).replace('.', ',')}</option>`).join('')}</optgroup>` : '';
}).join('');

/** Arène : choix du boss, puis combat à la caméra. */
function arenaPage(root, query) {
  const d = store.data;
  clearInterval(fightTimer); delete window.__arena; document.body.classList.remove('fighting');
  const r = rpg(d);
  const bi = BOSSES.findIndex((b) => b.id === query.boss);
  if (bi < 0 || !bossUnlocked(d, bi)) {
    if (freeCam?.running) freeCam.stop();
    const h = heroInfo(d);
    root.innerHTML = `<div class="page">
      <div class="eyebrow">${icon('sparkle', 14)} Mode RPG</div>
      <h1>Arène</h1>
      ${modeTabs('arene')}
      <p class="muted">Bats chaque boss avant la fin du chrono : chaque répétition validée par la caméra lui inflige des dégâts. Une rep <b>parfaite</b> après 3 reps propres d’affilée = <b>coup critique</b>, et ton <b>combo</b> augmente les dégâts (jusqu’à +80 %). Une rep ratée casse le combo et soigne le boss. Un exercice plus dur frappe plus fort.</p>
      <div class="card arena-hero"><div class="avatar">${h.classe.em}</div><div><b>${h.title} · ${h.classe.nom} · niveau ${h.lvl}</b><small class="muted">${h.trophies.length} / ${BOSSES.length} boss vaincus · combo record du jour ×${r.day.comboMax}</small></div></div>
      <div class="boss-grid">${BOSSES.map((b, i) => {
        const locked = !bossUnlocked(d, i); const rec = r.bosses[b.id];
        return `<a class="boss ${locked ? 'locked' : ''} ${rec?.wins ? 'won' : ''}" href="${locked ? '#camera?mode=arene' : `#camera?mode=arene&boss=${b.id}`}" style="--b1:${b.c1};--b2:${b.c2}">
          <span class="em">${locked ? '🔒' : b.em}</span><b>${esc(b.nom)}</b><small>${b.hp} PV · ${mmss(b.secs)}</small>
          <small class="lore">${rec?.wins ? `✓ Vaincu ×${rec.wins} · record ${mmss(rec.best)}` : locked ? 'Bats le boss précédent pour le débloquer' : esc(b.lore)}</small></a>`;
      }).join('')}</div>
    </div>`;
    return;
  }
  const b = BOSSES[bi];
  const list = EXERCICES.filter((e) => e.cam);
  const cur = currentExercise(d, 'squat', ctxFrom(d));
  let exId = query.ex && byId[query.ex]?.cam ? query.ex : cur?.cam ? cur.id : list[0].id;
  root.innerHTML = `<div class="page">
    <div class="eyebrow">⚔️ Arène · boss ${bi + 1} / ${BOSSES.length}</div>
    <h1>${b.em} ${esc(b.nom)}</h1>
    <div class="boss-hud" style="--b1:${b.c1};--b2:${b.c2}">
      <div class="boss-face">${b.em}</div>
      <div class="hud-main">
        <div class="hp"><div class="hp-fill"></div><span class="hp-txt"></span></div>
        <div class="hud-row"><span class="timer">⏱ ${mmss(b.secs)}</span><span class="combo">Combo ×0</span></div>
      </div>
      <div class="dmg-layer"></div>
    </div>
    <div class="cam-page arena">
      <div class="cam-side card">
        <label class="field"><span>Ton arme (l’exercice)</span><select id="ex">${camExerciseOptions(list, exId)}</select></label>
        <p class="hint" id="extip"></p>
        <div class="row"><button class="btn primary big" id="fight">⚔️ Lancer le combat</button><a class="btn ghost" href="#camera?mode=arene">Fuir</a></div>
      </div>
      <div class="cam-main"></div>
    </div>
  </div>`;
  freeCam = freeCam || new CameraCoach({ quality: d.settings.camQuality, tolerance: d.settings.tolerance });
  freeCam.tolerance = d.settings.tolerance; freeCam.paused = false;
  freeCam.attach(root.querySelector('.cam-main'));
  const st = { hp: b.hp, running: false, done: false, combo: 0, good: 0, ok: 0, bad: 0, hold: 0, t0: 0 };
  const $ = (q) => root.querySelector(q);
  const draw = () => {
    const left = st.running ? b.secs - (Date.now() - st.t0) / 1000 : b.secs;
    $('.hp-fill').style.width = `${Math.max(0, (st.hp / b.hp) * 100)}%`;
    $('.hp-txt').textContent = `${Math.max(0, Math.ceil(st.hp))} / ${b.hp} PV`;
    $('.timer').textContent = `⏱ ${mmss(Math.max(0, left))}`;
    $('.timer').classList.toggle('low', st.running && left < 20);
    $('.combo').textContent = `Combo ×${st.combo}`;
    $('.combo').classList.toggle('hot', st.combo >= 3);
  };
  const float = (txt, cls = '') => {
    const s = document.createElement('span'); s.className = `dmg ${cls}`; s.textContent = txt;
    s.style.left = `${15 + Math.random() * 55}%`; $('.dmg-layer').appendChild(s); setTimeout(() => s.remove(), 1100);
  };
  const shake = () => { const f = $('.boss-face'); f.classList.remove('hit'); void f.offsetWidth; f.classList.add('hit'); };
  const info = () => { $('#extip').innerHTML = `📍 Une animation te montre où te mettre au lancement.<br>Dégâts ×${coefOf(exId).toFixed(1).replace('.', ',')} avec cet exercice.`; };
  const hit = (q) => {
    if (!st.running) return;
    st.combo = q === 'bad' ? 0 : st.combo + 1; st[q] = (st[q] || 0) + 1;
    camRep(d, { q, exId, arena: true });
    if (q === 'bad') { st.hp = Math.min(b.hp, st.hp + 4); float('Raté ! +4 PV', 'miss'); }
    else {
      const dmg = damage(q, exId, st.combo); st.hp -= dmg; shake();
      const crit = q === 'good' && st.combo >= 3;
      float(crit ? `CRITIQUE −${dmg}` : `−${dmg}`, crit ? 'crit' : '');
    }
    draw(); save();
    if (st.hp <= 0) end(true);
  };
  const holdHit = (good) => {
    const delta = good - st.hold; st.hold = good;
    if (!st.running || delta <= 0) return;
    const dmg = holdDamage(delta, exId); st.hp -= dmg; camHold(d, delta);
    if (Math.random() < 0.3) float(`−${Math.round(dmg)}`);
    draw(); if (st.hp <= 0) end(true);
  };
  const end = (win) => {
    if (st.done) return;
    st.done = true; st.running = false; clearInterval(fightTimer); beepEnd(); delete window.__arena; document.body.classList.remove('fighting');
    const secs = Math.round((Date.now() - st.t0) / 1000);
    freeCam.stop();
    if (win) {
      const res = bossWin(d, b, secs); save(true);
      const nextB = BOSSES[bi + 1];
      const m = modal(`<div class="victory" style="--b1:${b.c1};--b2:${b.c2}"><div class="em">🏆</div><h2>Victoire !</h2>
        <p class="muted">${esc(b.nom)} vaincu en <b>${mmss(secs)}</b> · ${st.good} reps parfaites, ${st.ok} correctes, ${st.bad} ratées.</p>
        <p class="big-xp">+${res.xp} XP</p>
        ${res.to > res.from ? `<p><b>⬆️ Niveau ${res.to} !</b></p>` : ''}
        ${res.first ? `<p>🎖️ Trophée gagné${nextB ? ` · <b>${esc(nextB.nom)}</b> débloqué` : ' · tu as vaincu tous les boss 👑'}</p>` : ''}
        ${res.quests.map((q) => `<p class="small">✅ Quête : ${esc(q.label)} (+${q.xp} XP)</p>`).join('')}
        <div class="row" style="justify-content:center">${nextB && res.first ? `<a class="btn primary" href="#camera?mode=arene&boss=${nextB.id}" data-close>Boss suivant →</a>` : ''}<a class="btn" href="#camera?mode=arene" data-close>Retour à l’Arène</a></div></div>`);
      m.el.querySelectorAll('[data-close]').forEach((a) => a.addEventListener('click', () => m.close()));
    } else {
      save(true);
      const m = modal(`<div class="victory lose"><div class="em">${b.em}</div><h2>Le boss a résisté…</h2>
        <p class="muted">Il lui restait <b>${Math.ceil(st.hp)} PV</b> sur ${b.hp}. Astuce : des reps propres et régulières font monter le combo, et un exercice plus dur frappe plus fort.</p>
        <div class="row" style="justify-content:center"><button class="btn primary" data-a="retry">Revanche ⚔️</button><a class="btn" href="#camera?mode=arene" data-close>Retour à l’Arène</a></div></div>`);
      m.el.querySelector('[data-a="retry"]').onclick = () => { m.close(); arenaPage(root, { ...query, ex: exId }); };
      m.el.querySelectorAll('[data-close]').forEach((a) => a.addEventListener('click', () => m.close()));
    }
  };
  const btn = $('#fight');
  btn.onclick = async () => {
    if (st.running || st.done) return;
    armSound();
    btn.disabled = true; $('#ex').disabled = true;
    if (!window.__arenaTest && await placement(exId, { sans: false }) !== 'ok') { btn.disabled = false; $('#ex').disabled = false; return; }
    if (!root.contains(btn)) return;
    if (!freeCam.running) await freeCam.start();
    if (!freeCam.running && !window.__arenaTest) { btn.disabled = false; $('#ex').disabled = false; return; }
    freeCam.reset?.();
    freeCam.setExercise(exId, { onRep: (e) => hit(e.q || 'ok'), onHold: (e) => holdHit(e.good || 0) });
    // le combat ne démarre que lorsque la caméra te voit bien (30 s maximum)
    if (freeCam.running) { freeCam.verifier(); for (let i = 0; i < 150 && freeCam.placer && !freeCam.cadreFait && root.contains(btn); i++) await sleep(200); freeCam.finPlacement(); if (!root.contains(btn)) return; freeCam.reset(); }
    for (const n of [3, 2, 1]) { float(String(n), 'count'); await sleep(900); }
    st.running = true; st.t0 = Date.now(); btn.textContent = 'Combat en cours…'; document.body.classList.add('fighting');
    window.__arena = { hit, holdHit };
    fightTimer = setInterval(() => { draw(); if (b.secs - (Date.now() - st.t0) / 1000 <= 0) end(false); }, 250);
  };
  $('#ex').onchange = (e) => { exId = e.target.value; info(); };
  info(); draw();
}

export function cameraPage(root, query = {}) {
  if (query.mode === 'arene') return arenaPage(root, query);
  clearInterval(fightTimer); delete window.__arena;
  const d = store.data;
  const list = EXERCICES.filter((e) => e.cam);
  let exId = query.ex && byId[query.ex]?.cam ? query.ex : list[0].id;
  root.innerHTML = `
    <div class="page">
      <div class="eyebrow">${icon('sparkle', 14)} Analyse en direct</div>
      <h1>Coach caméra</h1>
      ${modeTabs('libre')}
      <p class="muted">Choisis un exercice, regarde l’animation pour bien te placer, et fais tes répétitions : le coach compte, juge chaque rep et affiche les corrections à l’écran. Tout est analysé <b>sur l’appareil</b>, aucune image n’est envoyée.</p>
      <div class="cam-page">
        <div class="cam-side card">
          <label class="field"><span>Exercice</span><select id="ex">${Object.entries(PATTERNS).map(([pt, nom]) => {
            const items = list.filter((e) => e.pattern === pt);
            return items.length ? `<optgroup label="${nom}">${items.map((e) => `<option value="${e.id}" ${e.id === exId ? 'selected' : ''}>${esc(e.nom)}</option>`).join('')}</optgroup>` : '';
          }).join('')}</select></label>
          <div id="exinfo"></div>
          <label class="field"><span>Exigence</span><select id="tol">${[['strict', 'Stricte'], ['normal', 'Normale'], ['tolerant', 'Tolérante (caméra mal placée)']].map(([v, l]) => `<option value="${v}" ${d.settings.tolerance === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <div class="row"><button class="btn primary" id="go">▶︎ Démarrer la caméra</button><button class="btn" id="plc">📍 Où me placer</button><button class="btn" id="rst">↺ Nouvelle série</button></div>
          <div id="sum"></div>
          <div id="securebox"></div>
        </div>
        <div class="cam-main"></div>
      </div>
    </div>`;
  freeCam = freeCam || new CameraCoach({ quality: d.settings.camQuality, tolerance: d.settings.tolerance });
  freeCam.tolerance = d.settings.tolerance;
  freeCam.paused = false;
  freeCam.attach(root.querySelector('.cam-main'));
  const info = () => {
    const ex = byId[exId];
    root.querySelector('#exinfo').innerHTML = `<ul class="cues">${ex.cues.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`;
  };
  const showSum = () => {
    const s = freeCam.summary();
    root.querySelector('#sum').innerHTML = s.total || s.holdGood ? `<div class="card-in"><b>${byId[exId].type === 'hold' ? `${s.holdGood} s en bonne position` : `${s.count} reps validées`}</b>${s.partials ? ` · ${s.partials} incomplète(s)` : ''}
      ${s.score != null ? `<div>Technique : <b>${Math.round(s.score * 100)} %</b></div>` : ''}
      ${s.top.filter((t) => t.msg).map((t) => `<div class="hint">⚠️ ${esc(t.msg)} (${byId[exId].type === 'hold' ? `${Math.round(t.n)} s` : `${t.n}×`})</div>`).join('')}</div>` : '';
  };
  const setEx = () => { freeCam.setExercise(exId, { onRep: (e) => { camRep(d, { q: e?.q || 'ok', exId, arena: true }); save(); showSum(); }, onHold: () => {} }); info(); showSum(); };
  setEx();
  root.querySelector('#ex').onchange = async (e) => { exId = e.target.value; setEx(); if (freeCam.running && await placement(exId, { sans: false }) === 'ok') { freeCam.reset(); freeCam.verifier(); } };
  root.querySelector('#tol').onchange = (e) => { d.settings.tolerance = e.target.value; freeCam.tolerance = e.target.value; save(); setEx(); };
  root.querySelector('#rst').onclick = () => { freeCam.reset(); showSum(); };
  const go = root.querySelector('#go');
  const upd = () => { go.innerHTML = freeCam.running ? `${icon('stop', 16)} Arrêter la caméra` : `${icon('camera', 16)} Démarrer la caméra`; };
  upd();
  go.onclick = async () => { if (freeCam.running) freeCam.stop(); else { go.disabled = true; if (await placement(exId, { sans: false }) === 'ok' && root.contains(go)) { await freeCam.start(); if (freeCam.running) freeCam.verifier(); } go.disabled = false; } upd(); };
  root.querySelector('#plc').onclick = async () => { if (await placement(exId, { sans: false, bouton: 'Compris' }) === 'ok' && freeCam.running) freeCam.verifier(); };
  secureCamBox(`#camera?ex=${exId}`).then((h) => { const b = root.querySelector('#securebox'); if (b) b.innerHTML = h; });
  clearInterval(camSumTimer);
  camSumTimer = setInterval(() => { if (/^#\/?camera/.test(location.hash) && byId[exId].type === 'hold') showSum(); }, 1000);
}

// ───────────── Téléphone ─────────────
export const onMac = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
export const camTip = (t) => (onMac ? t : t.replace(/\bMac\b/g, 'téléphone').replace(/^téléphone/, 'Téléphone'));
let qrLib = null;
async function qrSvg(text) {
  qrLib = qrLib || (await import('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm')).default;
  const q = qrLib(0, 'M'); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
}
/** Bouton « Activer la caméra du téléphone » (connexion sécurisée). */
export async function secureCamBox(hash = '#camera') {
  if (NOSERVER || window.isSecureContext) return '';
  try {
    const r = await api('/api/secure-url');
    if (!r.available) return '';
    return `<div class="card-in securebox"><b>${icon('lock', 16)} Activer la caméra du téléphone</b>
      <p class="small muted" style="margin:6px 0 10px">Le téléphone n’autorise la caméra qu’en connexion sécurisée. La 1re fois, Safari affiche « Cette connexion n’est pas privée » : c’est normal (c’est ton propre Mac). Touche <b>Afficher les détails</b> → <b>consulter ce site web</b>.</p>
      <a class="btn primary full" href="${esc(r.url + hash)}">${icon('camera', 18)} Ouvrir la version sécurisée</a></div>`;
  } catch (e) { return ''; }
}
function phoneCard() {
  if (WEB) {
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone;
    return `<div class="card">
      <h3>${icon('phone', 18)} Ton appli</h3>
      ${standalone ? `<p class="muted">${icon('check', 14)} Installée sur ton écran d’accueil. Elle marche même sans Internet et sans ton Mac.</p>`
        : `<p class="muted">Installe-la pour l’avoir comme une vraie appli, utilisable <b>même sans Internet</b> :</p>
      <ol class="list small">
        <li>Sur iPhone, dans Safari : bouton <b>Partager</b> → <b>Sur l’écran d’accueil</b>.</li>
        <li>Ouvre ensuite le coach <b>depuis cette icône</b> et fais ton bilan (ou importe tes données) là : l’icône a son propre espace, séparé de Safari.</li>
      </ol>`}
      <ul class="list small">
        <li>Tes données restent <b>sur cet appareil</b> (rien n’est envoyé sur Internet). Fais <b>Exporter</b> de temps en temps pour garder une sauvegarde.</li>
        <li>Le <b>coach caméra</b> marche ici (la 1re fois il faut Internet pour charger l’analyse des mouvements).</li>
      </ul>
    </div>`;
  }
  if (CLOUD) {
    return `<div class="card">
      <h3>${icon('phone', 18)} Sur tous tes appareils</h3>
      <p class="muted">Cette version vit dans ton compte Claude : ouvre-la depuis l’app Claude sur ton téléphone (ou claude.ai), même si ton Mac est éteint. Tes données sont les mêmes partout.</p>
      <ul class="list small">
        <li>Sur iPhone : ouvre ce lien dans Safari puis <b>Partager → Sur l’écran d’accueil</b> pour avoir une icône.</li>
        <li>Le <b>coach caméra</b> et les <b>notifications du Mac</b> restent dans l’app du Mac (les pages Claude n’ont pas accès à la caméra).</li>
      </ul>
    </div>`;
  }
  if (onMac) {
    return `<div class="card" id="phone">
      <h3>${icon('phone', 18)} Sur ton téléphone</h3>
      <div class="phonebox">
        <div class="qr" id="qr"><span class="muted small">QR code…</span></div>
        <div style="flex:1;min-width:240px">
          <ol>
            <li>Ton téléphone doit être sur <b>le même Wi-Fi</b> que ce Mac.</li>
            <li>Ouvre l’<b>appareil photo</b> et vise le QR code, puis touche le lien.</li>
            <li>Dans Safari : bouton <b>Partager</b> → <b>Sur l’écran d’accueil</b>. Tu as l’appli comme une vraie appli.</li>
          </ol>
          <p class="hint">${icon('lock', 14)} Le QR contient un code secret : seuls les appareils qui l’ont scanné peuvent ouvrir ton coach. Tes données restent sur ce Mac, qui doit être allumé.</p>
          <div class="url" id="purl"></div>
          <div class="row">
            <button class="btn sm" data-act="altqr">Le QR ne marche pas ?</button>
            <button class="btn sm" data-act="regen">${icon('refresh', 14)} Nouveau code</button>
            <button class="btn sm ghost" data-act="ptoggle"></button>
          </div>
          ${WEB_URL ? `<p class="hint">${icon('sparkle', 14)} <b>Mac éteint ou hors Wi-Fi ?</b> Utilise l’appli web : <a href="${WEB_URL}" target="_blank" rel="noopener">${WEB_URL}</a> (marche même sans Internet). Transfère tes données avec <b>Copier mes données</b> ci-dessous.</p>`
            : CLOUD_URL.includes('COACH_ARTIFACT_ID') ? '' : `<p class="hint">${icon('sparkle', 14)} <b>Mac éteint ou hors Wi-Fi ?</b> Utilise la version Claude : <a href="${CLOUD_URL}" target="_blank" rel="noopener">${CLOUD_URL}</a>. Transfère tes données avec <b>Copier mes données</b> ci-dessous.</p>`}
        </div>
      </div>
    </div>`;
  }
  return `<div class="card">
    <h3>${icon('phone', 18)} Sur ce téléphone</h3>
    <ol class="list">
      <li>Pour l’avoir comme une appli : bouton <b>Partager</b> de Safari → <b>Sur l’écran d’accueil</b>.</li>
      <li>Rappels de séance sur ton téléphone : <a href="/api/calendar.ics">ajoute le calendrier</a> (alertes avant chaque séance).</li>
      <li>Ton Mac doit être allumé et sur le même Wi-Fi : c’est lui qui garde tes données.</li>
    </ol>
    <div id="securebox"></div>
  </div>`;
}
async function bindPhone(root, msg) {
  const box = root.querySelector('#securebox');
  if (box) box.innerHTML = await secureCamBox('#camera');
  if (!onMac || !root.querySelector('#phone')) return;
  let alt = 0;
  const draw = async () => {
    let info;
    try { info = await api('/api/phone'); } catch (e) { root.querySelector('#qr').innerHTML = '<span class="muted small">Serveur injoignable</span>'; return; }
    const tg = root.querySelector('[data-act="ptoggle"]');
    tg.textContent = info.enabled ? 'Couper l’accès téléphone' : 'Réactiver l’accès téléphone';
    const url = info.urls[alt % info.urls.length];
    root.querySelector('#purl').textContent = info.enabled ? url : '';
    root.querySelector('[data-act="altqr"]').style.display = info.urls.length > 1 && info.enabled ? '' : 'none';
    if (!info.enabled) { root.querySelector('#qr').innerHTML = `<span class="muted small" style="text-align:center">${icon('lock', 28)}<br>Accès téléphone coupé</span>`; return; }
    try { root.querySelector('#qr').innerHTML = await qrSvg(url); } catch (e) { root.querySelector('#qr').innerHTML = '<span class="muted small">Connexion internet nécessaire pour dessiner le QR. Tape l’adresse ci-dessous.</span>'; }
  };
  root.querySelector('[data-act="altqr"]').onclick = () => { alt++; draw(); msg('Autre adresse (IP) : le QR a changé'); };
  root.querySelector('[data-act="regen"]').onclick = async () => {
    if (!(await ask('Créer un nouveau code ? Les téléphones déjà connectés devront rescanner le QR.', { ok: 'Nouveau code' }))) return;
    await api('/api/phone', { action: 'regen' }); draw(); msg('Nouveau code créé ✓');
  };
  root.querySelector('[data-act="ptoggle"]').onclick = async () => {
    const info = await api('/api/phone');
    await api('/api/phone', { enabled: !info.enabled }); draw();
  };
  draw();
}

// ───────────── Réglages ─────────────
// ───────────── Notifications du téléphone (version site) ─────────────
const isPhone = () => matchMedia('(pointer: coarse)').matches || /iPhone|iPad|Android/i.test(navigator.userAgent);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const schedSig = (d) => JSON.stringify([[...d.settings.days].sort(), d.settings.time, +d.settings.remindBefore || 0]);
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
export const pushStale = (d) => WEB && d.meta?.push && d.meta.push.sig !== schedSig(d);
async function currentSub() {
  if (!pushSupported()) return null;
  try { const reg = await navigator.serviceWorker.getRegistration(); return reg ? await reg.pushManager.getSubscription() : null; } catch (e) { return null; }
}
function pushCode(sub, d) {
  return JSON.stringify({ v: 1, sub: sub.toJSON(), days: [...d.settings.days].sort(), time: d.settings.time, before: +d.settings.remindBefore || 0,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris' });
}
async function pushBox(d) {
  if (!isPhone()) return `<p class="muted">Les rappels arrivent <b>sur ton téléphone</b>, pas sur ce Mac : ouvre l’appli sur ton iPhone → Réglages → <b>Activer les notifications</b>.</p>`;
  if (/iPhone|iPad/i.test(navigator.userAgent) && !isStandalone()) return `<div class="alert soft">${icon('phone', 16)} Installe d’abord l’appli : bouton <b>Partager</b> → <b>Sur l’écran d’accueil</b>, puis ouvre-la depuis l’icône. L’iPhone n’autorise les notifications que comme ça.</div>`;
  if (!pushSupported()) return '<p class="muted">Ce téléphone ne permet pas les notifications d’applis web (iOS 16.4 minimum). Utilise le calendrier ci-dessous.</p>';
  if (Notification.permission === 'denied') return '<div class="alert soft">Notifications refusées. Pour les autoriser : Réglages de l’iPhone → <b>Notifications</b> → <b>Coach</b> → Autoriser.</div>';
  const sub = await currentSub();
  if (!sub) return `<p class="muted">Reçois une notification <b>avant chaque séance</b> et <b>à l’heure pile</b>, même appli fermée et Mac éteint.</p>
    <p class="small muted">Pour ça, tes jours et heures de séance et l’adresse de notification de ce téléphone doivent être enregistrés sur ton GitHub. <b>Pour que rien ne sorte du téléphone, utilise plutôt « Ajouter au Calendrier »</b> juste en dessous.</p>
    <button class="btn primary" data-act="pushon">${icon('bell', 16)} Activer les notifications</button>`;
  const stale = pushStale(d);
  return `<p class="ok">${icon('check', 15)} Notifications autorisées sur ce téléphone.</p>
    ${stale ? '<div class="alert soft">Tu as changé tes jours ou ton heure : <b>copie ton code</b> et renvoie-le pour mettre tes rappels à jour.</div>' : ''}
    <details ${stale || !d.meta.push?.copied ? 'open' : ''}><summary>Mon code de rappels</summary>
      <p class="small muted">Envoie ce code à Claude (colle-le dans votre conversation) : il l’enregistre sur ton GitHub et les rappels partent tout seuls. Sur ton Mac, tu peux aussi lancer <code>~/CoachSportif/rappels.sh</code>.</p>
      <textarea id="pushcode" rows="3" readonly style="width:100%;font-size:12px">${esc(pushCode(sub, d))}</textarea>
      <div class="row"><button class="btn sm primary" data-act="pushcopy">Copier le code</button></div>
    </details>
    <div class="row"><button class="btn sm" data-act="pushtest">${icon('bell', 14)} Notification de test</button><button class="btn sm ghost" data-act="pushoff">Désactiver</button></div>`;
}
async function bindPush(root, d, msg) {
  const box = root.querySelector('#pushbox');
  if (!box) return;
  const draw = async () => { box.innerHTML = await pushBox(d); bind(); };
  const bind = () => {
    box.querySelector('[data-act="pushon"]')?.addEventListener('click', async () => {
      try {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') { msg('Notifications non autorisées'); return draw(); }
        const reg = await navigator.serviceWorker.ready;
        await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(VAPID_PUBLIC) });
        d.meta.push = { sig: schedSig(d), at: new Date().toISOString(), copied: false };
        save(true); msg('Notifications activées ✓'); draw();
      } catch (e) { console.warn(e); msg('Activation impossible : ouvre l’appli depuis l’icône de l’écran d’accueil'); }
    });
    box.querySelector('[data-act="pushcopy"]')?.addEventListener('click', async () => {
      const ta = box.querySelector('#pushcode');
      try { await navigator.clipboard.writeText(ta.value); } catch (e) { ta.select(); document.execCommand?.('copy'); }
      d.meta.push = { ...(d.meta.push || {}), sig: schedSig(d), copied: true };
      save(true); msg('Code copié ✓ Envoie-le à Claude');
    });
    box.querySelector('[data-act="pushtest"]')?.addEventListener('click', async () => {
      try { const reg = await navigator.serviceWorker.ready; await reg.showNotification('Coach Sportif', { body: 'Les notifications marchent 💪', icon: 'icon-192.png', tag: 'test' }); }
      catch (e) { msg('Test impossible'); }
    });
    box.querySelector('[data-act="pushoff"]')?.addEventListener('click', async () => {
      if (!(await ask('Désactiver les notifications sur ce téléphone ?', { ok: 'Désactiver' }))) return;
      try { (await currentSub())?.unsubscribe(); } catch (e) { /* */ }
      delete d.meta.push; save(true); draw();
    });
  };
  draw();
}

export async function reglages(root, { editProfile }) {
  const d = store.data, s = d.settings, ctx = ctxFrom(d);
  let status = null;
  if (!NOSERVER) { try { status = await api('/api/status'); } catch (e) { status = null; } }
  const nx = nextSessionDate(d);
  root.innerHTML = `
    <div class="page narrow">
      <div class="eyebrow">${icon('gear', 14)} Préférences</div>
      <h1>Réglages</h1>
      <div class="card">
        <div class="row between"><h3>Mon profil</h3><button class="btn" data-act="edit">Refaire / modifier mon bilan</button></div>
        <p class="muted">${esc(d.profile.prenom)} · ${d.profile.age} ans · ${d.profile.taille} cm · ${d.profile.poids} kg · objectif : ${esc(d.profile.objectif)} · matériel : ${(d.profile.equipement || []).length} objets</p>
      </div>
      <form class="card" id="plan">
        <h3>Planning & rappels</h3>
        <div class="choices">${[1, 2, 3, 4, 5, 6, 7].map((k) => `<label class="choice sm ${s.days.includes(k) ? 'on' : ''}"><input type="checkbox" name="days" value="${k}" ${s.days.includes(k) ? 'checked' : ''}><b>${JOURS[k]}</b></label>`).join('')}</div>
        <div class="grid3">
          <label class="field"><span>Heure</span><input type="time" name="time" value="${s.time}"></label>
          <label class="field"><span>Durée</span><select name="duration">${[20, 30, 45].map((m) => `<option ${+s.duration === m ? 'selected' : ''} value="${m}">${m} min</option>`).join('')}</select></label>
          <label class="field"><span>Rappel avant</span><select name="remindBefore">${[0, 5, 15, 30, 60].map((m) => `<option ${+s.remindBefore === m ? 'selected' : ''} value="${m}">${m ? `${m} min avant` : 'Aucun'}</option>`).join('')}</select></label>
        </div>
        <div ${NOSERVER ? 'style="display:none"' : ''}>
        <label class="check"><input type="checkbox" name="insistent" ${s.insistent ? 'checked' : ''}> Fenêtre « C’est l’heure ! » qui ouvre la séance</label>
        <label class="check"><input type="checkbox" name="nudge" ${s.nudge ? 'checked' : ''}> Relance si la séance n’est pas faite 1 h après</label>
        <label class="check"><input type="checkbox" name="hyd" ${s.hydration.enabled ? 'checked' : ''}> Rappels d’hydratation de
          <input type="time" name="hstart" value="${s.hydration.start}"> à <input type="time" name="hend" value="${s.hydration.end}"> toutes les
          <select name="hevery">${[60, 90, 120, 180].map((m) => `<option ${+s.hydration.every === m ? 'selected' : ''} value="${m}">${m / 60} h</option>`).join('')}</select></label>
        </div>
        <div class="row end"><button class="btn primary">Enregistrer</button></div>
      </form>
      <div class="card">
        <h3>${NOSERVER ? 'Rappels' : 'Notifications'}</h3>
        ${WEB ? `<div id="pushbox"></div><p class="muted small">Autre solution : ajoute tes séances à ton calendrier (alertes du calendrier). Refais-le si tu changes tes jours ou ton heure.</p>
          <p class="muted">Prochaine séance : ${nx ? nx.toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) : '—'}</p>`
        : NOSERVER ? `<p class="muted">Pour être prévenu sur ton téléphone avant chaque séance (même Mac éteint), ajoute tes séances à ton calendrier. Refais-le si tu changes tes jours ou ton heure.</p>
          <p class="muted">Prochaine séance : ${nx ? nx.toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) : '—'}</p>`
          : status ? `<p>Service de rappels : <b class="${status.scheduler ? 'ok' : 'ko'}">${status.scheduler ? 'actif ✓' : 'inactif'}</b>${status.agent ? ' · démarre automatiquement avec ton Mac ✓' : ' · <span class="ko">non installé au démarrage (lance install.sh)</span>'}</p>
          <p class="muted">Prochaine séance : ${nx ? nx.toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) : '—'}</p>`
          : '<p class="ko">Le serveur local ne répond pas : les rappels ne peuvent pas partir. Lance « Coach Sportif » depuis ton dossier Applications.</p>'}
        <div class="row">
          ${NOSERVER ? '' : `<button class="btn" data-act="ntest">${icon('bell', 16)} Tester une notification${onMac ? '' : ' (sur le Mac)'}</button>`}
          ${onMac && !NOSERVER ? `<button class="btn" data-act="dtest">${icon('sparkle', 16)} Tester la fenêtre de rappel</button>` : ''}
          <button class="btn" data-act="ics">${icon('calendar', 16)} Ajouter au Calendrier (iPhone aussi)</button>
        </div>
        ${NOSERVER ? '' : '<p class="hint">Si rien ne s’affiche : Réglages Système → Notifications → <b>Éditeur de scripts</b> (Script Editor) → autoriser. Le Mac doit être allumé et ouvert à l’heure du rappel ; l’export Calendrier te prévient aussi sur ton iPhone.</p>'}
      </div>
      ${phoneCard()}
      <form class="card" id="coachf">
        <h3>Coach</h3>
        <div class="grid3">
          ${NOSERVER ? '' : `<label class="field"><span>Ton</span><select name="tone">${[['bienveillant', '🤗 Bienveillant'], ['motivant', '🔥 Motivant'], ['cash', '🪖 Cash']].map(([v, l]) => `<option ${s.tone === v ? 'selected' : ''} value="${v}">${l}</option>`).join('')}</select></label>`}
          ${CAN_CAM ? `<label class="field"><span>Précision caméra</span><select name="camQuality"><option value="lite" ${s.camQuality !== 'full' ? 'selected' : ''}>Économe (recommandé)</option><option value="full" ${s.camQuality === 'full' ? 'selected' : ''}>Maximale (use plus la batterie)</option></select></label>
          <label class="field"><span>Exigence caméra</span><select name="tolerance">${[['strict', 'Stricte'], ['normal', 'Normale'], ['tolerant', 'Tolérante']].map(([v, l]) => `<option ${s.tolerance === v ? 'selected' : ''} value="${v}">${l}</option>`).join('')}</select></label>` : ''}
        </div>
        <p class="hint">Pendant la séance, aucune voix : juste un signal à la fin de chaque exercice (deux notes) et un autre à la fin du repos (trois notes), et ta musique continue. Sur iPhone, enlève le mode silencieux pour l’entendre.</p>
        <div class="row end"><button type="button" class="btn" data-act="stest">🔔 Tester les signaux</button><button class="btn primary">Enregistrer</button></div>
      </form>
      <div class="card">
        <h3>Ajuster mes niveaux</h3>
        <p class="muted">Un exercice trop facile ou trop dur ? Change-le ici, le coach repartira de là.</p>
        <div class="grid two">${Object.entries(PATTERNS).map(([pt, nom]) => {
          const lad = ladder(pt, ctx); const cur = currentExercise(d, pt, ctx);
          return lad.length ? `<label class="field"><span>${nom}</span><select data-lvl="${pt}">${lad.map((e) => `<option value="${e.lvl}" ${e.id === cur?.id ? 'selected' : ''}>${e.lvl}. ${esc(e.nom)}</option>`).join('')}</select></label>` : '';
        }).join('')}</div>
      </div>
      ${lockCard()}
      <div class="card">
        <h3>Mes données</h3>
        ${WEB ? '<p class="muted">Tes données sont enregistrées <b>sur cet appareil uniquement</b>, rien ne part sur Internet. Pense à <b>Exporter</b> de temps en temps : c’est ta sauvegarde si tu changes de téléphone.</p>'
          : CLOUD ? '<p class="muted">Tes données sont enregistrées dans ton espace privé de ton compte Claude : toi seul y as accès, et elles sont les mêmes sur ton téléphone et ton Mac.</p>'
          : '<p class="muted">Tout est stocké sur ton Mac : <code>~/CoachSportif/data/data.json</code> (sauvegarde quotidienne automatique). Le Mac et le téléphone partagent les mêmes données.</p>'}
        <div class="row">
          ${NOSERVER ? '' : `<button class="btn primary" data-act="copy">${icon('upload', 16)} Copier mes données</button>`}
          <button class="btn" data-act="export">${icon('download', 16)} Exporter</button>
          <button class="btn" data-act="import">${icon('upload', 16)} Importer</button>
          <button class="btn danger" data-act="reset">Tout réinitialiser</button>
        </div>
        ${NOSERVER ? '' : `<p class="hint">« Copier mes données » sert à les transférer dans ${WEB_URL ? 'l’appli web' : 'la version Claude'} (Réglages → Importer, puis coller).</p>`}
      </div>
    </div>`;
  const msg = toast;
  root.querySelector('[data-act="edit"]').onclick = editProfile;
  bindPhone(root, msg);
  if (WEB) bindPush(root, d, msg);
  bindLock(root, () => reglages(root, { editProfile }));
  root.querySelectorAll('.choice input').forEach((i) => i.onchange = () => i.closest('.choice').classList.toggle('on', i.checked));
  root.querySelector('#plan').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const days = fd.getAll('days').map(Number).sort();
    if (days.length < 2) return msg('Choisis au moins 2 jours.');
    Object.assign(s, { days, time: fd.get('time'), duration: +fd.get('duration'), remindBefore: +fd.get('remindBefore'), insistent: !!fd.get('insistent'), nudge: !!fd.get('nudge') });
    s.hydration = { enabled: !!fd.get('hyd'), start: fd.get('hstart'), end: fd.get('hend'), every: +fd.get('hevery') };
    d.profile.joursSemaine = days.length;
    save(true); msg(pushStale(d) ? 'Planning enregistré ✓ Renvoie ton code de rappels' : 'Planning enregistré ✓'); reglages(root, { editProfile });
  };
  root.querySelector('#coachf').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    Object.assign(s, { tone: fd.get('tone') || s.tone, camQuality: fd.get('camQuality'), tolerance: fd.get('tolerance') });
    save(true); msg('Coach mis à jour ✓');
  };
  root.querySelector('[data-act="stest"]').onclick = () => { beepEnd(); setTimeout(beepRest, 1500); };
  if (!NOSERVER) root.querySelector('[data-act="ntest"]').onclick = () => api('/api/notify', { kind: 'test' }).then(() => msg('Notification envoyée')).catch(() => msg('Serveur injoignable'));
  if (onMac && !NOSERVER) root.querySelector('[data-act="dtest"]').onclick = () => api('/api/notify', { kind: 'dialog' }).then(() => msg('Fenêtre envoyée')).catch(() => msg('Serveur injoignable'));
  root.querySelectorAll('[data-lvl]').forEach((sel) => sel.onchange = () => { d.program.levels[sel.dataset.lvl] = +sel.value; save(); msg('Niveau mis à jour ✓'); });
  root.querySelector('[data-act="ics"]').onclick = async () => {
    try { await saveFile('coach-sportif.ics', icsText(d), 'text/calendar'); msg('Calendrier prêt : ouvre le fichier pour l’ajouter'); }
    catch (e) { if (e?.code !== 'declined') msg('Enregistrement impossible ici'); }
  };
  root.querySelector('[data-act="export"]').onclick = async () => {
    try { await saveFile(`coach-sportif-${dateStr()}.json`, JSON.stringify(d, null, 2)); } catch (e) { if (e?.code !== 'declined') msg('Export impossible ici'); }
  };
  root.querySelector('[data-act="copy"]')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(d)); msg('Données copiées ✓ Colle-les dans la version Claude'); }
    catch (e) { msg('Copie impossible : utilise Exporter'); }
  });
  root.querySelector('[data-act="import"]').onclick = () => importDialog();
  root.querySelector('[data-act="reset"]').onclick = async () => {
    if (!(await ask('Effacer TOUTES tes données (profil, séances, mesures) ?', { ok: 'Continuer', danger: true }))) return;
    if (!(await ask(NOSERVER ? 'Vraiment sûr ? C’est définitif.' : 'Vraiment sûr ? C’est définitif (une sauvegarde reste dans data/backups).', { ok: 'Tout effacer', danger: true }))) return;
    store.data = { ...defaults(), profile: null };
    await save(true, { force: true });
    window.dispatchEvent(new CustomEvent('coach:reload'));
  };
}
