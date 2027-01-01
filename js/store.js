// Stockage des données.
// - version Mac : fichier JSON (~/CoachSportif/data/data.json) via le petit serveur, partagé avec le téléphone
//   sur le Wi-Fi (numéro de révision + fusion en cas de conflit).
// - version Claude : ton espace privé dans ton compte Claude (db), le même sur tous tes appareils.
// - version site : sur l'appareil uniquement (stockage du navigateur), marche sans Internet.
import { CLOUD, WEB, cap } from './env.js';

export function defaults() {
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    profile: null,
    settings: {
      days: [1, 3, 5], time: '18:30', duration: 30,
      remindBefore: 15, insistent: true, nudge: true,
      hydration: { enabled: false, start: '09:00', end: '21:00', every: 120 },
      tone: 'motivant', camQuality: 'lite', tolerance: 'normal', camOn: false,
    },
    program: { startDate: null, levels: {}, strikes: {} },
    logs: [], measurements: [], tests: [], water: {}, history: [], meta: {},
  };
}

export const store = { data: null, server: false, rev: 0, cloud: false, offline: false, locked: null };

function merge(base, d) {
  const out = { ...base, ...d };
  out.settings = { ...base.settings, ...(d.settings || {}) };
  out.settings.hydration = { ...base.settings.hydration, ...(d.settings?.hydration || {}) };
  out.program = { ...base.program, ...(d.program || {}) };
  out.meta = { ...(d.meta || {}) };
  if (!out.meta.camEco) { out.settings.camQuality = 'lite'; out.meta.camEco = 1; } // le modèle léger compte aussi bien et use moins la batterie
  out.logs = [...(d.logs || [])];
  return out;
}
const clone = (o) => JSON.parse(JSON.stringify(o));
function cacheLocal() {
  if (store.locked) return; // verrouillé : ne jamais écraser les données chiffrées
  if (V.key) { seal(); return; }
  try { localStorage.setItem('coach-data', JSON.stringify(store.data)); }
  catch (e) { if (WEB) window.dispatchEvent(new CustomEvent('coach:toast', { detail: 'Enregistrement impossible sur cet appareil (stockage plein ?). Exporte tes données.' })); }
}
function readLocal() {
  try {
    const j = JSON.parse(localStorage.getItem('coach-data') || 'null');
    if (j?.verrou) { store.locked = j; return null; }
    return j;
  } catch (e) { return null; }
}

// ═════════════ Verrou par code (version site) ═════════════
// Les données sont chiffrées sur l'appareil (AES-GCM) avec une clé tirée du code (PBKDF2).
// Le code n'est enregistré nulle part : sans lui, elles sont illisibles.
const V = { key: null, sel: null, iter: 600000, busy: null, again: false };
const b64 = (u8) => { let s = ''; for (const x of u8) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function deriveKey(code, sel, iter) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: sel, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** Enregistre la version chiffrée ; si d'autres changements arrivent pendant ce temps, recommence avec les derniers. */
function seal() {
  if (V.busy) { V.again = true; return V.busy; }
  V.busy = (async () => {
    do {
      V.again = false;
      const { key, sel, iter } = V;
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(store.data)));
      if (V.key !== key) { V.again = !!V.key; continue; } // code changé ou retiré entre-temps
      localStorage.setItem('coach-data', JSON.stringify({ verrou: 1, sel: b64(sel), iter, iv: b64(iv), data: b64(new Uint8Array(data)) }));
    } while (V.again);
  })().catch(() => window.dispatchEvent(new CustomEvent('coach:toast', { detail: 'Enregistrement impossible sur cet appareil. Exporte tes données.' })))
    .finally(() => { V.busy = null; });
  return V.busy;
}
export const canLock = () => WEB && !!window.crypto?.subtle;
export const hasCode = () => !!V.key;
/** Ouvre les données avec le code. Faux si le code n'est pas le bon. */
export async function unlock(code) {
  const l = store.locked;
  if (!l) return true;
  const sel = unb64(l.sel), key = await deriveKey(code, sel, l.iter);
  let txt;
  try { txt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(l.iv) }, key, unb64(l.data)); } catch (e) { return false; }
  store.data = merge(defaults(), JSON.parse(new TextDecoder().decode(txt)));
  Object.assign(V, { key, sel, iter: l.iter });
  store.locked = null;
  return true;
}
export async function setCode(code) {
  const sel = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(code, sel, 600000);
  Object.assign(V, { key, sel, iter: 600000 });
  await seal();
}
export async function removeCode() { V.key = null; if (V.busy) await V.busy; cacheLocal(); }
/** Code oublié : efface les données illisibles de cet appareil. */
export function forgetLocked() { localStorage.removeItem('coach-data'); }

// ═════════════ Version Claude (db) ═════════════
const C = { db: null, core: null, logsCol: null, lastCore: null, lastMonths: {}, dirty: false, writing: false, ready: false, snaps: () => ({}) };
const monthOf = (l) => String(l.date || l.start || '').slice(0, 7) || 'sans-date';
function splitState(d) {
  const { logs, rev, ...core } = d;
  const months = {};
  for (const l of logs || []) (months[monthOf(l)] = months[monthOf(l)] || []).push(l);
  return { core, months };
}

/** Connexion au compte Claude : résout quand les données sont lues, ou après ~12 s avec la copie locale. */
async function cloudLoad() {
  const [db, user] = await Promise.all([cap('db'), cap('user')]);
  const uid = user ? await user.id().catch(() => null) : null;
  if (!db || !uid) { store.offline = true; return readLocal(); }
  C.db = db;
  C.core = db.doc(`data/users/${uid}/core`);
  C.logsCol = C.core.collection('logs');
  let coreSnap = null, logsSnap = null, firstDone;
  const first = new Promise((r) => { firstDone = r; });
  const check = () => { if (coreSnap && logsSnap && !coreSnap.metadata.fromCache && !logsSnap.metadata.fromCache) firstDone(true); };
  C.snaps = () => ({ coreSnap, logsSnap });
  C.core.onSnapshot((s) => { coreSnap = s; if (C.ready) onRemote(); else check(); }, () => { store.offline = true; firstDone(false); });
  C.logsCol.onSnapshot((s) => { logsSnap = s; if (C.ready) onRemote(); else check(); }, () => { store.offline = true; firstDone(false); });
  const ok = await Promise.race([first, new Promise((r) => setTimeout(() => r(null), 12000))]);
  if (ok) return fromSnaps(coreSnap, logsSnap);
  // Pas de réponse sûre : copie locale affichée, et aucune écriture tant que le compte n'a pas répondu
  store.offline = true;
  if (ok === null) C.waitFirst = first;
  return readLocal();
}
function fromSnaps(coreSnap, logsSnap) {
  C.ready = true;
  store.offline = false;
  C.lastMonths = {};
  if (!coreSnap.exists) { C.lastCore = null; return null; }
  const core = clone(coreSnap.data());
  C.lastCore = JSON.stringify(core);
  const logs = [];
  for (const doc of logsSnap.docs) {
    const arr = doc.data()?.logs || [];
    C.lastMonths[doc.id] = JSON.stringify(arr);
    logs.push(...clone(arr));
  }
  logs.sort((a, b) => String(a.start || a.date).localeCompare(String(b.start || b.date)));
  return { ...core, logs };
}
// Un autre appareil a enregistré : on reprend ses données (sauf modifs locales en attente)
function onRemote() {
  if (C.dirty || C.writing) return;
  const { coreSnap, logsSnap } = C.snaps();
  if (!coreSnap?.exists || !logsSnap || coreSnap.metadata.fromCache || logsSnap.metadata.fromCache || coreSnap.metadata.hasPendingWrites || logsSnap.metadata.hasPendingWrites) return;
  const coreJson = JSON.stringify(coreSnap.data());
  const months = Object.fromEntries(logsSnap.docs.map((d) => [d.id, JSON.stringify(d.data()?.logs || [])]));
  const same = coreJson === C.lastCore && Object.keys(months).length === Object.keys(C.lastMonths).length
    && Object.entries(months).every(([k, v]) => C.lastMonths[k] === v);
  if (same) return;
  store.data = merge(defaults(), fromSnaps(coreSnap, logsSnap));
  cacheLocal();
  window.dispatchEvent(new CustomEvent('coach:synced'));
}
async function cloudPush() {
  if (!C.db || !C.ready) return; // jamais d'écriture avant d'avoir lu ce qui est déjà enregistré
  C.dirty = false;
  C.writing = true;
  try {
    const { core, months } = splitState(store.data);
    const coreJson = JSON.stringify(core);
    if (coreJson !== C.lastCore) { await C.core.set(JSON.parse(coreJson)); C.lastCore = coreJson; }
    for (const [m, arr] of Object.entries(months)) {
      const j = JSON.stringify(arr);
      if (j !== C.lastMonths[m]) { await C.logsCol.doc(m).set({ logs: JSON.parse(j) }); C.lastMonths[m] = j; }
    }
    for (const m of Object.keys(C.lastMonths)) if (!months[m]) { await C.logsCol.doc(m).delete(); delete C.lastMonths[m]; }
    store.offline = false;
  } catch (e) {
    console.warn('Enregistrement dans le compte Claude impossible', e);
    store.offline = true;
    C.dirty = true;
    window.dispatchEvent(new CustomEvent('coach:toast', { detail: e?.code === 'quota_exceeded' ? 'Espace de stockage plein : exporte puis efface d’anciennes données.' : 'Pas de connexion : tes données seront enregistrées dès que possible.' }));
  } finally { C.writing = false; }
}
// Réessaie d'enregistrer quand la connexion revient
if (CLOUD) window.addEventListener('online', () => { if (C.dirty) save(true); });

// ═════════════ Version Mac (serveur local) ═════════════
export async function fetchServer() {
  const r = await fetch('/api/data', { cache: 'no-store', credentials: 'same-origin' });
  if (!r.ok) throw new Error(r.status);
  return r.json();
}

export async function load() {
  let d = null;
  if (CLOUD) {
    d = await cloudLoad();
    store.cloud = !!C.db;
    if (C.waitFirst) {
      // le compte a répondu plus tard : on reprend les vraies données
      C.waitFirst.then((ok) => {
        const { coreSnap, logsSnap } = C.snaps();
        if (!ok || !coreSnap || !logsSnap) return;
        const fresh = fromSnaps(coreSnap, logsSnap);
        store.data = merge(defaults(), fresh || {});
        cacheLocal();
        window.dispatchEvent(new CustomEvent('coach:reload'));
      });
    }
  } else if (WEB) {
    d = readLocal();
    // demande au navigateur de ne jamais effacer ces données tout seul
    try { await navigator.storage?.persist?.(); } catch (e) { /* */ }
  } else {
    try {
      const j = await fetchServer();
      store.server = true;
      if (j && j.version) d = j;
    } catch (e) { store.server = false; }
    if (!d) d = readLocal();
  }
  store.data = merge(defaults(), d || {});
  store.rev = d?.rev || 0;
  return store.data;
}

/** Fusionne les données d'un autre appareil avec les nôtres (rien n'est perdu). */
function mergeRemote(remote, local) {
  const byKey = (arr, key) => { const m = new Map(); (arr || []).forEach((x) => m.set(key(x), x)); return m; };
  const union = (ra, la, key) => { const m = byKey(ra, key); (la || []).forEach((x) => m.set(key(x), x)); return [...m.values()]; };
  const out = { ...local };
  out.logs = union(remote.logs, local.logs, (l) => l.id).sort((a, b) => (a.start || a.date).localeCompare(b.start || b.date));
  out.measurements = union(remote.measurements, local.measurements, (m) => JSON.stringify(m)).sort((a, b) => a.date.localeCompare(b.date));
  out.tests = union(remote.tests, local.tests, (t) => JSON.stringify(t)).sort((a, b) => a.date.localeCompare(b.date));
  out.history = union(remote.history, local.history, (h) => `${h.date}|${h.txt}`);
  out.water = { ...(remote.water || {}) };
  for (const [k, v] of Object.entries(local.water || {})) out.water[k] = Math.max(v, out.water[k] || 0);
  if (!local.profile && remote.profile) { out.profile = remote.profile; out.settings = remote.settings; out.program = remote.program; }
  return out;
}

let timer = null;
let saving = Promise.resolve();
export function save(immediate = false, { force = false } = {}) {
  cacheLocal();
  if (CLOUD) C.dirty = true;
  clearTimeout(timer);
  if (WEB) return V.busy || Promise.resolve();
  const run = () => (saving = saving.then(() => (CLOUD ? cloudPush() : push(force))));
  if (immediate) return run();
  timer = setTimeout(run, 600);
  return saving;
}

async function push(force, retry = true) {
  try {
    const body = { ...store.data, rev: store.rev };
    if (force) body.force = true;
    const r = await fetch('/api/data', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
    if (r.status === 409) {
      const { data } = await r.json();
      store.data = merge(defaults(), mergeRemote(data, store.data));
      store.rev = data.rev || 0;
      window.dispatchEvent(new CustomEvent('coach:synced'));
      if (retry) return push(false, false);
      return;
    }
    if (r.ok) { const j = await r.json(); store.rev = j.rev ?? store.rev; store.data.rev = store.rev; store.server = true; }
  } catch (e) { store.server = false; }
}

/** Recharge depuis le serveur si un autre appareil a modifié les données (version Mac). */
export async function refreshIfChanged() {
  if (CLOUD || WEB) return false; // version Claude : changements en direct ; version site : un seul appareil
  try {
    await saving;
    const j = await fetchServer();
    if (j && j.version && (j.rev || 0) !== store.rev) {
      store.data = merge(defaults(), j);
      store.rev = j.rev || 0;
      return true;
    }
  } catch (e) { /* hors ligne */ }
  return false;
}

export async function api(path, body) {
  if (CLOUD || WEB) throw new Error('indisponible sans le serveur du Mac');
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

/** Enregistre un fichier (version Claude : par la fenêtre d'enregistrement de Claude). */
export async function saveFile(filename, text, type = 'application/json') {
  if (CLOUD) {
    const dl = await cap('downloads', 8000);
    if (!dl) throw new Error('indisponible');
    return dl.save({ filename, data: text });
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename; a.click();
  return { status: 'saved' };
}
