// Mouvements du bonhomme : position des articulations à chaque instant du geste.
// Unités : fraction de la taille. u = devant, z = hauteur, s = écart sur le côté. p = 0 (départ) → 1 (fin du geste).
const L = { tibia: .246, cuisse: .245, buste: .288, bras: .186, avant: .15 };
const mix = (a, b, p) => a + (b - a) * p, rad = (d) => d * Math.PI / 180;
/** Articulation du milieu (genou, coude) entre a et b ; dir choisit le côté où ça plie. */
function plie(a, b, l1, l2, dir) {
  const dx = b[0] - a[0], dz = b[1] - a[1], d = Math.max(1e-4, Math.hypot(dx, dz)), D = Math.min(d, (l1 + l2) * .9995);
  const k = (l1 * l1 - l2 * l2 + D * D) / (2 * D), h = Math.sqrt(Math.max(0, l1 * l1 - k * k)) * dir;
  return [a[0] + dx / d * k - dz / d * h, a[1] + dz / d * k + dx / d * h];
}
const vers = (a, l, deg) => [a[0] + l * Math.sin(rad(deg)), a[1] + l * Math.cos(rad(deg))]; // deg depuis la verticale, vers l'avant
const S = { epaule: .11, coude: .125, main: .125, hanche: .06, genou: .065, cheville: .06 };

/** Assemble un corps. g / d : morceaux propres au côté gauche ou droit. */
function corps({ hanche, lean, epaule, tete, main, coude, cheville, genou, gen = 1, cou = -1, g, d, ecart = {} }) {
  epaule = epaule || vers(hanche, L.buste, lean);
  tete = tete || [epaule[0] + (epaule[0] - hanche[0]) / L.buste * .1 + .02, epaule[1] + (epaule[1] - hanche[1]) / L.buste * .12];
  const out = { tete: [[tete[0], tete[1], 0]] };
  for (const [k, own] of [[1, g || {}], [-1, d || {}]]) {
    const ch = own.cheville || cheville, mn = own.main || main;
    const q = { epaule, hanche, cheville: ch, genou: own.genou || genou || plie(hanche, ch, L.cuisse, L.tibia, own.gen ?? gen), main: mn, coude: own.coude || coude || plie(epaule, mn, L.bras, L.avant, own.cou ?? cou) };
    for (const [n, v] of Object.entries(q)) (out[n] = out[n] || []).push([v[0], v[1], (v[2] ?? ecart[n] ?? S[n]) * k]);
  }
  return out;
}
const debout = (p, o) => corps({ hanche: [0, .53], lean: 0, cheville: [0, .04], ...o });

function squat(p, { zs, id }) {
  const assis = id === 'sq_chaise', bas = assis ? [-.2, zs + .05] : [-.19, .28];
  const hanche = [mix(0, bas[0], p), mix(.528, bas[1], p)], lean = mix(3, assis ? 28 : 36, p), ep = vers(hanche, L.buste, lean);
  const o = { hanche, lean, cheville: [0, .04], main: id === 'sq_goblet' ? [ep[0] + .09, ep[1] - .07] : [ep[0] + mix(.05, .3, p), ep[1] - mix(.32, .04, p)] };
  if (id === 'sq_pistol') o.d = { cheville: [mix(.06, .42, p), mix(.05, .2, p)] };
  return corps(o);
}
function fente(p, { zs, id }) {
  const bulg = /bulgare/.test(id), arr = id === 'fe_arriere', av = [.2, .04];
  const ar = bulg ? [-.36, zs + .04] : [arr ? mix(.2, -.24, Math.min(1, p * 1.4)) : -.24, arr ? mix(.04, .075, p) : .075];
  const hanche = [arr ? mix(.2, 0, p) : bulg ? mix(.08, .02, p) : 0, mix(arr ? .528 : .47, bulg ? .33 : .3, p)], lean = mix(4, bulg ? 22 : 9, p), ep = vers(hanche, L.buste, lean);
  return corps({ hanche, lean, cheville: av, main: id === 'fe_appui' ? [ep[0] + .28, ep[1] - .12] : [ep[0] + .02, ep[1] - .32], d: { cheville: ar } });
}
function charniere(p, { id }) {
  const un = /hi_rdl1/.test(id), hanche = [mix(0, un ? -.03 : -.11, p), mix(.527, .505, p)], lean = mix(3, 74, p), ep = vers(hanche, L.buste, lean);
  const o = { hanche, lean, cheville: [0, .04], main: id === 'hi_mur' ? [ep[0] - .06, ep[1] - .2] : [ep[0] + .01, ep[1] - .33] };
  if (un) o.d = { cheville: [mix(0, -.42, p), mix(.05, .44, p)] };
  return corps(o);
}
function pont(p, { zs, id }) {
  const haut = /br_ht/.test(id), ep = haut ? [0, zs + .03] : [0, .05], a = haut ? mix(-34, 2, p) : mix(4, 32, p);
  const hanche = [ep[0] + L.buste * Math.cos(rad(a)), ep[1] + L.buste * Math.sin(rad(a))], pied = haut ? [.52, .04] : [.42, .04];
  const o = { hanche, epaule: ep, tete: [ep[0] - .12, ep[1] + .03], cheville: pied, gen: 1, main: haut ? [hanche[0] - .02, hanche[1] + .06] : [.3, .03], coude: haut ? null : [.17, .03] };
  if (/ht1/.test(id)) o.d = { cheville: [mix(.6, .66, p), mix(.2, .33, p)] };
  return corps(o);
}
const JAMBE = L.buste + L.cuisse + L.tibia;
function ligne(ch, sh) { const at = (l) => [ch[0] + (sh[0] - ch[0]) * l / JAMBE, ch[1] + (sh[1] - ch[1]) * l / JAMBE]; return { genou: at(L.tibia), hanche: at(L.tibia + L.cuisse) }; }
function pompes(p, { zs, id }) {
  const mur = id === 'pu_mur', inc = /pu_incl/.test(id), hz = inc ? zs + .015 : .02, fz = id === 'pu_declin' ? zs + .04 : .05;
  let ch, ep, main;
  if (mur) { main = [0, .77]; ch = [-.53, .04]; const u = mix(-.32, -.12, p) - ch[0]; ep = [ch[0] + u, ch[1] + Math.sqrt(JAMBE * JAMBE - u * u)]; }
  else { // bras perpendiculaires au corps en haut, poitrine près de l'appui en bas
    main = [0, hz]; const dz = hz - fz; ch = [-Math.sqrt(JAMBE * JAMBE + .325 * .325 - dz * dz), fz];
    ep = plie(ch, main, JAMBE, mix(.325, id === 'pu_deficit' ? .09 : .13, p), 1);
  }
  return corps({ ...ligne(ch, ep), epaule: ep, cheville: ch, main, cou: mur ? 1 : inc ? 1 : 1, ecart: { coude: id === 'tr_serrees' ? .12 : .17, main: id === 'tr_serrees' ? .08 : .14 } });
}
function pique(p, { zs, id }) {
  const hz = id === 'pr_pike_haut' ? zs + .015 : .02, ch = [id === 'pr_pike_haut' ? -.36 : -.52, id === 'pr_pike_pieds' ? zs + .04 : .05], ep = [mix(-.06, .03, p), hz + mix(.325, .15, p)];
  const hanche = plie(ep, ch, L.buste, L.cuisse + L.tibia, -1), genou = [(hanche[0] + ch[0]) / 2, (hanche[1] + ch[1]) / 2];
  return corps({ hanche, epaule: ep, tete: [ep[0] + .05, ep[1] - mix(.09, .06, p)], cheville: ch, genou, main: [0, hz], cou: 1 });
}
function tirage(p, { zs, id }) {
  if (id === 'pl_porte') { const a = mix(-22, -5, p), ch = [0, .04], ep = vers(ch, JAMBE, a); return corps({ ...ligne(ch, ep), epaule: ep, cheville: ch, main: [.05, .75], cou: -1 }); }
  if (/pl_table/.test(id)) { const ch = [.7, .05], z = mix(zs - .3, zs - .1, p) - ch[1], ep = [ch[0] - Math.sqrt(JAMBE * JAMBE - z * z), ch[1] + z]; return corps({ ...ligne(ch, ep), epaule: ep, cheville: ch, main: [ep[0] + .02, zs], coude: plie(ep, [ep[0] + .02, zs], L.bras, L.avant, -1) }); }
  const un = /1bras/.test(id), hanche = [-.1, .5], lean = un ? 66 : 50, ep = vers(hanche, L.buste, lean), bas = [ep[0] + .02, ep[1] - .328], haut = [ep[0] - .13, ep[1] - .13];
  const mn = [mix(bas[0], haut[0], p), mix(bas[1], haut[1], p)];
  return corps({ hanche, lean, cheville: [0, .04], main: mn, cou: -1, ...(un ? { d: { main: [ep[0] + .06, zs + .01] } } : {}) });
}
function dev(p) { const z = .818; return debout(p, { main: [.03, mix(z + .02, z + .325, p), mix(.2, .13, p)], coude: [.03, mix(z - .12, z + .175, p), mix(.2, .15, p)] }); }
function curl(p) { const z = .818, a = rad(mix(8, 142, p)), c = [.0, z - .185]; return debout(p, { coude: c, main: [c[0] + L.avant * Math.sin(a), c[1] - L.avant * Math.cos(a)] }); }
function lateral(p) { const z = .818, a = rad(mix(8, 86, p)), y = (l) => [.02, z - l * Math.cos(a), .11 + l * Math.sin(a)]; return debout(p, { coude: y(L.bras), main: y(L.bras + L.avant) }); }
function dips(p, { zs, id }) {
  const ep = [mix(.05, .07, p), zs + mix(.325, .16, p)], hanche = [ep[0] + .04, ep[1] - .285];
  return corps({ hanche, epaule: ep, tete: [ep[0] + .02, ep[1] + .13], cheville: [id === 'tr_dips_tendu' ? .55 : .38, .04], main: [0, zs + .01], coude: plie(ep, [0, zs + .01], L.bras, L.avant, -1) });
}
function planche(p, { id }) {
  const gx = id === 'ca_planche_g', ep = [0, .205], pied = gx ? [0 - Math.sqrt((L.buste + L.cuisse) ** 2 - .155 ** 2), .05] : [-Math.sqrt(JAMBE * JAMBE - .155 ** 2), .05];
  const at = (l, tot) => [pied[0] + (ep[0] - pied[0]) * l / tot, pied[1] + (ep[1] - pied[1]) * l / tot];
  const base = { epaule: ep, coude: [0, .02], main: [.15, .02] };
  return gx ? corps({ ...base, genou: pied, hanche: at(L.cuisse, L.cuisse + L.buste), cheville: [pied[0] - .22, .1] }) : corps({ ...base, ...ligne(pied, ep), cheville: pied });
}
const F = { squat, lunge: fente, rdl: charniere, bridge: pont, pushup: pompes, pike: pique, row: tirage, press: dev, curl, lateral, dips, plank: planche };

/** Appui nécessaire : articulation posée dessus, sens (1 = tu lui tournes le dos, -1 = tu es face à lui), hauteurs possibles en mètres. */
export function appuiDe(ex) {
  const id = ex.id;
  if (id === 'pu_mur') return { mur: true, j: 'main', sens: -1, nom: 'le mur' };
  if (id === 'pl_porte') return { mur: true, j: 'main', sens: -1, nom: 'l’encadrement de porte' };
  if (id === 'sq_chaise') return { j: 'hanche', bas: true, sens: 1, z: [.35, .62] };
  if (/bulgare/.test(id)) return { j: 'cheville', cote: 1, sens: 1, z: [.3, .62] };
  if (/^br_ht/.test(id)) return { j: 'epaule', sens: 1, z: [.3, .62] };
  if (id === 'pu_incl_haut') return { j: 'main', sens: -1, z: [.65, 1] };
  if (id === 'pu_incl_bas' || id === 'pr_pike_haut') return { j: 'main', sens: -1, z: [.35, .62] };
  if (id === 'pu_declin' || id === 'pr_pike_pieds') return { j: 'cheville', sens: 1, z: [.3, .62] };
  if (/^pl_1bras/.test(id)) return { j: 'main', cote: 1, sens: -1, z: [.4, .8] };
  if (/^pl_table/.test(id)) return { j: 'main', sens: 1, z: [.68, .85] };
  if (/^tr_dips/.test(id)) return { j: 'main', sens: 1, z: [.35, .62] };
  return null;
}
/** Articulations à l'instant p : [{ n, side, q: [u, z, s] }]. zs = hauteur de l'appui (fraction de la taille). */
export function figure(ex, p = 0, zs = .28) {
  const c = F[ex.cam.a](ex.type === 'hold' ? 0 : p, { zs, id: ex.id }), out = [];
  for (const [n, l] of Object.entries(c)) l.forEach((q, i) => out.push({ n, side: l.length === 1 ? 0 : i ? -1 : 1, q }));
  return out;
}
