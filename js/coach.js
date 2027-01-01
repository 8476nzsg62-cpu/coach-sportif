// Signaux de fin d'exercice et de fin de repos (aucune voix : la musique du téléphone continue), et écran allumé.

let actx = null;
/** Prépare le son. À appeler pendant un toucher : l'iPhone l'exige avant tout son lancé par un chrono. */
export function armSound() {
  try {
    // « ambient » : le signal se mélange à la musique des autres applis au lieu de la couper
    if (navigator.audioSession) navigator.audioSession.type = 'ambient';
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state !== 'running') actx.resume().catch(() => {});
  } catch (e) { /* audio indisponible */ }
}
/** Pendant une séance, chaque toucher garde le son prêt (utile après un passage par une autre appli). */
export function keepSoundReady(on) {
  document.removeEventListener('click', armSound, true);
  if (on) { document.addEventListener('click', armSound, true); armSound(); }
}

function tone(freq, at, dur, vol) {
  const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + at;
  o.type = 'sine'; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(actx.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
async function signal(notes) {
  try {
    armSound();
    if (actx.state !== 'running') await Promise.race([actx.resume(), new Promise((r) => setTimeout(r, 500))]);
    if (actx.state !== 'running') return; // pas de signal en retard
    notes.forEach((n) => tone(...n));
  } catch (e) { /* audio indisponible */ }
}
// Les deux seuls sons de l'appli, faciles à distinguer sans regarder l'écran :
/** Fin d'un exercice : deux notes qui montent. */
export const beepEnd = () => signal([[990, 0, 0.18, 0.5], [1320, 0.17, 0.4, 0.5]]);
/** Fin du repos : trois notes courtes identiques. */
export const beepRest = () => signal([[780, 0, 0.13, 0.5], [780, 0.2, 0.13, 0.5], [780, 0.4, 0.22, 0.5]]);

// Empêche l'écran de s'éteindre pendant la séance
let wakeLock = null;
let eveil = false;
document.addEventListener('visibilitychange', () => { if (!document.hidden && eveil) keepAwake(true); });
export async function keepAwake(on) {
  eveil = on;
  try {
    if (on && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { /* ignoré */ }
}
