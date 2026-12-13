// Envoie les rappels de séance sur le téléphone (Web Push), lancé par GitHub toutes les heures (à hh:07).
// Chaque rappel appartient à un seul passage : celui dont l'heure prévue précède le rappel de moins d'1 h.
// Le passage attend l'heure exacte puis envoie. Rien d'autre n'est écrit dans les journaux (dépôt public).
import { readFileSync } from 'node:fs';
import webpush from 'web-push';

const SITE = 'https://8476nzsg62-cpu.github.io/coach-sportif/';
const env = readFileSync(new URL('../../js/env.js', import.meta.url), 'utf8');
const PUBLIC = env.match(/VAPID_PUBLIC = '([^']+)'/)[1];
if (!process.env.COACH_PUSH) { console.log('Aucun téléphone enregistré.'); process.exit(0); }
const cfg = JSON.parse(process.env.COACH_PUSH);
webpush.setVapidDetails(SITE, PUBLIC, process.env.VAPID_PRIVATE);

async function send(payload) {
  try {
    await webpush.sendNotification(cfg.sub, JSON.stringify(payload), { TTL: 3600, urgency: 'high' });
    console.log('Notification envoyée.');
  } catch (e) {
    console.error('Échec de l’envoi', e.statusCode || '');
    if (e.statusCode === 404 || e.statusCode === 410) console.error('Le téléphone n’est plus abonné : réactive les notifications dans l’appli et renvoie ton code.');
    process.exitCode = 1;
  }
}
const pick = (arr) => arr[new Date().getUTCDate() % arr.length];

if (process.env.TEST === 'true') {
  await send({ title: 'Coach Sportif', body: 'Test réussi : tes rappels de séance arriveront ici 💪', go: 'accueil', tag: 'test' });
  process.exit();
}

const tz = cfg.tz || 'Europe/Paris';
const now = new Date();
const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
  .formatToParts(now).map((x) => [x.type, x.value]));
const offset = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(now.getTime() / 60000) * 60000;
const isoDay = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[p.weekday];
if (!(cfg.days || []).includes(isoDay)) { console.log('Rien à envoyer.'); process.exit(0); }

const nominal = new Date(now); nominal.setUTCSeconds(0, 0);
if (nominal.getUTCMinutes() < 7) nominal.setUTCHours(nominal.getUTCHours() - 1);
nominal.setUTCMinutes(7);
const [hh, mm] = String(cfg.time || '18:30').split(':').map(Number);
const session = Date.UTC(+p.year, +p.month - 1, +p.day, hh, mm) - offset;
const before = +cfg.before || 0;
const targets = [];
if (before > 0) targets.push({ t: session - before * 60000, latest: session, msg: { title: `Séance dans ${before} min`, body: pick(['Prépare ta bouteille d’eau et un coin libre. On y va ? 💪', 'Petit rappel : ta séance arrive. Tenue confortable et c’est parti !', 'Dans quelques minutes, ton coach t’attend. Rang suivant en vue ⚔️']), go: 'accueil', tag: 'avant' } });
targets.push({ t: session, latest: session + 45 * 60000, msg: { title: 'C’est l’heure ! 🔥', body: pick(['Ta séance t’attend. Lance-la, le plus dur c’est de commencer.', 'Zéro saut, zéro bruit, 100 % progrès. Ouvre le coach 🚀', 'Chaque séance te rapproche du rang suivant. Go !']), go: 'seance', tag: 'seance' } });

let sent = 0;
for (const x of targets.sort((a, b) => a.t - b.t)) {
  if (x.t < nominal.getTime() || x.t >= nominal.getTime() + 3600000) continue;
  const wait = x.t - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  if (Date.now() > x.latest) continue;
  await send(x.msg); sent++;
}
if (!sent) console.log('Rien à envoyer.');
