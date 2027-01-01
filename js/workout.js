// Lecteur de séance : check-in, échauffement, séries, repos, pauses eau, finisher,
// retour au calme, bilan + progression automatique.
import { store, save } from './store.js';
import { byId, PATTERNS, ZONES, EQUIPEMENT } from './exercises.js';
import { buildSession, applyProgression, dateStr, nextSessionKey, TEMPLATES } from './program.js';
import { beepEnd, beepRest, keepSoundReady, keepAwake } from './coach.js';
import { CameraCoach } from './pose.js';
import { secureCamBox, ask } from './views.js';
import { placement } from './placement.js';
import { CAN_CAM } from './env.js';
import { icon } from './icons.js';
import { updateRank, rankBadge, rankById, rankInfo, records } from './rank.js';
import { camRep, sessionRewards, levelOf, rpg } from './rpg.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, '0')}`;

let W = null;        // séance en cours
let cam = null;      // coach caméra (persistant)
let timers = [];
let elapsedTimer = null;

const ZONE_PATTERNS = {
  genoux: ['squat', 'lunge'], dos: ['hinge', 'pull', 'bridge'], epaules: ['push', 'press', 'triceps', 'delts', 'pull'],
  poignets: ['push', 'triceps', 'press'], nuque: ['back', 'coreB'], hanches: ['squat', 'lunge', 'bridge', 'hinge'], chevilles: ['lunge', 'squat'],
};

function clearTimers() { timers.forEach((t) => { clearInterval(t); clearTimeout(t); }); timers = []; }
export function leaveWorkout() {
  clearTimers(); clearInterval(elapsedTimer); elapsedTimer = null;
  if (cam) { cam.stop(); }
  keepAwake(false);
  keepSoundReady(false);
}

function getCam() {
  if (!cam) cam = new CameraCoach({ quality: store.data.settings.camQuality, tolerance: store.data.settings.tolerance });
  cam.tolerance = store.data.settings.tolerance;
  return cam;
}

function persist() {
  if (!W) return;
  store.data.meta.active = { session: W.session, idx: W.idx, log: W.log, diffPending: W.diffPending, places: W.places, sans: W.sans, cours: W.cours, vu: Date.now() };
  save();
}
/** Où tu en es DANS l'étape (répétitions déjà faites, mouvement d'échauffement…), pour reprendre pile au même endroit. */
function noter(cours) { if (!W) return; W.cours = { idx: W.idx, ...cours }; persist(); }
const enCours = () => (W?.cours?.idx === W?.idx ? W.cours : null);
const duree = () => (Date.now() - new Date(W.log.start) - (W.log.pauseMs || 0)) / 1000;
// l'appli peut être fermée à tout moment : on enregistre en partant
const sauver = () => { if (W && /^#\/?seance/.test(location.hash) && W.session.steps[W.idx]) persist(); };
document.addEventListener('visibilitychange', () => { if (document.hidden) sauver(); });
window.addEventListener('pagehide', sauver);

// ───────────── Check-in ─────────────
export function renderWorkout(root, goto) {
  const act = store.data.meta?.active;
  if (!W && act?.session) {
    W = { session: act.session, idx: act.idx, log: act.log, diffPending: act.diffPending, places: act.places, sans: act.sans, cours: act.cours, goto };
    if (act.vu) W.log.pauseMs = (W.log.pauseMs || 0) + Math.max(0, Date.now() - act.vu); // le temps hors de l'appli ne compte pas
  }
  if (W) { W.root = root; W.goto = goto; startElapsed(); keepAwake(true); keepSoundReady(true); return drawStep(); }
  renderCheckin(root, goto);
}

function renderCheckin(root, goto) {
  const d = store.data;
  const opts = { energie: 'normal', douleurs: [], key: nextSessionKey(d) };
  const draw = () => {
    const sess = buildSession(d, opts);
    const keys = (d.settings.days.length >= 5 ? ['A', 'B', 'C'] : ['A', 'B']);
    root.innerHTML = `
      <div class="page narrow">
        <div class="eyebrow">Semaine ${sess.week} · ${sess.phase.nom}</div>
        <h1>${sess.titre} <span class="muted">— ${sess.sous}</span></h1>
        <p class="muted">${sess.phase.note}</p>
        <div class="card">
          <h3>Comment tu te sens aujourd’hui ?</h3>
          <div class="choices three">${[['fatigue', '😴 Fatigué·e', 'Séance allégée'], ['normal', '🙂 Normal', ''], ['forme', '⚡ En forme', '']].map(([v, l, s]) => `
            <button class="choice ${opts.energie === v ? 'on' : ''}" data-en="${v}"><b>${l}</b>${s ? `<small>${s}</small>` : ''}</button>`).join('')}</div>
          <h3>Une douleur aujourd’hui ?</h3>
          <div class="choices">${ZONES.map((z) => `<button class="choice sm ${opts.douleurs.includes(z.id) ? 'on' : ''}" data-pain="${z.id}"><b>${z.nom}</b></button>`).join('')}</div>
          <p class="hint">Une douleur vive ou qui augmente = on arrête l’exercice. Le coach remplace les exercices qui sollicitent la zone.</p>
          <h3>Séance</h3>
          <div class="choices">${keys.map((k) => `<button class="choice sm ${opts.key === k ? 'on' : ''}" data-key="${k}"><b>${TEMPLATES[k].titre}</b><small>${TEMPLATES[k].sous}</small></button>`).join('')}</div>
        </div>
        <div class="card">
          <div class="row between"><h3>Au programme (~${sess.est} min)</h3><span class="muted">${sess.exercises.length} exercices</span></div>
          <ol class="plan">
            <li><span>🔥 Échauffement silencieux</span><small>${sess.steps[0].moves.length} mouvements</small></li>
            <li class="water"><span>💧 Pause eau</span></li>
            ${renderPlanList(sess)}
            <li><span>🧘 Retour au calme</span></li>
          </ol>
          <div class="prep"><b>À préparer :</b> ${sess.equipNeeded.map((id) => EQUIPEMENT.find((e) => e.id === id)?.nom).filter(Boolean).map((n) => `<span class="tag">${esc(n)}</span>`).join('')}<span class="tag">💧 Une bouteille/gourde d’eau à côté de toi</span><span class="tag">Une serviette au sol</span></div>
        </div>
        <div class="row end"><button class="btn primary big" data-act="start" data-primary>C’est parti 🚀</button></div>
      </div>`;
    root.querySelectorAll('[data-en]').forEach((b) => b.onclick = () => { opts.energie = b.dataset.en; draw(); });
    root.querySelectorAll('[data-pain]').forEach((b) => b.onclick = () => {
      const z = b.dataset.pain; opts.douleurs = opts.douleurs.includes(z) ? opts.douleurs.filter((x) => x !== z) : [...opts.douleurs, z]; draw();
    });
    root.querySelectorAll('[data-key]').forEach((b) => b.onclick = () => { opts.key = b.dataset.key; draw(); });
    root.querySelector('[data-act="start"]').onclick = () => start(root, goto, buildSession(d, opts), opts);
  };
  draw();
}

function renderPlanList(sess) {
  let html = '', lastBloc = null;
  for (const e of sess.exercises) {
    const ex = byId[e.id];
    const bloc = e.slot[0];
    if (lastBloc && bloc !== lastBloc) html += '<li class="water"><span>💧 Pause eau</span></li>';
    lastBloc = bloc;
    const unit = ex.type === 'hold' ? 's' : ' reps';
    html += `<li><span><b class="slot">${e.slot}</b> ${esc(ex.nom)}</span><small>${e.sets} × ${e.targets[0]}${unit}${ex.side ? ' /côté' : ''}</small></li>`;
  }
  html += '<li class="water"><span>💧 Pause eau</span></li>';
  if (sess.steps.some((s) => s.type === 'finisher')) html += '<li><span>❤️‍🔥 Finisher cardio silencieux</span><small>~4 min</small></li>';
  return html;
}

function start(root, goto, session, opts) {
  const log = {
    id: `s${Date.now()}`, date: dateStr(), start: new Date().toISOString(), key: session.key, titre: session.titre,
    week: session.week, phase: session.phase.nom, energie: opts.energie, douleursDebut: opts.douleurs,
    exercises: session.exercises.map((e) => ({ id: e.id, pattern: e.pattern, slot: e.slot, planned: e.sets, targets: e.targets, sets: [], cam: { good: 0, total: 0 } })),
    water_ml: 0,
  };
  W = { session, idx: 0, log, root, goto, diffPending: null };
  keepAwake(true);
  keepSoundReady(true);
  startElapsed();
  persist();
  drawStep();
}

function startElapsed() {
  clearInterval(elapsedTimer); let tic = 0;
  elapsedTimer = setInterval(() => {
    const el = W?.root?.querySelector('.wk-time span');
    if (el && W?.log?.start) el.textContent = mmss(duree());
    if (W && ++tic % 20 === 0) sauver();
  }, 1000);
}

// Téléphone en connexion simple : proposer la version sécurisée pour la caméra
window.addEventListener('coach:needsecure', async () => {
  if (!/^#\/?seance/.test(location.hash)) return;
  const html = await secureCamBox('#seance');
  const tip = W?.root?.querySelector('.wk-cam-tip');
  if (tip && html) tip.innerHTML = html;
});

// ───────────── Cadre ─────────────
function frame(inner, { withCam = false } = {}) {
  const s = W.session;
  const pct = Math.round((W.idx / s.steps.length) * 100);
  return `
    <div class="wk">
      <div class="wk-top">
        <div class="wk-title"><b>${s.titre}</b><span class="muted"> · Semaine ${s.week} · ${s.phase.nom}</span></div>
        <div class="wk-progress"><div style="width:${pct}%"></div></div>
        <div class="wk-time">${icon('clock', 15)}<span>0:00</span></div>
        <button class="btn ghost sm" data-act="quit">Arrêter</button>
      </div>
      <div class="wk-main ${withCam ? 'with-cam' : ''}">
        <div class="wk-step">${inner}</div>
        ${withCam ? '<div class="wk-cam"><div class="wk-cam-slot"></div><div class="wk-cam-tip"></div></div>' : ''}
      </div>
    </div>`;
}

function bindCommon() {
  W.root.querySelector('[data-act="quit"]').onclick = quit;
}

function next() {
  clearTimers();
  W.idx++;
  persist();
  drawStep();
}

function drawStep() {
  clearTimers();
  const step = W.session.steps[W.idx];
  if (!step) return renderSummary();
  if (cam && step.type !== 'set' && step.type !== 'rest' && step.type !== 'water') cam.paused = true;
  ({ warmup: stepMoves, cooldown: stepMoves, water: stepWater, set: stepSet, rest: stepRest, finisher: stepFinisher })[step.type](step);
  W.root.querySelector('.wk-time span').textContent = mmss(duree());
}

// Choix de difficulté de la série précédente (affiché pendant repos/eau)
function diffPicker() {
  const dp = W.diffPending;
  if (!dp) return '';
  const e = W.log.exercises[dp.ei]; const s = e?.sets[dp.si];
  if (!s) return '';
  const ex = byId[e.id];
  const opts = [['facile', '😌 Facile', '4+ en réserve'], ['correct', '🙂 Correct', '2–3 en réserve'], ['dur', '😤 Dur', '0–1 en réserve'], ['echec', '❌ Échec', 'Plus possible']];
  const camTxt = s.cam?.total ? ` · technique ${Math.round((s.cam.score || 0) * 100)} %` : '';
  return `<div class="diff card-in"><div class="muted">Série précédente : <b>${esc(ex.nom)}</b> — ${ex.type === 'hold' ? `${s.secs} s` : `${s.reps} reps`}${camTxt}</div>
    <div class="diff-q">Comment c’était ?</div>
    <div class="diff-b">${opts.map(([v, l, d]) => `<button class="pill ${s.diff === v ? 'on' : ''}" data-diff="${v}"><b>${l}</b><small>${d}</small></button>`).join('')}</div>
    ${s.cam?.top?.length ? `<div class="hint">🎥 À corriger : ${s.cam.top.map((t) => esc(t.msg)).join(' · ')}</div>` : ''}</div>`;
}
function bindDiff() {
  W.root.querySelectorAll('[data-diff]').forEach((b) => b.onclick = () => {
    const dp = W.diffPending; const s = W.log.exercises[dp.ei].sets[dp.si];
    s.diff = b.dataset.diff;
    W.root.querySelectorAll('[data-diff]').forEach((x) => x.classList.toggle('on', x === b));
    persist();
  });
}

// ───────────── Échauffement / retour au calme ─────────────
function stepMoves(step) {
  const isWarm = step.type === 'warmup';
  let mi = Math.min(enCours()?.mi || 0, step.moves.length - 1), paused = false, left = step.moves[mi].secs, end = Date.now() + left * 1000;
  const draw = () => {
    const m = step.moves[mi];
    W.root.innerHTML = frame(`
      <div class="eyebrow">${isWarm ? '🔥 Échauffement silencieux' : '🧘 Retour au calme'} · ${mi + 1}/${step.moves.length}</div>
      <h1>${esc(m.nom)}</h1>
      <p class="lead">${esc(m.how)}</p>
      <div class="ring"><div class="big-timer" id="t">${left}</div><small>secondes</small></div>
      <ol class="moves">${step.moves.map((x, k) => `<li class="${k < mi ? 'done' : k === mi ? 'cur' : ''}">${esc(x.nom)} <small>${x.secs}s</small></li>`).join('')}</ol>
      <div class="row">
        <button class="btn" data-act="pause">${paused ? '▶︎ Reprendre' : '⏸ Pause'}</button>
        <button class="btn" data-act="skipm" data-primary>Mouvement suivant →</button>
        <button class="btn ghost" data-act="skipall">${isWarm ? 'Passer l’échauffement' : 'Terminer'}</button>
      </div>`);
    bindCommon();
    W.root.querySelector('[data-act="pause"]').onclick = () => { paused = !paused; if (!paused) end = Date.now() + left * 1000; draw(); };
    W.root.querySelector('[data-act="skipm"]').onclick = () => nextMove();
    W.root.querySelector('[data-act="skipall"]').onclick = () => next();
  };
  const nextMove = () => {
    mi++;
    if (mi >= step.moves.length) return next();
    left = step.moves[mi].secs; end = Date.now() + left * 1000;
    noter({ mi }); draw();
  };
  draw();
  timers.push(setInterval(() => {
    if (paused) return;
    const l = Math.ceil((end - Date.now()) / 1000);
    if (l !== left) {
      left = l;
      const t = W.root.querySelector('#t'); if (t) t.textContent = Math.max(0, l);
      if (l <= 0) { beepEnd(); nextMove(); }
    }
  }, 200));
}

// ───────────── Pause eau ─────────────
function stepWater(step) {
  let left = step.secs; const end = Date.now() + left * 1000;
  const showCam = store.data.settings.camOn && cam?.running && prevSetHasCam();
  W.root.innerHTML = frame(`
    <div class="water-step">
      <div class="drop">${icon('drop', 40)}</div>
      <h1>Pause eau</h1>
      <p class="lead">${esc(step.label)} — bois <b>${step.ml} ml</b> (3–4 gorgées).</p>
      <div class="big-timer" id="t">${left}</div>
      <button class="btn primary big" data-act="drank" data-primary>J’ai bu ✓ <small>(+${step.ml} ml)</small></button>
      <button class="btn ghost" data-act="skip">Passer</button>
    </div>
    ${diffPicker()}`, { withCam: showCam });
  bindCommon(); bindDiff();
  if (showCam) attachCam(true);
  W.root.querySelector('[data-act="drank"]').onclick = () => {
    W.log.water_ml += step.ml;
    const k = dateStr(); store.data.water[k] = (store.data.water[k] || 0) + step.ml;
    W.diffPending = null; next();
  };
  W.root.querySelector('[data-act="skip"]').onclick = () => { W.diffPending = null; next(); };
  timers.push(setInterval(() => {
    const l = Math.ceil((end - Date.now()) / 1000);
    const t = W.root.querySelector('#t');
    if (t) t.textContent = l > 0 ? l : '✓';
  }, 250));
}

function prevSetHasCam() {
  const prev = W.session.steps.slice(0, W.idx).reverse().find((s) => s.type === 'set');
  const nxt = W.session.steps.slice(W.idx).find((s) => s.type === 'set');
  return !!(byId[prev?.exId]?.cam || byId[nxt?.exId]?.cam);
}

// ───────────── Série ─────────────
function lastPerf(exId) {
  const logs = store.data.logs || [];
  for (let i = logs.length - 1; i >= 0; i--) {
    const e = (logs[i].exercises || []).find((x) => x.id === exId && x.sets?.length);
    if (e) return e.sets.map((s) => (byId[exId].type === 'hold' ? `${s.secs}s` : s.reps)).join(' / ');
  }
  return null;
}

function attachCam(paused) {
  const slot = W.root.querySelector('.wk-cam-slot');
  if (!slot) return;
  const c = getCam();
  c.attach(slot);
  c.paused = !!paused;
  c.start();
}

function stepSet(step) {
  const ex = byId[step.exId];
  const ei = W.log.exercises.findIndex((e) => e.slot === step.slot);
  const entry = W.log.exercises[ei];
  const camOn = !!store.data.settings.camOn && !W.sans?.[ex.id];
  const deja = enCours();
  const hasCam = !!ex.cam && CAN_CAM;
  const isHold = ex.type === 'hold';
  const unit = isHold ? 'secondes' : 'répétitions';
  const perf = lastPerf(ex.id);
  const firstSet = step.set === 1;
  const rir = W.session.phase.rir;
  let reps = deja?.reps ?? step.target;
  let holdState = { running: false, side: deja?.results?.length ? 1 : 0, elapsed: 0, results: [...(deja?.results || [])] };

  W.root.innerHTML = frame(`
    <div class="eyebrow"><span class="slot">${step.slot}</span> Série ${step.set} / ${step.sets} · ${PATTERNS[ex.pattern]}</div>
    <h1>${esc(ex.nom)}</h1>
    <div class="target"><b>${step.target}</b> ${unit}${ex.side ? ' <em>par côté</em>' : ''}</div>
    <div class="meta">Tempo <b>${ex.tempo}</b> <span class="muted">(descente-pause-montée en s)</span> · Garde <b>${rir}</b> rep${rir === '3' ? 's' : '(s)'} en réserve${perf ? ` · Dernière fois : <b>${perf}</b>` : ''}</div>
    ${step.lastSetPhase ? '<div class="alert soft">🔥 Dernière série : va jusqu’à la dernière répétition PROPRE possible.</div>' : ''}
    <ul class="cues">${ex.cues.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
    <details ${firstSet && !matchMedia('(max-width: 860px)').matches && (store.data.logs || []).every((l) => !(l.exercises || []).some((e) => e.id === ex.id)) ? 'open' : ''}><summary>Comment faire</summary>
      <ol>${ex.how.map((h) => `<li>${esc(h)}</li>`).join('')}</ol>
      <p><b>Erreurs à éviter :</b> ${ex.erreurs.map(esc).join(' · ')}</p>
      ${ex.charge ? `<p><b>Charge :</b> ${esc(ex.charge)}</p>` : ''}
      <a href="https://www.youtube.com/results?search_query=${encodeURIComponent(ex.demo)}" target="_blank" rel="noopener">▶︎ Voir une démo vidéo</a>
    </details>
    <div class="wk-actions">
    ${isHold ? `
      <div class="hold">
        <div class="big-timer" id="ht">${step.target}</div>
        <div class="muted" id="hs">${ex.side ? (holdState.side ? 'Il te reste le côté droit' : 'Côté gauche d’abord') : ''}</div>
        <div class="row"><button class="btn primary big" id="hbtn" data-act="hstart" data-primary>▶︎ Démarrer le chrono</button></div>
      </div>` : `
      <div class="logger">
        <button class="btn round" data-act="minus">−</button>
        <input id="reps" type="number" min="0" value="${reps}">
        <button class="btn round" data-act="plus">+</button>
        <span class="muted">${ex.side ? 'reps par côté' : 'reps réalisées'}</span>
      </div>
      <div class="row"><button class="btn primary big" data-act="done" data-primary>Série terminée ✓ <kbd>espace</kbd></button></div>`}
    <div class="row">
      ${hasCam ? `<button class="btn" data-act="place">📍 Où me placer</button>${camOn ? '<button class="btn" data-act="relance">🔄 Relancer la caméra</button>' : ''}<button class="btn ${camOn ? 'on' : ''}" data-act="cam">📷 Coach caméra : ${camOn ? 'ON' : 'OFF'}</button>` : '<span class="muted small">📷 Pas d’analyse caméra pour cet exercice</span>'}
      <button class="btn ghost sm" data-act="skipset">Passer la série</button>
    </div>
    </div>`, { withCam: hasCam && camOn });
  bindCommon();

  // Caméra
  if (cam && !(hasCam && camOn)) cam.paused = true;
  if (hasCam && camOn) {
    attachCam(false);
    W.root.querySelector('.wk-cam-tip').textContent = '📍 Pour revoir où te mettre : bouton « Où me placer ».';
    cam.setExercise(ex.id, {
      target: step.target, side: !!ex.side, deja: isHold ? 0 : deja?.vus || 0,
      onRep: ({ count, q }) => {
        const g = camRep(store.data, { q: q || 'ok', exId: ex.id });
        const tip = W?.root.querySelector('.wk-cam-tip');
        if (tip && g.gained) { const sp = document.createElement('span'); sp.className = `xp-pop ${g.crit ? 'crit' : ''}`; sp.textContent = g.crit ? `Critique ! +${g.gained} XP` : `+${g.gained} XP`; tip.appendChild(sp); setTimeout(() => sp.remove(), 1200); }
        const v = ex.side ? Math.floor(count / 2) : count;
        const inp = W.root.querySelector('#reps'); if (inp) inp.value = v;
        reps = v; noter({ reps: v, vus: count });
      },
      onTarget: (sm) => {
        if (isHold) { if (holdState.running) stopHold(true); return; }
        complete({ reps: ex.side ? Math.floor(sm.count / 2) : sm.count });
      },
      onHold: () => {},
    });
  }
  // Animation « où poser le téléphone, où te mettre » : à la première série de chaque exercice filmable
  const montrer = async () => {
    const root = W.root, r = await placement(ex.id);
    if (!W || W.session.steps[W.idx] !== step || !root.isConnected) return;
    (W.places = W.places || {})[ex.id] = true;
    const allumee = camOn;
    W.sans = W.sans || {};
    if (r === 'sans') { W.sans[ex.id] = true; persist(); if (allumee) { cam?.stop(); clearTimers(); stepSet(step); } return; } // seulement pour cet exercice
    if (r !== 'ok') return persist();
    delete W.sans[ex.id]; W.verif = true; store.data.settings.camOn = true; persist();
    if (!allumee) { clearTimers(); stepSet(step); } else verif();
  };
  const verif = () => { if (W.verif && hasCam && camOn && cam) { W.verif = false; cam.paused = false; cam.verifier(); } };
  verif();
  W.root.querySelector('[data-act="place"]')?.addEventListener('click', montrer);
  W.root.querySelector('[data-act="relance"]')?.addEventListener('click', () => { cam.paused = false; cam.relancer(true); });
  if (hasCam && !W.places?.[ex.id] && step.set === 1 && !entry?.sets.length) { if (camOn && cam) cam.paused = true; montrer().then(() => { if (cam && W?.session.steps[W.idx] === step) cam.paused = false; }); }
  W.root.querySelector('[data-act="cam"]')?.addEventListener('click', () => {
    store.data.settings.camOn = !camOn; if (W.sans) delete W.sans[ex.id]; persist();
    if (camOn && cam) cam.stop();
    clearTimers();
    stepSet(step);
  });
  W.root.querySelector('[data-act="skipset"]').onclick = () => { W.diffPending = null; next(); };

  if (!isHold) {
    const inp = W.root.querySelector('#reps');
    inp.oninput = () => { reps = +inp.value || 0; noter({ reps, vus: deja?.vus }); };
    W.root.querySelector('[data-act="minus"]').onclick = () => { reps = Math.max(0, reps - 1); inp.value = reps; };
    W.root.querySelector('[data-act="plus"]').onclick = () => { reps++; inp.value = reps; };
    W.root.querySelector('[data-act="done"]').onclick = () => complete({ reps: +inp.value || 0 });
  } else {
    const useCamHold = hasCam && camOn;
    const btn = () => W.root.querySelector('#hbtn');
    const hs = () => W.root.querySelector('#hs');
    const ht = () => W.root.querySelector('#ht');
    const run = () => {
      counting = false;
      holdState.running = true;
      btn().textContent = '✋ J’ai lâché'; btn().dataset.act = 'hstop';
      btn().onclick = () => stopHold(false);
      const t0 = Date.now();
      timers.push(setInterval(() => {
        const el = useCamHold ? (cam?.holdGood || 0) : (Date.now() - t0) / 1000;
        holdState.elapsed = el;
        const left = Math.max(0, Math.ceil(step.target - el));
        if (ht()) ht().textContent = left;
        if (!useCamHold && el >= step.target) stopHold(true);
      }, 250));
    };
    const countdown = () => {
      let n = 3;
      if (holdState.side && hs()) hs().textContent = 'Côté droit';
      if (ht()) ht().textContent = n;
      const it = setInterval(() => {
        n--;
        if (n > 0) { if (ht()) ht().textContent = n; } else { clearInterval(it); run(); }
      }, 1000);
      timers.push(it);
    };
    let counting = false;
    btn().onclick = () => { if (counting || holdState.running) return; counting = true; if (useCamHold) cam.reset(); countdown(); };
    var stopHold = (reached) => {
      clearTimers();
      const secs = reached ? step.target : Math.round(holdState.elapsed);
      holdState.results.push(secs);
      if (ex.side && holdState.side === 0) {
        noter({ results: holdState.results });
        beepEnd();
        holdState.side = 1; holdState.running = false;
        if (hs()) hs().textContent = 'Côté droit dans 5 secondes';
        if (ht()) ht().textContent = step.target;
        if (btn()) { btn().textContent = '▶︎ Démarrer le côté droit'; btn().dataset.act = 'hstart'; btn().onclick = () => { if (counting || holdState.running) return; counting = true; clearTimers(); if (useCamHold) cam.reset(); countdown(); }; }
        timers.push(setTimeout(() => { if (counting || holdState.running) return; counting = true; if (useCamHold) cam.reset(); countdown(); }, 5000));
        return;
      }
      complete({ secs: Math.min(...holdState.results) });
    };
  }

  function complete({ reps: r, secs }) {
    clearTimers();
    const sm = hasCam && camOn && cam ? cam.summary() : null;
    const set = { reps: isHold ? 0 : r, secs: isHold ? secs : undefined, diff: 'correct', target: step.target };
    if (sm && (sm.total || sm.holdGood)) {
      set.cam = { good: sm.good, total: sm.total, score: sm.score, top: sm.top.filter((t) => t.msg).map((t) => ({ k: t.k, msg: t.msg })) };
      entry.cam.good += sm.good; entry.cam.total += sm.total;
    }
    if (isHold) set.reps = secs;
    entry.sets.push(set);
    W.diffPending = { ei, si: entry.sets.length - 1 };
    beepEnd();
    next();
  }
}

// ───────────── Repos ─────────────
function stepRest(step) {
  let end = Date.now() + step.secs * 1000;
  const nx = byId[step.nextId];
  const nextStep = W.session.steps[W.idx + 1];
  const showCam = store.data.settings.camOn && cam?.running && prevSetHasCam();
  W.root.innerHTML = frame(`
    <div class="eyebrow">😮‍💨 Repos</div>
    <div class="big-timer huge" id="t">${step.secs}</div>
    <div class="row center">
      <button class="btn" data-act="add">+15 s</button>
      <button class="btn primary" data-act="skip" data-primary>Passer le repos →</button>
    </div>
    ${diffPicker()}
    <div class="next card-in"><div class="muted">À suivre</div><b>${nextStep?.slot || ''} · ${esc(nx.nom)}</b> — série ${nextStep?.set || step.nextSet}/${nextStep?.sets || ''} · objectif ${nextStep?.target ?? ''} ${nx.type === 'hold' ? 's' : 'reps'}${nx.side ? ' /côté' : ''}
      <div class="hint">${esc(nx.cues[0])}</div></div>`, { withCam: showCam });
  bindCommon(); bindDiff();
  if (showCam) attachCam(true);
  W.root.querySelector('[data-act="add"]').onclick = () => { end += 15000; };
  W.root.querySelector('[data-act="skip"]').onclick = () => { W.diffPending = null; next(); };
  let last = step.secs;
  timers.push(setInterval(() => {
    const l = Math.ceil((end - Date.now()) / 1000);
    if (l === last) return;
    last = l;
    const t = W.root.querySelector('#t'); if (t) t.textContent = Math.max(0, l);
    if (l <= 0) { beepRest(); W.diffPending = null; next(); }
  }, 200));
}

// ───────────── Finisher cardio silencieux ─────────────
function stepFinisher(step) {
  const seq = [];
  for (let r = 0; r < step.rounds; r++) step.moves.forEach((m, i) => { seq.push({ m, work: true, r }); if (!(r === step.rounds - 1 && i === step.moves.length - 1)) seq.push({ m: step.moves[(i + 1) % step.moves.length], work: false, r }); });
  const la = enCours(); let k = la?.k != null ? la.k - 1 : -1, end = 0, started = false;
  const draw = () => {
    const cur = seq[k];
    W.root.innerHTML = frame(`
      <div class="eyebrow">❤️‍🔥 Finisher cardio silencieux · ${step.work}s effort / ${step.rest}s récup · ${step.rounds} tours</div>
      ${!started ? `<h1>Prêt pour 4 minutes intenses… sans un bruit ?</h1><p class="lead">Aucun saut : tu restes rapide mais tu poses les pieds en douceur.</p>
        <ol class="moves">${step.moves.map((m) => `<li><b>${esc(m.nom)}</b> — <small>${esc(m.how)}</small></li>`).join('')}</ol>
        <div class="row"><button class="btn primary big" data-act="go" data-primary>Lancer le finisher</button><button class="btn ghost" data-act="skipf">Passer</button></div>`
      : `<div class="phase ${cur.work ? 'work' : 'rest'}">${cur.work ? 'EFFORT' : 'RÉCUP — à suivre :'}</div>
        <h1>${esc(cur.m.nom)}</h1><p class="lead">${esc(cur.m.how)}</p>
        <div class="big-timer huge" id="t"></div><div class="muted">Tour ${cur.r + 1} / ${step.rounds}</div>
        <div class="row"><button class="btn ghost" data-act="skipf">Terminer le finisher</button></div>`}`);
    bindCommon();
    W.root.querySelector('[data-act="go"]')?.addEventListener('click', () => { started = true; go(); });
    W.root.querySelector('[data-act="skipf"]').onclick = () => next();
  };
  const go = () => {
    k++;
    if (k > 0 && k !== la?.k) (seq[k - 1].work ? beepEnd : beepRest)();
    if (k >= seq.length) return next();
    noter({ k });
    const cur = seq[k];
    end = Date.now() + (cur.work ? step.work : step.rest) * 1000;
    draw();
  };
  draw();
  let last = null;
  timers.push(setInterval(() => {
    if (!started || k < 0) return;
    const l = Math.ceil((end - Date.now()) / 1000);
    if (l === last) return; last = l;
    const t = W.root.querySelector('#t'); if (t) t.textContent = Math.max(0, l);
    if (l <= 0) go();
  }, 200));
}

// ───────────── Fin / bilan ─────────────
async function quit() {
  const doneSets = W.log.exercises.reduce((a, e) => a + e.sets.length, 0);
  const planned = W.log.exercises.reduce((a, e) => a + e.planned, 0);
  if (!doneSets) {
    if (!(await ask('Abandonner la séance ? Rien n’a encore été enregistré.', { ok: 'Abandonner', danger: true }))) return;
    if (!W) return;
    W = null; store.data.meta.active = null; save(true); leaveWorkout();
    location.hash = '#accueil';
    return;
  }
  if (!(await ask(`Arrêter la séance ? Les ${doneSets} séries faites (sur ${planned}) seront enregistrées.`, { ok: 'Arrêter' }))) return;
  if (!W) return;
  W.log.complete = doneSets >= planned * 0.6;
  W.reprise = W.idx;
  W.idx = W.session.steps.length;
  drawStep();
}

function renderSummary() {
  clearTimers();
  if (cam) cam.stop();
  store.data.meta.active = { ...store.data.meta.active, vu: Date.now() };
  const log = W.log;
  log.end = log.end || new Date().toISOString();
  if (log.complete === undefined) log.complete = true;
  log.durationMin = Math.round((new Date(log.end) - new Date(log.start) - (log.pauseMs || 0)) / 60000);
  const sets = log.exercises.reduce((a, e) => a + e.sets.length, 0);
  const reps = log.exercises.reduce((a, e) => a + e.sets.reduce((b, s) => b + (byId[e.id].type === 'hold' ? 0 : (s.reps || 0) * (byId[e.id].side ? 2 : 1)), 0), 0);
  const camT = log.exercises.reduce((a, e) => a + e.cam.total, 0), camG = log.exercises.reduce((a, e) => a + e.cam.good, 0);
  let feeling = 4, pains = [];
  keepAwake(false);
  W.root.innerHTML = `
    <div class="page narrow">
      <div class="eyebrow">${log.complete ? '✅ Séance terminée' : '⏹ Séance arrêtée'}</div>
      <h1>${log.complete ? 'Bravo, c’est dans la boîte ! 🎉' : 'Pas grave, chaque série compte.'}</h1>
      <div class="stats">
        <div><b>${log.durationMin} min</b><small>Durée</small></div>
        <div><b>${sets}</b><small>Séries</small></div>
        <div><b>${reps}</b><small>Répétitions</small></div>
        <div><b>${log.water_ml} ml</b><small>Eau bue pendant la séance</small></div>
        ${camT ? `<div><b>${Math.round((camG / camT) * 100)} %</b><small>Technique (caméra)</small></div>` : ''}
      </div>
      <div class="card">
        <h3>Détail</h3>
        <table class="tbl"><tbody>${log.exercises.filter((e) => e.sets.length).map((e) => `<tr><td><b>${e.slot}</b> ${esc(byId[e.id].nom)}</td><td>${e.sets.map((s) => `${byId[e.id].type === 'hold' ? `${s.secs}s` : s.reps}<sup>${({ facile: '😌', correct: '', dur: '😤', echec: '❌' })[s.diff] || ''}</sup>`).join(' · ')}</td></tr>`).join('')}</tbody></table>
      </div>
      <div class="card">
        <h3>Comment tu te sens après la séance ?</h3>
        <div class="choices five">${['😫', '😕', '🙂', '😃', '🤩'].map((e, i) => `<button class="choice ${feeling === i + 1 ? 'on' : ''}" data-feel="${i + 1}"><b>${e}</b></button>`).join('')}</div>
        <h3>As-tu eu mal quelque part pendant la séance ?</h3>
        <div class="choices">${ZONES.map((z) => `<button class="choice sm" data-pain="${z.id}"><b>${z.nom}</b></button>`).join('')}</div>
        <p class="hint">Si oui, le coach fait redescendre d’un niveau les exercices qui sollicitent cette zone.</p>
        <label class="field"><span>Note (facultatif)</span><input id="notes" placeholder="Ex. dur aujourd’hui, mal dormi…"></label>
 <div class="row end">${W.reprise != null ? '<button class="btn" data-act="back">Reprendre la séance</button>' : ''}<button class="btn primary big" data-act="save" data-primary>Enregistrer la séance</button></div>
      </div>
    </div>`;
  W.root.querySelectorAll('[data-feel]').forEach((b) => b.onclick = () => { feeling = +b.dataset.feel; W.root.querySelectorAll('[data-feel]').forEach((x) => x.classList.toggle('on', x === b)); });
  W.root.querySelectorAll('[data-pain]').forEach((b) => b.onclick = () => { const z = b.dataset.pain; pains = pains.includes(z) ? pains.filter((x) => x !== z) : [...pains, z]; b.classList.toggle('on'); });
  W.root.querySelector('[data-act="back"]')?.addEventListener('click', () => { W.log.pauseMs = (W.log.pauseMs || 0) + Date.now() - new Date(log.end); delete log.end; delete log.complete; W.idx = W.reprise; W.reprise = null; keepAwake(true); persist(); drawStep(); });
  W.root.querySelector('[data-act="save"]').onclick = () => {
    log.feeling = feeling; log.douleurs = pains; log.notes = W.root.querySelector('#notes').value;
    const hurt = new Set(pains.flatMap((z) => ZONE_PATTERNS[z] || []));
    log.exercises.forEach((e) => { if (hurt.has(e.pattern)) e.douleur = true; });
    log.exercises = log.exercises.filter((e) => e.sets.length);
    const msgs = log.complete ? applyProgression(store.data, log) : [];
    log.levelMsgs = msgs;
    const recBefore = records(store.data);
    store.data.logs.push(log);
    const rw = sessionRewards(store.data, log, recBefore);
    const lv = levelOf(rpg(store.data).xp);
    store.data.history = [...(store.data.history || []), ...msgs.map((m) => ({ ...m, date: log.date }))];
    store.data.meta.active = null;
    const rc = updateRank(store.data, 'séance');
    const ri = rankInfo(store.data);
    save(true);
    const root = W.root;
    W = null; leaveWorkout();
    root.innerHTML = `
      <div class="page narrow">
        <h1>Séance enregistrée 💾</h1>
        ${rc?.dir === 'up' ? `<div class="card rank-up">${rankBadge(rc.to, 104)}<div class="eyebrow" style="justify-content:center">Promotion</div><h2>Rang ${rc.to} · ${rankById[rc.to].nom}</h2><p class="muted">Tu passes de ${rc.from} à ${rc.to}. Continue comme ça !</p></div>`
          : rc?.dir === 'down' ? `<div class="card"><p>Ton rang passe de ${rc.from} à ${rc.to} : quelques séances manquées. Tu remontes vite en reprenant le rythme 💪</p></div>`
          : `<div class="card rank-mini">${rankBadge(ri.cur.id, 52, ri.div)}<div><b>Rang ${ri.label} · ${ri.score} pts</b><small>${ri.next ? `Encore ${ri.toNext} pts pour le rang ${ri.next.id}` : 'Rang maximum 👑'}</small></div></div>`}
        <div class="card xp-card">
          <div class="row between" style="margin:0"><h3 style="margin:0">⚔️ +${rw.xp} XP</h3><b>Niveau ${lv.lvl}</b></div>
          ${rw.to > rw.from ? `<p class="lvlup">⬆️ Ton héros passe au <b>niveau ${rw.to}</b> !</p>` : ''}
          <div class="bar xpbar"><div style="width:${Math.round(lv.pct * 100)}%"></div></div>
          <small class="muted">${lv.cur} / ${lv.need} XP pour le niveau ${lv.lvl + 1}</small>
          ${rw.prs.length ? `<h4>🏅 Nouveaux records</h4><ul class="list">${rw.prs.map((p) => `<li>${p.ic} ${p.nom} : <b>${String(p.to).replace('.', ',')}</b> ${p.unit} <small class="muted">(avant ${String(p.from).replace('.', ',')})</small></li>`).join('')}</ul>` : ''}
          ${rw.quests.length ? `<h4>🗺️ Quêtes accomplies</h4><ul class="list">${rw.quests.map((q) => `<li>${esc(q.label)} <b>+${q.xp} XP</b></li>`).join('')}</ul>` : ''}
        </div>
        ${msgs.length ? `<div class="card"><h3>Progression</h3><ul class="list">${msgs.map((m) => `<li class="lv-${m.t}">${esc(m.txt)}</li>`).join('')}</ul></div>`
          : '<div class="card"><p>Même niveau la prochaine fois : vise <b>+1 répétition</b> par série. C’est comme ça qu’on progresse 📈</p></div>'}
        <div class="card"><p>💧 Bois encore un grand verre d’eau (250–300 ml) et mange un repas avec des protéines dans les 2 heures.</p></div>
        <div class="row end"><a class="btn primary big" href="#accueil">Retour à l’accueil</a></div>
      </div>`;
  };
}

// Raccourci clavier : espace / entrée = action principale
document.addEventListener('keydown', (e) => {
  if (!/^#\/?seance/.test(location.hash)) return;
  if (e.target.matches('input, textarea')) return;
  if (e.code === 'Space' || e.code === 'Enter') {
    const b = document.querySelector('[data-primary]');
    if (b) { e.preventDefault(); b.click(); }
  }
});
