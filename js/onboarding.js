// Bilan initial : questionnaire complet pour personnaliser le coach.
import { EQUIPEMENT, ZONES } from './exercises.js';
import { computeBody, initialLevels, dateStr, JOURS, nextSessionDate } from './program.js';
import { store, save } from './store.js';
import { NOSERVER } from './env.js';
import { updateRank, rankInfo, rankBadge } from './rank.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const STEPS = [
  { id: 'toi', titre: 'Faisons connaissance', sous: 'Ces infos servent à calculer tes besoins et à adapter les exercices.' },
  { id: 'mens', titre: 'Tes mensurations', sous: 'Optionnel mais très utile : le tour de taille montre tes progrès mieux que la balance.' },
  { id: 'obj', titre: 'Ton objectif', sous: 'On construit le programme autour de ça.' },
  { id: 'sante', titre: 'Ta santé', sous: 'Pour t’éviter de te blesser. Réponds honnêtement.' },
  { id: 'vie', titre: 'Ton mode de vie', sous: 'Sommeil, stress, activité : tout ça joue sur tes résultats.' },
  { id: 'niveau', titre: 'Ton niveau actuel', sous: 'Fais ces mini-tests maintenant si tu peux (5 min). Sinon laisse 0, le coach partira du niveau 1.' },
  { id: 'materiel', titre: 'Ton matériel maison', sous: 'Coche tout ce que tu as : le coach choisit les exercices en fonction.' },
  { id: 'planning', titre: 'Ton planning', sous: 'Le coach t’envoie une notification à chaque séance.' },
];

function radio(name, opts, val) {
  return `<div class="choices">${opts.map(([v, l, d]) => `
    <label class="choice ${val === v ? 'on' : ''}"><input type="radio" name="${name}" value="${v}" ${val === v ? 'checked' : ''}>
      <b>${l}</b>${d ? `<small>${d}</small>` : ''}</label>`).join('')}</div>`;
}
function checks(name, opts, vals = []) {
  return `<div class="choices">${opts.map(([v, l, d]) => `
    <label class="choice ${vals.includes(v) ? 'on' : ''}"><input type="checkbox" name="${name}" value="${v}" ${vals.includes(v) ? 'checked' : ''}>
      <b>${l}</b>${d ? `<small>${d}</small>` : ''}</label>`).join('')}</div>`;
}
const num = (name, label, val, unit = '', attrs = '') => `<label class="field"><span>${label}</span><div class="inunit"><input type="number" name="${name}" value="${esc(val ?? '')}" ${attrs}><em>${unit}</em></div></label>`;
const scale = (name, label, val, left, right) => `<label class="field"><span>${label}</span><div class="scale">${[1, 2, 3, 4, 5].map((n) => `<label class="sc ${+val === n ? 'on' : ''}"><input type="radio" name="${name}" value="${n}" ${+val === n ? 'checked' : ''}>${n}</label>`).join('')}</div><div class="scale-l"><small>${left}</small><small>${right}</small></div></label>`;
const yn = (name, label, val) => `<div class="yn"><span>${label}</span><div>${['non', 'oui'].map((v) => `<label class="pill ${val === v ? 'on' : ''}"><input type="radio" name="${name}" value="${v}" ${val === v ? 'checked' : ''}>${v === 'oui' ? 'Oui' : 'Non'}</label>`).join('')}</div></div>`;

function stepHTML(id, p, s) {
  switch (id) {
    case 'toi': return `
      <label class="field"><span>Ton prénom</span><input name="prenom" value="${esc(p.prenom)}" placeholder="Ex. Alex" autofocus></label>
      <div class="field"><span>Sexe (pour les calculs de métabolisme)</span>${radio('sexe', [['homme', 'Homme'], ['femme', 'Femme'], ['autre', 'Autre / je préfère ne pas dire']], p.sexe)}</div>
      <div class="grid3">${num('age', 'Âge', p.age, 'ans', 'min=12 max=99')}${num('taille', 'Taille', p.taille, 'cm', 'min=120 max=230')}${num('poids', 'Poids', p.poids, 'kg', 'step=0.1 min=30 max=300')}</div>`;
    case 'mens': return `
      <p class="hint">📏 Mètre ruban souple, le matin à jeun, sans serrer. Pas de mètre ? Une ficelle + une règle font l’affaire.</p>
      <div class="grid3">
        ${num('tourTaille', 'Tour de taille (au nombril)', p.tourTaille, 'cm')}
        ${num('tourHanches', 'Tour de hanches (fesses)', p.tourHanches, 'cm')}
        ${num('tourCou', 'Tour de cou', p.tourCou, 'cm')}
        ${num('tourPoitrine', 'Tour de poitrine', p.tourPoitrine, 'cm')}
        ${num('tourBras', 'Tour de bras (contracté)', p.tourBras, 'cm')}
        ${num('tourCuisse', 'Tour de cuisse', p.tourCuisse, 'cm')}
      </div>
      <p class="hint">Avec taille + cou (+ hanches pour les femmes), le coach estime ton taux de masse grasse.</p>`;
    case 'obj': return `
      <div class="field"><span>Objectif principal</span>${radio('objectif', [
        ['perte', '🔥 Perdre du gras', 'Sécher, affiner la silhouette'],
        ['muscle', '💪 Prendre du muscle', 'Gagner en volume et en force'],
        ['recompo', '⚖️ Les deux (recomposition)', 'Perdre du gras ET prendre du muscle'],
        ['forme', '⚡ Être en forme', 'Énergie, santé, posture'],
      ], p.objectif)}</div>
      <div class="field"><span>Zones à prioriser (facultatif)</span>${checks('focus', [['pecs', 'Pectoraux'], ['bras', 'Bras'], ['epaules', 'Épaules'], ['dos', 'Dos / posture'], ['abdos', 'Abdos'], ['fessiers', 'Fessiers'], ['jambes', 'Jambes']], p.focus || [])}</div>
      ${num('poidsCible', 'Poids visé (facultatif)', p.poidsCible, 'kg', 'step=0.5')}
      <label class="field"><span>Pourquoi tu veux le faire ? (le coach te le rappellera quand la motivation baisse)</span>
      <textarea name="pourquoi" rows="2" placeholder="Ex. Me sentir bien dans mon corps cet été, avoir plus confiance en moi…">${esc(p.pourquoi)}</textarea></label>`;
    case 'sante': return `
      <div class="yns">
        ${yn('q_coeur', 'Un médecin t’a-t-il déjà dit que tu as un problème cardiaque ?', p.q_coeur)}
        ${yn('q_poitrine', 'As-tu des douleurs dans la poitrine à l’effort ou au repos ?', p.q_poitrine)}
        ${yn('q_malaise', 'Perds-tu l’équilibre à cause de vertiges, ou as-tu déjà perdu connaissance ?', p.q_malaise)}
        ${yn('q_tension', 'As-tu une tension artérielle élevée ou un traitement pour le cœur / la tension ?', p.q_tension)}
        ${yn('q_autre', 'Y a-t-il une autre raison médicale (opération récente, grossesse, maladie…) qui pourrait t’empêcher de faire du sport ?', p.q_autre)}
      </div>
      <div class="field"><span>As-tu des douleurs ou fragilités ? (le coach évitera les exos à risque)</span>${checks('douleurs', ZONES.map((z) => [z.id, z.nom]), p.douleurs || [])}</div>
      <label class="field"><span>Blessures passées / précisions (facultatif)</span><input name="blessures" value="${esc(p.blessures)}" placeholder="Ex. entorse cheville droite en 2023"></label>`;
    case 'vie': return `
      <div class="field"><span>Ton activité quotidienne (hors sport)</span>${radio('activite', [
        ['sedentaire', 'Sédentaire', 'Assis la plupart du temps, < 5 000 pas'],
        ['leger', 'Légèrement actif', '5 000–8 000 pas, un peu de marche'],
        ['modere', 'Modérément actif', 'Debout souvent, 8 000–11 000 pas'],
        ['actif', 'Très actif', 'Métier physique, > 11 000 pas'],
      ], p.activite)}</div>
      <div class="grid3">${num('sommeil', 'Sommeil par nuit', p.sommeil, 'h', 'step=0.5 min=3 max=12')}${num('eauActuelle', 'Eau bue par jour actuellement', p.eauActuelle, 'verres', 'min=0 max=20')}${num('repas', 'Repas par jour', p.repas, '', 'min=1 max=8')}</div>
      ${scale('qualSommeil', 'Qualité de ton sommeil', p.qualSommeil, 'Très mauvaise', 'Excellente')}
      ${scale('stress', 'Ton niveau de stress', p.stress, 'Zen', 'Très stressé')}
      ${scale('alimentation', 'Qualité de ton alimentation', p.alimentation, 'Fast-food', 'Très saine')}
      <div class="yns">${yn('tabac', 'Fumes-tu ?', p.tabac)}</div>
      <div class="field"><span>Alcool</span>${radio('alcool', [['jamais', 'Jamais'], ['occasionnel', 'Occasionnel'], ['regulier', 'Régulier']], p.alcool)}</div>`;
    case 'niveau': return `
      <div class="field"><span>Expérience du sport</span>${radio('experience', [['jamais', 'Grand débutant', 'Jamais fait de muscu'], ['peu', 'Un peu', 'J’ai déjà essayé'], ['ancien', 'Ancien sportif', 'J’ai déjà été en forme']], p.experience)}</div>
      <div class="test"><h4>Test 1 — Pompes</h4><p>Quelle version peux-tu faire proprement ? Fais-en le maximum (corps droit, poitrine près du support).</p>
        ${radio('testPompes', [['aucune', 'Je ne sais pas'], ['mur', 'Contre le mur'], ['inclinees', 'Mains sur un meuble'], ['genoux', 'Sur les genoux'], ['classiques', 'Pompes classiques']], p.testPompes || 'aucune')}
        ${num('testPompesMax', 'Maximum de répétitions', p.testPompesMax, 'reps', 'min=0 max=200')}</div>
      <div class="test"><h4>Test 2 — Squats</h4><p>Maximum de squats au poids du corps, sans pause, descente contrôlée (cuisses parallèles).</p>${num('testSquats', 'Maximum', p.testSquats, 'reps', 'min=0 max=300')}</div>
      <div class="test"><h4>Test 3 — Planche</h4><p>Gainage sur les avant-bras, corps droit : combien de secondes ?</p>${num('testPlanche', 'Temps tenu', p.testPlanche, 's', 'min=0 max=600')}</div>
      <p class="hint">💡 Tu pourras refaire ces tests avec la caméra à la semaine 8 pour mesurer ta progression.</p>`;
    case 'materiel': return `
      <div class="field"><span>Ce que tu as sous la main</span>${checks('equipement', EQUIPEMENT.map((e) => [e.id, e.nom, e.info]), p.equipement || ['bouteilles', 'chaise', 'lit', 'serviette', 'sac'])}</div>
      <p class="hint">💡 Pas de pack d’eau ? Un sac à dos rempli de bouteilles est encore mieux : tu ajoutes 0,5 à 1,5 kg quand tu progresses. Pense aussi aux sacs de courses remplis de bouteilles : de vrais haltères avec poignée.</p>`;
    case 'planning': return `
      <div class="field"><span>Jours d’entraînement <small>(3 jours non consécutifs = idéal pour progresser vite en débutant)</small></span>
        ${checks('days', [1, 2, 3, 4, 5, 6, 7].map((d) => [String(d), JOURS[d]]), (s.days || [1, 3, 5]).map(String))}</div>
      <div class="grid3">
        <label class="field"><span>Heure de la séance</span><input type="time" name="time" value="${esc(s.time || '18:30')}"></label>
        <div class="field"><span>Durée</span>${radio('duration', [['20', '20 min'], ['30', '30 min'], ['45', '45 min']], String(s.duration || 30))}</div>
      </div>
      ${NOSERVER ? '' : `<div class="field"><span>Ton coach doit être…</span>${radio('tone', [['bienveillant', '🤗 Bienveillant', 'Encourageant et doux'], ['motivant', '🔥 Motivant', 'Énergique, te pousse'], ['cash', '🪖 Cash', 'Direct, sans excuses']], s.tone || 'motivant')}</div>`}
      <div class="field"><span>Rappels</span>
        ${checks('rappels', [
          ['before', `Notification ${s.remindBefore || 15} min avant`],
          ['insistent', 'Fenêtre « C’est l’heure ! » qui t’ouvre la séance', 'Recommandé si tu as du mal à t’y mettre'],
          ['nudge', 'Relance si la séance n’est pas faite 1 h après'],
          ['hydration', 'Rappels pour boire de l’eau dans la journée', 'Toutes les 2 h de 9 h à 21 h'],
        ], [s.remindBefore ? 'before' : null, s.insistent ? 'insistent' : null, s.nudge ? 'nudge' : null, s.hydration?.enabled ? 'hydration' : null].filter(Boolean))}</div>`;
    default: return '';
  }
}

function readForm(form, p, s) {
  const fd = new FormData(form);
  const multi = new Set(['focus', 'douleurs', 'equipement', 'days', 'rappels']);
  const seen = new Set();
  for (const [k, v] of fd.entries()) {
    if (multi.has(k)) continue;
    seen.add(k);
    if (['time', 'duration', 'tone'].includes(k)) s[k] = k === 'duration' ? +v : v;
    else p[k] = form.querySelector(`[name="${k}"]`)?.type === 'number' ? (v === '' ? null : +v) : v;
  }
  for (const k of multi) {
    if (!form.querySelector(`[name="${k}"]`)) continue;
    const vals = fd.getAll(k);
    if (k === 'days') s.days = vals.map(Number).sort();
    else if (k === 'rappels') {
      s.remindBefore = vals.includes('before') ? 15 : 0;
      s.insistent = vals.includes('insistent');
      s.nudge = vals.includes('nudge');
      s.hydration = { ...(s.hydration || {}), enabled: vals.includes('hydration') };
    } else p[k] = vals;
  }
}

function validate(id, p, s) {
  if (id === 'toi') {
    if (!p.prenom) return 'Dis-moi ton prénom 🙂';
    if (!p.sexe) return 'Choisis une option pour le sexe.';
    if (!p.age || !p.taille || !p.poids) return 'Âge, taille et poids sont nécessaires pour personnaliser ton plan.';
  }
  if (id === 'obj' && !p.objectif) return 'Choisis ton objectif principal.';
  if (id === 'vie' && !p.activite) return 'Indique ton niveau d’activité.';
  if (id === 'planning' && (s.days || []).length < 2) return 'Choisis au moins 2 jours par semaine.';
  return null;
}

export function renderOnboarding(root, { onDone, editing = false } = {}) {
  const d = store.data;
  const p = { ...(d.profile || {}) };
  const s = JSON.parse(JSON.stringify(d.settings));
  let i = 0;

  const draw = () => {
    const st = STEPS[i];
    root.innerHTML = `
      <div class="onb">
        <div class="onb-head">
          <div class="brand"><img src="icon.svg" alt=""><div><b>Coach Sportif</b><small>Bilan de départ</small></div></div>
          <div class="onb-prog">${STEPS.map((x, k) => `<span class="${k < i ? 'done' : k === i ? 'cur' : ''}"></span>`).join('')}</div>
          <div class="muted">Étape ${i + 1} / ${STEPS.length}</div>
        </div>
        <form class="card onb-card" autocomplete="off">
          <h2>${st.titre}</h2><p class="muted">${st.sous}</p>
          <div class="onb-body">${stepHTML(st.id, p, s)}</div>
          <div class="err"></div>
          <div class="row end">
            ${i > 0 ? '<button type="button" class="btn ghost" data-act="prev">← Retour</button>' : editing ? '<button type="button" class="btn ghost" data-act="cancel">Annuler</button>' : ''}
            <button type="submit" class="btn primary">${i === STEPS.length - 1 ? (editing ? 'Enregistrer' : 'Créer mon programme 🚀') : 'Continuer →'}</button>
          </div>
        </form>
      </div>`;
    const form = root.querySelector('form');
    form.addEventListener('change', (e) => {
      const lab = e.target.closest('.choice, .pill, .sc');
      if (lab && e.target.type === 'radio') form.querySelectorAll(`[name="${e.target.name}"]`).forEach((x) => x.closest('.choice, .pill, .sc')?.classList.toggle('on', x.checked));
      if (lab && e.target.type === 'checkbox') lab.classList.toggle('on', e.target.checked);
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      readForm(form, p, s);
      const err = validate(st.id, p, s);
      if (err) { form.querySelector('.err').textContent = err; return; }
      if (i < STEPS.length - 1) { i++; draw(); root.scrollTo?.(0, 0); window.scrollTo(0, 0); }
      else finish();
    });
    root.querySelector('[data-act="prev"]')?.addEventListener('click', () => { readForm(form, p, s); i--; draw(); });
    root.querySelector('[data-act="cancel"]')?.addEventListener('click', () => onDone?.(false));
  };

  const finish = () => {
    p.joursSemaine = s.days.length;
    const first = !d.profile;
    d.profile = p;
    d.settings = s;
    if (first || !d.program.startDate) {
      const firstSession = nextSessionDate({ settings: s, logs: [] }) || new Date();
      d.program = { startDate: dateStr(firstSession), levels: initialLevels(p), strikes: {} };
      d.measurements = d.measurements || [];
      if (p.poids) d.measurements.push({ date: dateStr(), poids: p.poids, tourTaille: p.tourTaille || null, tourHanches: p.tourHanches || null, tourBras: p.tourBras || null, tourCuisse: p.tourCuisse || null, tourPoitrine: p.tourPoitrine || null });
      d.tests = d.tests || [];
      d.rank = null;
      if (p.testPompesMax || p.testSquats || p.testPlanche) d.tests.push({ date: dateStr(), pompesType: p.testPompes, pompes: p.testPompesMax || 0, squats: p.testSquats || 0, planche: p.testPlanche || 0 });
    }
    if (!d.rank) updateRank(d, 'bilan');
    save(true);
    if (first) showResult(root, onDone); else onDone?.(true);
  };
  draw();
}

function showResult(root, onDone) {
  const d = store.data, p = d.profile, b = computeBody(p);
  const ri = rankInfo(d);
  const medical = ['q_coeur', 'q_poitrine', 'q_malaise', 'q_tension', 'q_autre'].some((k) => p[k] === 'oui');
  const fmt = (n, dec = 0) => (n == null ? '—' : Number(n).toFixed(dec).replace('.', ','));
  root.innerHTML = `
    <div class="onb">
      <div class="card onb-card">
        <h2>Ton plan est prêt, ${esc(p.prenom)} 🎉</h2>
        <div class="card-in rank-mini" style="margin-bottom:14px">${rankBadge(ri.cur.id, 64, ri.div)}<div><b>Ton rang de départ : ${ri.label} · ${ri.cur.nom}</b><small>${ri.score} pts sur 1000. Les rangs vont de G à Z (le sommet). Il dépend de tes performances dans 6 disciplines (poussée, jambes, tirage, gainage, endurance, technique), selon des barèmes adaptés à ton profil.${ri.next ? ` Prochain rang : ${ri.next.id} à ${ri.next.min} pts.` : ''}</small></div></div>
        ${medical ? '<div class="alert">⚠️ Tu as répondu « oui » à une question santé : demande l’avis de ton médecin avant de commencer. Le programme reste doux, mais c’est important.</div>' : ''}
        <div class="stats">
          <div><b>${fmt(b.imc, 1)}</b><small>IMC · ${b.imcLabel || ''}</small></div>
          ${b.mg ? `<div><b>${fmt(b.mg, 0)} %</b><small>Masse grasse estimée</small></div>` : ''}
          <div><b>${fmt(b.calories)}</b><small>kcal / jour conseillées</small></div>
          <div><b>${fmt(b.proteines)} g</b><small>Protéines / jour</small></div>
          <div><b>${fmt(b.eau / 1000, 1)} L</b><small>Eau / jour (+0,5 L les jours de séance)</small></div>
          <div><b>${b.pas.toLocaleString('fr-FR')}</b><small>Pas / jour visés</small></div>
        </div>
        <h3>Comment ça va se passer</h3>
        <ul class="list">
          <li><b>${d.settings.days.length} séances full-body par semaine</b> (${d.settings.days.map((x) => JOURS[x]).join(', ')} à ${d.settings.time}), ~${d.settings.duration} min, dans ta chambre, <b>zéro saut</b>.</li>
          <li><b>Cycle de 12 semaines</b> : Fondations → Construction → semaine allégée + tests → Intensification → Bilan.</li>
          <li><b>Progression automatique</b> : dès que tu atteins le haut de la fourchette de répétitions, le coach te fait passer au niveau suivant (ou ajoute une bouteille dans ton sac).</li>
          <li><b>Pauses eau</b> intégrées après l’échauffement et entre chaque bloc.</li>
          <li><b>Coach caméra</b> : active-le pendant une série, il compte tes répétitions et affiche les corrections à l’écran.</li>
        </ul>
        <div class="row end"><button class="btn primary" data-act="go">Voir mon tableau de bord →</button></div>
      </div>
    </div>`;
  root.querySelector('[data-act="go"]').addEventListener('click', () => onDone?.(true));
}
