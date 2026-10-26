// =====================================================================
// Banc d'essai — le chantier Stock SAV, de bout en bout, sur de vraies bases
// =====================================================================
//
// CE QU'IL VERIFIE (brief-stock.md, methode, point 5) : chaque type de
// saisie, le refus d'un type inconnu, le refus d'un uuid en double, la
// contre-passation, l'echec d'envoi puis le renvoi. Plus la garde
// d'export sur l'annulation, le ticket SAV-<id>, les lignes cadeau, la
// lecture rapprochee de l'ecran Mouvements.
//
// COMMENT. Trois processus : ce banc, server.js (importe ici, comme dans
// route-commande-modifier.mjs), et outils/bancs/stock-faux-n8n.mjs, qui
// execute le code des specs n8n contre une vraie base stock_cbdoo. Le
// serveur parle a une vraie base crm_cbdoo. Seule la boutique (Store
// API) est simulee : le catalogue vient d'un faux fetch.
//
// IL FAUT DEUX BASES POSTGRESQL 16 LOCALES, ce que le Mac n'a pas :
// crm_cbdoo (db/schema.sql + migrations + grants.sql) et stock_cbdoo
// (db/stock/001-base-stock.sql + db/stock/grants.sql), avec les mots de
// passe poses. Sans les variables ci-dessous, le banc s'arrete en le
// disant, sans echouer : `npm run bancs` reste jouable sans base.
//
//     BANC_ADMIN_CRM_URL    postgres://postgres@127.0.0.1:5432/crm_cbdoo    (semis, verifs)
//     BANC_ADMIN_STOCK_URL  postgres://postgres@127.0.0.1:5432/stock_cbdoo  (verifs, nettoyage)
//     BANC_CRM_URL          postgres://crm_web:...@127.0.0.1:5432/crm_cbdoo     (le serveur)
//     BANC_STOCK_LECTURE_URL postgres://stock_lecture:...@127.0.0.1:5432/stock_cbdoo (le serveur)
//     BANC_STOCK_URL        postgres://stock_app:...@127.0.0.1:5432/stock_cbdoo (le faux n8n)
//
// USAGE : npm run banc:stock
// =====================================================================

import pg from 'pg';
import { hash } from '@node-rs/argon2';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const REQUISES = ['BANC_ADMIN_CRM_URL', 'BANC_ADMIN_STOCK_URL', 'BANC_CRM_URL',
                  'BANC_STOCK_LECTURE_URL', 'BANC_STOCK_URL'];
const manquantes = REQUISES.filter((v) => !process.env[v]);
if (manquantes.length > 0) {
    console.log(`[banc stock] non lance : il faut deux bases PostgreSQL locales (${manquantes.join(', ')} manquante(s)). Voir l'en-tete du fichier.`);
    process.exit(0);
}

const PORT = 3989;
const PORT_N8N = 3988;
const MOT_DE_PASSE = 'banc-essai-mot-de-passe';
const SECRET = 'banc-secret-webhook-sans-valeur-reelle';
const URL_BOUTIQUE = 'https://boutique.invalid';
const RACINE = path.dirname(path.dirname(import.meta.dirname));

// --- Les bases, cote banc --------------------------------------------
const adminCrm = new pg.Pool({ connectionString: process.env.BANC_ADMIN_CRM_URL, max: 2 });
const adminStock = new pg.Pool({ connectionString: process.env.BANC_ADMIN_STOCK_URL, max: 2 });

async function nettoyer() {
    await adminCrm.query(`DELETE FROM mouvements_sav`);
    await adminCrm.query(`DELETE FROM lignes_commande WHERE commande_id LIKE 'banc-%'`);
    await adminCrm.query(`DELETE FROM commandes WHERE id LIKE 'banc-%'`);
    await adminCrm.query(`DELETE FROM clients WHERE email = 'banc-stock@exemple.invalid'`);
    // Le journal ne s'efface pas : c'est un banc, on desactive le
    // garde-fou le temps du nettoyage, sciemment.
    await adminStock.query(`ALTER TABLE mouvements DISABLE TRIGGER trg_refuser_reecriture_mouvement`);
    await adminStock.query(`TRUNCATE mouvements RESTART IDENTITY`);
    await adminStock.query(`ALTER TABLE mouvements ENABLE TRIGGER trg_refuser_reecriture_mouvement`);
}

// La commande d'essai, sur le modele de la vraie 457118 (21/09/2026) :
// un cadeau, de la fleur, une box a grammage, un accessoire sans poids.
const COMMANDE = 'banc-457118';
async function semer() {
    const { rows: [{ id: clientId }] } = await adminCrm.query(
        `INSERT INTO clients (nom, email) VALUES ('Client Banc Stock', 'banc-stock@exemple.invalid') RETURNING id`);
    await adminCrm.query(
        `INSERT INTO commandes (id, numero_affiche, client_id, date_commande, statut, total_cts)
         VALUES ($1, '457118', $2, now(), 'completed', 22587)`, [COMMANDE, clientId]);
    const lignes = [
        ['428256', '🎁 - GORILLA GLUE - 10 grammes', 1, 0],
        ['428257', 'LA CRÈME - 20 grammes', 1, 5998],
        ['428258', 'WHITE WIDOW V3 - 1 gramme', 2, 347],
        ['428261', 'BOX SIGNATURE - 5 grammes', 1, 1890],
        ['428262', 'GRINDER METAL', 1, 990],
        // Le cadeau avec le texte de promo, tel que la boutique le nomme
        // (Store API, releve du 23/09/2026).
        ['428263', '🎁 – SMALL BUD OG (2 grammes achetés = 1 gramme offert ; 15 g max) - 10 grammes', 1, 0],
    ];
    const ids = {};
    for (const [woo, produit, qte, prix] of lignes) {
        const { rows: [{ id }] } = await adminCrm.query(
            `INSERT INTO lignes_commande (commande_id, woo_line_id, produit, quantite, prix_unitaire_cts)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`, [COMMANDE, woo, produit, qte, prix]);
        ids[produit] = id;
    }
    return ids;
}

// --- Le faux catalogue (Store API) -----------------------------------
const variation = (g, id) => ({ id, attributes: [{ value: `${g}-gramme${g > 1 ? 's' : ''}` }] });
const produit = (id, nom, paliers) => ({
    id, name: nom, type: 'variable', variations: paliers.map(([g, vid]) => variation(g, vid)),
});
const CATALOGUE = [
    produit(45380, 'WHITE WIDOW V3', [[1, 48427], [4, 45386], [10, 45385], [20, 45384]]),
    produit(197722, 'LA CRÈME', [[10, 197726], [20, 197727]]),
    produit(60941, 'GORILLA GLUE', [[4, 60943], [10, 60944]]),
    produit(156101, '🎁 - GORILLA GLUE', [[10, 156104]]),
    produit(60950, 'SMALL BUD OG', [[1, 60951], [4, 60952], [10, 60953]]),
    produit(445562, '🎁 – SMALL BUD OG (2 grammes achetés = 1 gramme offert ; 15 g max)', [[10, 445570]]),
];

// Le faux reseau : la boutique est simulee, et les webhooks « https » du
// serveur sont REDIRIGES vers le faux n8n local (le serveur exige https://
// dans sa configuration, le banc n'a pas de TLS).
const fetchReel = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    if (u.startsWith(URL_BOUTIQUE)) {
        const page = Number(new URL(u).searchParams.get('page'));
        return { ok: true, status: 200, json: async () => (page === 1 ? CATALOGUE : []) };
    }
    if (u.startsWith('https://banc.invalid/')) {
        return fetchReel(u.replace('https://banc.invalid/', `http://127.0.0.1:${PORT_N8N}/`), options);
    }
    if (u.startsWith('http://127.0.0.1')) return fetchReel(u, options);
    throw new Error(`appel reseau imprevu : ${u}`);
};

// --- Le faux n8n -----------------------------------------------------
const fauxN8n = spawn(process.execPath, [path.join(RACINE, 'outils/bancs/stock-faux-n8n.mjs')], {
    env: { ...process.env, BANC_PORT: String(PORT_N8N), BANC_SECRET: SECRET,
           BANC_STOCK_URL: process.env.BANC_STOCK_URL },
    stdio: ['ignore', 'inherit', 'inherit'],
});
await new Promise((r) => setTimeout(r, 700));

async function piloter(chemin, corps) {
    const r = await fetchReel(`http://127.0.0.1:${PORT_N8N}${chemin}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps),
    });
    return r.json();
}
async function webhookDirect(corps) {
    const r = await fetchReel(`http://127.0.0.1:${PORT_N8N}/webhook/crm-stock-mouvement`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-crm-secret': SECRET },
        body: JSON.stringify(corps),
    });
    return { statut: r.status, corps: await r.json().catch(() => null) };
}

// --- L'environnement du serveur, puis le serveur ---------------------
process.env.CRM_DATABASE_URL = process.env.BANC_CRM_URL;
process.env.CRM_STOCK_DATABASE_URL = process.env.BANC_STOCK_LECTURE_URL;
process.env.CRM_SESSION_SECRET = 'banc-essai-secret-de-session-sans-valeur';
process.env.CRM_PASSWORD_HASH = await hash(MOT_DE_PASSE);
process.env.CRM_WEBHOOK_MAIL_ENVOI = 'https://banc.invalid/w1';
process.env.CRM_WEBHOOK_MAIL_TRAITE = 'https://banc.invalid/w2';
process.env.CRM_SECRET_WEBHOOK_MAIL = SECRET;
process.env.CRM_WEBHOOK_RENVOI_CREER = 'https://banc.invalid/w3';
process.env.CRM_WEBHOOK_RENVOI_MODIFIER = 'https://banc.invalid/w4';
process.env.CRM_WEBHOOK_RENVOI_SUPPRIMER = 'https://banc.invalid/w5';
process.env.CRM_WEBHOOK_COMMANDE_MODIFIER = 'https://banc.invalid/webhook/crm-commande-modifier';
process.env.CRM_WEBHOOK_COMMANDE_LIRE = 'https://banc.invalid/webhook/crm-commande-lire';
process.env.CRM_WEBHOOK_STOCK_MOUVEMENT = 'https://banc.invalid/webhook/crm-stock-mouvement';
process.env.CRM_BOUTIQUE_URL = URL_BOUTIQUE;
process.env.CRM_AVIS_GARANTIS_CLE = 'cle-factice-de-banc';
process.env.CRM_SECRET_INGESTION_AVIS = 'banc-ingestion-avis-sans-valeur-reelle';
process.env.CRM_SECRET_EXPORT_POSTE = 'banc-export-poste-sans-valeur-reelle-32c';
process.env.CRM_AVIS_TACHES_DEPUIS = '2026-01-01';
process.env.CRM_UTILISATEUR_SAV = 'Jay';
process.env.CRM_PORT = String(PORT);
delete process.env.CRM_EXPORT_META_CLES;
delete process.env.CRM_EXPORT_META_ABSENTE;

await nettoyer();
const LIGNES = await semer();

await import(pathToFileURL(path.join(RACINE, 'server.js')).href);
await new Promise((r) => setTimeout(r, 300));

// --- Petit client HTTP -----------------------------------------------
const BASE = `http://127.0.0.1:${PORT}`;
let cookie = '';
async function api(methode, chemin, corps) {
    const r = await fetchReel(`${BASE}${chemin}`, {
        method: methode,
        headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
        body: corps === undefined ? undefined : JSON.stringify(corps),
    });
    const texte = await r.text();
    return { statut: r.status, entetes: r.headers, corps: texte ? JSON.parse(texte) : null };
}

let ko = 0;
const dit = (label, ok, detail) => {
    console.log((ok ? '  ok    ' : '  ECHEC ') + label + (detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
    if (!ok) ko += 1;
};
const enStock = async (uuid) => (await adminStock.query(
    `SELECT * FROM vue_mouvements WHERE uuid = $1`, [uuid])).rows[0] ?? null;

// =====================================================================
// 0. Session
// =====================================================================
const login = await api('POST', '/api/login', { motDePasse: MOT_DE_PASSE });
cookie = (login.entetes.get('set-cookie') ?? '').split(',').map((c) => c.split(';')[0]).join('; ');
dit('la session s ouvre', login.statut === 200 && cookie.length > 0);

// =====================================================================
// 1. La commande, telle que le formulaire la voit
// =====================================================================
await piloter('/banc/export', { commande_id: COMMANDE, absente: true });
const lecture = await api('GET', `/api/stock/commande?numero=457118`);
dit('la commande se lit par son numero affiche', lecture.statut === 200 && lecture.corps?.commande?.id === COMMANDE);
const lc = lecture.corps?.commande?.lignes ?? [];
dit('le cadeau est de la fleur, sans le paquet-cadeau',
    lc.find((l) => l.produit.startsWith('🎁'))?.variete === 'GORILLA GLUE'
        && lc.find((l) => l.produit.startsWith('🎁'))?.cadeau === true);
dit('2 x 1 g font 2 grammes', lc.find((l) => l.produit.startsWith('WHITE'))?.grammes === 2);
const promo = lc.find((l) => l.produit.includes('SMALL BUD OG'));
dit('le cadeau avec texte de promo est compte en SMALL BUD OG, 10 g',
    promo?.variete === 'SMALL BUD OG' && promo?.grammage === 10 && promo?.cadeau === true, promo);
dit('le grinder n a pas de grammage', lc.find((l) => l.produit === 'GRINDER METAL')?.grammage === null);
dit('sans meta d export : NON exportee (le plugin ne la pose qu a l export)',
    lecture.corps?.export?.exportee === false, lecture.corps?.export);
// La lecture est EN DIRECT : le faux n8n en panne = etat inconnu, meme si
// un webhook stocke disait autre chose.
await piloter('/banc/panne', { actif: true });
dit('lecture en direct impossible : etat INCONNU',
    (await api('GET', `/api/commandes/${COMMANDE}/export`)).corps?.exportee === null);
await piloter('/banc/panne', { actif: false });
dit('commande inconnue : 404', (await api('GET', '/api/stock/commande?numero=999999')).statut === 404);
await piloter('/banc/export', { commande_id: COMMANDE, introuvable: true });
dit('commande inconnue de WooCommerce : etat INCONNU',
    (await api('GET', `/api/commandes/${COMMANDE}/export`)).corps?.exportee === null);
await piloter('/banc/export', { commande_id: COMMANDE, absente: true });

// =====================================================================
// 2. Les six types
// =====================================================================
// 2.1 Echantillon, avec commande, depuis le catalogue
let r = await api('POST', '/api/stock/mouvements', {
    type: 'echantillon', numero_commande: '457118',
    lignes: [{ variete: 'WHITE WIDOW V3', grammage: 1, quantite: 2 }],
});
let m = r.corps?.mouvements?.[0];
dit('echantillon : 200, envoye', r.statut === 200 && m?.envoi_statut === 'envoye', r.corps);
let s = m && await enStock(m.uuid);
dit('  ... et il est dans le stock, sens -1, 2 g', s?.sens === -1 && s?.grammes === 2 && s?.source === 'sav');
dit('  ... avec les identifiants boutique', s?.product_id === 45380 && s?.variation_id === 48427);
dit('  ... reference = le n° de commande', s?.reference === '457118' && s?.commande_id === COMMANDE);
dit('  ... saisi par Jay', s?.saisi_par === 'Jay');
const uuidEchantillon = m?.uuid;
const idEchantillon = m?.id;

// 2.2 Echantillon SANS commande : ticket SAV-<id>
r = await api('POST', '/api/stock/mouvements', {
    type: 'echantillon', lignes: [{ variete: 'LA CRÈME', grammage: 10, quantite: 1 }],
});
m = r.corps?.mouvements?.[0];
dit('echantillon sans commande : ticket SAV-<id>', r.statut === 200 && m?.reference === `SAV-${m?.id}`, m?.reference);

// 2.3 Cadeau / ajout : commande obligatoire
r = await api('POST', '/api/stock/mouvements', {
    type: 'cadeau_ajout', lignes: [{ variete: 'LA CRÈME', grammage: 10, quantite: 1 }],
});
dit('cadeau sans commande : refuse', r.statut === 400, r.corps);
r = await api('POST', '/api/stock/mouvements', {
    type: 'cadeau_ajout', numero_commande: '457118',
    lignes: [{ variete: 'GORILLA GLUE', grammage: 4, quantite: 1 }],
});
m = r.corps?.mouvements?.[0];
s = m && await enStock(m.uuid);
dit('cadeau / ajout : envoye, sens -1, 4 g', r.statut === 200 && s?.sens === -1 && s?.grammes === 4);

// 2.4 Echange : le produit envoye
r = await api('POST', '/api/stock/mouvements', {
    type: 'echange_envoi', numero_commande: '457118',
    lignes: [{ variete: 'WHITE WIDOW V3', grammage: 4, quantite: 1 }],
});
m = r.corps?.mouvements?.[0];
s = m && await enStock(m.uuid);
dit('echange : envoye, sens -1', r.statut === 200 && s?.sens === -1 && s?.produit === 'WHITE WIDOW V3 - 4 grammes');

// 2.5 Renvoi d un colis perdu : les lignes de la commande, cadeau compris
r = await api('POST', '/api/stock/mouvements', {
    type: 'renvoi_colis_perdu', numero_commande: '457118',
    lignes: [{ ligne_id: LIGNES['🎁 - GORILLA GLUE - 10 grammes'] },
             { ligne_id: LIGNES['WHITE WIDOW V3 - 1 gramme'] },
             { ligne_id: LIGNES['LA CRÈME - 20 grammes'] }],
});
dit('renvoi colis perdu : trois lignes, toutes envoyees',
    r.statut === 200 && r.corps?.mouvements?.length === 3
        && r.corps.mouvements.every((x) => x.envoi_statut === 'envoye'));
const cadeau = r.corps?.mouvements?.find((x) => x.produit.startsWith('🎁'));
s = cadeau && await enStock(cadeau.uuid);
dit('  ... le cadeau part en GORILLA GLUE, 10 g, sens -1',
    s?.variete === 'GORILLA GLUE' && s?.grammes === 10 && s?.sens === -1 && s?.product_id === 60941);
const ww = r.corps?.mouvements?.find((x) => x.produit.startsWith('WHITE'));
dit('  ... 2 x 1 g = 2 g', ww?.grammes === 2 && ww?.quantite === 2);

// 2.6 Renvoi d une ligne sans grammage : refuse
r = await api('POST', '/api/stock/mouvements', {
    type: 'renvoi_colis_perdu', numero_commande: '457118', lignes: [{ ligne_id: LIGNES['GRINDER METAL'] }],
});
dit('une ligne sans grammage est refusee', r.statut === 400 && /grammage/.test(r.corps?.erreur ?? ''), r.corps);
r = await api('POST', '/api/stock/mouvements', {
    type: 'renvoi_colis_perdu', numero_commande: '457118', lignes: [{ ligne_id: 999999999 }],
});
dit('une ligne d une autre commande est refusee', r.statut === 400);

// 2.7 Retour revendable : +
r = await api('POST', '/api/stock/mouvements', {
    type: 'retour_revendable', numero_commande: '457118',
    lignes: [{ ligne_id: LIGNES['LA CRÈME - 20 grammes'] }],
});
m = r.corps?.mouvements?.[0];
s = m && await enStock(m.uuid);
dit('retour revendable : envoye, sens +1, 20 g', r.statut === 200 && s?.sens === 1 && s?.grammes === 20);

// 2.8 Annulation d une commande exportee : la garde
const annulation = { type: 'annulation_export', numero_commande: '457118',
                     lignes: [{ ligne_id: LIGNES['WHITE WIDOW V3 - 1 gramme'] }] };
await piloter('/banc/panne', { actif: true });
r = await api('POST', '/api/stock/mouvements', annulation);
dit('annulation, export inconnu (lecture en panne) : refusee (409), rien d ecrit',
    r.statut === 409 && /vérifier/.test(r.corps?.erreur ?? ''), r.corps?.erreur);
await piloter('/banc/panne', { actif: false });
await piloter('/banc/export', { commande_id: COMMANDE, absente: true });
r = await api('POST', '/api/stock/mouvements', annulation);
dit('annulation, meta absente = non exportee : refusee (409)', r.statut === 409 && /pas exportée/.test(r.corps?.erreur ?? ''));
await piloter('/banc/export', { commande_id: COMMANDE, statut: 'processing',
                                meta: { woe_order_exported: '0' } });
r = await api('POST', '/api/stock/mouvements', annulation);
dit('annulation, woe_order_exported = 0 : refusee (409)', r.statut === 409 && /pas exportée/.test(r.corps?.erreur ?? ''));
const avant = (await adminCrm.query(`SELECT count(*)::int AS n FROM mouvements_sav`)).rows[0].n;
await piloter('/banc/export', { commande_id: COMMANDE, statut: 'completed',
                                meta: { woe_order_exported: '1' } });
r = await api('POST', '/api/stock/mouvements', annulation);
m = r.corps?.mouvements?.[0];
s = m && await enStock(m.uuid);
dit('annulation, woe_order_exported = 1 : envoyee, sens +1', r.statut === 200 && s?.sens === 1 && s?.grammes === 2, r.corps?.erreur);
const apres = (await adminCrm.query(`SELECT count(*)::int AS n FROM mouvements_sav`)).rows[0].n;
dit('  ... les refus n avaient rien ecrit', apres === avant + 1);
dit('l etat d export se lit aussi pour le panneau',
    (await api('GET', `/api/commandes/${COMMANDE}/export`)).corps?.exportee === true);
// 2.9 Annulation partielle d'un produit qui n'est PLUS dans la commande
// (retire via « Modifier la commande » apres l'export) : une ligne
// catalogue, avec ou sans lignes de la commande. Karol, 23/09/2026.
r = await api('POST', '/api/stock/mouvements', {
    type: 'annulation_export', numero_commande: '457118',
    lignes: [{ variete: 'WHITE WIDOW V3', grammage: 4, quantite: 1 }],
});
m = r.corps?.mouvements?.[0];
s = m && await enStock(m.uuid);
dit('annulation d un produit hors commande (catalogue) : +4 g', r.statut === 200 && s?.sens === 1 && s?.grammes === 4, r.corps?.erreur);
r = await api('POST', '/api/stock/mouvements', {
    type: 'annulation_export', numero_commande: '457118',
    lignes: [{ ligne_id: LIGNES['LA CRÈME - 20 grammes'] }, { variete: 'SMALL BUD OG', grammage: 10, quantite: 1 }],
});
dit('annulation mixte (ligne de commande + catalogue) : deux lignes envoyees',
    r.statut === 200 && r.corps?.mouvements?.length === 2
        && r.corps.mouvements.every((x) => x.envoi_statut === 'envoye'), r.corps?.erreur);
r = await api('POST', '/api/stock/mouvements', {
    type: 'renvoi_colis_perdu', numero_commande: '457118',
    lignes: [{ ligne_id: LIGNES['🎁 – SMALL BUD OG (2 grammes achetés = 1 gramme offert ; 15 g max) - 10 grammes'] }],
});
m = r.corps?.mouvements?.[0];
s = m && await enStock(m.uuid);
dit('le cadeau promo part en SMALL BUD OG avec les identifiants du vrai produit',
    s?.variete === 'SMALL BUD OG' && s?.grammes === 10 && s?.product_id === 60950 && s?.variation_id === 60953, s && { v: s.variete, p: s.product_id });

// 2.10 Un produit retire de la commande et ABSENT du catalogue (retire de la
// vente) : accepte seulement avec hors_catalogue, sans identifiant boutique.
r = await api('POST', '/api/stock/mouvements', {
    type: 'annulation_export', numero_commande: '457118',
    lignes: [{ variete: 'VARIETE RETIREE DE LA VENTE', grammage: 5, quantite: 1 }],
});
dit('hors catalogue sans le drapeau : refuse', r.statut === 400 && /inconnue/.test(r.corps?.erreur ?? ''));
r = await api('POST', '/api/stock/mouvements', {
    type: 'annulation_export', numero_commande: '457118',
    lignes: [{ variete: 'VARIETE RETIREE DE LA VENTE', grammage: 5, quantite: 1, hors_catalogue: true }],
});
m = r.corps?.mouvements?.[0];
s = m && await enStock(m.uuid);
dit('hors catalogue avec le drapeau (prerempli depuis le panneau) : +5 g, sans identifiants',
    r.statut === 200 && s?.sens === 1 && s?.grammes === 5 && s?.product_id === null, r.corps?.erreur);

// =====================================================================
// 3. Ce que la base Stock refuse d elle-meme (par le webhook, code des specs)
// =====================================================================
r = await api('POST', '/api/stock/mouvements', { type: 'promo', lignes: [{ variete: 'X', grammage: 1, quantite: 1 }] });
dit('type inconnu : le serveur refuse avant d ecrire', r.statut === 400);
const brut = {
    uuid: 'eeeeeeee-0000-4000-8000-000000000001', source: 'sav', type: 'promo',
    variete: 'WHITE WIDOW V3', produit: 'WHITE WIDOW V3 - 1 gramme', grammage: 1, quantite: 1, grammes: 1,
    reference: '457118', commande_id: COMMANDE, saisi_par: 'Jay', saisi_le: new Date().toISOString(),
};
let w = await webhookDirect(brut);
dit('type inconnu au webhook : 400, refuse par la base', w.statut === 400 && /inconnu/.test(w.corps?.erreur ?? ''), w.corps);
w = await webhookDirect({ ...brut, type: 'echantillon' });
dit('uuid neuf au webhook : 200', w.statut === 200 && w.corps?.ok === true, w.corps);
w = await webhookDirect({ ...brut, type: 'echantillon' });
dit('uuid en double au webhook : 409 doublon', w.statut === 409 && w.corps?.doublon === true, w.corps);
dit('  ... et une seule ligne en base',
    (await adminStock.query(`SELECT count(*)::int AS n FROM mouvements WHERE uuid = $1`, [brut.uuid])).rows[0].n === 1);
w = await webhookDirect({ ...brut, uuid: 'eeeeeeee-0000-4000-8000-000000000002', type: 'echantillon', sens: 1 });
s = await enStock('eeeeeeee-0000-4000-8000-000000000002');
dit('un sens envoye par l emetteur est ignore', s?.sens === -1);
w = await webhookDirect({ ...brut, uuid: 'eeeeeeee-0000-4000-8000-000000000003', type: 'echantillon', grammes: 0 });
dit('grammes a zero : refuse', w.statut === 400);
const sansSecret = await fetchReel(`http://127.0.0.1:${PORT_N8N}/webhook/crm-stock-mouvement`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(brut),
});
dit('sans secret : 403', sansSecret.status === 403);

// =====================================================================
// 4. La contre-passation
// =====================================================================
r = await api('POST', `/api/stock/mouvements/${idEchantillon}/annuler`, { commentaire: 'erreur de saisie' });
const cp = r.corps?.mouvement;
s = cp && await enStock(cp.uuid);
dit('contre-passation : envoyee, sens oppose (+1), memes grammes',
    r.statut === 200 && cp?.envoi_statut === 'envoye' && s?.sens === 1 && s?.grammes === 2
        && s?.annule_uuid === uuidEchantillon, r.corps);
dit('  ... le carnet la lit avec le sens +1', cp?.sens === 1 && cp?.type === 'contre_passation');
r = await api('POST', `/api/stock/mouvements/${idEchantillon}/annuler`, {});
dit('  ... une seconde fois : refusee', r.statut === 409, r.corps?.erreur);
r = await api('POST', `/api/stock/mouvements/${cp?.id}/annuler`, {});
dit('  ... annuler une contre-passation : refuse', r.statut === 409, r.corps?.erreur);
const orig = await enStock(uuidEchantillon);
dit('  ... la ligne d origine sait par qui elle est annulee', orig?.annule_par_uuid === cp?.uuid);

// =====================================================================
// 5. L echec d envoi, puis le renvoi
// =====================================================================
await piloter('/banc/panne', { actif: true });
r = await api('POST', '/api/stock/mouvements', {
    type: 'echantillon', numero_commande: '457118',
    lignes: [{ variete: 'WHITE WIDOW V3', grammage: 10, quantite: 1 }],
});
m = r.corps?.mouvements?.[0];
dit('n8n en panne : 200, la saisie est conservee en ECHEC', r.statut === 200 && m?.envoi_statut === 'echec', m?.envoi_erreur);
dit('  ... et rien dans le stock', (await enStock(m?.uuid)) === null);
r = await api('POST', `/api/stock/mouvements/${m?.id}/annuler`, {});
dit('  ... pas de contre-passation d une ligne non recue', r.statut === 409);
await piloter('/banc/panne', { actif: false });
r = await api('POST', `/api/stock/mouvements/${m?.id}/renvoyer`);
dit('renvoi : envoye', r.statut === 200 && r.corps?.mouvement?.envoi_statut === 'envoye', r.corps);
s = await enStock(m?.uuid);
dit('  ... la ligne est dans le stock, meme uuid, 2 tentatives',
    s?.grammes === 10 && r.corps?.mouvement?.envoi_tentatives === 2);
r = await api('POST', `/api/stock/mouvements/${m?.id}/renvoyer`);
dit('  ... renvoyer une ligne recue : refuse', r.statut === 400);

// L'accuse perdu : la ligne est passee, le CRM ne le sait pas. Le renvoi
// tombe sur le doublon et conclut qu'elle est la-bas.
await adminCrm.query(`UPDATE mouvements_sav SET envoi_statut = 'echec', envoi_erreur = 'accuse perdu (simule)' WHERE id = $1`, [m?.id]);
r = await api('POST', `/api/stock/mouvements/${m?.id}/renvoyer`);
dit('accuse perdu puis renvoi : le doublon vaut succes', r.statut === 200 && r.corps?.mouvement?.envoi_statut === 'envoye');
dit('  ... et toujours une seule ligne dans le stock',
    (await adminStock.query(`SELECT count(*)::int AS n FROM mouvements WHERE uuid = $1`, [m?.uuid])).rows[0].n === 1);

// =====================================================================
// 6. L ecran Mouvements
// =====================================================================
r = await api('GET', '/api/stock/mouvements');
const liste = r.corps?.mouvements ?? [];
dit('le carnet se lit, stock joignable', r.statut === 200 && r.corps?.stock_joignable === true && liste.length >= 10);
dit('chaque ligne envoyee est rapprochee du stock',
    liste.filter((x) => x.envoi_statut === 'envoye').every((x) => x.stock?.id));
dit('la ligne annulee porte sa contre-passation',
    liste.find((x) => x.uuid === uuidEchantillon)?.annule_par_uuid === cp?.uuid);
dit('la recherche filtre par reference',
    (await api('GET', '/api/stock/mouvements?q=SAV-')).corps?.mouvements?.every((x) => x.reference.startsWith('SAV-')));

// =====================================================================
// 7. Sans session, rien ne passe
// =====================================================================
const memoire = cookie;
cookie = '';
dit('sans session : refuse', (await api('POST', '/api/stock/mouvements', {})).statut === 401);
cookie = memoire;

// --- Fin -------------------------------------------------------------
console.log(ko === 0 ? '\nTOUT PASSE' : `\n${ko} ECHEC(S)`);
fauxN8n.kill('SIGTERM');
await adminCrm.end();
await adminStock.end();
process.exit(ko === 0 ? 0 : 1);
