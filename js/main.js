import { store, load, save, refreshIfChanged, hasCode } from './store.js';
import { renderOnboarding } from './onboarding.js';
import { renderWorkout, leaveWorkout } from './workout.js';
import { dashboard, programme, progres, nutrition, cameraPage, leaveCamera, reglages, importDialog, lockScreen, toast, ask } from './views.js';
import { roomPage, leaveRoom } from './room.js';
import { icon, GRADIENTS } from './icons.js';
import { rankInfo, rankBadge } from './rank.js';
import { CLOUD, WEB, NOSERVER } from './env.js';

const NAV = [
  ['accueil', 'home', 'Accueil'],
  ['seance', 'play', 'Séance'],
  ...(CLOUD ? [] : [['camera', 'camera', 'Caméra & Arène']]),
  ['chambre', 'home', 'Ma chambre'],
  ['programme', 'calendar', 'Programme'],
  ['progres', 'chart', 'Progrès'],
  ['nutrition', 'leaf', 'Nutrition'],
  ['reglages', 'gear', 'Réglages'],
];
const TABS = [
  ['accueil', 'home', 'Accueil'],
  ['programme', 'calendar', 'Programme'],
  ['seance', 'play', 'Séance', 'go'],
  ['progres', 'chart', 'Progrès'],
  ['reglages', 'gear', 'Réglages'],
];

const app = document.getElementById('app');
let current = null;

document.body.insertAdjacentHTML('afterbegin', `<div class="bg"><i></i><i></i><i></i><i></i></div>${GRADIENTS}`);

function footText() {
  if (CLOUD) return store.cloud && !store.offline ? ['ok', 'Enregistré dans ton compte Claude'] : ['ko', 'Hors ligne : copie sur cet appareil'];
  if (WEB) return ['ok', 'Enregistré sur cet appareil'];
  return store.server ? ['ok', 'Synchronisé · rappels actifs'] : ['ko', 'Hors ligne'];
}
function shell() {
  const [cls, txt] = footText();
  app.innerHTML = `
    <aside class="side">
      <div class="brand"><img src="icon.svg" alt=""><div><b>Coach Sportif</b><small>Ton coach perso</small></div></div>
      <a class="side-rank" href="#progres"></a>
      <nav>${NAV.map(([id, ic, l]) => `<a href="#${id}" data-nav="${id}">${icon(ic, 20)}<span>${l}</span></a>`).join('')}</nav>
      <div class="side-foot"><span class="dot ${cls}"></span><span>${txt}</span></div>
    </aside>
    <main id="view"></main>
    <nav class="tabbar">${TABS.map(([id, ic, l, cls2]) => `<a href="#${id}" data-nav="${id}" class="${cls2 || ''}">${icon(ic, cls2 ? 26 : 22)}<span>${l}</span></a>`).join('')}</nav>`;
}
function updateFoot() {
  const f = document.querySelector('.side-foot');
  if (!f) return;
  const [cls, txt] = footText();
  f.innerHTML = `<span class="dot ${cls}"></span><span>${txt}</span>`;
}

function sideRank() {
  const sr = document.querySelector('.side-rank');
  if (!sr || !store.data?.profile) return;
  const ri = rankInfo(store.data);
  sr.innerHTML = `${rankBadge(ri.cur.id, 38, ri.div)}<div><b>Rang ${ri.label} · ${ri.cur.nom}</b><small>${ri.score} pts${ri.next ? ` · ${ri.toNext} pour ${ri.next.id}` : ''}</small></div>`;
}
window.addEventListener('coach:rank', sideRank);

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '') || 'accueil';
  const [path, qs] = h.split('?');
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  return { route: path, query };
}
export const go = (r) => { if (parseHash().route === r) route(); else location.hash = `#${r}`; };

function route() {
  let { route: r, query } = parseHash();
  if (CLOUD && r === 'camera') r = 'accueil';
  if (!store.data.profile) {
    current = 'onboarding';
    app.innerHTML = '<main id="view" class="full"></main>';
    document.body.dataset.route = 'onboarding';
    const view = document.getElementById('view');
    renderOnboarding(view, { onDone: () => { shell(); go('accueil'); } });
    if (NOSERVER) {
      view.insertAdjacentHTML('afterbegin', `<div class="onb" style="padding-bottom:0"><div class="card import-card"><b>Tu as déjà fait ton bilan sur l’app du Mac ?</b><span class="muted small">Récupère ton profil et tes séances au lieu de tout refaire.</span><button class="btn sm" data-act="imp">Importer mes données</button></div></div>`);
      view.querySelector('[data-act="imp"]').onclick = () => importDialog(() => route());
    }
    return;
  }
  if (!document.querySelector('.side')) shell();
  if (current === 'seance' && r !== 'seance') leaveWorkout();
  if (current === 'camera' && r !== 'camera') leaveCamera();
  if (current === 'chambre') leaveRoom();
  current = r;
  sideRank();
  updateFoot();
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === r));
  document.body.dataset.route = r;
  const view = document.getElementById('view');
  window.scrollTo(0, 0);
  switch (r) {
    case 'seance': return renderWorkout(view, (h) => { location.hash = h; });
    case 'camera': return cameraPage(view, query);
    case 'chambre': return roomPage(view);
    case 'programme': return programme(view);
    case 'progres': return progres(view);
    case 'nutrition': return nutrition(view);
    case 'reglages': return reglages(view, {
      editProfile: () => {
        current = 'onboarding';
        renderOnboarding(view, { editing: true, onDone: () => { current = null; go('reglages'); } });
      },
    });
    default: return dashboard(view);
  }
}

// Quand un autre appareil (Mac ↔ téléphone) a modifié les données, on rafraîchit l'écran
const quietRoutes = new Set(['accueil', 'programme', 'progres', 'nutrition']);
async function syncFromOtherDevice() {
  if (document.hidden || !quietRoutes.has(current)) return;
  if (document.querySelector('.modal') || document.activeElement?.matches('input, textarea, select')) return;
  if (await refreshIfChanged()) route();
}
window.addEventListener('coach:synced', () => {
  updateFoot();
  if (current === 'onboarding' && store.data.profile) { shell(); route(); return; }
  if (quietRoutes.has(current) && !document.querySelector('.modal')) route();
});
// Données rechargées en entier (import, remise à zéro, compte Claude qui répond en retard)
window.addEventListener('coach:reload', () => { if (current === 'seance') leaveWorkout(); current = null; app.innerHTML = ''; route(); });
window.addEventListener('coach:toast', (e) => { toast(e.detail); updateFoot(); });

// Version site : marche sans Internet (fichiers gardés par le téléphone)
if (WEB && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Mode hors ligne indisponible', e)));
  // un toucher sur une notification ouvre la bonne page
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.go) location.hash = `#${e.data.go}`; });
}

// Séance interrompue (appli fermée, téléphone éteint…) : on propose de la reprendre dès l'ouverture
function proposerReprise() {
  const a = store.data.meta?.active; if (!a?.session || !store.data.profile || current === 'seance') return;
  const faites = (a.log?.exercises || []).reduce((n, e) => n + e.sets.length, 0), h = a.vu ? (Date.now() - a.vu) / 36e5 : 0;
  const quand = h < 1 ? '' : h < 20 ? ` commencée il y a ${Math.round(h)} h` : ` commencée le ${new Date(a.log.start).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
  ask(`Ta ${a.session.titre}${quand} n’est pas finie${faites ? ` (${faites} série${faites > 1 ? 's' : ''} faite${faites > 1 ? 's' : ''})` : ''}. On reprend où tu en étais ?`, { ok: 'Reprendre', cancel: 'Plus tard' }).then((y) => { if (y) location.hash = '#seance'; });
}

(async function init() {
  app.innerHTML = `<div class="loading">${CLOUD ? 'Connexion à ton compte Claude…' : 'Chargement de ton coach…'}</div>`;
  await load();
  if (store.locked) await lockScreen(app);
  window.addEventListener('hashchange', route);
  route();
  proposerReprise();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncFromOtherDevice(); });
  // Avec un code : après 5 min en arrière-plan, l'appli se reverrouille (sauf en pleine séance)
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hasCode() && hiddenAt && Date.now() - hiddenAt > 5 * 60 * 1000 && !store.data.meta.active) location.reload();
  });
  window.addEventListener('focus', syncFromOtherDevice);
  setInterval(syncFromOtherDevice, 20000);
  setInterval(() => { if (current === 'accueil' && !document.querySelector('.modal')) route(); }, 5 * 60 * 1000);
  window.addEventListener('pagehide', () => save(true));
})();
