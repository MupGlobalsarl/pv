/* MupSOLAR – contrôles automatiques avant publication.
   Lancer depuis la racine du dépôt :  node tests/verifier.js
   Le moteur (calcul + catalogue + schémas) est extrait de index.html, puis testé sur tout le catalogue.
   Code de sortie 0 = tout est bon ; 1 = au moins une erreur (NE PAS PUBLIER). */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

// ---------- 1. extraction du moteur
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const eng = scripts.find((s) => s.includes("function compute(S)") && s.includes("function unifilaireMobileSVG("));
if (!eng) { console.error("✗ Moteur introuvable dans index.html (function compute / unifilaireMobileSVG)"); process.exit(1); }
const stop = eng.indexOf("/* fiches officielles");
if (stop < 0) { console.error("✗ Repère « /* fiches officielles » introuvable : mettez à jour tests/verifier.js"); process.exit(1); }
// aides définies plus loin dans le fichier et utilisées par le moteur
const grab = (re) => { const m = html.match(re); return m ? m[0] : ""; };
const helpers = [grab(/^const NF = \{\};$/m), grab(/^const nf = .*$/m), grab(/^const n0 = .*$/m), grab(/^const short = .*$/m)].join("\n");
const code = eng.slice(0, stop) + "\n" + helpers + "\n;globalThis.__E = { CAT, PANELS, defaults, compute, unifilaireMobileSVG, unifilaireSVG, cabIz, circuitsOf: typeof circuitsOf === 'function' ? circuitsOf : null, normesOf: typeof normesOf === 'function' ? normesOf : null };";
const ctx = { console, Intl, Math, JSON, Date, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
ctx.globalThis = ctx; ctx.window = ctx; ctx.self = ctx;
vm.createContext(ctx);
try { vm.runInContext(code, ctx, { filename: "moteur.js" }); }
catch (e) { console.error("✗ Le moteur ne se charge pas :", e.message); process.exit(1); }
const { CAT, PANELS, defaults, compute, unifilaireMobileSVG, unifilaireSVG, cabIz } = ctx.__E;

// ---------- 2. outils
const errs = [], warns = [];
const ko = (m) => { if (errs.length < (+process.env.MAXERR || 400)) errs.push(m); };
const num = (x) => typeof x === "number" && isFinite(x);
const setMod = (S, m) => Object.assign(S.mod, { ref: m[0], p: m[3], voc: m[4], vmp: m[5], isc: m[6], imp: m[7], kvoc: m[8], kp: m[9], kvmp: m[9] });
const txt = (svg) => String(svg).replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&");

// ---------- 3. cohérence des fiches du catalogue
// fiches au courant PV élevé déjà contrôlées (référence → source)
const COURANT_VERIFIE = {
    "Victron EasySolar-II 48/5000 GX": "MPPT 250/100-Tr intégré : Isc PV max 70 A (fiche Victron)",
    "Must PV3900-8048 (basse fréquence)": "courant d'entrée non publié par Must ; 70 A retenus par MUPGLOBAL",
    "Must PV3900-10048 (basse fréquence)": "courant d'entrée non publié par Must ; 70 A retenus par MUPGLOBAL",
    "Must PV3900-12048 (basse fréquence)": "courant d'entrée non publié par Must ; 70 A retenus par MUPGLOBAL",
};
// fiche d'origine : chaque matériel des marques suivies ouvre un document ou une page du fabricant (FICHE_OFF)
{
    const src = grab(/const FICHE_OFF = \[[\s\S]*?\n\];/);
    const FO = src ? vm.runInNewContext(src.replace("const FICHE_OFF =", "") .replace(/;\s*$/, "")) : [];
    if (!FO.length) ko("Fiches d'origine : liste FICHE_OFF introuvable");
    FO.forEach(([re, u]) => { if (!/^https:\/\/[^\s"']+$/.test(u)) ko(`Fiches d'origine : adresse incorrecte ${u}`); });
    const suivies = /^(Deye|Felicity|Must|Sako|Raggie|SRNE|Hanchu|BSLBATT|Victron|MultiPlus|Quattro|SmartSolar|Growatt|Dyness|Pylontech|Solis)/;
    for (const x of [...CAT.inv, ...CAT.mppt, ...CAT.hyb, ...CAT.bat, ...PANELS]) if (suivies.test(x[0]) && !/^(Felicity 1-|Growatt SPF 3000)/.test(x[0]) && !FO.some(([re]) => re.test(x[0]))) ko(`Fiches d'origine : aucun lien pour « ${x[0]} »`);
}
const seen = new Set();
for (const h of CAT.hyb) {
    const [n, , , v, pc, pk, pv, voc, mpmin, mpmax, nmp, isc, ich, px] = h;
    if (seen.has(n)) ko(`Catalogue : onduleur en double « ${n} »`); seen.add(n);
    if (![v, pc, pk, pv, voc, mpmin, mpmax, nmp, isc, ich].every(num)) { ko(`Catalogue : valeur non numérique pour « ${n} »`); continue; }
    if (!(mpmin < mpmax)) ko(`Catalogue : « ${n} » plage MPPT inversée (${mpmin}–${mpmax} V)`);
    if (mpmax > voc) ko(`Catalogue : « ${n} » MPPT max ${mpmax} V au-dessus de la tension PV max ${voc} V`);
    if (!(nmp >= 1 && nmp <= 12 && Number.isInteger(nmp))) ko(`Catalogue : « ${n} » nombre de MPPT incorrect (${nmp})`);
    if (!(isc > 0)) ko(`Catalogue : « ${n} » courant par MPPT incorrect (${isc} A)`);
    else if (isc > 60 && !COURANT_VERIFIE[n]) warns.push(`Catalogue : « ${n} » ${isc} A par MPPT : vérifier que ce n'est pas le courant de charge`);
    if (!(pk >= pc)) ko(`Catalogue : « ${n} » puissance de pointe ${pk} W inférieure à la puissance continue ${pc} W`);
    if (![12, 24, 48, 51.2].includes(v) && v < 100) warns.push(`Catalogue : « ${n} » tension batterie inhabituelle (${v} V)`);
}
// fiches contrôlées contre la fiche officielle : [colonne, valeur] (colonnes de CAT.hyb, voir CLAUDE.md)
const COL = { vmax: 7, mpmin: 8, mpmax: 9, nmp: 10, ipv: 11, ich: 12, pv: 6 };
const FICHES_REF = {
    "Victron EasySolar-II 48/5000 GX": { vmax: 250, ipv: 70, ich: 100, pv: 5800 },
    "Must PV3900-8048 (basse fréquence)": { vmax: 250, mpmin: 64, mpmax: 235, ich: 100, pv: 5000 },
    "Must PV3900-10048 (basse fréquence)": { vmax: 250, mpmin: 64, mpmax: 235, ich: 200, pv: 10000 },
    "Must PV3900-12048 (basse fréquence)": { vmax: 250, mpmin: 64, mpmax: 235, ich: 200, pv: 10000 },
    "Solis S6-EH1P5K-L-PLUS": { vmax: 500 },
    "Solis S6-EH1P8K-L-PLUS": { vmax: 500 },
};
for (const [ref, exp] of Object.entries(FICHES_REF)) {
    const h = CAT.hyb.find((x) => x[0] === ref);
    if (!h) { ko(`Fiche vérifiée introuvable dans le catalogue : « ${ref} »`); continue; }
    for (const [k, v] of Object.entries(exp)) if (h[COL[k]] !== v) ko(`Fiche « ${ref} » : ${k} = ${h[COL[k]]} au lieu de ${v} (fiche officielle)`);
}
const seenP = new Set();
for (const m of PANELS) {
    if (seenP.has(m[0])) ko(`Catalogue : panneau en double « ${m[0]} »`); seenP.add(m[0]);
    if (![m[3], m[4], m[5], m[6], m[7], m[8]].every(num)) { ko(`Catalogue : valeur non numérique pour le panneau « ${m[0]} »`); continue; }
    if (!(m[4] > m[5])) ko(`Panneau « ${m[0]} » : Voc ${m[4]} V ≤ Vmp ${m[5]} V`);
    if (!(m[6] > m[7])) ko(`Panneau « ${m[0]} » : Isc ${m[6]} A ≤ Imp ${m[7]} A`);
    const pmp = m[5] * m[7];
    if (Math.abs(pmp - m[3]) / m[3] > 0.06) ko(`Panneau « ${m[0]} » : Vmp × Imp = ${pmp.toFixed(0)} W pour ${m[3]} Wc annoncés`);
    if (!(m[8] < 0 && m[8] > -0.006)) ko(`Panneau « ${m[0]} » : coefficient Voc incorrect (${m[8]})`);
}

// ---------- 4. projets types sur tout le catalogue
const byVoc = [...PANELS].sort((a, b) => a[4] - b[4]), byIsc = [...PANELS].sort((a, b) => a[6] - b[6]);
const panSample = [...new Set([PANELS[0], byVoc[0], byVoc[byVoc.length - 1], byIsc[byIsc.length - 1], byIsc[0]])];
const configs = [];
for (const h of CAT.hyb) for (const p of panSample) for (const nmod of [0, 8, 12, 18])
    configs.push({ lab: `${h[0]} · ${p[0]} · ${nmod ? nmod + " panneaux" : "auto"}`, f: (S) => { S.marque = h[1]; S.mode = "Hybride"; S.invForce = h[0]; setMod(S, p); if (nmod) S.imp = { on: true, nmod, ninv: 1, nbat: 2 }; } });
for (const m of CAT.mppt) for (const p of panSample) for (const nmod of [0, 8, 12])
    configs.push({ lab: `Victron + ${m[0]} · ${p[0]} · ${nmod || "auto"}`, f: (S) => { S.mppt = m[0]; setMod(S, p); if (nmod) S.imp = { on: true, nmod, ninv: 1, nbat: 4 }; } });

// schéma téléphone : autant de régulateurs, de chaînes et de batteries que dans le calcul, un circuit par entrée MPPT, câble commun assez gros
function verifSchema(L, R, svg, mob) {
    const nb = (re) => (svg.match(re) || []).length;
    if (R.NMPPT >= 2 && !mob.includes(`${R.NMPPT} circuits séparés`)) ko(`${L} : le schéma téléphone ne montre pas ${R.NMPPT} circuits séparés`);
    if (R.NMPPT < 2 && !mob.includes("câble principal PV")) ko(`${L} : une seule entrée MPPT mais pas de câble principal PV`);
    if (R.NMPPT >= 2 && mob.includes("câble principal PV")) ko(`${L} : plusieurs MPPT réunis sur un seul câble principal PV`);
    const reg = nb(/class="reg"/g), nd = +((mob.match(/\(⋯ (\d+) MPPT non/) || [])[1] || 0);
    if (R.ISVIC && reg + nd !== R.NMPPT) ko(`${L} : ${reg} régulateur(s) dessiné(s) pour ${R.NMPPT} calculé(s)`);
    if (R.ISVIC && R.NMPPT <= 6 && nd) ko(`${L} : régulateurs non dessinés alors qu'il y a la place`);
    const bat = nb(/class="bat"/g), nr = +((mob.match(/\(⋯ (\d+) branche/) || [])[1] || 0), parBr = R.NSER <= 4 ? R.NSER || 1 : 1;
    if (bat / parBr + nr !== (R.NPAR || 1)) ko(`${L} : ${bat / parBr} branche(s) de batteries dessinée(s) pour ${R.NPAR} calculée(s)`);
    const mods = nb(/width="22" height="26"/g) / Math.min(R.NS || 1, 2), ch = [...mob.matchAll(/(\d+) ch\. /g)].reduce((a, m) => a + +m[1], 0);
    if (ch ? !nd && ch !== R.NSTR : mods !== R.NSTR) ko(`${L} : ${ch || mods} chaîne(s) dessinée(s) pour ${R.NSTR} calculée(s)`);
    const c = R.CPM, Ich = R.STRMPPT * R.cables[2].I;
    if (c && c.sec) { const iz = c.cab ? (c.cab.par || 1) * cabIz(c.cab.a / (c.cab.par || 1)) : c.iz; if (iz < Ich - 0.01) ko(`${L} : câble coffret DC → MPPT (Iz ${Math.round(iz)} A) trop petit pour ${Ich.toFixed(0)} A`); if (!mob.includes(c.secT + " mm²")) ko(`${L} : section du câble vers le MPPT absente du schéma`); }
    else if (R.chkString && R.chkHyb !== false && !R.ISCBAD) ko(`${L} : aucune section pour la liaison coffret DC → MPPT (${Ich.toFixed(0)} A)`);
}

// protection générale des batteries : elle supporte la décharge de tous les onduleurs ET la charge de tous les régulateurs
function verifBat(L, R, S) {
    const dch = S.imp ? Math.min(R.IDCTOT, R.IDCADM) : R.IDCTOT, ch = R.ISVIC ? Math.min(R.ICHADM, R.NREG * R.MPPTI) : R.ICHSET, c = R.CBT, I = Math.max(dch, ch), sep = R.ISVIC || R.NINV > 1;
    if (!c) return ko(`${L} : pas de liaison générale batteries`);
    const nb = sep ? c.n : 1;
    if (c.fuse == null || c.sec == null) { if (I / Math.max(1, R.NPAR) < 380) ko(`${L} : pas de fusible ou de câble général batteries pour ${Math.round(I)} A`); return; }
    if (nb * c.fuse < 1.25 * I - 0.01) ko(`${L} : fusible batteries ${nb} × ${c.fuse} A trop petit pour ${Math.round(I)} A (décharge ${Math.round(dch)} A, charge ${Math.round(ch)} A)`);
    if (c.iz < c.fuse - 0.01) ko(`${L} : câble batteries ${c.secT} (Iz ${Math.round(c.iz)} A) non protégé par ${c.fuse} A`);
    if (nb > Math.max(1, R.NPAR)) ko(`${L} : ${nb} circuits batteries pour ${R.NPAR} branche(s)`);
    const q = (k) => (R.devis.find((d) => d.k === k) || {}).qc || 0;
    if (sep && (q("cbatg") <= 0 || (!R.BATDJONLY && q("fbatg") !== c.n))) ko(`${L} : protection ou câble général batteries absent du devis`);
    if (R.STRMPPT > 1 && q("cpvm") < 2 * R.NMPPT * Math.min(S.lmppt, S.lpv)) ko(`${L} : câble coffret DC → MPPT absent du devis`);
}

let n = 0, nSvg = 0;
for (const c of configs) {
    const S = defaults(); c.f(S);
    let R;
    try { R = compute(S); } catch (e) { ko(`${c.lab} : le calcul plante (${e.message})`); continue; }
    n++;
    const L = c.lab;
    // tensions : jamais de dépassement non signalé
    if (R.chkString && R.VOCSTR > R.MPPTV + 1e-6) ko(`${L} : ${R.NS} panneaux en série = ${Math.round(R.VOCSTR)} V à froid > ${Math.round(R.MPPTV)} V max, sans alerte`);
    if (R.chkString && R.NS * R.VMPC < R.VMIN - 1e-6) ko(`${L} : tension MPPT à chaud ${Math.round(R.NS * R.VMPC)} V < minimum ${Math.round(R.VMIN)} V, sans alerte`);
    if (!(R.UCPV >= 1.2 * R.VOCSTR - 1e-6) && R.VOCSTR * 1.2 <= Math.max(...CAT.ucpv)) ko(`${L} : protections DC ${R.UCPV} V < 1,2 × Voc (${Math.round(1.2 * R.VOCSTR)} V)`);
    // MPPT
    if (!(R.NMPPT >= 1) || !(R.STRMPPT >= 1)) ko(`${L} : nombre de MPPT incohérent (NMPPT ${R.NMPPT}, strings/MPPT ${R.STRMPPT})`);
    if (R.STRMPPT !== Math.ceil(R.NSTR / R.NMPPT)) ko(`${L} : strings par MPPT ${R.STRMPPT} ≠ ⌈${R.NSTR}/${R.NMPPT}⌉`);
    if (!R.ISVIC && R.chkHyb && R.NMPPT > R.NINV * R.H.nmp) ko(`${L} : ${R.NMPPT} entrées MPPT utilisées pour ${R.NINV * R.H.nmp} disponibles, sans alerte`);
    if (!R.ISVIC && R.chkHyb && R.NSTR >= 2 && R.NINV * R.H.nmp >= 2 && R.NMPPT < Math.min(R.NSTR, R.NINV * R.H.nmp)) ko(`${L} : strings en parallèle sur un MPPT alors que des entrées restent libres`);
    if (!R.ISCBAD && R.STRMPPT * S.mod.isc > R.MPPTISC * 1.0001 && R.chkHyb !== false && R.chkString) ko(`${L} : ${R.STRMPPT} string(s) × ${S.mod.isc} A > ${R.MPPTISC} A admis par entrée MPPT, sans alerte`);
    // câbles : NF C 15-100 – le câble doit supporter le calibre de sa protection (IB ≤ In ≤ Iz)
    for (const cb of R.cables || []) {
        if (!(cb.n > 0)) continue;
        if (cb.sec == null) { if (cb.nom.startsWith("Batterie") && cb.fuse <= 400 && cb.G < 100) ko(`${L} : aucune section proposée pour « ${cb.nom} » (${cb.I.toFixed(0)} A)`); continue; }
        const prot = cb.nom.startsWith("Onduleur") ? R.DJAC : cb.fuse;
        // courant admissible recalculé ici, indépendamment du moteur
        const iz = cb.cab ? (cb.cab.par || 1) * cabIz(cb.cab.a / (cb.cab.par || 1)) : (CAT.secs.find((x) => x[0] === cb.sec) || [])[1];
        if (!(iz > 0)) ko(`${L} : câble « ${cb.nom} » sans courant admissible connu`);
        else if (prot > iz + 0.01) ko(`${L} : câble « ${cb.nom} » ${cb.secT} (Iz ${Math.round(iz)} A) protégé par ${prot} A : le câble n'est pas protégé`);
        if (cb.prot === "str") { if (iz < cb.I - 0.01) ko(`${L} : câble « ${cb.nom} » trop petit`); continue; } // protégé par les fusibles de string
        if (prot < cb.I - 0.01) ko(`${L} : câble « ${cb.nom} » : protection ${prot} A inférieure au courant ${cb.I.toFixed(1)} A`);
    }
    verifBat(L, R, S);
    // schémas : un projet sur 4, et un sur 2 quand il y a plusieurs MPPT (temps d'exécution)
    if (n % 4 && !(R.NMPPT >= 2 && n % 2 === 0)) continue;
    nSvg++;
    let mob, pdf;
    try { mob = txt(unifilaireMobileSVG(R, S)); } catch (e) { ko(`${L} : le schéma téléphone plante (${e.message})`); continue; }
    // symbole de l'onduleur : trait assez foncé pour être visible sur fond blanc
    const ic = (unifilaireMobileSVG(R, S).match(/width="44" height="34" fill="[^"]*" stroke="#(..)(..)(..)"/) || []).slice(1).map((x) => parseInt(x, 16));
    if (ic.length !== 3 || (0.3 * ic[0] + 0.59 * ic[1] + 0.11 * ic[2]) / 255 > 0.7) ko(`${L} : symbole de l'onduleur invisible sur le schéma téléphone`);
    try { pdf = txt(unifilaireSVG(R, S)); } catch (e) { ko(`${L} : le schéma PDF plante (${e.message})`); continue; }
    if (/undefined|NaN|null/.test(mob)) ko(`${L} : « undefined », « NaN » ou « null » affiché dans le schéma téléphone`);
    if (/undefined|NaN/.test(pdf)) ko(`${L} : « undefined » ou « NaN » affiché dans le schéma PDF`);
    verifSchema(L, R, unifilaireMobileSVG(R, S), mob);
    if ((R.STRMPPT >= 3) === pdf.includes("non requis")) ko(`${L} : schéma PDF – mention des fusibles gPV incohérente avec ${R.STRMPPT} string(s) par MPPT`);
    if (!pdf.includes(`Sectionneur DC × ${R.NMPPT}`)) ko(`${L} : schéma PDF – nombre de sectionneurs DC ≠ ${R.NMPPT}`);
}

// ---------- 4 octies. parcs importants : 1 à 20 branches de batteries, 1 à 12 régulateurs ; cas signalé le 26/12/2026 (3 régulateurs, 11 batteries, 24 panneaux)
{
    let nP = 0;
    for (const tech of ["Lithium LiFePO4", "Plomb AGM", "Plomb OPzS / OPzV"]) for (const m of CAT.mppt) for (const [nmod, nbat] of [[24, 11], [12, 4], [36, 16], [60, 24], [90, 48]]) for (const c2 of ["Non", "Oui"]) {
        const S = defaults(); S.battech = tech; if (tech !== "Lithium LiFePO4") S.batSel = "auto"; S.mppt = m[0]; S.champ2 = c2; S.imp = { on: true, nmod, ninv: 1, nbat };
        const L = `Parc · ${tech} · ${m[0]} · ${nmod} panneaux · ${nbat} batteries · 2 champs ${c2}`;
        let R, svg; try { R = compute(S); svg = unifilaireMobileSVG(R, S); } catch (e) { ko(`${L} : plante (${e.message})`); continue; }
        nP++; if (/undefined|NaN/.test(svg)) ko(`${L} : valeur manquante dans le schéma`); verifSchema(L, R, svg, txt(svg)); verifBat(L, R, S);
        if (!txt(svg).includes(`Fusible ${R.CBT && R.CBT.fuse} A + sect.`) && R.CBT && R.CBT.fuse) ko(`${L} : calibre général batteries absent du schéma`);
        if (!/class="finv"/.test(svg)) ko(`${L} : protection de l'onduleur absente du schéma`);
    }
    for (const ninv of [2, 3, 6]) for (const mq of ["Victron Energy", "Deye", "Growatt"]) for (const pb of ["Fusible", "Disjoncteur DC"]) for (const gr of ["Non", "Oui"]) {
        const S = defaults(); Object.assign(S, { marque: mq, protbat: pb, groupe: gr, imp: { on: true, nmod: 30 * ninv, ninv, nbat: 12 * ninv } });
        const R = compute(S), svg = unifilaireMobileSVG(R, S), L = `${ninv} onduleurs ${mq} · ${pb} · groupe ${gr}`; nP++; verifBat(L, R, S); if (/undefined|NaN/.test(svg)) ko(`${L} : valeur manquante`); verifSchema(L, R, svg, txt(svg));
    }
    const S = defaults(); S.imp = { on: true, nmod: 24, ninv: 1, nbat: 11 }; const R = compute(S), svg = unifilaireMobileSVG(R, S);
    if (R.NREG !== 3 || (svg.match(/class="reg"/g) || []).length !== 3 || (svg.match(/class="bat"/g) || []).length !== 11) ko("Cas du 26/12/2026 : 3 régulateurs et 11 batteries attendus sur le schéma");
    if (!R.CBT || R.CBT.fuse !== 355 || !txt(svg).includes("Fusible 355 A")) ko(`Cas du 26/12/2026 : fusible général batteries de 355 A attendu (charge 3 × 85 = 255 A)`);
    console.log(`${nP} parcs importants contrôlés`);
}

// ---------- 4 sexies. deux champs PV d'orientations différentes : jamais en parallèle, énergie suffisante, un seul champ inchangé
{
    let nD = 0;
    const hyb = CAT.hyb.filter((x, i) => i % 4 === 0 || x[10] === 1 && i % 2 === 0), parts = [0.1, 0.3, 0.5, 0.7, 0.9];
    const cas = [...hyb.map((h) => [h[0], (S) => { S.marque = h[1]; S.invForce = h[0]; S.phases = h[2] === "Tri" ? "Triphasé" : "Monophasé"; }]), ...CAT.mppt.map((m) => ["Victron " + m[0], (S) => { S.mppt = m[0]; }]), ["Victron auto", () => {}]];
    for (const [nom, f] of cas) for (const part of parts) for (const imp of [0, 7, 14]) for (const ns of imp ? [0] : [0, 3]) {
        const S = defaults(); f(S); Object.assign(S, { champ2: "Oui", part2: part, az: -90, az2: 90, tilt2: 20, ombr2: 0.1, nsForce: ns }); if (imp) S.imp = { on: true, nmod: imp, ninv: 1, nbat: 4 };
        const L = `Deux champs · ${nom} · ${part * 100} % · ${imp || "auto"} · série ${ns}`;
        let R, mob, pdf; try { R = compute(S); mob = txt(unifilaireMobileSVG(R, S)); pdf = txt(unifilaireSVG(R, S)); } catch (e) { ko(`${L} : plante (${e.message})`); continue; }
        nD++;
        if (/undefined|NaN|null/.test(mob) || /undefined|NaN/.test(pdf) || R.checks.some((c) => /undefined|NaN/.test(c[1]))) ko(`${L} : valeur manquante affichée`);
        if (!(R.NSTR2 > 0)) { if (!R.checks.some((c) => c[0] === "ko" && /au moins deux strings/.test(c[1]))) ko(`${L} : pas de second champ, sans alerte`); continue; }
        const a = R.NSTR - R.NSTR2, b = R.NSTR2, ma = R.NMPPT - R.NMPPT2, mb = R.NMPPT2;
        if (!(a >= 1 && ma >= 1 && mb >= 1 && ma <= a && mb <= b)) ko(`${L} : répartition incohérente (${a}+${b} strings, ${ma}+${mb} MPPT)`);
        if (R.STRMPPT !== Math.max(Math.ceil(a / ma), Math.ceil(b / mb))) ko(`${L} : strings par MPPT ${R.STRMPPT} incorrect pour ${a}/${ma} et ${b}/${mb}`);
        if (!R.ISCBAD && R.STRMPPT * S.mod.isc > R.MPPTISC * 1.0001 && R.chkHyb) ko(`${L} : courant par entrée MPPT dépassé sans alerte`);
        if (!R.ISVIC && R.chkHyb && R.NMPPT > R.NINV * R.H.nmp) ko(`${L} : plus d'entrées utilisées que disponibles`);
        if (!R.ISVIC && R.NINV * R.H.nmp < 2 && R.chkHyb) ko(`${L} : deux orientations sur une seule entrée MPPT, sans alerte`);
        const fc = (a * R.FC1 + b * R.FC2) / R.NSTR;
        if (Math.abs(fc - R.FCHAMP) > 1e-9 || Math.abs(R.PRODJ - R.PPVINST * R.HSP * S.kpvloss * R.FTEMP * fc * S.etamppt * S.etacab) > 0.01) ko(`${L} : production non pondérée par les deux orientations`);
        if (!imp && !ns && R.COUV < S.marge - 0.02 && R.chkString) ko(`${L} : champ insuffisant (couverture ${(R.COUV * 100).toFixed(0)} %)`);
        if (!mob.includes("Champ 1") || !mob.includes("Champ 2") || mob.includes("câble principal PV")) ko(`${L} : le schéma téléphone ne sépare pas les deux champs`);
        if (!pdf.includes(`champ 2 (bleu clair) : ${b} str.`)) ko(`${L} : second champ absent du schéma PDF`);
    }
    // sans second champ, les réglages du champ 2 ne changent rien
    for (const mq of ["Victron Energy", "Deye", "Growatt"]) {
        const A = defaults(), B = defaults(); A.marque = B.marque = mq; Object.assign(B, { champ2: "Non", part2: 0.8, tilt2: 60, az2: 180, ombr2: 0.5 });
        const x = compute(A), y = compute(B); for (const k of ["NMOD", "NSTR", "NMPPT", "PRODAN", "TOTTTC"]) if (x[k] !== y[k]) ko(`${mq} : ${k} change alors que le second champ est désactivé`);
    }
    // l'importation du programme Excel garde le second champ (Paramètres §11)
    for (const k of ["num(114, 0)", "num(115,", "num(116,", "num(117,"]) if (!html.includes(k)) ko(`Importation Excel : second champ PV ignoré (${k})`);
    console.log(`${nD} projets à deux champs PV contrôlés`);
}

// ---------- 4 septies. fonctions reprises du programme Excel : charges essentielles, facteur d'utilisation, profil horaire, surface, circuits, réglages
{
    const { circuitsOf } = ctx.__E, near = (a, b, e) => Math.abs(a - b) <= (e || 1e-6) * Math.max(1, Math.abs(b));
    // facteur d'utilisation : 50 % sur 8 h = 100 % sur 4 h ; la puissance ne change pas
    { const A = defaults(), B = defaults(); A.loads.forEach((l) => (l.fu = 0.5)); B.loads.forEach((l) => { l.hj /= 2; l.hn /= 2; }); const a = compute(A), b = compute(B); if (!near(a.EAC, b.EAC) || !near(a.ENAC, b.ENAC) || a.PAC !== compute(defaults()).PAC || !near(a.TOTTTC, b.TOTTTC)) ko("Facteur d'utilisation : énergie ou puissance incorrecte"); }
    // charges essentielles : même résultat que si l'appareil non prioritaire était exclu
    { const A = defaults(), B = defaults(), C = defaults(); A.scen = "Essentielles"; [8, 9].forEach((i) => { A.loads[i].prio = "non"; B.loads[i].on = false; C.loads[i].prio = "non"; }); const a = compute(A), b = compute(B), c = compute(C), z = compute(defaults());
      for (const k of ["EAC", "PAC", "PPEAK", "NMOD", "NBAT", "TOTTTC"]) { if (a[k] !== b[k]) ko(`Charges essentielles : ${k} incorrect (${a[k]} au lieu de ${b[k]})`); if (c[k] !== z[k]) ko(`Scénario « toutes les charges » : ${k} modifié par la priorité`); }
      if (circuitsOf(a, A).cir.some((x) => x.it.some((l) => l.prio === "non"))) ko("Charges essentielles : un appareil écarté reste dans les circuits"); }
    // profil horaire : mêmes totaux de jour et de nuit, simulation différente
    { const A = defaults(); A.prof = Array.from({ length: 24 }, (_, h) => (h >= 18 && h < 22 ? 3 : 1)); const a = compute(A), z = compute(defaults()), sum = (R) => R.sim.slice(24).reduce((x, y) => x + y.c, 0), jour = (R) => R.sim.slice(24).filter((y) => y.pv > 0).reduce((x, y) => x + y.c, 0);
      if (!near(sum(a), sum(z)) || !near(jour(a), jour(z))) ko("Profil horaire : les totaux de jour ou de nuit changent"); if (near(a.sim[43].c, z.sim[43].c)) ko("Profil horaire : sans effet sur la simulation"); if (a.TOTTTC !== z.TOTTTC) ko("Profil horaire : le devis change");
      A.prof = Array(24).fill(0); const n = compute(A); if (!n.sim.every((x) => num(x.c) && num(x.soc)) || !near(sum(n), sum(z))) ko("Profil horaire à zéro : simulation incorrecte"); }
    // surface : valeurs du programme Excel v1.6 (12 m × 8 m, module 2,278 × 1,134 m, écart 2 cm → 30 en portrait, 30 en paysage)
    { const S = defaults(); Object.assign(S, { surfL: 12, surfW: 8, modSel: "perso" }); let R = compute(S); if (!R.SURF || R.SURF.P.max !== 30 || R.SURF.Y.max !== 30) ko(`Surface : ${R.SURF && R.SURF.P.max} / ${R.SURF && R.SURF.Y.max} panneaux au lieu de 30 / 30`);
      S.surfL = 4; R = compute(S); if (R.SURF.ok || !R.checks.some((c) => c[0] === "ko" && /Surface insuffisante/.test(c[1]))) ko("Surface trop petite : pas d'alerte");
      Object.assign(S, { surfL: 12, surfT: "plat", tilt: 30 }); R = compute(S); if (!(R.SURF.pas > 2.278 * Math.cos(Math.PI / 6))) ko("Toit plat : les rangées se font de l'ombre"); }
    // circuits : longueur maximale du programme Excel (climatiseur 1 700 W, 2,5 mm²) et section augmentée si le circuit est long
    { const S = defaults(), R = compute(S), C = circuitsOf(R, S).cir, c = C.find((x) => x.id === "Climatiseur salon (18 000 BTU)"), th = (0.05 - R.cables[3].du) * 230 * 2.5 / (2 * S.rho * 1700 / (230 * 0.9)); if (!c || Math.abs(c.Lmax - th) > 0.11) ko(`Circuits : longueur maximale ${c && c.Lmax} m au lieu de ${th.toFixed(1)} m`);
      const LONG = {}; C.forEach((x) => (LONG[x.id] = x.Lmax + 20)); S.clen = LONG; const R2 = compute(S), D = circuitsOf(R2, S).cir; if (!D.some((x) => x.up) || D.some((x) => x.ok && x.L > x.Lmax)) ko("Circuits longs : section non augmentée"); if (!R2.checks.some((x) => /Circuits? (longs|terminaux)/.test(x[1]))) ko("Circuits longs : pas de message");
      for (const x of D) { const iz = CAT.secs.find((q) => q[0] === x.sec)[1]; if (x.In > iz * 1.0001 && x.In <= 50) warns.push(`Circuit ${x.id} : ${x.In} A pour ${x.sec} mm² (Iz ${iz} A)`); if (x.up && !txt(unifilaireMobileSVG(R2, S)).includes(`${x.secT} mm²`)) ko("Circuits longs : section du schéma unifilaire différente"); } }
    // réglages : une profondeur de décharge plus faible donne plus de batteries ; une chute de tension plus faible ne donne jamais un câble plus petit
    { const A = defaults(); A.dodu = 0.5; if (!(compute(A).CAHREQ > compute(defaults()).CAHREQ * 1.5)) ko("Profondeur de décharge : réglage sans effet"); const B = defaults(); B.dupv = 0.01; B.dubat = 0.005; const b = compute(B), z = compute(defaults()); b.cables.forEach((c, i) => { if (c.sec && z.cables[i].sec && z.CABSYS === b.CABSYS && c.sec < z.cables[i].sec - 1e-9) ko("Chute de tension réduite : câble plus petit"); }); }
    // textes : 11 articles et 30 points, traduits dans les deux langues
    for (const [nom, cle] of [["CGV", 11], ["CK30", 30]]) { const b = (html.match(new RegExp(`const ${nom} = (\\[[\\s\\S]*?\\n?\\]);\\n`)) || [])[1], a = b ? vm.runInNewContext(b) : [], L = nom === "CGV" ? a.map((x) => x[1]) : a.flatMap((x) => x[1]); if (L.length !== cle) ko(`${nom} : ${L.length} textes au lieu de ${cle}`);
      for (const lg of ["I18N_EN", "I18N_SW"]) { const l = html.split("\n").find((x) => x.startsWith(`var ${lg} = `)), d = JSON.parse(l.slice(l.indexOf("{")).replace(/;\s*$/, "")).d; L.forEach((x) => { let i = 0; const k = x.replace(/(^|[^A-Za-zÀ-ÿ0-9_\-\/.,])(\d{1,3}(?:[   ]\d{3})+|\d+)(?![A-Za-zÀ-ÿ0-9_\-\/])/g, (m, p) => `${p}{${i++}}`); if (!d[k]) ko(`${lg} : texte non traduit « ${x.slice(0, 60)}… »`); }); } }
    for (const k of ['"Non prioritaire" ? "non"', "st.cvac = num(132", "st.surfL = num(122", 'book.sheet("Profil horaire")']) if (!html.includes(k)) ko(`Importation Excel incomplète (${k})`);
}

// ---------- 4 bis. câble du groupe électrogène : toujours affiché, protégé et conforme en chute de tension
{
    let nG = 0;
    for (const h of [null, ...CAT.hyb.filter((x, i) => i % 6 === 0 || /HESS-HY-S-12K/.test(x[0]))]) for (const mode of ["Autonome", "Hybride"]) for (const ph of ["Monophasé", "Triphasé"]) for (const lg of [5, 20, 60, undefined]) {
        const S = defaults(); if (h) { S.marque = h[1]; S.invForce = h[0]; } S.mode = mode; S.groupe = "Oui"; S.phases = ph; S.lgrp = lg;
        const L = `Groupe · ${h ? h[0] : "Victron"} · ${mode} · ${ph} · ${lg} m`;
        let R, mob, pdf;
        try { R = compute(S); mob = txt(unifilaireMobileSVG(R, S)); pdf = txt(unifilaireSVG(R, S)); } catch (e) { ko(`${L} : plante (${e.message})`); continue; }
        nG++;
        const c = R.CG;
        if (!c) { ko(`${L} : section du câble du groupe non calculée`); continue; }
        if (!mob.includes(c.txt)) ko(`${L} : section du câble du groupe absente du schéma téléphone`);
        if (!pdf.includes(c.txt)) ko(`${L} : section du câble du groupe absente du schéma PDF`);
        if (/undefined|NaN|null/.test(mob) || /undefined|NaN/.test(pdf)) ko(`${L} : valeur manquante affichée`);
        if (!c.sec) continue;
        const iz = CAT.secs.find((x) => x[0] === c.sec)[1], tri = ph === "Triphasé", ig = R.GKVA * 1000 / S.vac / (tri ? 3 : 1);
        if (iz < R.DJACIN || iz < ig) ko(`${L} : câble ${c.txt} (Iz ${iz} A) pour ${R.DJACIN} A / groupe ${ig.toFixed(1)} A`);
        if ((tri ? 1 : 2) * S.rho * (lg || 20) * ig / (c.sec * S.vac) > 0.03 + 1e-9) ko(`${L} : chute de tension du câble du groupe > 3 %`);
    }
    console.log(`${nG} projets avec groupe électrogène contrôlés`);
}

// ---------- 4 ter. réserve de vieillissement des batteries : décision MUPGLOBAL, identique dans le calcul et dans le texte affiché
for (const [tech, k] of [["Lithium LiFePO4", 1.1], ["Plomb AGM", 1.2], ["Plomb GEL", 1.2], ["Plomb OPzS / OPzV", 1.2]]) {
    const S = defaults(); S.battech = tech; S.batSel = "auto"; const R = compute(S), t = `×${k.toFixed(2).replace(".", ",")} ${tech.startsWith("Lithium") ? "lithium" : "plomb"}`;
    if (Math.abs(R.KVIEIL - k) > 1e-9) ko(`Batteries ${tech} : réserve de vieillissement ×${R.KVIEIL} au lieu de ×${k}`);
    if (!html.includes(`hint: "0 = automatique`) || !html.match(/hint: "0 = automatique[^"]*"/)[0].includes(t)) ko(`Batteries ${tech} : le texte de « Vieillissement batteries » n'annonce pas ${t}`);
}
for (const tech of ["Lithium LiFePO4", "Plomb AGM"]) { const S = defaults(); S.battech = tech; S.batSel = "auto"; S.kvieil = 1.35; if (compute(S).KVIEIL !== 1.35) ko(`Batteries ${tech} : la valeur de vieillissement saisie par l'utilisateur est ignorée`); }

// ---------- 5. version
const vj = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "version.json"), "utf8"));
const sw = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
const ab = (html.match(/const APP_BUILD = "(\d+)"/) || [])[1];
/* icônes : l'empreinte du contenu est dans le nom ; Chrome ne remplace l'icône installée que si l'adresse de l'image change */
{
  const F = require("fs"), P = require("path"), R = P.join(__dirname, ".."), sw = F.readFileSync(P.join(R, "sw.js"), "utf8");
  for (const i of JSON.parse(F.readFileSync(P.join(R, "manifest.webmanifest"), "utf8")).icons) {
    const h = (i.src.match(/\.([0-9a-f]{8})\.png$/) || [])[1], p = P.join(R, i.src);
    if (!F.existsSync(p) || h !== require("crypto").createHash("md5").update(F.readFileSync(p)).digest("hex").slice(0, 8)) ko(`Icône ${i.src} : le nom doit contenir l'empreinte du fichier`);
    if (!sw.includes(`"./${i.src}"`)) ko(`Icône ${i.src} absente de sw.js`);
  }
}
if (ab !== vj.build) ko(`Version : APP_BUILD ${ab} ≠ version.json ${vj.build}`);
if (!sw.includes(`mupglobal-pv-${vj.build}`)) ko(`Version : le cache de sw.js ne porte pas le numéro ${vj.build} (les clients ne recevraient pas la mise à jour)`);

// ---------- 5 ter. démarrage : la page enregistrée s'affiche sans attendre le réseau (avant le 29/12/2026 : jusqu'à 1,2 s d'attente à chaque ouverture)
{
  const L = {}, page = { ok: true, garde: 1 }, boite = { match: async (k) => (/index\.html$/.test(k.url || k) ? page : undefined), put: async () => {}, keys: async () => [] };
  const ctx = { URL, Promise, setTimeout, console, Request: class { constructor(u) { this.url = u; } }, location: { origin: "https://x.test" }, fetch: () => new Promise(() => {}),
    caches: { open: async () => boite, match: boite.match, keys: async () => [] },
    self: { registration: { scope: "https://x.test/pv/" }, addEventListener: (t, f) => { L[t] = f; }, skipWaiting() {}, clients: { claim() {} } } };
  vm.runInNewContext(sw, ctx);
  let rep = null; L.fetch({ request: { url: "https://x.test/pv/", method: "GET", mode: "navigate" }, respondWith: (p) => { rep = p; }, waitUntil() {} });
  global.demarrage = Promise.race([Promise.resolve(rep), new Promise((r) => setTimeout(() => r("attend"), 400))]);
  global.demarrage = global.demarrage.then((r) => { if (r !== page) ko("Démarrage : sw.js attend le réseau avant d'afficher la page enregistrée"); });
}

// ---------- 5 quater. listes : la valeur enregistrée ne doit jamais être le texte affiché (il est traduit)
for (const m of html.matchAll(/<option (?![^>]*value=)[^>]*>\$\{/g)) ko("Liste sans valeur fixe : le texte traduit serait enregistré dans le projet (" + html.slice(m.index - 90, m.index).replace(/\s+/g, " ") + ")");
for (const nm of ["I18N_EN", "I18N_SW"]) for (const k of ["Éclairage", "Informatique", "Audiovisuel", "Climatisation", "Froid & eau", "Autre", "Plomb AGM", "Plomb GEL", "Plomb OPzS / OPzV"]) {
    const l = html.split("\n").find((x) => x.startsWith(`var ${nm} =`)), v = (l.match(new RegExp('"' + k + '": ("[^"]*")')) || [])[1];
    if (!v || !html.includes(`${v}: "${k}"`)) ko(`FRV : la traduction ${nm} de « ${k} » (${v}) n'est pas reconnue dans les anciens projets`);
}

// ---------- 5 ter. traductions : chaque nom de case écrit dans l'application existe en anglais et en swahili
for (const nm of ["I18N_EN", "I18N_SW"]) {
    const l = html.split("\n").find((x) => x.startsWith(`var ${nm} =`)), d = JSON.parse(l.slice(l.indexOf("{")).trim().replace(/;$/, "")).d;
    const same = new Set(["Site", "Client", "Date", "Module", "Transport", "E-mail", "Voc", "Vmp", "Isc", "Imp", "RCCM", "cos φ"]);
    for (const m of html.matchAll(/<label for="[^"]*">([^<$`]*[a-zà-ÿ]{3}[^<$`]*)<\/label>/g)) {
        let i = 0; const k = m[1].trim(), kn = k.replace(/\d+(?:,\d+)?/g, () => `{${i++}}`);
        if (!(k in d) && !(kn in d) && !same.has(k)) ko(`Traduction ${nm} : la case « ${k} » n'est pas traduite`);
    }
}

// ---------- 5 bis. centre d'aide : une fiche, une vidéo et 3 images par rubrique ; rien de téléchargeable
{
    const root = path.join(__dirname, ".."), ex = (f) => fs.existsSync(path.join(root, f));
    const kAide = [...(html.match(/const AIDE_IV = (\{.*?\});/) || ["", "{}"])[1].matchAll(/"([a-z]+)":/g)].map((m) => m[1]);
    const vues = JSON.parse("[" + (html.match(/const SUBS = \[(.*?)\]/) || ["", ""])[1] + "]").filter((k) => !["fiab", "licinfo", "aide"].includes(k)).concat("res", "app", "par", "bud", "projets", "lic", "install");
    for (const k of vues) if (!kAide.includes(k)) ko(`Aide : la rubrique « ${k} » n'a pas de fiche ni de vidéo`);
    for (const k of kAide) {
        if (!ex(`aide/v/${k}.dat`)) ko(`Aide : vidéo « ${k} » absente`);
        for (const i of [1, 2, 3]) if (!ex(`aide/manuel/${k}${i}.webp`)) ko(`Aide : image ${i} de « ${k} » absente`);
    }
    // repères « case par case » : présents pour chaque vidéo, dans l'ordre et dans la durée
    const chs = JSON.parse((html.match(/const AIDE_CH = (\{.*?\});\n/) || ["", "{}"])[1]), fiches = JSON.parse((html.match(/const AIDE = (\[.*?\]);\n/) || ["", "[]"])[1]);
    for (const a of fiches) {
        const L = chs[a[0]] || [];
        if (L.length < 5) ko(`Aide : la vidéo « ${a[0]} » n'a pas la liste de ses cases`);
        L.forEach((c, i) => { if (!(c[0] >= 0 && c[0] < a[7]) || (i && c[0] <= L[i - 1][0]) || !c[1]) ko(`Aide : repère « ${c[1]} » de « ${a[0]} » mal placé`); });
        if (!a[8] || !ex(a[8])) ko(`Aide : image de la vidéo « ${a[0]} » absente`);
    }
    // son des vidéos à 44 100 Hz au moins : à 22 050 Hz, certains téléphones lisent à une mauvaise vitesse
    const kV = (html.match(/AIDE_K = "(\w+)"/) || [])[1], iv = JSON.parse((html.match(/const AIDE_IV = (\{.*?\});/) || ["", "{}"])[1]);
    for (const k of kAide) if (ex(`aide/v/${k}.dat`)) {
        const c = require("crypto").createDecipheriv("aes-128-ctr", Buffer.from(kV, "hex"), Buffer.from(iv[k], "hex")), b = c.update(fs.readFileSync(path.join(root, `aide/v/${k}.dat`))), i = b.indexOf("mp4a");
        if (i < 0 || b.readUInt16BE(i + 28) < 44100) ko(`Aide : son de la vidéo « ${k} » à ${i < 0 ? "?" : b.readUInt16BE(i + 28)} Hz (44 100 Hz au moins)`);
    }
    // vidéos dans les autres langues : complètes, lisibles, mêmes cases que la vidéo française
    // manuel en anglais et en swahili : mêmes rubriques, mêmes étapes et mêmes images que le français ; aucun conseil en double
    const aT = JSON.parse((html.match(/const AIDE_T = (\{.*?\});\n/) || ["", "{}"])[1]);
    for (const f of fiches) if (new Set(f[5]).size !== f[5].length || new Set(f[4]).size !== f[4].length) ko(`Aide : phrase en double dans la fiche « ${f[0]} »`);
    for (const l of ["en", "sw"]) {
        if (!aT[l] || !aT[l].i || aT[l].i.o.length !== 7) { ko(`Aide : manuel « ${l} » absent`); continue; }
        for (const f of fiches) {
            const t = aT[l].t[f[0]];
            if (!t) { ko(`Aide : fiche « ${f[0]} » non traduite (${l})`); continue; }
            if (t[1].length !== f[4].length || t[2].length !== f[5].length || !!t[3] !== !!f[6] || t[4].length !== 3) ko(`Aide : la fiche « ${f[0]} » (${l}) ne correspond plus au français`);
            for (const i of [1, 2, 3]) if (!ex(`aide/manuel/${l}/${f[0]}${i}.webp`)) ko(`Aide : image ${i} de « ${f[0]} » absente (${l})`);
        }
    }
    const aX = JSON.parse((html.match(/const AIDE_X = (\{.*?\});\n/) || ["", "{}"])[1]);
    // 27/12/2026 : la vidéo « Licence » explique les prix, le paiement et le renouvellement, dans les trois langues
    for (const [l, r, w] of [["fr", chs.lic, ["Choisissez votre licence", "Mode de paiement", "Voir les prix et renouveler"]], ["en", aX.en && aX.en.lic[3], ["Choose your licence", "Payment method", "See prices and renew"]], ["sw", aX.sw && aX.sw.lic[3], ["Chagua leseni yako", "Njia ya malipo", "Ona bei na uhuishe"]]])
        for (const x of w) if (!(r || []).some((c) => c[1] === x)) ko(`Aide : la vidéo « Licence » (${l}) n'explique pas « ${x} »`);
    if (!aX.en) ko("Aide : les vidéos anglaises ont disparu");
    if (!aX.sw) ko("Aide : les vidéos swahili ont disparu");
    for (const l of Object.keys(aX)) for (const k of kAide) {
        const x = aX[l][k], f = path.join(root, `aide/v/${l}/${k}.dat`);
        if (!x || !fs.existsSync(f)) { ko(`Aide : vidéo « ${k} » absente en « ${l} »`); continue; }
        const c = require("crypto").createDecipheriv("aes-128-ctr", Buffer.from(kV, "hex"), Buffer.from(x[0], "hex")), b = c.update(fs.readFileSync(f)), i = b.indexOf("mp4a");
        if (b.toString("latin1", 4, 8) !== "ftyp" || i < 0 || b.readUInt16BE(i + 28) < 44100) ko(`Aide : vidéo « ${k} » (${l}) illisible ou son sous 44 100 Hz`);
        if (!ex(x[4])) ko(`Aide : image de la vidéo « ${k} » (${l}) absente`);
        x[3].forEach((c, i) => { if (!(c[0] >= 0 && c[0] < x[1]) || (i && c[0] <= x[3][i - 1][0]) || !c[1]) ko(`Aide : repère « ${c[1]} » de « ${k} » (${l}) mal placé`); });
        if (k !== "install" && x[3].length < (chs[k] || []).length) ko(`Aide : « ${k} » (${l}) explique ${x[3].length} cases, ${(chs[k] || []).length} en français`);
    }
    // ordinateur : le menu de gauche donne accès à toutes les rubriques du téléphone (décision du propriétaire, 26/12/2026)
    {
        const side = (html.match(/const SIDE = (\[\[.*?\]\]\]\]);/s) || [])[1] || "", list = (n) => [...((html.match(new RegExp(`const ${n} = \\[(.*?)\\];`, "s")) || [])[1] || "").matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
        const subs = list("SUBS").filter((k) => !["fiab", "licinfo"].includes(k));
        if (subs.length < 20) ko("Menu PC : liste des rubriques illisible");
        for (const k of ["res", "app", "par", "bud", "plus", ...subs]) if (!side.includes(`["${k}",`)) ko(`Menu PC : la rubrique « ${k} » du téléphone manque`);
    }
    // sigles et dates du devis : traduits en anglais et en swahili
    for (const l of ["EN", "SW"]) {
        const m = html.match(new RegExp(`var I18N_${l} = (\\{.*\\});?\\r?\\n`)), D = m ? JSON.parse(m[1]) : { d: {}, p: [] };
        for (const t of ["TVA {0} %", "TVA ({0} %)", "TRI", "{0} × Câble solaire", "Démo", "Les modifications sont désactivées.", "Relancer sur WhatsApp", "Fiabilité du réseau", "Inverseur de source", "Part de la nuit fournie par le réseau"]) if (!D.d[t]) ko(`Traduction ${l} absente : « ${t} »`);
        for (const t of ["8/9 conformes", "jusqu'au 24/01/2027", "Devis envoyé depuis le 26/12/2026", "Heures de SNEL la nuit", "Climatisation 76 %", "Coupure SNEL", "Réseau SNEL"]) if (!D.p.some((x) => new RegExp(x[0]).test(t))) ko(`Traduction ${l} absente : « ${t} »`);
    }
    // chaque case de la rubrique Projet doit être expliquée dans sa vidéo
    const nPar = new Set(html.slice(html.indexOf("function vPar()"), html.indexOf("function vBud()")).match(/fld\("[\w.]+"/g) || []).size;
    if (nPar > (chs.par || []).length) ko(`Aide : ${nPar} cases dans Projet, ${(chs.par || []).length} expliquées dans la vidéo`);
    const files = fs.readdirSync(root, { recursive: true }).map(String).filter((f) => !f.startsWith(".git"));
    for (const f of files) if (/\.(mp4|webm|mov|pdf)$/i.test(f)) ko(`Aide : « ${f} » est téléchargeable (vidéos et manuel : lecture seulement dans l'application)`);
    const bloc = html.slice(html.indexOf("function vAide()"), html.indexOf("function aideOpen("));
    if (/<a[^>]*\bdownload\b|Télécharger (le manuel|la vidéo)/.test(bloc + fs.readFileSync(path.join(root, "installer.html"), "utf8"))) ko("Aide : un bouton de téléchargement du manuel ou d'une vidéo est revenu");
}

// ---------- 5 quater. licences PC et téléphone séparées (décision du propriétaire, 26/12/2026)
{
    const src = html.slice(html.indexOf("const LIC_PC ="), html.indexOf("const licNo ="));
    const gen = (ua, platform, touch) => new Function("navigator", "ALPH", "crypto", src + ";return Array.from({length:3000},()=>newCode())")({ userAgent: ua, platform, maxTouchPoints: touch }, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", require("crypto").webcrypto);
    const pc = [["Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140", "Win32", 0], ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/140", "Win32", 10]], tel = [["Mozilla/5.0 (Linux; Android 14) Mobile", "Linux armv8l", 5], ["Mozilla/5.0 (X11; Linux x86_64) Chrome/140", "Linux armv8l", 5], ["Mozilla/5.0 (iPhone; CPU iPhone OS 18)", "iPhone", 5]];
    for (const x of pc) if (!gen(...x).every((c) => /^PC[A-HJ-NP-Z2-9]{6}$/.test(c))) ko("Licence : un ordinateur doit recevoir un code qui commence par PC");
    for (const x of tel) if (gen(...x).some((c) => c.startsWith("PC") || c.length !== 8)) ko("Licence : un téléphone ne doit jamais recevoir un code PC");
}

// ---------- 5 quinquies. photos gardées hors connexion : chaque image de img/list.json existe
for (const f of JSON.parse(fs.readFileSync(path.join(__dirname, "../img/list.json"), "utf8"))) if (!fs.existsSync(path.join(__dirname, "..", f))) ko(`Image absente : ${f} (img/list.json)`);
// photos affichées en grand (simulation) : assez de pixels pour que les écrits de l'appareil restent lisibles au zoom (26/12/2026)
for (const n of ["vi_m150", "vi_m250", "vi_m250s", "sk_lisun48", "deye_lp1_sg04", "deye_lp1_sg01", "deye_lp1_sg01_16", "deye_lp1_sg02", "deye_lp3_sg04", "deye_lp3_sg05", "sk_esun12", "sk_king", "sk_sunpolo", "sk_sunin1", "mu_ph11pro", "mu_pro2", "mu_lp15", "mu_exp", "f26_fla48300tg2", "f26_fla48314", "f26_flb48230", "f26_flb48280", "f26_fla48tg2", "f26_ivgmlp1", "f26_ivgmlp3", "f26_lpba48ol", "f26_trex", "f26_fla48", "vi_es2", "vi_quattro", "vi_m75", "vi_m100", "sr_asp", "sr_se16", "sr_eos10", "sr_hesp"]) {
    const f = (html.match(new RegExp(`"${n}": "(img/[^"]+)"`)) || [])[1], b = f && fs.existsSync(path.join(__dirname, "..", f)) ? fs.readFileSync(path.join(__dirname, "..", f)) : null;
    const w = b && b.toString("latin1", 12, 16) === "VP8X" ? 1 + b.readUIntLE(24, 3) : 0, h = w ? 1 + b.readUIntLE(27, 3) : 0;
    if (Math.max(w, h) < 360) ko(`Photo trop petite, écrits flous au zoom : ${n} (${w} × ${h})`);
}

// ---------- 5 sexies. synchronisation : adresse réelle, autorisée par la page, et rien d'envoyé en clair
{
    const u = (html.match(/const SY_URL = "([^"]*)"/) || [])[1] || "";
    if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(u)) ko("Synchronisation : adresse du serveur absente ou de test (" + u + ")");
    else if (!(html.match(/connect-src ([^;]*)/) || [])[1].includes(u)) ko("Synchronisation : serveur bloqué par la page (connect-src)");
    if (/service_role|sb_secret_/.test(html)) ko("Synchronisation : clé secrète du serveur dans l'application");
    if (!/b: j\.del \? "" : await syCrypt\(/.test(html)) ko("Synchronisation : les projets doivent être chiffrés avant l'envoi");
    // un appareil resté seul (chacun a affiché son propre code) ne doit jamais lire « À jour », et la case du code reste visible
    if (!/!syAutres\(\)\.length \? "Aucun autre appareil associé" : SY\.last \? "À jour"/.test(html)) ko("Synchronisation : un appareil seul ne doit pas afficher « À jour »");
    if ((html.match(/\$\{join\}/g) || []).length < 3) ko("Synchronisation : la case du code doit rester visible dans tous les cas");
}

// ---------- 5 septies. le programme Excel n'est plus vendu : l'application ne le propose plus (l'importation des anciennes études reste)
if (/(licence ou|schémas,) programme Excel/.test(html)) ko("Le programme Excel, retiré de la vente, est encore proposé dans l'application");
if (!html.includes("data-impx")) ko("L'importation des anciennes études Excel a disparu");

// ---------- 5 octies. grille des licences (acceptée par le propriétaire le 26/12/2026) : affichée dans la demande et envoyée dans le message
{
    const m = html.match(/const LIC_PRIX = (\[\[.*?\]\]);/);
    if (!m || m[1].replace(/\s/g, "") !== "[[34,39,59],[59,69,99],[92,109,161],[249,289,429]]") ko("Grille des licences différente de celle acceptée par le propriétaire");
    if (!html.includes("${licGrid()}${licPayForm()}${licReqForm()}")) ko("La grille des prix n'est plus dans la demande de licence");
    if (!html.includes('LIC_PAY = ["Airtel Money", "Compte bancaire Rawbank"]') || !html.includes("Paiement : ${LIC_PAY[")) ko("Le mode de paiement (Airtel Money ou Rawbank) manque dans la demande de licence");
    const rn = (html.match(/function renewMsg\(\) \{[\s\S]*?\n\}/) || [""])[0];
    if (!rn.includes("LIC_PRIX[c.d][c.v]") || !rn.includes("LIC_PAY[") || !html.includes("${licGrid()}${licPayForm()}<a class=\"btn gold\" id=\"lic-rn\"")) ko("La grille des prix ou le paiement manque dans le renouvellement");
    if (!/Prix : \$\{LIC_PRIX\[c\.d\]\[c\.v\]\} USD/.test(html)) ko("Le prix choisi n'est plus dans le message WhatsApp");
}

// ---------- 5 octies bis. code partenaire (29/12/2026) : case facultative dans la demande, présente dans le message, remplie par le lien « ?code= », absente du renouvellement
{
    const f = (n) => (html.match(new RegExp("function " + n + "\\(\\) \\{[\\s\\S]*?\\n\\}")) || [""])[0];
    if (!f("licReqForm").includes('id="lic-par"')) ko("Code partenaire : la case manque dans la demande de licence");
    if (!f("licReqMsg").includes("Code partenaire : ")) ko("Code partenaire : absent du message WhatsApp");
    if (f("renewMsg").includes("Code partenaire")) ko("Code partenaire : il ne concerne que la première licence, pas le renouvellement");
    if (!html.includes('new URLSearchParams(location.search).get("code")')) ko("Code partenaire : le lien ?code= ne remplit plus la case");
}

// ---------- 5 nonies. version Play Store (?play=1) : ni prix, ni paiement, ni lien d'achat ; la version ouverte par le lien garde ses prix
{
    if (!html.includes('sessionStorage.setItem("mupglobal_pv_play", "1")') || html.includes('localStorage.setItem("mupglobal_pv_play"')) ko("Play Store : le mode doit rester propre à la session, sinon la version ouverte par le lien perd ses prix");
    if (!html.includes('PLAY ? "" : `${licGrid()}${licPayForm()}${licReqForm()}')) ko("Play Store : la grille des prix est visible dans l'activation");
    if (!html.includes('${play ? "" : `${licGrid()}${licPayForm()}')) ko("Play Store : la grille des prix est visible dans le renouvellement");
    if (!html.includes('PLAY ? "Activer une clé" : "Acheter la licence"')) ko("Play Store : le bouton « Acheter la licence » est visible pendant l'essai");
    if (!/function vLicInfo\(\) \{\s*if \(PLAY\) return vLic\(\);/.test(html)) ko("Play Store : la page des tarifs est accessible");
    if (!html.includes('if (PLAY) for (const k of ["install", "lic"])')) ko("Play Store : l'aide montre encore les prix des licences");
    if (!html.includes("APP_NOTES.filter(playNote)") || !html.includes(".filter(playNote).slice(0, 5)")) ko("Play Store : les nouveautés parlent encore des prix");
}

// ---------- 5 decies. vue tournante du matériel : bouton présent partout, photos décrites existantes, face sans photo jamais présentée comme une photo
{
    if ((html.match(/\$\{v3dChip\((x\.)?ref\)\}/g) || []).length < 4) ko("Vue tournante : bouton « Tourner » absent du catalogue, de la fiche ou du choix en images");
    const m = html.match(/const V3D_Q = (\{[\s\S]*?\n\});/), Q = m ? vm.runInNewContext("(" + m[1] + ")") : null, im = new Set(fs.readdirSync(path.join(__dirname, "..", "img")).map((f) => f.split(".")[0]));
    if (!Q) ko("Vue tournante : table V3D_Q introuvable");
    for (const [k, q] of Object.entries(Q || {})) {
        if (!im.has(k)) ko(`Vue tournante : photo « ${k} » introuvable dans img/`);
        const c = (l, n) => Array.isArray(l) && l.length === n && l.every((v) => num(v) && v >= 0 && v <= 100);
        if (!c(q.f, 8) || (q.s && (!/^[LR]$/.test(q.s[0]) || !c(q.s.slice(1), 4))) || (q.t && !c(q.t, 4))) ko(`Vue tournante : position des faces incorrecte pour « ${k} »`);
        if (!/^(pv_|f26_pv)/.test(k) && !(q.a > 0.2 && q.a < 6 && q.d > 0.1 && q.d < 6)) ko(`Vue tournante : proportions incorrectes pour « ${k} »`);
    }
    if (!/function v3dX\(ph, ref\) \{ const x = ph && !ph\.approx && !ph\.user \?/.test(html)) ko("Vue tournante : les bornes d'un autre modèle ne doivent jamais être montrées comme celles de l'appareil");
    const X = (html.match(/const V3D_X = (\{[\s\S]*?\n\});/) || [])[1], liste = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "img", "list.json"), "utf8")));
    if (!X) ko("Vue tournante : table V3D_X introuvable");
    for (const [k, f] of Object.entries(X ? vm.runInNewContext("(" + X + ")") : {})) {
        if (f.m && ![...CAT.hyb, ...CAT.bat].some((c) => new RegExp(f.m).test(c[0]))) ko(`Vue tournante : aucun modèle du catalogue ne correspond à « ${f.m} » (${k})`);
        if (Object.keys(f).some((s) => !/^[bRLktpmdgonhzcsqer]$/.test(s))) ko(`Vue tournante : face inconnue pour « ${k} »`);
    }
    for (const [k, f] of Object.entries(X ? vm.runInNewContext("(" + X + ")") : {})) for (const p of Object.entries(f).filter(([s]) => /^[bRLkt]$/.test(s)).map(([, p]) => p)) if (!liste.has(p) || !fs.existsSync(path.join(__dirname, "..", p))) ko(`Vue tournante : vue « ${p} » (${k}) absente ou non gardée hors connexion`);
    // demande du propriétaire (30/12/2026) : de vraies photos du dessous pour les Deye, pas des dessins ; la légende suit le nombre de MPPT de la fiche
    {
        const vv = (html.match(/const V3D_V = (\[[\s\S]*?\n\]);/) || [])[1], V = vv ? vm.runInNewContext("(" + vv + ")") : [], x = X ? vm.runInNewContext("(" + X + ")") : {};
        for (const [re, f] of V) { if (!CAT.hyb.some((c) => new RegExp(re).test(c[0]))) ko(`Vue tournante : aucun modèle pour « ${re} » (V3D_V)`); if (!liste.has(f.b) || !fs.existsSync(path.join(__dirname, "..", f.b))) ko(`Vue tournante : photo « ${f.b} » absente ou non gardée hors connexion`); }
        for (const k of ["deye_lp3_sg04", "deye_lp1_sg04", "dq_sg03", "deye_sg05lp1", "gr_spf5", "gr_spf6", "gr_spe", "lx_sna", "lx_snapro", "so_eh1p", "so_eh3p"]) if (!x[k] || !x[k].b || x[k].n) ko(`Vue tournante : « ${k} » doit montrer une photo du dessous, pas un dessin`);
        for (const c of CAT.hyb.filter((c) => /^Deye SUN-(5|6|8)K-SG04LP3|^Deye SUN-(3|6)K-SG04LP1/.test(c[0]))) { const v = V.find((l) => new RegExp(l[0]).test(c[0])); if (!v || v[1].n) ko(`Vue tournante : « ${c[0]} » ne montre pas de photo de ses bornes`); else if ((/un MPPT/.test(v[2]) && c[10] !== 1) || (/PV1 et une/.test(v[2]) && c[10] !== 2)) ko(`Vue tournante : légende des entrées PV fausse pour « ${c[0]} »`); }
    }
    const ou = (html.match(/const V3_OU = (\{.*\});/) || [])[1];
    {
        const HV = vm.runInNewContext("(" + ((html.match(/const V3D_HD = (\{.*\});/) || [])[1] || "{}") + ")"), hd = JSON.parse(fs.readFileSync(path.join(__dirname, "../img/hd.json"), "utf8"));
        const dim = (f) => { const b = fs.readFileSync(path.join(__dirname, "..", f)); return b.toString("latin1", 12, 16) === "VP8X" ? [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)] : null; };
        if (!Object.keys(HV).length || !/im\.src = nh \|\| ph\.src/.test(html)) ko("Vue tournante : les photos HD ne sont plus utilisées");
        const BH = vm.runInNewContext("(" + ((html.match(/const V3D_BH = (\{.*\});/) || [])[1] || "{}") + ")"), vx = X ? vm.runInNewContext("(" + X + ")") : {};
        if (!/i\.src = g \|\| xk\[k\]/.test(html)) ko("Vue tournante : les bornes HD ne sont plus utilisées");
        for (const k of ["vm2_48_3", "vm2_48_5", "vm2_48_8", "vm2_48_10", "vm2_48_15", "vm2_24_5", "vm2_12_3", "vq2_24_5", "vq2_48_5", "ve_48_3", "ve_48_5", "ve_24_3"]) { const x = vx[k] || {}; if (!x.b || !BH[x.b]) ko(`Vue tournante : bornes HD de « ${k} » absentes`); if (!x.L || !x.R) ko(`Vue tournante : vrais côtés de « ${k} » absents`); }
        for (const k of ["vs75_10", "vs75_15", "vs100_15", "vs100_20", "vs100_30", "vs100_50", "vs150_35", "vs150_70", "vs250_70"]) if (!(vx[k] || {}).L || !vx[k].R) ko(`Vue tournante : vrais côtés du régulateur « ${k} » absents`);
        if ((vx.vs150_45 || {}).L) ko("Vue tournante : la photo Victron du côté gauche du 150/45 porte l'étiquette du 150/35 (35 A) : ne pas l'utiliser");
        for (const k of ["vm12_500", "vm12_800", "vm12_1200", "vm24_500", "vm24_800", "vm24_1200", "vm48_500", "vm48_800", "vm48_1200", "vm_2000", "vq_8", "vq_10", "vq_15"]) if (!HV[k]) ko(`Vue tournante : face HD de « ${k} » absente`);
        for (const k of ["vm12_500", "vm24_500", "vm48_500", "vm12_800", "vm24_800", "vm48_800", "vm_1600", "vm_2000"]) if (!vx[k] || !BH[vx[k].b]) ko(`Vue tournante : bornes HD de « ${k} » absentes`);
        for (const k of ["vq_8", "vq_10", "vq_15", "vm_2000"]) if (!vx[k] || !vx[k].L || !vx[k].R) ko(`Vue tournante : vrais côtés de « ${k} » absents`);
        for (const k of ["vl_12_100", "vl_12_200", "vl_12_330", "vl_24_200", "vl_ng48"]) if (!HV[k]) ko(`Vue tournante : face HD de la batterie « ${k} » absente`);
        for (const k of ["lx_gen3", "lx_genpro", "lx_gen2", "lx_sna2", "lx_snapro", "lx_trip2"]) if (!HV[k]) ko(`Vue tournante : face HD Luxpower « ${k} » absente`);
        { const s = vm.runInNewContext("(" + html.match(/const V3D_V = (\[[\s\S]*?\n\]);/)[1] + ")").find((l) => /SNA PRO/.test(l[0])); if (!s || !s[1].L) ko("Vue tournante : vrai côté gauche Luxpower « SNA PRO » absent"); }
        if (!html.includes("^(vl_|lx_trip2$)")) ko("Vue tournante : interrupteur Luxpower « TriP2 » en double");
        for (const [k, s] of [["lx_gen3", "LR"], ["lx_genpro", "R"], ["lx_sna2", "L"], ["lx_snapro", "L"], ["lx_trip2", "L"]]) for (const c of s) if (!vx[k] || !vx[k][c]) ko(`Vue tournante : vrai côté ${c} Luxpower « ${k} » absent`);
        /* bornes au dos : vraies photos, chargées, jamais remplacées par une couleur unie, jamais montrées pour un modèle non photographié */
        for (const [k, s] of [["f26_fla48", "Rk"], ["f26_fla48200", "LRk"], ["f26_fla48300", "Lk"], ["f26_fla48300tg2", "LRk"], ["f26_fla48tg2", "LRk"], ["f26_flb48230", "LRk"], ["f26_fls2", "LRk"], ["f26_fla48500tg2", "LRk"], ["f26_fla48314", "LRk"], ["f26_flb48230w", "LR"], ["f26_fla12100", "Lk"]]) for (const c of s) if (!vx[k] || !vx[k][c]) ko(`Vue tournante : vraie face ${c} de la batterie Felicity « ${k} » absente`);
        if (!html.includes("/^[bRLkt]$/.test(k)") || !html.includes("if (!m.photo.k) m.tex.k = v3dFlat(e)") || !html.includes('xd.k && !xd.b && !xd.q ? "k" : v3dOu(ph)')) ko("Vue tournante : le vrai dos des batteries n'est plus montré");
        for (const [k, n] of [["f26_fla48", "FLA48250 "], ["f26_fla48tg2", "FLA48500TG2 "]]) if (vx[k] && new RegExp(vx[k].m || "").test("Felicity " + n)) ko(`Vue tournante : photos d'un autre modèle montrées pour « ${n}»`);
        /* Risen Barq : valeurs des fiches officielles, façade HD, vrai côté gauche, jamais mis en parallèle ; bornes jamais empruntées à une autre marque */
        for (const [n, v] of [["STH6EA", "12400,6500,500,60,450,1,27,120"], ["STH8EA", "16000,8000,500,60,450,2,18,140"], ["STH10EA", "20000,10000,500,60,450,2,18,150"], ["STH12EA", "24000,11000,500,60,450,2,18,160"]]) { const h = CAT.hyb.find((c) => c[0] === "Risen " + n); if (!h || h.slice(5, 13).join() !== v) ko(`Risen ${n} : valeurs différentes de la fiche officielle`); }
        for (const k of ["ri_6", "ri_12"]) if (!HV[k] || !(vx[k] || {}).L || !vx[k].s) ko(`Vue tournante : vraies photos Risen « ${k} » absentes`);
        if (!html.includes("R.PARMAX = /^(Techfine GA|Risen STH)\\d/")) ko("Risen : la fiche interdit la mise en parallèle");
        /* Felicity 16 kW : fiche officielle IVGM16KLP1G1, anciens projets repris, vraies bornes et vrais côtés */
        const f16 = CAT.hyb.find((c) => c[0] === "Felicity IVGM16KLP1G1");
        if (!f16 || f16.slice(5, 13).join() !== "25600,20800,500,150,425,3,26,290") ko("Felicity IVGM16KLP1G1 : valeurs différentes de la fiche officielle");
        if (CAT.hyb.some((c) => c[0] === "Felicity IVGM16048") || !html.includes('HYB_ALIAS = { "Felicity IVGM16048": "Felicity IVGM16KLP1G1" }')) ko("Felicity IVGM16048 : les anciens projets ne sont plus repris");
        for (const c of "bLR") if (!vx.fe_16 || !vx.fe_16[c]) ko(`Vue tournante : vraie face ${c} du Felicity IVGM16KLP1G1 absente`);
        /* chaque batterie Felicity montre sa propre photo, jamais celle d'une autre puissance */
        for (const x of ['/Felicity FLA48500TG2/i, "f26_fla48500tg2"', '/Felicity FLB48230/i, "f26_flb48230w"', '/Felicity FLA12100 /i, "f26_fla12100"']) if (!html.includes(x)) ko(`Photo propre absente : ${x}`);
        if (!/const V3_OU = \{ t: [^,]*f26_fla12100/.test(html)) ko("Vue tournante : les bornes du dessus de la FLA12100 ne sont plus montrées");
        /* Pylontech : bornes à droite sur la Pelio et la Force L1 ; l'image de la notice Force L2 (D− sur la borne orange) se contredit et ne doit jamais être montrée */
        for (const k of ["py_pelio", "pl_l1"]) { const x = vx[k] || {}; if (!x.R || !x.r || !x.e) ko(`Vue tournante : vraies bornes Pylontech absentes pour « ${k} »`); if (!new RegExp(`R: [^,}]*[(|]${k}[|)]`).test(ou)) ko(`Vue tournante : bouton « Bornes (côté droit) » absent pour « ${k} »`); }
        if ((vx.pl_l2 || {}).R || (vx.pl_l2 || {}).L) ko("Vue tournante : panneau Force L2 montré alors que la notice se contredit sur la polarité");
        /* Felicity : vues officielles ; un dos sans bornes n'est jamais annoncé « Bornes (au dos) » ; celles de l'IVEM5048 ne sont pas montrées sur l'IVEM3024, plus petit */
        for (const [k, s] of [["f26_ivbm", "bLRk"], ["f26_trex3", "LRk"], ["f26_trex", "LR"], ["f26_ivem5048", "LRk"], ["f26_ivem8048", "k"], ["f26_ivgmlp3", "k"]]) for (const c of s) if (!vx[k] || !vx[k][c]) ko(`Vue tournante : vraie face ${c} de l'onduleur Felicity « ${k} » absente`);
        if ((vx.f26_ivbm || {}).n) ko("Vue tournante : le Felicity IVBM montre un dessin au lieu de ses vraies bornes");
        for (const k of ["f26_ivem5048", "f26_ivem8048"]) if (!(vx[k] || {}).q) ko(`Vue tournante : « Bornes (au dos) » annoncé à tort pour « ${k} »`);
        if (!(vx.f26_ivem5048 || {}).m || new RegExp(vx.f26_ivem5048.m).test("Felicity IVEM3024")) ko("Vue tournante : les vues de l'IVEM5048 sont montrées sur l'IVEM3024");
        /* Solis : vrais côtés et dos ; les L-PLUS de 3 à 6 kW, sans ventilateur, n'ont pas ceux des 8 à 10 kW */
        for (const k of ["so_eh1pk", "so_eh3p", "so_eh1p"]) if (!(vx[k] || {}).L || !(vx[k] || {}).k) ko(`Vue tournante : vrai côté ou vrai dos absent pour « ${k} »`);
        for (const [t, n] of [["EH1P(9|10)K-L-PLUS", 1], ["EH3P(8|10|12)K02", 1], ["EH1P(3|3\\\\.6|4\\\\.6|5|6)K-L-PLUS", 0]]) { const x = html.split("\n").find((q) => q.includes(`["^Solis S6-${t}"`)) || ""; if (!x || /_L[.]/.test(x) !== !!n) ko(`Vue tournante : vues du mauvais modèle Solis (${t})`); }
        /* Must PRO II 6 kW et ECO : vraies images redressées ; le PRO II 4 kW a un autre dessous */
        { const x = vx.mu_pro2 || {}, y = vx.mu_ecof || {}; if (!x.b || !x.L || !x.R || !x.m || new RegExp(x.m).test("Must PV18-4024 PRO II")) ko("Vue tournante : vues du Must PRO II 6 kW absentes ou montrées sur le 4 kW"); if (!y.b || !y.L || y.n || !y.m || new RegExp(y.m).test("Must PV18-6248 ECO")) ko("Vue tournante : vraies vues absentes pour les Must ECO, ou montrées sur le 6248"); }
        /* Deye 8K-SG01LP1 : vraies images ; le bouton « Bornes » reste dessous même quand le dos est connu */
        { const x = vx.deye_lp1_sg01 || {}; if (!x.b || !x.L || !x.k || x.n) ko("Vue tournante : vraies vues absentes pour le Deye SUN-8K-SG01LP1"); if ((vx.deye_lp1_sg02 || {}).b === x.b) ko("Vue tournante : le Deye 10K-SG02LP1 montre les bornes du 8K-SG01LP1"); }
        /* bornes sur le dessus : vraie face, bon bouton, et pièces du dessus effacées quand on la regarde */
        for (const k of ["dq_f5", "dq_f5p", "dq_f12", "dq_f16"]) { if (!vx[k] || !vx[k].t) ko(`Vue tournante : vraies bornes du dessus absentes pour « ${k} »`); if (!new RegExp(`const V3_OU = \\{ t: [^,]*[(|]${k}[|)]`).test(html)) ko(`Vue tournante : bouton « Bornes (dessus) » absent pour « ${k} »`); }
        for (const [k, f] of Object.entries(vx)) if (f.t && !(Array.isArray(f.p) && f.p.length > 1 && f.p.every((p) => p.length === 5 && p[0] < p[2] && p[1] < p[3] && p.every((v) => v >= 0 && v <= 1)))) ko(`Vue tournante : relief des bornes du dessus faux pour « ${k} »`);
        if (!html.includes('filter((p) => p.f !== "t"); m.pt =')) ko("Vue tournante : les bornes du dessus sont montrées en double");
        for (const k of Object.keys(vx).filter((k) => /^vs\d/.test(k))) if (!HV[k] || !BH[vx[k].b]) ko(`Vue tournante : face ou bornes HD du régulateur « ${k} » absentes`);
        for (const [n, f] of Object.entries(BH)) { const p = path.join(__dirname, "..", f); if (!hd.includes(f) || !fs.existsSync(p)) { ko(`Vue tournante : bornes HD « ${f} » absentes ou effacées à chaque mise à jour`); continue; } const b = fs.readFileSync(p); if (!Object.values(vx).some((x) => x.b === n)) ko(`Vue tournante : bornes HD « ${f} » jamais montrées`); if (b.toString("latin1", 12, 16) !== "VP8 " || (b.readUInt16LE(26) & 16383) !== 2048 || (b.readUInt16LE(28) & 16383) !== 1024) ko(`Vue tournante : bornes HD « ${f} » : taille incorrecte`); }
        for (const [k, f] of Object.entries(HV)) {
            const n = (html.match(new RegExp(`"${k}": "(img/[^"]+)"`)) || [])[1];
            if (!hd.includes(f) || !fs.existsSync(path.join(__dirname, "..", f))) { ko(`Vue tournante : photo HD de « ${k} » absente ou effacée à chaque mise à jour`); continue; }
            const A = dim(f), B = n && dim(n); if (!A || Math.max(...A) < 1100) ko(`Vue tournante : photo HD de « ${k} » trop petite`);
            if (A && B && Math.abs(A[0] / A[1] - B[0] / B[1]) > 0.004) ko(`Vue tournante : photo HD de « ${k} » déformée ou cadrée autrement`);
        }
    }
    /* bug du 30/12/2026 : l'interrupteur disparaissait de profil et flottait à côté du boîtier */
    {
        const P = html.slice(html.indexOf("function v3dPieces("), html.indexOf("/* construit les faces à partir de la photo */"));
        if (!html.includes("function v3dPieces(") || /l\.k === "x"[^;]{0,60}Math\.abs\(c\)[^;]*\) continue/.test(html)) ko("Vue tournante : une pièce de côté (interrupteur, patte, poignée) disparaît pendant la rotation");
        else {
            const res = vm.runInNewContext(P + `;(() => { const N = 512, D = new Uint8ClampedArray(N * N * 4), bx = [-0.3, -0.4, 1.3, 1.25], X = { width: N, height: N, data: D }, su = N / 1.6, sv = N / 1.65;
                const pose = (u0, u1, v0, v1) => { for (let y = Math.round((v0 + 0.4) * sv); y < (v1 + 0.4) * sv; y++) for (let x = Math.round((u0 + 0.3) * su); x < (u1 + 0.3) * su; x++) D[(y * N + x) * 4 + 3] = 255; };
                pose(-0.08, -0.015, 0.5, 0.58); pose(1.015, 1.09, 0.1, 0.2); pose(0.2, 0.4, 1.0, 1.02);
                const m = { bx }, O = v3dPieces(X, bx, 0.03, 0.015);
                return O.map((p) => { const V = v3dVolume(m, p, 0.6, 1, 0.35, 0.3, 0.5), g = (k) => V.filter((_, i) => i % 8 === k); return { f: p.f, x: [Math.min(...g(0)), Math.max(...g(0))], z: Math.max(...g(2)) - Math.min(...g(2)) }; }); })()`, {});
            const g = res.find((p) => p.f === "L"), d = res.find((p) => p.f === "R");
            const q = vm.runInNewContext(P + ';v3dLibre({ bx: [-0.3, -0.4, 1.3, 1.25], pcs: [{ f: "R", c: 357, d: 386 }] }, "R", [0.08, 0.4, 0.92, 0.95])', {});
            if (!(q[3] < 0.75 || q[1] > 0.85)) ko("Vue tournante : la plaque technique est cachée par une patte ou une poignée");
            if (res.length !== 2 || !g || !d) ko("Vue tournante : interrupteur ou patte de côté mal reconnu, ou trace d'ombre prise pour une pièce");
            else { if (g.x[1] < -0.3 || d.x[0] > 0.3) ko("Vue tournante : pièce de côté qui flotte, détachée du boîtier"); if (!(g.z > 0.03 && d.z > 0.03)) ko("Vue tournante : pièce de côté sans épaisseur, invisible de profil"); }
        }
    }
    if (!ou) ko("Vue tournante : face des bornes des batteries introuvable (V3_OU)");
    else for (const [f, re] of Object.entries(vm.runInNewContext("(" + ou + ")"))) for (const k of im) if (re.test(k)) { const q = (Q || {})[k]; if ((f === "t" && !(q && q.t) && !new RegExp(`\n    ${k}: \\{[^\n]*"t": "img/`).test(html)) || (/^[LR]$/.test(f) && !(q && q.s && q.s[0] === f) && !new RegExp(`\n    ${k}: \\{[^\n]*"${f}": "img/`).test(html))) ko(`Vue tournante : le bouton « Bornes » de « ${k} » mène à une face sans photo`); }
    for (const p of liste) if (!fs.existsSync(path.join(__dirname, "..", p))) ko(`Photo « ${p} » absente du dossier img/`);
    for (const m of html.matchAll(/"(img\/[a-z0-9_]+\.[0-9a-f]{8}\.webp)"/g)) if (!fs.existsSync(path.join(__dirname, "..", m[1]))) ko(`Photo « ${m[1]} » utilisée mais absente`);
    if (!html.includes("${v3dSpecs(F, ref)}") || !html.includes('f = m.plq = pv ? "k" : V3_OU.R.test(key) ? "L" : "R"')) ko("Vue tournante : la fiche technique doit rester visible pendant la rotation et sur le côté droit de l'appareil");
    { const P = (html.match(/const V3_PLQ = (\{[\s\S]*?\n\});/) || [])[1], x = X ? vm.runInNewContext("(" + X + ")") : {}, q = P ? vm.runInNewContext("(" + P + ")") : {}; for (const k of Object.keys(x)) if (x[k].R && !q[k]) ko(`Vue tournante : place de la plaque à préciser sur la photo du côté droit de « ${k} » (V3_PLQ)`); }
    if (!html.includes('"forme reconstituée, pas une photo"') || !html.includes('"fiche technique du catalogue, pas une photo"')) ko("Vue tournante : une face sans photo doit être signalée");
}

// ---------- 5 undecies. local technique du visuel : vraies photos, sans déformation ni débordement
{
    const a = html.indexOf("const VIS_AR ="), b = html.indexOf("function visTag(x, y, t)");
    if (a < 0 || b < a) ko("Visuel : dessin du local technique introuvable (visLocal)");
    else {
        const files = fs.readdirSync(path.join(__dirname, "..", "img")), cx = { VIS_DY: 216, DZI_INV: "i", DZI_MPPT: "m", visBadge: () => "", cur: null, prodImg: () => cx.cur };
        vm.createContext(cx);
        vm.runInContext(html.slice(a, b) + ";globalThis.V = { visLocal, VIS_AR, VIS_STK, IM: [VIS_GX, VIS_GXT, VIS_SHUNT] };", cx);
        const { visLocal, VIS_AR, VIS_STK, IM } = cx.V;
        for (const f of IM) if (!fs.existsSync(path.join(__dirname, "..", f))) ko(`Visuel : photo absente ${f}`);
        const keys = new Set([...html.matchAll(/"?(\w+)"?: ?"img\/(\w+)\.\w+\.(?:webp|png)"/g)].filter((m) => m[1] === m[2] && !/^(pv_|f26_pv|aide)/.test(m[1])).map((m) => m[1]));
        for (const k of keys) if (!VIS_AR[k]) ko(`Visuel : proportions de la photo « ${k} » absentes de VIS_AR (image déformée ou trop petite)`);
        for (const k of Object.keys(VIS_STK)) if (!VIS_AR[k] || !files.some((f) => f.startsWith(k + "."))) ko(`Visuel : photo empilée « ${k} » introuvable`);
        for (const k of keys) for (const vic of [true, false]) for (const n of [1, 2, 3, 5, 8, 16, 48, 120]) {
            cx.cur = { src: `img/${k}.x.webp` };
            const s = visLocal({ ISVIC: vic, INVMODEL: "x", MPPTSEL: "x", NINV: Math.min(n, 9), NMPPT: Math.min(n, 12), NBAT: n, BAT: { ref: "x", v: 48 }, BATDJONLY: n === 1, PBDJ: n % 2 === 0 }, { battech: "Lithium LiFePO4" }, "v1", true);
            if (/NaN|undefined|Infinity/.test(s)) ko(`Visuel : valeur incorrecte (${k}, ${n})`);
            for (const m of s.matchAll(/<image href="[^"]+" x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"/g)) { const [x, y, w, h] = m.slice(1).map(Number); if (x < 540 || x + w > 895 || y < 818 || y + h > 1135 || (y < 951 && y + h > 951)) { ko(`Visuel : matériel hors de sa place dans le local (${k}, ${n})`); break; } }
        }
    }
}

// ---------- 5 duodecies. bande défilante des nouveautés : chaque ligne montre une vraie photo du bon modèle
{
    const m = (html.match(/const BANDE_MAJ = (\[[\s\S]*?\n\]);/) || [])[1], X = (html.match(/const V3D_X = (\{[\s\S]*?\n\});/) || [])[1];
    if (!m || !html.includes('typeof bandes === "function" ? bandes()')) ko("Bande des nouveautés absente de l'écran Résultats");
    else {
        const L = vm.runInNewContext(m), refs = new Set([CAT.hyb, CAT.mppt, CAT.inv, CAT.bat, PANELS].flatMap((l) => l.map((x) => x[0])));
        for (const x of [...html.matchAll(/\{ t: "(?:prot|cab|acc)", f: "[^"]*", n: "([^"]*)"/g)]) refs.add(x[1]);
        for (const x of [...html.matchAll(/\["((?:H1Z2Z2-K|H07RN-F|PV Wire|Câble batterie)[^"]*)", "(?:pv|dc)"/g)]) refs.add(x[1]);
        if (L.length < 8 || L.length > 26) ko(`Bande des nouveautés : ${L.length} images (8 à 26 attendues)`);
        for (const [v, ref, g] of L) {
            if (!refs.has(ref)) ko(`Bande des nouveautés : « ${ref} » absent du catalogue`);
            if (!/^\d{12}$/.test(v) || v > ab || !["b", "p", "n", "a"].includes(g)) ko(`Bande des nouveautés : ligne incorrecte pour « ${ref} »`);
        }
        if (new Set(L.map((x) => x[1])).size !== L.length) ko("Bande des nouveautés : matériel en double");
    }
}

// ---------- 5 terdecies. bande des rubriques du projet : chaque carte ouvre une rubrique qui existe
{
    const b = html.slice(html.indexOf("function bandeRub()"), html.indexOf("function bandeDes(")), k = [...b.matchAll(/^        \["(\w+)", "/gm)].map((m) => m[1]);
    const V = ["res", "app", "par", "bud", "plus", ...JSON.parse((html.match(/const SUBS = (\[[^\]]*\])/) || [0, "[]"])[1])];
    if (k.length < 10) ko(`Bande des rubriques : ${k.length} cartes`);
    for (const x of k) if (!V.includes(x)) ko(`Bande des rubriques : la rubrique « ${x} » n'existe pas`);
}

// ---------- 5 terdecies. protections, câbles et accessoires : vraie photo présente et gardée hors connexion, ligne du devis existante, trois langues
{
    const A = [...html.matchAll(/^    \{ t: "(prot|cab|acc)", f: ("[^"]*"), n: ("[^"]*"), s: ("[^"]*"), r: ("[^"]*"), im: ([^,]+), c: "([^"]+)", k: (\[[^\]]*\])/gm)], liste = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, "../img/list.json"), "utf8")));
    if (A.length < 38) ko(`Accessoires : ${A.length} articles seulement`);
    if (new Set(A.map((m) => m[3])).size !== A.length) ko("Accessoires : nom en double");
    const num = new RegExp(html.match(/var I18N_NUM = \/(.*)\/g;/)[1], "g"), dic = ["EN", "SW"].map((l) => JSON.parse(html.match(new RegExp(`var I18N_${l} = (\\{.*\\});?\\r?\\n`))[1]).d);
    for (const m of A) {
        const im = m[6][0] === '"' ? JSON.parse(m[6]) : (html.match(new RegExp(m[6] + ' = "([^"]+)"')) || [])[1];
        if (!im || !liste.has(im) || !fs.existsSync(path.join(__dirname, "..", im))) ko(`Accessoires : photo absente pour ${m[3]}`);
        for (const k of JSON.parse(m[8])) if (!html.includes(`["${k}", L`)) ko(`Accessoires : ligne de devis « ${k} » inconnue (${m[3]})`);
        for (const x of [m[2], m[3], m[4], m[5]]) { let i = 0; const s = JSON.parse(x), k = s.replace(num, (z, p) => p + "{" + i++ + "}"); if (/^(Victron |\d+ A · )/.test(s) && !/[éèàô]| et | avec /.test(s)) continue; for (const d of dic) if (d[k] == null) ko(`Accessoires : texte non traduit « ${s} »`); }
    }
}

// ---------- 5 terdecies B. photos des appareils : chaque appareil proposé par l'application a la bonne photo, dans les trois langues
{
    const bl = html.slice(html.indexOf("const AP_IMG = "), html.indexOf("const AP_LIC = ")), AP = vm.runInNewContext(bl.replace(/const /g, "var ") + ";({ AP_IMG, AP_RULES })"), liste = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, "../img/list.json"), "utf8")));
    for (const [k, f] of Object.entries(AP.AP_IMG)) if (!liste.has(f) || !fs.existsSync(path.join(__dirname, "..", f))) ko(`Appareils : photo absente « ${k} »`);
    for (const [k] of AP.AP_RULES) if (k && !AP.AP_IMG[k]) ko(`Appareils : règle « ${k} » sans photo`);
    const qui = (n) => { const r = AP.AP_RULES.find((x) => x[1].test(n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase())); return r ? r[0] : ""; };
    // chaque photo peut tourner : une vue par appareil, fichiers présents et gardés hors connexion
    const TR = vm.runInNewContext("var o = " + html.slice(html.indexOf("const AP_TR = ") + 14, html.indexOf("const apFiles = ")).replace(/;\s*$/, "") + ";o");
    // photos détourées (transparence) et fond moyen : un appareil blanc ne doit pas se perdre dans un fond blanc
    const transp = (f) => { const b = fs.readFileSync(path.join(__dirname, "..", f)); return b.toString("latin1", 12, 16) === "VP8X" && (b[20] & 16) > 0; };
    for (const f of [...Object.values(AP.AP_IMG), ...Object.values(TR).filter((c) => c.m !== "b").map((c) => c.s)]) if (fs.existsSync(path.join(__dirname, "..", f)) && !transp(f)) ko(`Appareils : « ${f} » a un fond blanc, il faut la détourer`);
    if (/\.ic\.ap \{[^}]*background: #fff/.test(html)) ko("Appareils : fond blanc derrière les photos");
    // vidéo du propriétaire (30/12/2026) : une photo unique étirée en épaisseur se déforme et se dédouble en tournant ; il faut un vrai volume (APF)
    for (const [k, c] of Object.entries(TR)) { if (c.m === "r") ko(`Appareils : « ${k} » est une photo étirée, elle se déforme en tournant`); if (c.m === "g" && (!new RegExp(`\\n    ${k}\\(o\\) \\{`).test(html) || !Object.keys(c.R || {}).length || typeof c.v !== "string")) ko(`Appareils : volume « ${k} » incomplet (APF)`); }
    for (const k of Object.keys(AP.AP_IMG)) if (!TR[k]) ko(`Appareils : « ${k} » ne tourne pas (AP_TR)`);
    for (const [k, c] of Object.entries(TR)) { const F = Object.values(c).filter((x) => /^img\//.test(x)); if (!AP.AP_IMG[k] || !F.length) ko(`Appareils : vue tournante « ${k} » incomplète`); for (const x of F) if (!liste.has(x) || !fs.existsSync(path.join(__dirname, "..", x))) ko(`Appareils : fichier absent « ${x} »`); if (/[sp]/.test(c.m) && !(c.n > 1 && c.w && c.h && c.c)) ko(`Appareils : planche « ${k} » mal décrite`); }
    const ATT = { tv: ['Télé 42" chambre enfant', "Téléviseur LED 43\"", "LED TV 43\"", "TV ya LED 43\""], decodeur: ["Décodeur CANAL+ salon", "TV decoder", "Dekoda ya TV"], congelateur: ["Congélateur 386 L", "Freezer", "Friza"], frigo: ["Réfrigérateur à vaccins", "Refrigerator", "Jokofu"], vitrine: ["Réfrigérateur vitrine", "Display refrigerator", "Jokofu la maonyesho"], fontaine: ["Fontaine à eau (chaud/froid)", "Water dispenser (hot/cold)", "Kisambaza maji (moto/baridi)"], clim: ["Climatiseur salon (18 000 BTU)", "Air conditioner master bedroom", "Kiyoyozi sebuleni"], ventilo: ["Ventilateur", "Fan", "Feni"], ventpied: ["Ventilateur sur pied"], ventplaf: ["Ventilateur de plafond"], climmobile: ["Climatiseur mobile"], climfenetre: ["Climatiseur de fenêtre"], tube: ["Tube LED 18 W"], ampoule: ["Ampoule LED 10 W", "Éclairage intérieur (LED 10 W)", "Taa za darasa (LED 20 W)"], projecteur: ["Projecteur LED 50 W", "Éclairage extérieur (LED 20 W)", "Outdoor lighting (LED 20 W)", "Taa za nje (LED 20 W)"], laptop: ["Ordinateur portable", "Laptop", "Kompyuta mpakato"], pcfixe: ["PC", "Ordinateur fixe", "Till computer", "Kompyuta ya mezani"], routeur: ["Routeur Wi-Fi", "Wi-Fi router", "Ruta ya Wi-Fi"], pompe: ["Pompe à eau 0,75 kW", "Water pump", "Pampu ya maji"], fer: ["Fer à repasser", "Iron", "Pasi"], microonde: ["Micro-ondes", "Microwave", "Maikrowevu"], lavelinge: ["Machine à laver", "Washing machine", "Mashine ya kufulia"], chargeur: ["Chargeurs de téléphones", "Phone chargers", "Chaja za simu"], camera: ["Caméra de surveillance", "Security camera", "Kamera ya ulinzi"], imprimante: ["Imprimante laser", "Laser printer", "Printa ya leza"], videoproj: ["Vidéoprojecteur", "Video projector", "Projekta ya video"], concentrateur: ["Concentrateur d'oxygène", "Oxygen concentrator", "Mashine ya oksijeni"], autoclave: ["Stérilisateur (autoclave)"], microscope: ["Microscope", "Hadubini"], "": ["Enseigne lumineuse LED", "Lave-vaisselle", "Pompe à chaleur"] };
    for (const [k, L] of Object.entries(ATT)) for (const n of L) if (qui(n) !== k) ko(`Appareils : « ${n} » montre « ${qui(n) || "aucune photo"} » au lieu de « ${k || "aucune photo"} »`);
}

// ---------- 5 terdecies C. maison du client (30/12/2026) : aucun panneau perdu ni débordant, légende honnête, rien de repris de l'ancien client
{
    const a = html.indexOf("/*MAISON*/"), bl = html.slice(a, html.indexOf("</script>", a)), cx = { S: {}, R: {}, console };
    if (a < 0) ko("Maison : bloc introuvable");
    else {
        vm.createContext(cx);
        const cut = bl.slice(bl.indexOf("const MS_F ="), bl.indexOf("/* photo → pixels, sans détourage"));
        vm.runInContext('const tmIdeal = () => ({ az: 0, tilt: 12 }), tmDev = (a, i) => Math.round(Math.abs(((a - i + 540) % 360) - 180)), panSpec = () => ({ L: 2.28, W: 1.13 });' + cut + bl.slice(bl.indexOf("function msRatio("), bl.indexOf("const msFaible =")) + bl.slice(bl.indexOf("function msSurf("), bl.indexOf("async function msPoser(")) + ";globalThis.M = { msOf, msScene, msGrille, msSurf, msTient, msAutoPan, msRatio, msAsm };", cx);
        for (const toit of ["2", "2p", "4", "1", "0"]) for (const [L, l] of [[3, 3], [8, 6], [12, 9], [30, 14]]) for (const N of [1, 7, 20, 96]) for (const pan of ["", "f", "R", "k", "L"]) for (const n2 of [0, 4]) {
            Object.assign(cx.S, { tilt: 12, maison: { toit, L, l, pan, fo: 135 } }); Object.assign(cx.R, { NMOD: N, NS: 2, NSTR2: n2 && N > 6 ? 2 : 0 });
            const sc = cx.M.msScene(cx.M.msOf()), t = sc.pose.reduce((s, p) => s + p.n, 0) + sc.sol;
            if (t !== N || sc.sol < 0) ko(`Maison : ${t} panneaux dessinés au lieu de ${N} (toit ${toit}, ${L} × ${l} m)`);
        }
        for (const ins of [0, 0.94]) for (const [w, u] of [[13, 5.3], [9, 4], [3, 2]]) for (const [x, v, pw, ph] of cx.M.msGrille(40, w, u, ins, 2.28, 1.13).r) if (v < 0.29 || v + ph > u - 0.29 || Math.max(-x, x + pw) > w / 2 - 0.29 - ins * (v + ph) + 0.02) ko("Maison : un panneau dépasse du toit");
        // pose au doigt : ni chevauchement ni panneau perdu, même si le toit a rétréci depuis
        Object.assign(cx.R, { NMOD: 5, NS: 2, NSTR2: 0 });
        for (const toit of ["2", "4", "0"]) { cx.S.maison = { toit, L: 12, l: 9, pl: { f: [[0, 0.5, 0], [0.5, 0.6, 0], [90, 1, 0], [-1.2, 0.5, 0]] } }; const o = cx.M.msOf(), sc = cx.M.msScene(o); if (!sc.man || sc.pose.length !== 1 || sc.pose[0].n !== 2 || sc.sol !== 3) ko(`Maison : pose au doigt incorrecte (toit ${toit})`); const f = cx.M.msSurf(o, "f"), l = cx.M.msAutoPan(f, 6); if (!l.length || !l.every((m, i) => cx.M.msTient(f, l, m, i))) ko(`Maison : remplissage automatique qui déborde (toit ${toit})`); }
        // proportions du mur retrouvées sur une photo de biais, et dimension mesurée jamais remplacée
        for (const an of [0, 0.35, -0.5]) { const q = [[-6, 2], [6, 2], [6, -1.4], [-6, -1.4]].flatMap(([x, y]) => { const Z = 14 + x * Math.sin(an), f = 0.75; return [0.5 + f * x * Math.cos(an) / Z, 0.5 - f * y / Z * 4 / 3]; }), v = cx.M.msRatio(q, 4 / 3); if (Math.abs(v - 12 / 3.4) > 0.12) ko(`Maison : proportions fausses sur une photo de biais (${v.toFixed(2)})`); const P = { q, r: 4 / 3, ok: 1, pig: 0 }, a = cx.M.msAsm({ ph: { f: P }, L: 14, m: { L: 1 } }); if (a.L !== 14 || Math.abs(a.h - 14 * 3.4 / 12 - 0.5 * Math.tan(20 * Math.PI / 180) - 0.1) > 0.2) ko("Maison : la longueur mesurée doit fixer les autres dimensions"); }
        { const q = [0.2, 0.4, 0.8, 0.4, 0.8, 0.7, 0.2, 0.7], a = cx.M.msAsm({ ph: { R: { q, r: 1.33, ok: 0.9, pig: 0.36 } } }); if (a.toit !== "2" || a.p !== 20) ko("Maison : pignon photographié sur le côté non reconnu"); }
        cx.S.maison = { L: "<b>", toit: "x", ph: { f: { s: 'x" onerror="alert(1)', q: [0, 0, 0, 0, 0, 0, 0, 0] } } };
        const o = cx.M.msOf(); if (o.L !== 12 || o.toit !== "2" || o.ph.f) ko("Maison : un fichier projet abîmé doit reprendre les valeurs par défaut");
    }
    if (!html.includes('"façade dessinée, pas une photo"') || !html.includes('"toit dessiné, pas une photo"')) ko("Maison : une façade sans photo doit être signalée");
    if (!html.includes("data-mslot") || !html.includes("vérifier les coins")) ko("Maison : l'ajout de toutes les photos ou l'alerte « vérifier les coins » a disparu");
    if (!html.includes("delete st.maison;")) ko("Maison : un nouveau projet reprend la maison de l'ancien client");
    if (!html.includes('back("Visuel du projet") + msCard()')) ko("Maison : la carte a disparu du visuel du projet");
}

// ---------- 5 terdecies D. protections, câbles et accessoires (30/12/2026) : chaque article tourne, photo jamais déformée, rien de téléchargé d'avance
{
    const o = (n) => { const i = html.indexOf(`const ${n} = `) + n.length + 9; return vm.runInNewContext("(" + html.slice(i, html.indexOf("\n};", i) + 2) + ")"); }, TR = o("AC_TR"), HD = o("AC_HD"), bl = html.slice(html.indexOf("function accAll()"), html.indexOf("function accUse("));
    const hd = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, "../img/hd.json"), "utf8"))), liste = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, "../img/list.json"), "utf8")));
    const K = new Set([...bl.matchAll(/img\/ac_([a-z0-9]+)\./g)].map((m) => m[1]).concat(["cerbo", "touch", "shunt"]));
    if (K.size < 41) ko("Accessoires : articles introuvables");
    const dim = (f) => { const b = fs.readFileSync(path.join(__dirname, "..", f)), t = b.toString("latin1", 12, 16); return t === "VP8 " ? [b.readUInt16LE(26) & 16383, b.readUInt16LE(28) & 16383] : t === "VP8X" ? [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)] : [0, 0]; };
    for (const k of K) {
        if (!TR[k] || TR[k].m !== "g" || !new RegExp(`\\n    ${k}\\(o\\) \\{`).test(html)) { ko(`Accessoires : « ${k} » ne tourne pas (ACF)`); continue; }
        for (const f of [TR[k].s, ...(HD[k] || []).map((x) => x[0])]) { if (!hd.has(f) || !fs.existsSync(path.join(__dirname, "..", f))) ko(`Accessoires : fichier absent ou effacé à chaque mise à jour « ${f} »`); if (liste.has(f)) ko(`Accessoires : « ${f} » serait téléchargé d'avance chez tous les clients`); }
        if (!HD[k] || !HD[k].length) ko(`Accessoires : « ${k} » n'a pas de photo`);
        for (const [f, w, h] of HD[k] || []) { const d = dim(f); if (d[0] !== w || d[1] !== h) ko(`Accessoires : « ${f} » serait déformée`); }
        const corps = html.slice(html.indexOf(`\n    ${k}(o) {`, html.indexOf("const ACF = ")), html.indexOf("\n", html.indexOf(`\n    ${k}(o) {`, html.indexOf("const ACF = ")) + 2));
        if (TR[k].v && !Object.keys(TR[k].R).length) ko(`Accessoires : « ${k} » annonce une vraie photo sans texture`);
        if (!corps) ko(`Accessoires : forme « ${k} » vide`);
    }
    if ((html.match(/data-actour="\$\{esc\(a\.n\)\}"/g) || []).length < 3) ko("Accessoires : bouton « Tourner » absent du catalogue ou de la fiche");
}

// ---------- 5 terdecies C. photo HD et fiche technique de chaque appareil : fichier présent, proportions exactes, textes traduits
{
    const o = (n, f) => vm.runInNewContext("var o = " + html.slice(html.indexOf(`const ${n} = `) + n.length + 9, html.indexOf(f)).replace(/;\s*$/, "") + ";o"), HD = o("AP_HD", "const AP_FT = "), FT = o("AP_FT", "const AP_SRC = "), IM = o("AP_IMG", "const AP_RULES = ");
    const hd = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, "../img/hd.json"), "utf8"))), liste = JSON.parse(fs.readFileSync(path.join(__dirname, "../img/list.json"), "utf8"));
    if (liste.some((f) => /^img\/hd\//.test(f))) ko("Photos HD : elles seraient téléchargées d'avance chez tous les clients (img/list.json)");
    if (!/img\/hd\.json/.test(fs.readFileSync(path.join(__dirname, "../sw.js"), "utf8"))) ko("Photos HD : effacées à chaque mise à jour (sw.js ne lit pas img/hd.json)");
    const dim = (f) => { const b = fs.readFileSync(path.join(__dirname, "..", f)); return b.toString("latin1", 12, 16) === "VP8X" && b[20] & 16 ? [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)] : null; };
    const num = new RegExp(html.match(/var I18N_NUM = \/(.*)\/g;/)[1], "g"), dic = ["EN", "SW"].map((l) => JSON.parse(html.match(new RegExp(`var I18N_${l} = (\\{.*\\});?\\r?\\n`))[1]).d), vu = new Set();
    const trad = (s) => { if (vu.has(s)) return; vu.add(s); let i = 0; const k = s.replace(num, (z, p) => p + "{" + i++ + "}"); if (dic.some((d) => d[k] == null)) ko(`Fiche d'appareil : texte non traduit « ${s} »`); };
    for (const k of Object.keys(IM)) {
        if (!HD[k] || !HD[k].length) { ko(`Appareils : « ${k} » n'a pas de photo HD`); continue; }
        for (const [f, w, h] of HD[k]) { const d = fs.existsSync(path.join(__dirname, "..", f)) && dim(f); if (!d || !hd.has(f)) ko(`Appareils : photo HD absente ou sans transparence « ${f} »`); else if (d[0] !== w || d[1] !== h) ko(`Appareils : « ${f} » serait déformée (${w} × ${h} au lieu de ${d[0]} × ${d[1]})`); }
        const F = FT[k]; if (!F || !F[0] || !/^[pvron]$/.test(F[2]) || F[4].length < 2) { ko(`Appareils : fiche technique incomplète « ${k} »`); continue; }
        if (F[2] === "o" && !/^https:/.test(F[3])) ko(`Appareils : source officielle sans lien « ${k} »`);
        for (const [l, v] of F[4]) { trad(l); if (/[àâçéèêëîïôùû]|\b(environ|avec|sans|ou|au|oui|lisez|automatique)\b/.test(v)) trad(v); }
    }
}

// ---------- 5 terdecies D. normes appliquées : chaque règle réagit à un vrai défaut, aucune fausse alerte, textes traduits
{
    const nO = ctx.__E.normesOf;
    if (!nO) ko("Normes appliquées : contrôle introuvable");
    else {
        const rx = new RegExp(html.match(/var I18N_NUM = \/(.*)\/g;/)[1], "g"), dic = ["EN", "SW"].map((l) => JSON.parse(html.match(new RegExp(`var I18N_${l} = (\\{.*\\});?\\r?\\n`))[1]).d), vu = new Set();
        const trad = (x) => { x = x.trim(); if (vu.has(x) || !/[a-zà-ÿ]{3}/i.test(x) || /^(NF C|UTE C|XP C)/.test(x)) return; vu.add(x); let i = 0; const k = x.replace(rx, (z, p) => p + "{" + i++ + "}"); if (dic.some((d) => d[k] == null && d[x] == null)) ko(`Normes appliquées : texte non traduit « ${x} »`); };
        const calc = (o, dv) => { const S = Object.assign(defaults(), o), R = compute(S); if (dv) dv(R); const N = nO(R, S); N.refs.forEach((x) => x.forEach(trad)); N.rows.forEach((x) => { trad(x.n); trad(x.r); trad(x.v); }); return N; };
        const et = (N, k) => N.rows.find((x) => x.k === k).ok;
        for (const marque of [...new Set(CAT.hyb.map((h) => h[1])), "Victron Energy"]) for (const mode of ["Autonome", "Hybride"]) for (const lps of ["Oui", "Non"]) for (const lpv of [5, 20]) for (const batdj of ["Non", "Oui"]) {
            const N = calc({ marque, mode, lps, lpv, batdj });
            if (N.guide !== (mode === "Hybride" ? "XP C 15-712-3" : "UTE C 15-712-2")) ko(`Normes appliquées : mauvais guide en mode ${mode}`);
            for (const k of ["str", "cpv", "spd", "10m", "ibz", "bat", "ddr", "spa", "pe", "sec"]) if (et(N, k) !== true) ko(`Normes appliquées : fausse alerte « ${k} » (${marque}, ${mode}, paratonnerre ${lps}, ${lpv} m)`);
        }
        const z = (k) => (R) => { R.devis.find((d) => d.k === k).q = 0; };
        for (const [k, o, dv] of [["uoc", { nsForce: 60 }], ["dudc", { dupv: 0.08, lpv: 200 }], ["duac", { duac: 0.08, lac: 300 }], ["spd", {}, z("spddc")], ["sec", {}, z("cofdc")], ["str", {}, z("gpv")], ["bat", {}, z("fbat")], ["ddr", {}, z("id")], ["spa", {}, z("spdac")], ["pe", {}, z("cterre")], ["ibz", {}, (R) => { R.cables[0].iz = R.cables[0].fuse - 1; }], ["cpv", {}, (R) => { R.cables[2].iz = 5; }]])
            if (et(calc(o, dv), k) !== false) ko(`Normes appliquées : le défaut « ${k} » n'est pas signalé`);
        if (et(calc({}), "irm") !== null || et(calc({}), "ra") !== null) ko("Normes appliquées : une valeur à vérifier sur place est annoncée conforme");
    }
}

// ---------- 5 quaterdecies. chaque bloc de code se lit sans erreur, et aucun nom n'est déclaré deux fois (l'écran resterait incomplet)
{
    const blocs = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]), vus = new Set();
    blocs.forEach((b, i) => {
        try { new vm.Script(b); } catch (e) { ko(`Code : bloc ${i + 1} illisible (${e.message})`); }
        for (const m of b.matchAll(/^(?:const|let|class) (\w+)/gm)) { if (vus.has(m[1])) ko(`Code : « ${m[1]} » est déclaré deux fois`); vus.add(m[1]); }
    });
}

// ---------- 6. bilan
global.demarrage.then(() => {
console.log(`MupSOLAR ${vj.ver} (build ${vj.build}) : ${CAT.hyb.length} onduleurs hybrides, ${CAT.mppt.length} régulateurs, ${PANELS.length} panneaux`);
console.log(`${n} projets calculés, ${nSvg} schémas dessinés`);
if (warns.length) console.log(`\n${warns.length} remarque(s) :\n  · ` + warns.slice(0, 20).join("\n  · "));
if (errs.length) { console.log(`\n✗ ${errs.length} ERREUR(S) – ne pas publier :\n  · ` + errs.join("\n  · ")); process.exit(1); }
console.log("\n✓ Tous les contrôles sont bons.");
});
