// Voix du coach (synthèse vocale FR), bips, et phrases selon le ton choisi.

let voice = null;
let enabled = true;
let lastSpeak = 0;

function pickVoice() {
  const vs = speechSynthesis.getVoices();
  const fr = vs.filter((v) => /^fr/i.test(v.lang));
  voice = fr.find((v) => /fr-FR/i.test(v.lang) && /(Thomas|Google|Amélie|Audrey|Aurélie)/i.test(v.name))
    || fr.find((v) => /fr-FR/i.test(v.lang)) || fr[0] || null;
}
if ('speechSynthesis' in window) {
  pickVoice();
  speechSynthesis.onvoiceschanged = pickVoice;
}

export function setVoiceEnabled(v) { enabled = !!v; if (!v) speechSynthesis.cancel(); }
export function voiceEnabled() { return enabled; }

/** Parle. opts.interrupt coupe la phrase en cours ; opts.minGap évite le spam. */
export function say(text, opts = {}) {
  if (!enabled || !('speechSynthesis' in window) || !text) return;
  const now = performance.now();
  if (opts.minGap && now - lastSpeak < opts.minGap) return;
  if (opts.interrupt) speechSynthesis.cancel();
  else if (opts.ifIdle && speechSynthesis.speaking) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'fr-FR';
  if (voice) u.voice = voice;
  u.rate = opts.rate || 1.05;
  u.pitch = 1;
  u.volume = 1;
  speechSynthesis.speak(u);
  lastSpeak = now;
}

let actx = null;
export function beep(freq = 880, dur = 0.12, vol = 0.25) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, actx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
    o.connect(g); g.connect(actx.destination);
    o.start(); o.stop(actx.currentTime + dur + 0.02);
  } catch (e) { /* audio indisponible */ }
}
export const beepGo = () => { beep(660, 0.1); setTimeout(() => beep(990, 0.18), 130); };
export const beepTick = () => beep(740, 0.08, 0.18);
export const beepEnd = () => { beep(990, 0.12); setTimeout(() => beep(1320, 0.25), 150); };

const PHRASES = {
  bienveillant: {
    start: ['On y va tranquillement, tu vas assurer.', 'Content de te voir ! On commence en douceur.'],
    setDone: ['Très bien !', 'Super série.', 'C’est exactement ça.', 'Bravo, continue comme ça.'],
    water: ['Pause eau ! Prends trois ou quatre gorgées.', 'Petite pause, bois un peu d’eau.'],
    end: ['Séance terminée, je suis fier de toi !', 'Bravo, tu l’as fait. Chaque séance compte.'],
    push: ['Encore un peu, tu peux le faire.', 'Respire, reste concentré.'],
  },
  motivant: {
    start: ['Allez, c’est parti ! On construit la meilleure version de toi.', 'Let’s go ! Aujourd’hui on progresse.'],
    setDone: ['Énorme !', 'Ça c’est une série !', 'Propre ! On enchaîne.', 'Tu montes en puissance !'],
    water: ['Pause eau ! Hydrate-toi, champion.', 'Eau ! Trois grosses gorgées et on repart.'],
    end: ['Séance validée ! Tu viens de battre la version d’hier.', 'Terminé ! Ça, c’est de la discipline.'],
    push: ['Allez, ne lâche rien !', 'Dernières reps, c’est là que tu progresses !'],
  },
  cash: {
    start: ['Pas d’excuses aujourd’hui. On bosse.', 'Tu es là, c’est bien. Maintenant on travaille.'],
    setDone: ['Validé.', 'Correct. Suivant.', 'Bien. On continue.', 'Ça passe.'],
    water: ['Eau. Bois maintenant.', 'Pause eau. Trois gorgées, pas plus de soixante secondes.'],
    end: ['Séance faite. C’est ça la discipline.', 'Fini. Reviens à la prochaine, sans négocier.'],
    push: ['Tu peux en faire une de plus.', 'Concentre-toi.'],
  },
};
export function phrase(tone, kind) {
  const p = (PHRASES[tone] || PHRASES.motivant)[kind] || [];
  return p[Math.floor(Math.random() * p.length)] || '';
}

// Empêche l'écran de s'éteindre pendant la séance
let wakeLock = null;
export async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { /* ignoré */ }
}
