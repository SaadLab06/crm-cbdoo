// =====================================================================
// Banc d'essai : la route du POSTE D'EXPEDITION (migration 033, 20/10/2026)
// =====================================================================
//
// POURQUOI CE FICHIER EXISTE.
// Le poste d'expedition (appli Python du portable, deja construite) POSTe
// chaque export sur /api/expedition/exports, par une file qui reessaie
// jusqu'au 200. Il agit selon le CODE de la reponse : 200 il passe au
// suivant, 401 et 503 il reessaie, 400 il ECARTE l'envoi pour toujours.
// Un mauvais code ici, c'est un export perdu ou une file bloquee, et
// personne ne le voit avant que Karol cherche un bac.
//
// Ce qu'il attrape :
//   - un second envoi du meme id qui dupliquerait l'export ou ses lignes
//     (il doit rendre 200 et deja_recu: true) ;
//   - une annulation d'un id inconnu qui ne rendrait pas inconnu: true ;
//   - une annulation qui effacerait (DELETE) au lieu de poser annule_le, ou
//     un second envoi qui remettrait annule_le a NULL ;
//   - un export et ses lignes ecrits hors d'UNE transaction ;
//   - une ligne fautive qui ferait rejeter tout l'export ;
//   - un mauvais code (401, 400, 503) la ou le poste en attend un autre ;
//   - une erreur de donnee (SQLSTATE 22xxx, 23xxx) rendue en 503 : le poste
//     la reessaierait sans fin et sa file bloquerait les exports suivants ;
//   - une connexion en erreur rendue au pool comme si de rien n'etait ;
//   - le secret dans un journal ;
//   - export_poste perdu entre la requete SQL et la reponse de
//     GET /api/commandes.
//
// CE QU'IL NE PROUVE PAS : le RANG DU JOUR (numero d'export, exports
// annules sautes, journee de Paris). C'est du SQL, un faux pool ne le
// calcule pas. Sa preuve est le controle SQL autonome dans l'en-tete de
// db/migrations/033-exports-poste.sql, a jouer sur une vraie base.
//
// COMMENT, SANS BASE NI RESEAU : meme methode que route-commande-modifier.mjs.
// `pg.Pool.prototype` est remplace AVANT l'import de server.js par un faux
// pool qui tient les deux tables en memoire. Le serveur n'est pas modifie.
//
// USAGE : npm run bancs
// =====================================================================

import pg from 'pg';
import { hash } from '@node-rs/argon2';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const PORT = 3986;
const MOT_DE_PASSE = 'banc-essai-mot-de-passe';
const SECRET = 'banc-export-poste-sans-valeur-reelle-32c';

// --- Le faux pool ----------------------------------------------------
const sql = [];                        // tout ce que le serveur a demande
const exportsBase = new Map();         // id -> ligne exports_poste
const lignesBase = new Map();          // 'export|commande' -> bac
const etiquettesBase = new Map();      // renvoi_id -> Buffer (le PDF, migration 034)
let enPanne = false;                   // la base ne repond plus
// Une erreur PostgreSQL a lever sur la prochaine ecriture (export ou
// annulation), avec son SQLSTATE : '22008', '23505', '42P01'...
let erreurBase = null;
const liberations = [];                // l'argument de chaque client.release()
const erreurPg = (code) => Object.assign(new Error(`erreur simulee ${code}`), { code });

function repondre(texte, params = []) {
    if (enPanne) throw new Error('connexion refusee (simule)');
    const t = texte.replace(/\s+/g, ' ').trim();
    sql.push({ texte: t, params });
    if (erreurBase && (/^INSERT INTO exports_poste \(/.test(t) || /UPDATE exports_poste SET annule_le/.test(t))) {
        const code = erreurBase; erreurBase = null;
        throw erreurPg(code);
    }
    if (/^INSERT INTO exports_poste \(/.test(t)) {
        const [id, quand, fichier, verif] = params;
        const avant = exportsBase.get(id);
        if (avant) {
            Object.assign(avant, { quand, fichier: fichier ?? avant.fichier,
                                   verification_site: verif ?? avant.verification_site });
            return { rows: [{ nouveau: false, annule_le: avant.annule_le }] };
        }
        exportsBase.set(id, { id, quand, fichier, verification_site: verif, annule_le: null });
        return { rows: [{ nouveau: true, annule_le: null }] };
    }
    if (/^INSERT INTO exports_poste_commandes/.test(t)) {
        const [id, commandes, bacs] = params;
        if (!exportsBase.has(id)) throw new Error('violation de cle etrangere (simule)');
        commandes.forEach((c, i) => lignesBase.set(`${id}|${c}`, bacs[i]));
        return { rows: [] };
    }
    if (/UPDATE exports_poste SET annule_le = now\(\)/.test(t)) {
        const e = exportsBase.get(params[0]);
        const annule = Boolean(e) && e.annule_le === null;
        if (annule) e.annule_le = new Date();
        return { rows: [{ annule, connu: Boolean(e) }] };
    }
    // GET /api/commandes : la liste. Une commande, deja munie de son
    // export_poste tel que SQL_COLONNES_EXPORT_POSTE le rendrait.
    if (/FROM commandes o/.test(t) && /ORDER BY o\.date_commande DESC/.test(t)) {
        return { rows: [{ id: '458679', numero_affiche: '458679', statut: 'completed',
                          date_commande: new Date(), date_paiement: new Date(), lignes: [],
                          validee_le: null, probleme_motif: null,
                          export_poste: { bac: 'C41', numero: 2, quand: '2026-10-20T09:31:07+02:00' } }] };
    }
    // L'etiquette transporteur d'un renvoi (migration 034). Les renvois
    // connus sont 1437 et 1438 ; un autre id viole la cle etrangere.
    if (/^SELECT pdf FROM renvois_etiquettes WHERE renvoi_id = \$1$/.test(t)) {
        const pdf = etiquettesBase.get(params[0]);
        return { rows: pdf ? [{ pdf }] : [] };
    }
    if (/^INSERT INTO renvois_etiquettes \(renvoi_id, pdf, nom\)/.test(t) && /ON CONFLICT \(renvoi_id\) DO UPDATE/.test(t)) {
        if (![1437, 1438].includes(params[0])) throw erreurPg('23503');
        etiquettesBase.set(params[0], params[1]);
        return { rows: [] };
    }
    // GET /api/expedition/renvois : les renvois non traites de la fenetre.
    if (/FROM renvois r/.test(t) && /NOT r\.traite/.test(t)) {
        return { rows: [
            { id: 1437, date_renvoi: '2026-11-10', commande_numero: '459906', client: 'Marie Durand',
              transporteur: 'Colissimo', produits: '2 × 10 g WHITE WIDOW V3', cause: 'colis perdu',
              lignes: [{ variete: 'WHITE WIDOW V3', grammage: 10, quantite: 2, libre: false }] },
            { id: 1438, date_renvoi: '2026-11-10', commande_numero: null, client: 'Paul Texte',
              transporteur: null, produits: '1 grinder', cause: null, lignes: null },
        ] };
    }
    return { rows: [] };
}

pg.Pool.prototype.query = async function (texte, params) { return repondre(texte, params); };
pg.Pool.prototype.connect = async function () {
    if (enPanne) throw new Error('connexion refusee (simule)');
    return { query: async (texte, params) => repondre(texte, params),
             release: (err) => { liberations.push(err); } };
};
pg.Pool.prototype.end = async function () {};

globalThis.fetch = async (url) => { throw new Error(`appel reseau imprevu : ${url}`); };

// --- Le journal, capture : le secret ne doit jamais y passer --------
const journal = [];
for (const niveau of ['log', 'warn', 'error']) {
    const original = console[niveau].bind(console);
    console[niveau] = (...args) => { journal.push(args.map(String).join(' ')); original(...args); };
}

// --- L'environnement -------------------------------------------------
process.env.CRM_DATABASE_URL = 'postgres://banc@127.0.0.1:1/banc';
process.env.CRM_SESSION_SECRET = 'banc-essai-secret-de-session-sans-valeur';
process.env.CRM_PASSWORD_HASH = await hash(MOT_DE_PASSE);
process.env.CRM_WEBHOOK_MAIL_ENVOI = 'https://banc.invalid/w1';
process.env.CRM_WEBHOOK_MAIL_TRAITE = 'https://banc.invalid/w2';
process.env.CRM_SECRET_WEBHOOK_MAIL = 'banc-secret-webhook-sans-valeur-reelle';
process.env.CRM_WEBHOOK_RENVOI_CREER = 'https://banc.invalid/w3';
process.env.CRM_WEBHOOK_RENVOI_MODIFIER = 'https://banc.invalid/w4';
process.env.CRM_WEBHOOK_RENVOI_SUPPRIMER = 'https://banc.invalid/w5';
process.env.CRM_WEBHOOK_COMMANDE_MODIFIER = 'https://banc.invalid/w6';
process.env.CRM_WEBHOOK_COMMANDE_LIRE = 'https://banc.invalid/w7';
process.env.CRM_WEBHOOK_STOCK_MOUVEMENT = 'https://banc.invalid/w8';
process.env.CRM_STOCK_DATABASE_URL = 'postgres://banc@127.0.0.1:1/stock';
process.env.CRM_BOUTIQUE_URL = 'https://boutique.invalid';
process.env.CRM_AVIS_GARANTIS_CLE = 'cle-factice-de-banc';
process.env.CRM_SECRET_INGESTION_AVIS = 'banc-ingestion-avis-sans-valeur-reelle';
process.env.CRM_SECRET_EXPORT_POSTE = SECRET;
process.env.CRM_AVIS_TACHES_DEPUIS = '2026-01-01';
process.env.CRM_PORT = String(PORT);

const RACINE = path.dirname(path.dirname(import.meta.dirname));
await import(pathToFileURL(path.join(RACINE, 'server.js')).href);
await new Promise((r) => setTimeout(r, 300));   // le temps que listen() prenne

// --- Petit client HTTP -----------------------------------------------
const BASE = `http://127.0.0.1:${PORT}`;
let cookie = '';

async function appeler(chemin, corps, { methode = 'POST', secret = SECRET } = {}) {
    const { request } = await import('node:http');
    return new Promise((resolve, reject) => {
        const donnees = corps === undefined ? '' : JSON.stringify(corps);
        const req = request(`${BASE}${chemin}`, {
            method: methode,
            headers: {
                'content-type': 'application/json',
                'content-length': Buffer.byteLength(donnees),
                ...(secret ? { 'x-crm-secret': secret } : {}),
                ...(cookie ? { cookie } : {}),
            },
        }, (res) => {
            let t = '';
            res.on('data', (c) => { t += c; });
            res.on('end', () => {
                let json = null;
                try { json = t ? JSON.parse(t) : null; } catch { json = null; }
                resolve({ statut: res.statusCode, entetes: res.headers, corps: json });
            });
        });
        req.on('error', reject);
        req.end(donnees);
    });
}

let ko = 0;
const dit = (label, ok, detail) => {
    console.log((ok ? '  ok    ' : '  ECHEC ') + label + (detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
    if (!ok) ko += 1;
};
let envois = 0;
const envoyer = (corps, options) => { envois += 1; return appeler('/api/expedition/exports', corps, options); };

const ID = '2026-10-20 09:31:07';
const EXPORT = {
    id: ID, type: 'export', quand: '2026-10-20T09:31:07+02:00',
    fichier: 'orders-2026-10-20-09-28-11.xlsx', verification_site: 'OK',
    commandes: [{ commande: '458679', bac: ' c41 ' }, { commande: '458680', bac: null }],
};

// --- 1. Le secret ----------------------------------------------------
sql.length = 0;   // la verification de la base au demarrage n'est pas un envoi
const sansSecret = await envoyer(EXPORT, { secret: '' });
dit('sans secret : 401', sansSecret.statut === 401, sansSecret.statut);
const fauxSecret = await envoyer(EXPORT, { secret: 'x'.repeat(SECRET.length) });
dit('secret faux (meme longueur) : 401', fauxSecret.statut === 401, fauxSecret.statut);
dit('rien n est ecrit sans le bon secret', exportsBase.size === 0 && sql.length === 0);

// --- 2. Le cas nominal -----------------------------------------------
sql.length = 0;
const premier = await envoyer(EXPORT);
dit('export : 200 ok', premier.statut === 200 && premier.corps?.ok === true, premier.corps);
dit('export : deja_recu false au premier envoi', premier.corps?.deja_recu === false);
dit('export : deux lignes, aucune ignoree',
    premier.corps?.lignes === 2 && premier.corps?.ignorees?.length === 0, premier.corps);
const ordre = sql.map((x) => x.texte.split(' ').slice(0, 3).join(' '));
dit('UNE transaction : BEGIN, export, lignes, COMMIT',
    ordre.join(' / ') === 'BEGIN / INSERT INTO exports_poste / INSERT INTO exports_poste_commandes / COMMIT', ordre);
dit('les deux INSERT sont des UPSERT (ON CONFLICT DO UPDATE)',
    sql.filter((x) => /^INSERT/.test(x.texte)).every((x) => /ON CONFLICT .* DO UPDATE/.test(x.texte)));
dit('le second envoi ne peut pas remettre annule_le a NULL (aucun SET annule_le dans l UPSERT)',
    !sql.some((x) => /^INSERT/.test(x.texte) && /annule_le\s*=/.test(x.texte)));
dit('le bac est nettoye et en majuscules (" c41 " -> "C41")', lignesBase.get(`${ID}|458679`) === 'C41',
    lignesBase.get(`${ID}|458679`));
dit('un bac null reste null', lignesBase.has(`${ID}|458680`) && lignesBase.get(`${ID}|458680`) === null);
dit('quand part tel quel, avec son decalage', exportsBase.get(ID)?.quand === EXPORT.quand);

// --- 3. Le meme id, renvoye : jamais de doublon ----------------------
sql.length = 0;
const second = await envoyer(EXPORT);
dit('second envoi : 200 ok', second.statut === 200 && second.corps?.ok === true, second.corps);
dit('second envoi : deja_recu true', second.corps?.deja_recu === true, second.corps);
dit('toujours UN export et DEUX lignes', exportsBase.size === 1 && lignesBase.size === 2,
    { exports: exportsBase.size, lignes: lignesBase.size });

// --- 4. Les lignes fautives sont ecartees, pas l'export ---------------
const mele = await envoyer({
    id: '2026-10-20 14:02', type: 'export', quand: '2026-10-20T14:02:00+02:00',
    commandes: [
        { commande: 458700, bac: 'C1' },          // un nombre : accepte
        { commande: '45A700', bac: 'C2' },        // pas que des chiffres
        { commande: '458701', bac: 'TROPLONG9' }, // 9 caracteres
        { commande: '458700', bac: 'C3' },        // en double dans l'envoi
        'pas un objet',
        { commande: '458702' },                   // bac absent : null
    ],
});
dit('lignes melees : 200, deux gardees, quatre ignorees',
    mele.statut === 200 && mele.corps?.lignes === 2 && mele.corps?.ignorees?.length === 4, mele.corps);
dit('chaque ignoree dit son rang et son motif',
    (mele.corps?.ignorees ?? []).every((x) => Number.isInteger(x.index) && typeof x.motif === 'string'));
dit('le doublon garde la PREMIERE occurrence', lignesBase.get('2026-10-20 14:02|458700') === 'C1');
dit('un id a la minute est accepte', exportsBase.has('2026-10-20 14:02'));

const rien = await envoyer({ id: '2026-10-20 15:00:00', type: 'export', quand: '2026-10-20T15:00:00+02:00',
                             commandes: [{ commande: 'abc' }] });
dit('aucune ligne valide : 400 ok false, avec ignorees',
    rien.statut === 400 && rien.corps?.ok === false && rien.corps?.ignorees?.length === 1, rien.corps);
dit('...et rien n est ecrit', !exportsBase.has('2026-10-20 15:00:00'));

// --- 5. Les corps jamais acceptables : 400 ---------------------------
const cas400 = [
    ['id mal forme', { ...EXPORT, id: '20/10/2026 09:31' }],
    ['type inconnu', { ...EXPORT, type: 'supprimer' }],
    ['quand sans decalage', { ...EXPORT, quand: '2026-10-20T09:31:07' }],
    ['quand illisible', { ...EXPORT, quand: 'hier' }],
    ['commandes absentes', { id: ID, type: 'export', quand: EXPORT.quand }],
    ['plus de 500 commandes', { ...EXPORT, commandes: Array.from({ length: 501 }, (_, i) => ({ commande: String(i + 1), bac: null })) }],
    ['corps qui est un tableau', [EXPORT]],
];
for (const [label, corps] of cas400) {
    const r = await envoyer(corps);
    dit(`${label} : 400 ok false`, r.statut === 400 && r.corps?.ok === false && typeof r.corps?.erreur === 'string', r.corps);
}

// --- 6. L'annulation : annule_le, jamais de DELETE --------------------
sql.length = 0;
const annul = await envoyer({ id: ID, type: 'annulation', quand: '2026-10-20T09:40:00+02:00' });
dit('annulation : 200 ok', annul.statut === 200 && annul.corps?.ok === true && annul.corps?.inconnu === undefined, annul.corps);
dit('annulation : annule_le pose', exportsBase.get(ID)?.annule_le instanceof Date);
dit('annulation : aucun DELETE', !sql.some((x) => /DELETE/.test(x.texte)));
dit('annulation : les lignes restent', lignesBase.has(`${ID}|458679`));
const reannul = await envoyer({ id: ID, type: 'annulation', quand: '2026-10-20T09:40:00+02:00' });
dit('annulation renvoyee : 200, deja_annule true', reannul.statut === 200 && reannul.corps?.deja_annule === true, reannul.corps);
const annuleLe = exportsBase.get(ID).annule_le;
const apres = await envoyer(EXPORT);
dit('export renvoye apres son annulation : 200, l annulation reste acquise',
    apres.statut === 200 && apres.corps?.annule === true && exportsBase.get(ID).annule_le === annuleLe, apres.corps);
const inconnu = await envoyer({ id: '2026-10-19 08:00:00', type: 'annulation', quand: '2026-10-19T08:00:00+02:00' });
dit('annulation d un id jamais recu : 200 { ok: true, inconnu: true }',
    inconnu.statut === 200 && inconnu.corps?.ok === true && inconnu.corps?.inconnu === true, inconnu.corps);

// --- 7. La base en panne : 503, le poste reessaie --------------------
enPanne = true;
const panneExport = await envoyer({ ...EXPORT, id: '2026-10-20 16:00:00' });
const panneAnnul = await envoyer({ id: ID, type: 'annulation', quand: EXPORT.quand });
enPanne = false;
dit('base en panne : 503 sur un export', panneExport.statut === 503, panneExport.statut);
dit('base en panne : 503 sur une annulation', panneAnnul.statut === 503, panneAnnul.statut);

// --- 7 bis. Une erreur qui vient du CORPS : 400, sinon la file bloque ---
// 22xxx (donnee invalide) et 23xxx (contrainte) echoueraient a l'identique
// a chaque essai : le poste doit les ecarter. Le reste reste un 503.
const ERREURS = [
    ['22008 (date impossible, 2026-02-30)', '22008', 400],
    ['23505 (contrainte)', '23505', 400],
    ['42P01 (table absente : migration pas jouee)', '42P01', 503],
];
for (const [label, code, attendu] of ERREURS) {
    erreurBase = code; liberations.length = 0;
    const r = await envoyer({ ...EXPORT, id: '2026-10-21 10:00:00', quand: '2026-10-21T10:00:00+02:00' });
    dit(`export, erreur ${label} : ${attendu}`, r.statut === attendu && r.corps?.ok === false, { statut: r.statut, corps: r.corps });
    dit(`export, erreur ${label} : la connexion est rendue AVEC l erreur (detruite)`,
        liberations.length === 1 && liberations[0]?.code === code, liberations.map((e) => e?.code ?? null));
}
erreurBase = '22021';
const annul22 = await envoyer({ id: ID, type: 'annulation', quand: EXPORT.quand });
dit('annulation, erreur 22021 (octet NUL) : 400', annul22.statut === 400 && annul22.corps?.ok === false, annul22.corps);
erreurBase = '23514';
const annul23 = await envoyer({ id: ID, type: 'annulation', quand: EXPORT.quand });
dit('annulation, erreur 23514 (contrainte) : 400', annul23.statut === 400 && annul23.corps?.ok === false, annul23.corps);
erreurBase = '42501';
const annul42 = await envoyer({ id: ID, type: 'annulation', quand: EXPORT.quand });
dit('annulation, erreur 42501 (droits) : 503', annul42.statut === 503, annul42.statut);
liberations.length = 0;
await envoyer({ ...EXPORT, id: '2026-10-21 11:00:00', quand: '2026-10-21T11:00:00+02:00' });
dit('export reussi : la connexion est rendue SANS erreur (reutilisable)',
    liberations.length === 1 && liberations[0] === undefined, liberations);

// --- 8. Le secret n'est jamais journalise ----------------------------
dit('le secret n apparait dans aucune ligne de journal', !journal.some((l) => l.includes(SECRET)));
dit('une ligne de journal [poste] par appel, ni plus ni moins',
    journal.filter((l) => l.startsWith('[poste]')).length === envois,
    { lignes: journal.filter((l) => l.startsWith('[poste]')).length, appels: envois });

// --- 9. GET /api/commandes rend export_poste -------------------------
const login = await appeler('/api/login', { motDePasse: MOT_DE_PASSE }, { secret: '' });
cookie = (login.entetes['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; ');
dit('la session s ouvre', login.statut === 200 && cookie.length > 0);
sql.length = 0;
const liste = await appeler('/api/commandes', undefined, { methode: 'GET', secret: '' });
const requete = sql.find((x) => /ORDER BY o\.date_commande DESC/.test(x.texte))?.texte ?? '';
dit('la requete de la liste joint le dernier export non annule',
    /LEFT JOIN LATERAL/.test(requete) && /exports_poste_commandes epc/.test(requete)
    && /ep\.annule_le IS NULL/.test(requete) && /epc\.commande IN \(o\.id, o\.numero_affiche\)/.test(requete));
dit('export_poste arrive jusqu a l ecran',
    liste.statut === 200 && liste.corps?.commandes?.[0]?.export_poste?.bac === 'C41'
    && liste.corps?.commandes?.[0]?.export_poste?.numero === 2, liste.corps?.commandes?.[0]?.export_poste);

// --- 10. GET /api/expedition/renvois : les renvois a preparer --------
const lire = (requete, options) => appeler(`/api/expedition/renvois${requete}`, undefined, { methode: 'GET', ...options });
const FENETRE = '?depuis=2026-11-01&jusqua=2026-11-10';
sql.length = 0;
const rvSans = await lire(FENETRE, { secret: '' });
const rvFaux = await lire(FENETRE, { secret: 'x'.repeat(SECRET.length) });
dit('renvois sans secret : 401, rien n est lu', rvSans.statut === 401 && rvFaux.statut === 401 && sql.length === 0,
    [rvSans.statut, rvFaux.statut]);
for (const q of ['', '?depuis=2026-11-01', '?depuis=01/11/2026&jusqua=2026-11-10', '?depuis=2026-02-30&jusqua=2026-11-10']) {
    const r = await lire(q);
    dit(`renvois, fenetre fautive « ${q} » : 400 ok false`, r.statut === 400 && r.corps?.ok === false, r.corps);
}
sql.length = 0;
const rv = await lire(FENETRE);
dit('renvois : 200 ok, les deux rendus', rv.statut === 200 && rv.corps?.ok === true && rv.corps?.renvois?.length === 2, rv.corps);
const lecture = sql.find((x) => /FROM renvois r/.test(x.texte));
dit('renvois : seuls les NON TRAITES de la fenetre, bornes en parametres',
    /NOT r\.traite/.test(lecture?.texte ?? '') && /BETWEEN \$1::date AND \$2::date/.test(lecture?.texte ?? '')
    && lecture?.params?.[0] === '2026-11-01' && lecture?.params?.[1] === '2026-11-10', lecture);
dit('renvois : LECTURE SEULE (ni INSERT, ni UPDATE, ni DELETE)', sql.every((x) => /^SELECT/.test(x.texte)), sql.map((x) => x.texte.slice(0, 30)));
dit('renvois : les lignes structurees arrivent telles quelles',
    rv.corps?.renvois?.[0]?.id === 1437 && rv.corps?.renvois?.[0]?.lignes?.[0]?.variete === 'WHITE WIDOW V3'
    && rv.corps?.renvois?.[0]?.lignes?.[0]?.quantite === 2, rv.corps?.renvois?.[0]);
dit('renvois : un renvoi en texte libre a lignes null et son texte',
    rv.corps?.renvois?.[1]?.lignes === null && rv.corps?.renvois?.[1]?.produits === '1 grinder', rv.corps?.renvois?.[1]);
enPanne = true;
const rvPanne = await lire(FENETRE);
enPanne = false;
dit('renvois, base en panne : 503 ok false', rvPanne.statut === 503 && rvPanne.corps?.ok === false, rvPanne.statut);
dit('renvois : la liste dit si l etiquette est deposee (034)',
    /EXISTS \(SELECT 1 FROM renvois_etiquettes e WHERE e\.renvoi_id = r\.id\) AS etiquette/.test(lecture?.texte ?? ''));

// --- 11. L'etiquette transporteur d'un renvoi (migration 034) --------
// Jay la depose (PUT, session), le poste la lit (GET, secret) et l'imprime.
async function brut(chemin, { methode = 'GET', corps, type, secret = SECRET, session = true } = {}) {
    const { request } = await import('node:http');
    return new Promise((resolve, reject) => {
        const req = request(`${BASE}${chemin}`, {
            method: methode,
            headers: {
                ...(type ? { 'content-type': type } : {}),
                ...(corps ? { 'content-length': corps.length } : {}),
                ...(secret ? { 'x-crm-secret': secret } : {}),
                ...(session && cookie ? { cookie } : {}),
            },
        }, (res) => {
            const morceaux = [];
            res.on('data', (c) => morceaux.push(c));
            res.on('end', () => {
                const octets = Buffer.concat(morceaux);
                let json = null;
                try { json = JSON.parse(octets.toString()); } catch { json = null; }
                resolve({ statut: res.statusCode, entetes: res.headers, octets, corps: json });
            });
        });
        req.on('error', reject);
        req.end(corps);
    });
}
const PDF = Buffer.from('%PDF-1.4\n% faux PDF de banc\n%%EOF\n', 'latin1');
const POSTE = '/api/expedition/renvois/1437/etiquette';
sql.length = 0;
const etSans = await brut(POSTE, { secret: '' });
const etFaux = await brut(POSTE, { secret: 'y'.repeat(SECRET.length) });
dit('etiquette, poste sans secret : 401, rien n est lu', etSans.statut === 401 && etFaux.statut === 401 && sql.length === 0,
    [etSans.statut, etFaux.statut]);
const etAbsente = await brut(POSTE);
dit('etiquette pas encore deposee : 404 absente, le poste le dit au packer',
    etAbsente.statut === 404 && etAbsente.corps?.ok === false && etAbsente.corps?.absente === true, etAbsente.corps);
const etBad = await brut('/api/expedition/renvois/abc/etiquette');
dit('etiquette, id fautif : 400', etBad.statut === 400, etBad.statut);
const deposeSans = await brut('/api/renvois/1437/etiquette', { methode: 'PUT', corps: PDF, type: 'application/pdf', secret: '', session: false });
dit('depot sans session : 401, rien n est ecrit', deposeSans.statut === 401 && !etiquettesBase.has(1437), deposeSans.statut);
const pasPdf = await brut('/api/renvois/1437/etiquette', { methode: 'PUT', corps: Buffer.from('<html>non</html>'), type: 'application/pdf', secret: '' });
dit('depot d un fichier qui n est pas un PDF : 400, rien n est ecrit', pasPdf.statut === 400 && !etiquettesBase.has(1437), pasPdf.corps);
const rvInconnu = await brut('/api/renvois/99/etiquette', { methode: 'PUT', corps: PDF, type: 'application/pdf', secret: '' });
dit('depot sur un renvoi inconnu : 404', rvInconnu.statut === 404, rvInconnu.corps);
const depose = await brut('/api/renvois/1437/etiquette', { methode: 'PUT', corps: PDF, type: 'application/pdf', secret: '' });
dit('depot : 200 ok, le PDF est en base tel quel', depose.statut === 200 && depose.corps?.ok === true
    && etiquettesBase.get(1437)?.equals(PDF), depose.corps);
const ecriture = sql.findLast((x) => /^INSERT INTO renvois_etiquettes/.test(x.texte));
dit('depot : un UPSERT parametre, une etiquette par renvoi', /ON CONFLICT \(renvoi_id\) DO UPDATE/.test(ecriture?.texte ?? '')
    && ecriture?.params?.[0] === 1437, ecriture?.texte);
const etLue = await brut(POSTE);
dit('le poste lit le PDF : 200 application/pdf, octet pour octet',
    etLue.statut === 200 && /^application\/pdf/.test(etLue.entetes['content-type'] ?? '') && etLue.octets.equals(PDF),
    [etLue.statut, etLue.entetes['content-type']]);
const vue = await brut('/api/renvois/1437/etiquette', { secret: '' });
dit('Jay ouvre le PDF depose (session)', vue.statut === 200 && vue.octets.equals(PDF), vue.statut);
enPanne = true;
const etPanne = await brut(POSTE);
enPanne = false;
dit('etiquette, base en panne : 503 ok false', etPanne.statut === 503 && etPanne.corps?.ok === false, etPanne.statut);
dit('le secret n apparait toujours dans aucune ligne de journal', !journal.some((l) => l.includes(SECRET)));

console.log(ko === 0 ? '\nTOUT PASSE' : `\n${ko} ECHEC(S)`);
process.exit(ko === 0 ? 0 : 1);
