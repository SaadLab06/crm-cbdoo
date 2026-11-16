// =====================================================================
// Banc d'essai — les lignes de stock des RETOURS et des RENVOIS (12/11/2026)
// =====================================================================
//
// POURQUOI CE FICHIER EXISTE.
// Commande 46 14 33 : « Enlever » sur un cadeau de 2 g rendait « 2 g
// n'existe pas pour AMNESIA HAZE ». Meme famille de defaut ici : les
// lignes d'un retour ou d'un renvoi repassaient au CATALOGUE a chaque
// etape (creation, « Reçu », modification, « Renvoyer »). Un cadeau, une
// variete retiree de la vente, un catalogue injoignable bloquaient la
// reception d'un retour deja saisi.
//
// LA REGLE VERIFIEE (preparerLignesStock) :
//   - une ligne dont la variete est dans la COMMANDE (cadeau compris), ou
//     deja enregistree sur ce retour / ce renvoi, passe telle quelle ; le
//     catalogue ne donne que ses identifiants, et peut etre injoignable ;
//   - toute autre ligne passe au catalogue, comme un ajout.
//
// COMMENT : meme methode que route-commande-modifier.mjs — faux pg.Pool
// et faux fetch AVANT l'import de server.js, le serveur n'est pas modifie.
//
// USAGE : node outils/bancs/route-retours-renvois.mjs (et npm run bancs)
// =====================================================================

import pg from 'pg';
import { hash } from '@node-rs/argon2';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const PORT = 3986;
const MOT_DE_PASSE = 'banc-essai-mot-de-passe';
const URL_BOUTIQUE = 'https://boutique.invalid';
const URL_WEBHOOK_STOCK = 'https://banc.invalid/w6';

// --- La commande 46 14 33, telle qu'en base ---------------------------
const COMMANDE = '461433';
const LIGNES = [
    { ligne_id: 21, produit: '🎁 AMNESIA HAZE - 2 grammes', quantite: 1 },
    { ligne_id: 22, produit: 'SMALL BUD SHIVA HAZE - 20 grammes', quantite: 1 },     // pas au catalogue du banc
    { ligne_id: 23, produit: 'WHITE WIDOW V3 - 10 grammes', quantite: 1 },
];

// --- Le catalogue de la fausse boutique --------------------------------
const variation = (g, id) => ({ id, attributes: [{ value: `${g}-gramme${g > 1 ? 's' : ''}` }] });
const produit = (id, nom, paliers) => ({ id, name: nom, type: 'variable', variations: paliers.map(([g, vid]) => variation(g, vid)) });
const CATALOGUE = [
    produit(45380, 'WHITE WIDOW V3', [[1, 48427], [4, 45386], [10, 45385], [20, 45384]]),
    produit(88001, 'AMNESIA HAZE', [[1, 88011], [4, 88014], [10, 88010]]),
];
let boutique = 'panne';            // 'panne' | 'ok' — la boutique DEMARRE en panne

// --- La fausse base -----------------------------------------------------
const retours = new Map();          // id -> { id, statut, lignes, recu_le, commande_id }
const renvois = new Map();          // id -> { id, commande_numero, cause, lignes, uuid }
const mouvements = new Map();       // uuid -> ligne
let prochainId = 500;
const journal = [];

const contrePasseur = (l) => [...mouvements.values()].find((x) => x.annule_uuid === l.uuid) ?? null;

function repondre(texte, params = []) {
    const t = texte.replace(/\s+/g, ' ').trim();
    if (t === 'BEGIN' || t === 'COMMIT' || t === 'ROLLBACK') return { rows: [] };
    if (/^SELECT 1 FROM clients WHERE id = \$1/.test(t)) return { rows: params[0] === 1 ? [{ x: 1 }] : [] };
    if (/^SELECT 1 FROM commandes WHERE id = \$1 AND client_id = \$2/.test(t)) return { rows: params[0] === COMMANDE ? [{ x: 1 }] : [] };
    // lireCommandePourStock
    if (/FROM commandes o/.test(t) && /o\.id = \$1 OR o\.numero_affiche = \$1/.test(t)) {
        if (params[0] !== COMMANDE) return { rows: [] };
        return { rows: [{ id: COMMANDE, numero_affiche: COMMANDE, date_commande: new Date(), statut: 'processing',
                          client_id: 1, client_nom: 'Banc', lignes: LIGNES }] };
    }
    // lireCommandesEnrichies
    if (/FROM commandes o/.test(t) && /o\.id = ANY\(\$1::text\[\]\)/.test(t)) {
        if (!(params[0] ?? []).includes(COMMANDE)) return { rows: [] };
        return { rows: [{ id: COMMANDE, numero_affiche: COMMANDE, statut: 'processing', date_commande: new Date(),
                          date_paiement: new Date(), lignes: [], validee_le: null, probleme_motif: null }] };
    }
    if (/^INSERT INTO retours/.test(t)) {
        const id = prochainId++;
        retours.set(id, { id, statut: params[7], commande_id: params[2], recu_le: null,
                          lignes: params[9] ? JSON.parse(params[9]) : null });
        return { rows: [{ id }] };
    }
    if (/FROM retours r WHERE r\.id = \$1/.test(t)) {
        const r = retours.get(params[0]);
        return { rows: r ? [{ ...r }] : [] };
    }
    if (/^UPDATE retours SET statut = \$1, recu_le = now\(\), lignes = \$3/.test(t)) {
        const r = retours.get(params[1]);
        Object.assign(r, { statut: params[0], recu_le: new Date(), lignes: JSON.parse(params[2]) });
        return { rows: [] };
    }
    if (/^INSERT INTO renvois/.test(t)) {
        const id = prochainId++;
        renvois.set(id, { id, commande_numero: params[2], cause: params[5], uuid: params[7],
                          lignes: params[8] ? JSON.parse(params[8]) : null });
        return { rows: [{ id }] };
    }
    if (/AS cle_commande/.test(t) && /FROM renvois WHERE id = \$1/.test(t)) {
        const r = renvois.get(params[0]);
        return { rows: r ? [{ cle_commande: r.commande_numero, cle_date: '2026-11-12',
                              commande_numero: r.commande_numero, cause: r.cause, lignes: r.lignes }] : [] };
    }
    if (/^UPDATE renvois SET/.test(t)) {
        const r = renvois.get(params[0]);
        const noms = [...t.matchAll(/(\w+) = \$(\d+)/g)].filter(([, , n]) => n !== '1');
        for (const [, nom, n] of noms) if (nom === 'lignes') r.lignes = params[Number(n) - 1] ? JSON.parse(params[Number(n) - 1]) : null;
        return { rows: [] };
    }
    if (/nextval\('mouvements_sav_id_seq'\)/.test(t)) return { rows: [{ nextval: String(prochainId++) }] };
    if (/^SELECT m\.\* FROM mouvements_sav m/.test(t)) {               // contrePasserSaisie
        const [renvoiId, retourId, typeCp] = params;
        return { rows: [...mouvements.values()].filter((l) => l.type !== typeCp && !contrePasseur(l)
            && ((renvoiId !== null && l.renvoi_id === renvoiId) || (retourId !== null && l.retour_id === retourId))) };
    }
    if (/^INSERT INTO mouvements_sav/.test(t) && /annule_uuid/.test(t)) {
        const [type, variete, produit, product_id, variation_id, grammage, quantite, grammes,
               reference, commande_id, saisi_par, annule_uuid, commentaire, renvoi_id, retour_id] = params;
        const l = { id: prochainId++, uuid: `cp-${prochainId}`, type, variete, produit, product_id, variation_id, grammage,
                    quantite, grammes, reference, commande_id, saisi_par, annule_uuid, commentaire, renvoi_id, retour_id,
                    envoi_statut: 'en_attente', envoi_tentatives: 0, cree_le: new Date() };
        mouvements.set(l.uuid, l);
        return { rows: [l] };
    }
    if (/^INSERT INTO mouvements_sav/.test(t)) {
        const [id, uuid, type, variete, produit, product_id, variation_id, grammage, quantite, grammes,
               reference, commande_id, saisi_par, commentaire, renvoi_id, retour_id] = params;
        if (mouvements.has(uuid)) return { rows: [] };
        const l = { id, uuid, type, variete, produit, product_id, variation_id, grammage, quantite, grammes,
                    reference, commande_id, saisi_par, commentaire, renvoi_id, retour_id, annule_uuid: null,
                    envoi_statut: 'en_attente', envoi_tentatives: 0, cree_le: new Date() };
        mouvements.set(uuid, l);
        return { rows: [l] };
    }
    if (/^UPDATE mouvements_sav SET envoi_statut/.test(t)) {
        const l = [...mouvements.values()].find((x) => x.id === params[0]);
        if (!l) return { rows: [] };
        l.envoi_statut = params[1]; l.envoi_tentatives += 1;
        return { rows: [l] };
    }
    if (/INSERT INTO journal_actions/.test(t)) { journal.push(params); return { rows: [] }; }
    return { rows: [] };
}

pg.Pool.prototype.query = async function (texte, params) { return repondre(texte, params); };
pg.Pool.prototype.connect = async function () {
    return { query: async (texte, params) => repondre(texte, params), release: () => {} };
};
pg.Pool.prototype.end = async function () {};

globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    if (u.startsWith(URL_BOUTIQUE)) {
        if (boutique === 'panne') throw new Error('boutique injoignable (simule)');
        const page = Number(new URL(u).searchParams.get('page'));
        return { ok: true, status: 200, json: async () => (page === 1 ? CATALOGUE : []) };
    }
    if (u === URL_WEBHOOK_STOCK || u.startsWith('https://banc.invalid/')) {
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    throw new Error(`appel reseau imprevu : ${u}`);
};

process.env.CRM_DATABASE_URL = 'postgres://banc@127.0.0.1:1/banc';
process.env.CRM_SESSION_SECRET = 'banc-essai-secret-de-session-sans-valeur';
process.env.CRM_PASSWORD_HASH = await hash(MOT_DE_PASSE);
process.env.CRM_WEBHOOK_MAIL_ENVOI = 'https://banc.invalid/w1';
process.env.CRM_WEBHOOK_MAIL_TRAITE = 'https://banc.invalid/w2';
process.env.CRM_SECRET_WEBHOOK_MAIL = 'banc-secret-webhook-sans-valeur-reelle';
process.env.CRM_WEBHOOK_RENVOI_CREER = 'https://banc.invalid/w3';
process.env.CRM_WEBHOOK_RENVOI_MODIFIER = 'https://banc.invalid/w4';
process.env.CRM_WEBHOOK_RENVOI_SUPPRIMER = 'https://banc.invalid/w5';
process.env.CRM_WEBHOOK_COMMANDE_MODIFIER = 'https://banc.invalid/w7';
process.env.CRM_WEBHOOK_COMMANDE_LIRE = 'https://banc.invalid/w8';
process.env.CRM_WEBHOOK_STOCK_MOUVEMENT = URL_WEBHOOK_STOCK;
process.env.CRM_STOCK_DATABASE_URL = 'postgres://banc@127.0.0.1:1/stock';
process.env.CRM_BOUTIQUE_URL = URL_BOUTIQUE;
process.env.CRM_AVIS_GARANTIS_CLE = 'cle-factice-de-banc';
process.env.CRM_SECRET_INGESTION_AVIS = 'banc-ingestion-avis-sans-valeur-reelle';
process.env.CRM_AVIS_TACHES_DEPUIS = '2026-01-01';
process.env.CRM_SECRET_EXPORT_POSTE = 'banc-secret-export-poste-sans-valeur-reelle-0123';
process.env.CRM_PORT = String(PORT);

const RACINE = path.dirname(path.dirname(import.meta.dirname));
await import(pathToFileURL(path.join(RACINE, 'server.js')).href);
await new Promise((r) => setTimeout(r, 300));

const BASE = `http://127.0.0.1:${PORT}`;
let cookie = '';
async function appeler(chemin, corps, methode = 'POST') {
    const { request } = await import('node:http');
    return new Promise((resolve, reject) => {
        const donnees = JSON.stringify(corps ?? {});
        const req = request(`${BASE}${chemin}`, {
            method: methode,
            headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(donnees), ...(cookie ? { cookie } : {}) },
        }, (res) => {
            let t = '';
            res.on('data', (c) => { t += c; });
            res.on('end', () => resolve({ statut: res.statusCode, entetes: res.headers, corps: t ? JSON.parse(t) : null }));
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
const vivants = (type) => [...mouvements.values()].filter((l) => l.type === type && !contrePasseur(l));

const login = await appeler('/api/login', { motDePasse: MOT_DE_PASSE });
cookie = (login.entetes['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; ');
dit('la session s ouvre', login.statut === 200 && cookie.length > 0);

// --- 1. BOUTIQUE EN PANNE : les lignes de la commande passent quand meme --
const retour = await appeler('/api/retours', {
    transporteur: 'Colissimo', statut: 'En transit retour', motif: 'refus', date_retour: '2026-11-12',
    client_id: 1, commande_id: COMMANDE,
    lignes: [
        { variete: 'AMNESIA HAZE', grammage: 2, quantite: 1, libre: false },   // le cadeau, palier non vendu
        { variete: 'SMALL BUD SHIVA HAZE', grammage: 20, quantite: 1 },        // pas au catalogue
        { variete: 'WHITE WIDOW V3', grammage: 3, quantite: 1, libre: true },  // retour partiel, poids libre
    ],
});
dit('retour : cadeau 2 g + variete hors catalogue + poids libre, boutique en panne : 201', retour.statut === 201, retour.corps);
const idRetour = retour.corps?.id;
const horsCommande = await appeler('/api/retours', {
    transporteur: 'Colissimo', statut: 'En transit retour', motif: 'refus', date_retour: '2026-11-12',
    client_id: 1, commande_id: COMMANDE, lignes: [{ variete: 'VARIETE INVENTEE', grammage: 10, quantite: 1 }],
});
dit('retour : une variete hors commande passe au catalogue (en panne : pas de 201)', horsCommande.statut !== 201, horsCommande.statut);

const recu = await appeler(`/api/retours/${idRetour}`, {
    statut: 'Reçu à l\'entrepôt', revendable: [1, 1, 1], uuid: '46143300-0000-4000-8000-0000000000a1',
}, 'PATCH');
dit('reception « Reçu », boutique en panne : 200', recu.statut === 200, recu.corps);
const rr = vivants('retour_revendable');
dit('reception : 3 mouvements « Retour revendable », grammages de la commande, sans identifiants',
    rr.length === 3 && rr.map((l) => `${l.variete}:${l.grammage}`).join(',') === 'AMNESIA HAZE:2,SMALL BUD SHIVA HAZE:20,WHITE WIDOW V3:3'
    && rr.every((l) => l.variation_id === null && l.product_id === null), rr.map((l) => `${l.variete}:${l.grammage}:${l.product_id}`));

// « Renvoyer » un retour recu : un renvoi avec les lignes du retour.
const renvoi = await appeler('/api/renvois', {
    commande_numero: COMMANDE, client_id: 1, date_renvoi: '2026-11-12', cause: 'retour renvoye',
    uuid: '46143300-0000-4000-8000-0000000000b1',
    lignes: [{ variete: 'AMNESIA HAZE', grammage: 2, quantite: 1 }, { variete: 'SMALL BUD SHIVA HAZE', grammage: 20, quantite: 1 }],
});
dit('renvoi (Renvoyer un retour), boutique en panne : 201, 2 mouvements', renvoi.statut === 201
    && vivants('renvoi_colis_perdu').length === 2, renvoi.corps);

// --- 2. BOUTIQUE REVENUE : les identifiants arrivent, le controle reste pour le reste
boutique = 'ok';
const renvoi2 = await appeler('/api/renvois', {
    commande_numero: COMMANDE, client_id: 1, date_renvoi: '2026-11-12', cause: 'colis perdu',
    uuid: '46143300-0000-4000-8000-0000000000b2',
    lignes: [{ variete: 'AMNESIA HAZE', grammage: 2, quantite: 1 }, { variete: 'WHITE WIDOW V3', grammage: 10, quantite: 1 }],
});
const parVariete = (id) => Object.fromEntries([...mouvements.values()].filter((l) => l.renvoi_id === id).map((l) => [l.variete, l]));
const m2 = parVariete(renvoi2.corps?.id);
dit('renvoi, boutique ok : cadeau 2 g = product_id sans variation, 10 g = sa variation',
    renvoi2.statut === 201 && m2['AMNESIA HAZE']?.product_id === 88001 && m2['AMNESIA HAZE']?.variation_id === null
    && m2['WHITE WIDOW V3']?.variation_id === 45385, m2);
const inconnue = await appeler('/api/renvois', {
    commande_numero: COMMANDE, client_id: 1, date_renvoi: '2026-11-12', uuid: '46143300-0000-4000-8000-0000000000b3',
    lignes: [{ variete: 'VARIETE INVENTEE', grammage: 10, quantite: 1 }],
});
dit('renvoi : une variete ni dans la commande ni au catalogue : 400', inconnue.statut === 400
    && /variété inconnue/.test(inconnue.corps?.erreur ?? ''), inconnue.corps);
const palier = await appeler('/api/renvois', {
    commande_numero: COMMANDE, client_id: 1, date_renvoi: '2026-11-12', uuid: '46143300-0000-4000-8000-0000000000b4',
    lignes: [{ variete: 'AMNESIA HAZE', grammage: 7, quantite: 1 }],
});
dit('renvoi : variete de la commande, 7 g : accepte (produit du colis)', palier.statut === 201, palier.corps);

// --- 3. MODIFIER un renvoi : une ligne deja enregistree ne repasse pas au catalogue
renvois.set(900, { id: 900, commande_numero: COMMANDE, cause: 'ancien', uuid: null,
                   lignes: [{ variete: 'VIEILLE VARIETE', grammage: 4, quantite: 1, libre: false }] });
const modif = await appeler('/api/renvois/900', {
    commande_numero: COMMANDE, client_id: 1, date_renvoi: '2026-11-12', cause: 'ancien, quantite 2',
    uuid: '46143300-0000-4000-8000-0000000000c1',
    lignes: [{ variete: 'VIEILLE VARIETE', grammage: 4, quantite: 2 }],
}, 'PATCH');
dit('modifier un renvoi : la ligne deja enregistree (retiree du catalogue) passe', modif.statut === 200, modif.corps);
const modifNouvelle = await appeler('/api/renvois/900', {
    commande_numero: COMMANDE, client_id: 1, date_renvoi: '2026-11-12', cause: 'ajout',
    uuid: '46143300-0000-4000-8000-0000000000c2',
    lignes: [{ variete: 'VIEILLE VARIETE', grammage: 4, quantite: 2 }, { variete: 'AUTRE INVENTEE', grammage: 4, quantite: 1 }],
}, 'PATCH');
dit('modifier un renvoi : une NOUVELLE variete inconnue reste refusee', modifNouvelle.statut === 400, modifNouvelle.corps);

console.log(ko === 0 ? '\nTOUT PASSE' : `\n${ko} ECHEC(S)`);
process.exit(ko === 0 ? 0 : 1);
