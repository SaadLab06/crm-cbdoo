// =====================================================================
// Banc d'essai : la LIAISON du pont « retours LUMECAV », SANS BASE
// (migration 034, 14/11/2026)
// =====================================================================
//
// POURQUOI CE FICHIER EXISTE. Le pont est FACULTATIF : sans ses trois
// variables, l'appli doit demarrer et servir l'onglet Retours comme avant,
// sans un seul appel sortant vers LUMECAV. C'est la promesse faite pour la
// mise en ligne (le code peut etre deploye avant la cle), et elle se casse
// sans bruit : un `refuser()` de trop et le conteneur boucle.
//
// Ce qu'il attrape, en trois lancements (un par configuration, les
// variables se lisent au chargement de server.js) :
//   eteint     aucune variable : le serveur demarre, GET /api/retours rend
//              lumecav.actif false, « Relever maintenant » ne sort pas sur
//              le reseau, une decision ne part pas ;
//   partielle  l'adresse sans la cle : meme chose, et le journal dit quelle
//              variable manque SANS afficher de valeur ;
//   actif      les trois : le releve appelle LUMECAV avec les deux en-tetes
//              du contrat, une panne de LUMECAV ou de la base ne leve
//              jamais, et la cle n'apparait dans aucun journal.
//
// CE QU'IL NE PROUVE PAS : le SQL. Le faux pool rend des listes vides. Les
// requetes, l'idempotence et l'absence de mouvement de stock se prouvent
// sur une vraie base, avec `npm run banc:retours`
// (outils/bancs/retours-lumecav.mjs).
//
// USAGE : npm run bancs   (ou : node outils/bancs/retours-lumecav-liaison.mjs actif)
// =====================================================================

import pg from 'pg';
import { hash } from '@node-rs/argon2';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { creerFauxLumecav } from './retours-faux-lumecav.mjs';

const MODE = process.argv[2];
if (!['eteint', 'partielle', 'actif'].includes(MODE)) {
    console.error('usage : node outils/bancs/retours-lumecav-liaison.mjs eteint|partielle|actif');
    process.exit(1);
}
const PORT = { eteint: 3982, partielle: 3983, actif: 3984 }[MODE];
const MOT_DE_PASSE = 'banc-essai-mot-de-passe';
const ADRESSE = 'https://lumecav.banc.invalid';
const APIKEY = 'banc-apikey-lumecav-sans-valeur-reelle';
const JETON = 'banc-jeton-lumecav-sans-valeur-reelle.aaaa.bbbb';

// --- Le faux pool : tout repond « rien », ou la panne ----------------
const sql = [];
let enPanne = false;
async function repondre(texte) {
    if (enPanne) throw new Error('connexion refusee (simule)');
    sql.push(String(texte).replace(/\s+/g, ' ').trim());
    return { rows: [], rowCount: 0 };
}
pg.Pool.prototype.query = async function (texte) { return repondre(texte); };
pg.Pool.prototype.connect = async function () {
    if (enPanne) throw new Error('connexion refusee (simule)');
    return { query: async (texte) => repondre(texte), release: () => {} };
};
pg.Pool.prototype.end = async function () {};

// --- Le faux reseau ---------------------------------------------------
const faux = creerFauxLumecav({ adresse: ADRESSE, apikey: APIKEY, jeton: JETON });
const fetchReel = globalThis.fetch;
const entetesVus = [];
globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1')) return fetchReel(u, options);
    if (u.startsWith(`${ADRESSE}/`)) entetesVus.push(new Headers(options.headers ?? {}));
    const r = await faux.fetch(u, options);
    if (r) return r;
    throw new Error(`appel reseau imprevu : ${u}`);
};

const journal = [];
for (const niveau of ['log', 'warn', 'error']) {
    const original = console[niveau].bind(console);
    console[niveau] = (...args) => { journal.push(args.map(String).join(' ')); original(...args); };
}

Object.assign(process.env, {
    CRM_DATABASE_URL: 'postgres://banc@127.0.0.1:1/banc',
    CRM_SESSION_SECRET: 'banc-essai-secret-de-session-sans-valeur',
    CRM_PASSWORD_HASH: await hash(MOT_DE_PASSE),
    CRM_WEBHOOK_MAIL_ENVOI: 'https://banc.invalid/w1',
    CRM_WEBHOOK_MAIL_TRAITE: 'https://banc.invalid/w2',
    CRM_SECRET_WEBHOOK_MAIL: 'banc-secret-webhook-sans-valeur-reelle',
    CRM_WEBHOOK_RENVOI_CREER: 'https://banc.invalid/w3',
    CRM_WEBHOOK_RENVOI_MODIFIER: 'https://banc.invalid/w4',
    CRM_WEBHOOK_RENVOI_SUPPRIMER: 'https://banc.invalid/w5',
    CRM_WEBHOOK_COMMANDE_MODIFIER: 'https://banc.invalid/w6',
    CRM_WEBHOOK_COMMANDE_LIRE: 'https://banc.invalid/w7',
    CRM_WEBHOOK_STOCK_MOUVEMENT: 'https://banc.invalid/w8',
    CRM_STOCK_DATABASE_URL: 'postgres://banc@127.0.0.1:1/stock',
    CRM_BOUTIQUE_URL: 'https://boutique.invalid',
    CRM_AVIS_GARANTIS_CLE: 'cle-factice-de-banc',
    CRM_SECRET_INGESTION_AVIS: 'banc-ingestion-avis-sans-valeur-reelle',
    CRM_SECRET_EXPORT_POSTE: 'banc-export-poste-sans-valeur-reelle-32c',
    CRM_AVIS_TACHES_DEPUIS: '2026-01-01',
    CRM_PORT: String(PORT),
});
// Compose remplace une variable absente par une CHAINE VIDE : c'est ce cas
// qu'on rejoue pour « eteint », pas seulement l'absence.
process.env.CRM_LUMECAV_URL = MODE === 'eteint' ? '' : ADRESSE;
process.env.CRM_LUMECAV_APIKEY = MODE === 'actif' ? APIKEY : '';
process.env.CRM_LUMECAV_JETON = MODE === 'actif' ? JETON : '';
// Les lignes de stock (migration 035) : absente pour « eteint » et
// « partielle », ILLISIBLE pour « actif ». Dans les deux cas rien ne part.
process.env.CRM_LUMECAV_MOUVEMENTS_DEPUIS = MODE === 'actif' ? 'demain matin' : '';

const RACINE = path.dirname(path.dirname(import.meta.dirname));
await import(pathToFileURL(path.join(RACINE, 'server.js')).href);
await new Promise((r) => setTimeout(r, 300));

const BASE = `http://127.0.0.1:${PORT}`;
let cookie = '';
async function appeler(chemin, { methode = 'GET', corps } = {}) {
    const r = await fetchReel(`${BASE}${chemin}`, {
        method: methode,
        headers: { ...(corps !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
        body: corps !== undefined ? JSON.stringify(corps) : undefined,
    });
    const texte = await r.text();
    let json = null;
    try { json = texte ? JSON.parse(texte) : null; } catch { json = null; }
    return { statut: r.status, corps: json, cookies: r.headers.getSetCookie?.() ?? [] };
}

let ko = 0;
const dit = (label, ok, detail) => {
    console.log((ok ? '  ok    ' : '  ECHEC ') + label + (!ok && detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
    if (!ok) ko += 1;
};

console.log(`\nLiaison LUMECAV, configuration « ${MODE} »`);
const login = await appeler('/api/login', { methode: 'POST', corps: { motDePasse: MOT_DE_PASSE } });
cookie = login.cookies.map((c) => c.split(';')[0]).join('; ');
dit('le serveur a demarre et la session s ouvre', login.statut === 200 && cookie.length > 0, login.statut);

const liste = await appeler('/api/retours');
dit('GET /api/retours repond 200', liste.statut === 200 && Array.isArray(liste.corps?.retours), liste);
const releve = await appeler('/api/retours/lumecav/relever', { methode: 'POST' });

if (MODE !== 'actif') {
    dit('la liste dit : pont eteint', liste.corps?.lumecav?.actif === false, liste.corps?.lumecav);
    dit('« Relever maintenant » : 200, eteint, aucun appel sortant', releve.statut === 200 && releve.corps?.actif === false && faux.appels.length === 0, releve.corps);
    dit('le journal du demarrage dit « pont eteint »', journal.some((l) => l.includes('retours LUMECAV : pont eteint')));
    const avertissement = journal.find((l) => l.includes('configuration INCOMPLETE'));
    if (MODE === 'partielle') {
        dit('le journal nomme les variables manquantes', /CRM_LUMECAV_URL presente/.test(avertissement ?? '')
            && /CRM_LUMECAV_APIKEY ABSENTE/.test(avertissement ?? '') && /CRM_LUMECAV_JETON ABSENTE/.test(avertissement ?? ''), avertissement);
        dit('...sans afficher l adresse', !(avertissement ?? '').includes(ADRESSE));
    } else {
        dit('aucun avertissement quand rien n est configure', avertissement === undefined);
    }
    dit('aucune ligne de stock n est lue ni envoyee', !sql.some((t) => /FROM mouvements_sav m WHERE m\.lumecav_le IS NULL/.test(t))
        && !faux.appels.some((a) => a.chemin.endsWith('/sav_mouvement')));
} else {
    dit('la liste dit : pont actif', liste.corps?.lumecav?.actif === true, liste.corps?.lumecav);
    dit('le releve passe : 200, sans erreur', releve.statut === 200 && releve.corps?.erreur === null, releve.corps);
    dit('il a appele sav_retours_a_prendre', faux.appels[0]?.chemin === '/rest/v1/rpc/sav_retours_a_prendre', faux.appels[0]);
    dit('avec les deux en-tetes du contrat (apikey, Authorization: Bearer)',
        entetesVus[0]?.get('apikey') === APIKEY && entetesVus[0]?.get('authorization') === `Bearer ${JETON}`);
    dit('date de mise en service illisible : le journal le dit, sans arreter l appli',
        journal.some((l) => l.includes('CRM_LUMECAV_MOUVEMENTS_DEPUIS n\'est pas une date lisible')));
    dit('...et aucune ligne de stock n est lue ni envoyee (comme quand elle est absente)',
        !sql.some((t) => /FROM mouvements_sav m WHERE m\.lumecav_le IS NULL/.test(t))
        && !faux.appels.some((a) => a.chemin.endsWith('/sav_mouvement'))
        && journal.some((l) => l.includes('lignes de stock NON envoyees')));
    dit('sans retour LUMECAV en base, il ne demande aucun etat', !faux.appels.some((a) => a.chemin.endsWith('/sav_retours_etat')));
    dit('toutes ses requetes SQL sont parametrees (aucune valeur de LUMECAV dans le texte)',
        sql.filter((t) => /lumecav|retours_photos/.test(t)).every((t) => !/SAV \d/.test(t)));

    faux.pannes.reseau = true;
    const panne = await appeler('/api/retours/lumecav/relever', { methode: 'POST' });
    dit('LUMECAV injoignable : 200, erreur dite, le serveur tient', panne.statut === 200 && /injoignable/.test(panne.corps?.erreur ?? ''), panne.corps);
    faux.pannes.reseau = false;

    enPanne = true;
    const sansBase = await appeler('/api/retours/lumecav/relever', { methode: 'POST' });
    const decisionSansBase = await appeler('/api/retours/1/decision', { methode: 'POST', corps: { decision: 'renvoi' } });
    enPanne = false;
    dit('base en panne pendant le releve : 200, erreur dite, rien ne leve', sansBase.statut === 200 && typeof sansBase.corps?.erreur === 'string', sansBase.corps);
    dit('base en panne sur une decision : 503 (le geste est a refaire, et l ecran le dit)', decisionSansBase.statut === 503, decisionSansBase.statut);

    faux.ajouterColis({ n: 99 });
    const illisible = faux.colis.get('SAV 99');
    illisible.retour = 'DROP TABLE';   // un numero qui n'a pas la forme « SAV n »
    const r = await appeler('/api/retours/lumecav/relever', { methode: 'POST' });
    dit('un colis au numero illisible est ecarte, et dit', /illisible/.test(r.corps?.erreur ?? '')
        && !faux.appels.some((a) => a.chemin.endsWith('/sav_retour_pris')), r.corps);

    dit('le jeton et l apikey n apparaissent dans aucune ligne de journal', !journal.some((l) => l.includes(JETON) || l.includes(APIKEY)));
}

const inconnue = await appeler('/api/retours/lumecav/autre', { methode: 'POST' });
dit('une route voisine inconnue reste un 404 JSON', inconnue.statut === 404, inconnue.statut);

console.log(ko === 0 ? 'TOUT PASSE' : `${ko} ECHEC(S)`);
process.exit(ko === 0 ? 0 : 1);
