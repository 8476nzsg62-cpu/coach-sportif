// Où tourne l'app ?
// - version Mac : servie par server.py (caméra, notifications macOS, données dans data/data.json)
// - version Claude : page Claude (artifact) utilisable partout, données dans ton compte Claude
// - version site (GitHub Pages) : appli autonome, hors ligne, données sur l'appareil
export const CLOUD = !!window.COACH_CLOUD;
export const WEB = !!window.COACH_WEB;
export const NOSERVER = CLOUD || WEB; // pas de serveur du Mac derrière
export const CAN_CAM = !CLOUD;
export const LOCAL_URL = 'http://127.0.0.1:8787/';
export const CLOUD_URL = 'https://claude.ai/artifact/COACH_ARTIFACT_ID';
export const WEB_URL = '';
// Notifications du téléphone (version site) : envoyées par une tâche automatique GitHub
export const VAPID_PUBLIC = 'BKpxqfEnlecST7Ju4691fCWPZEDYeVfV9l7WQ7JdyTHvBKzgAQ4alRAyOuAteSXeIQtWLDIGDcrRmPHT5CyE49g';

/** Une capacité de la page Claude (db, user, downloads…), ou null. */
export async function cap(name, ms = 20000) {
  if (!CLOUD) return null;
  const t0 = Date.now();
  while (!window.claude?.use) {
    if (Date.now() - t0 > ms) return null;
    await new Promise((r) => setTimeout(r, 100));
  }
  try {
    return await Promise.race([window.claude.use(name), new Promise((r) => setTimeout(() => r(null), ms))]);
  } catch (e) { return null; }
}
