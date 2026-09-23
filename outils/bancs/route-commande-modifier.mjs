// =====================================================================
// Banc d'essai — la ROUTE « Modifier la commande » du serveur
// =====================================================================
//
// POURQUOI CE FICHIER EXISTE.
// Le 21/09/2026, le workflow n8n avait ete essaye en reel sur la commande
// 457118 et passait, mais la MOITIE CRM de la chaine n'avait jamais
// tourne : le panneau appelle server.js, qui compose les grammages,
// construit le diff, appelle n8n, puis reecrit `lignes_commande` avec ce
// que WooCommerce a repondu. Rien de tout ca n'etait verifie.
//
// Ce qu'il attrape, et qui ne se verrait sinon qu'en production :
//   - un diff qui partirait avec le mauvais woo_line_id, donc un retrait
//     sur la mauvaise ligne de la vraie commande ;
//   - une variete recomposee a moitie, qui laisserait des lignes
//     orphelines dans WooCommerce ;
//   - une ecriture en base qui partirait AVANT la reponse de n8n, ou qui
//     ecrirait notre estimation de prix au lieu de la sienne ;
//   - un plafond de 50 g ou un retrait superieur au commande qui
//     passerait cote serveur parce que seul le navigateur le verifiait ;
//   - un echec du webhook qui laisserait quand meme des traces en base.
//
// COMMENT, SANS BASE NI RESEAU.
// `pg.Pool.prototype` est remplace AVANT l'import de server.js : les deux
// voient le meme module, donc le serveur parle a un faux pool qui
// enregistre ses requetes. `fetch` est remplace pareil, pour la boutique
// et pour le webhook n8n. Le serveur lui-meme n'est pas modifie d'un
// caractere, c'est bien lui qu'on execute.
//
// Les valeurs viennent de la commande d'essai 457118, relevee le
// 21/09/2026.
//
// USAGE : npm run bancs
// =====================================================================

import pg from 'pg';
import { hash } from '@node-rs/argon2';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const PORT = 3987;
const MOT_DE_PASSE = 'banc-essai-mot-de-passe';
const URL_BOUTIQUE = 'https://boutique.invalid';
const URL_WEBHOOK = 'https://n8n.invalid/webhook/crm-commande-modifier';
// Le webhook de LECTURE d'une commande (chantier Stock SAV, 23/09/2026) :
// la route le consulte avant toute modification pour refuser une commande
// deja exportee. `etatExport` est fixe par chaque essai.
const URL_WEBHOOK_LIRE = 'https://n8n.invalid/webhook/crm-commande-lire';
let etatExport = { ok: true, statut: 'processing', meta: {} };

// --- Les lignes de la commande d'essai, telles qu'en base ------------
// `id` est lignes_commande.id, `woo_line_id` est la ligne chez
// WooCommerce. Les confondre est precisement le bug qu'on cherche.
const LIGNES = [
    { id: 11, woo_line_id: '428256', produit: '🎁 - GORILLA GLUE - 10 grammes', quantite: 1, prix_unitaire_cts: 0 },
    { id: 12, woo_line_id: '428257', produit: 'LA CRÈME - 20 grammes', quantite: 1, prix_unitaire_cts: 5998 },
    { id: 13, woo_line_id: '428258', produit: 'WHITE WIDOW V3 - 1 gramme', quantite: 1, prix_unitaire_cts: 347 },
    { id: 14, woo_line_id: '428259', produit: 'SMALL BUD OG - 10 grammes', quantite: 1, prix_unitaire_cts: 1576 },
    { id: 15, woo_line_id: '428260', produit: 'AK-47 CBD - 100 grammes', quantite: 1, prix_unitaire_cts: 12776 },
    { id: 16, woo_line_id: '428261', produit: 'BOX SIGNATURE - 5 grammes', quantite: 1, prix_unitaire_cts: 1890 },
];

// --- Le catalogue que la fausse boutique rend ------------------------
const variation = (g, id) => ({ id, attributes: [{ value: `${g}-gramme${g > 1 ? 's' : ''}` }] });
const produit = (id, nom, paliers) => ({
    id, name: nom, type: 'variable',
    variations: paliers.map(([g, vid]) => variation(g, vid)),
});
const CATALOGUE = [
    produit(45380, 'WHITE WIDOW V3',
        [[1, 48427], [4, 45386], [10, 45385], [20, 45384], [50, 45383], [100, 45382]]),
    produit(197722, 'LA CRÈME', [[10, 197726], [20, 197727]]),
    produit(60941, 'SMALL BUD OG', [[10, 60944], [20, 60945]]),
    produit(91992, 'AK-47 CBD', [[10, 91996], [100, 91998]]),
    // Le piege : un cadeau, qui se decoupe parfaitement en « variete »
    // mais ne doit JAMAIS entrer au catalogue.
    produit(156101, '🎁 - GORILLA GLUE', [[10, 156104]]),
];

// --- Le faux pool ----------------------------------------------------
const sql = [];                      // tout ce que le serveur a demande
let echecTransaction = false;

function repondre(texte, params) {
    sql.push({ texte: texte.replace(/\s+/g, ' ').trim().slice(0, 90), params });
    if (/FROM commandes WHERE id/.test(texte)) {
        return { rows: [{ id: '457118', numero_affiche: '457118' }] };
    }
    if (/FROM lignes_commande WHERE commande_id/.test(texte)) {
        return { rows: LIGNES.map((l) => ({ ...l })) };
    }
    if (echecTransaction && /INSERT INTO lignes_commande/.test(texte)) {
        throw new Error('ecriture refusee (simulee)');
    }
    return { rows: [] };
}

pg.Pool.prototype.query = async function (texte, params) { return repondre(texte, params); };
pg.Pool.prototype.connect = async function () {
    return {
        query: async (texte, params) => repondre(texte, params),
        release: () => {},
    };
};
pg.Pool.prototype.end = async function () {};

// --- Le faux reseau --------------------------------------------------
let dernierEnvoiWebhook = null;
let reponseWebhook = null;           // fixee par chaque essai

globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    if (u.startsWith(URL_BOUTIQUE)) {
        const page = Number(new URL(u).searchParams.get('page'));
        return { ok: true, status: 200, json: async () => (page === 1 ? CATALOGUE : []) };
    }
    if (u === URL_WEBHOOK_LIRE) {
        if (etatExport === 'panne') throw new Error('injoignable (simule)');
        return { ok: true, status: 200, json: async () => etatExport };
    }
    if (u === URL_WEBHOOK) {
        dernierEnvoiWebhook = {
            secret: options.headers?.['x-crm-secret'],
            corps: JSON.parse(options.body),
        };
        if (reponseWebhook === 'panne') throw new Error('injoignable (simule)');
        return { ok: true, status: 200, json: async () => reponseWebhook };
    }
    throw new Error(`appel reseau imprevu : ${u}`);
};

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
process.env.CRM_WEBHOOK_COMMANDE_MODIFIER = URL_WEBHOOK;
process.env.CRM_WEBHOOK_COMMANDE_LIRE = URL_WEBHOOK_LIRE;
process.env.CRM_WEBHOOK_STOCK_MOUVEMENT = 'https://banc.invalid/w6';
process.env.CRM_STOCK_DATABASE_URL = 'postgres://banc@127.0.0.1:1/stock';
process.env.CRM_BOUTIQUE_URL = URL_BOUTIQUE;
process.env.CRM_AVIS_GARANTIS_CLE = 'cle-factice-de-banc';
process.env.CRM_SECRET_INGESTION_AVIS = 'banc-ingestion-avis-sans-valeur-reelle';
process.env.CRM_AVIS_TACHES_DEPUIS = '2026-01-01';
process.env.CRM_PORT = String(PORT);

const RACINE = path.dirname(path.dirname(import.meta.dirname));
await import(pathToFileURL(path.join(RACINE, 'server.js')).href);
await new Promise((r) => setTimeout(r, 300));   // le temps que listen() prenne

// --- Petit client HTTP -----------------------------------------------
const BASE = `http://127.0.0.1:${PORT}`;
let cookie = '';

async function appeler(chemin, corps) {
    const r = await new Promise((resolve, reject) => {
        import('node:http').then(({ request }) => {
            const donnees = JSON.stringify(corps);
            const req = request(`${BASE}${chemin}`, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'content-length': Buffer.byteLength(donnees),
                    ...(cookie ? { cookie } : {}),
                },
            }, (res) => {
                let t = '';
                res.on('data', (c) => { t += c; });
                res.on('end', () => resolve({
                    statut: res.statusCode,
                    entetes: res.headers,
                    corps: t ? JSON.parse(t) : null,
                }));
            });
            req.on('error', reject);
            req.end(donnees);
        });
    });
    return r;
}

let ko = 0;
const dit = (label, ok, detail) => {
    console.log((ok ? '  ok    ' : '  ECHEC ') + label + (detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
    if (!ok) ko += 1;
};

// --- 0. Session ------------------------------------------------------
const login = await appeler('/api/login', { motDePasse: MOT_DE_PASSE });
cookie = (login.entetes['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; ');
dit('la session s ouvre', login.statut === 200 && cookie.length > 0);

// --- 1. Le cas nominal : 15 g de WHITE WIDOW + retrait du cadeau -----
sql.length = 0;
dernierEnvoiWebhook = null;
reponseWebhook = {
    ok: true,
    total_cts: 26857,
    lignes: [
        { woo_line_id: '428257', produit: 'LA CRÈME - 20 grammes', quantite: 1, prix_unitaire_cts: 5998 },
        { woo_line_id: '428259', produit: 'SMALL BUD OG - 10 grammes', quantite: 1, prix_unitaire_cts: 1576 },
        { woo_line_id: '428260', produit: 'AK-47 CBD - 100 grammes', quantite: 1, prix_unitaire_cts: 12776 },
        { woo_line_id: '428261', produit: 'BOX SIGNATURE - 5 grammes', quantite: 1, prix_unitaire_cts: 1890 },
        { woo_line_id: '428345', produit: 'WHITE WIDOW V3 - 10 grammes', quantite: 1, prix_unitaire_cts: 2963 },
        { woo_line_id: '428346', produit: 'WHITE WIDOW V3 - 4 grammes', quantite: 1, prix_unitaire_cts: 1307 },
        { woo_line_id: '428347', produit: 'WHITE WIDOW V3 - 1 gramme', quantite: 1, prix_unitaire_cts: 347 },
    ],
};

const nominal = await appeler('/api/commandes/457118/modifier', {
    varietes: [{ nom: 'WHITE WIDOW V3', grammes: 15 }],
    retirer_lignes: [11],                       // le cadeau, par lignes_commande.id
});

dit('la route repond 200', nominal.statut === 200, nominal.corps);

const envoi = dernierEnvoiWebhook?.corps ?? {};
dit('le secret voyage dans l en-tete',
    dernierEnvoiWebhook?.secret === process.env.CRM_SECRET_WEBHOOK_MAIL);
dit('le retrait porte le woo_line_id, PAS le lignes_commande.id',
    JSON.stringify((envoi.retirer ?? []).slice().sort()) === JSON.stringify(['428256', '428258']),
    envoi.retirer);
dit('15 g sont composes en 10 + 4 + 1',
    JSON.stringify((envoi.ajouter ?? []).map((a) => a.variation_id)) === JSON.stringify([45385, 45386, 48427]),
    (envoi.ajouter ?? []).map((a) => a.produit));
dit('les ajouts portent le bon product_id, jamais celui du cadeau',
    (envoi.ajouter ?? []).every((a) => a.product_id === 45380));
dit('aucun prix n est envoye a n8n',
    (envoi.ajouter ?? []).every((a) => !('prix_unitaire_cts' in a) && !('prix' in a)));
dit('la note est en GRAMMES, pas en paliers',
    envoi.note === 'Retirer 🎁 - GORILLA GLUE - 10 grammes. Ajouter 14 g WHITE WIDOW V3.',
    envoi.note);

const ecritures = sql.map((s) => s.texte);
dit('WooCommerce est appele AVANT la moindre ecriture',
    ecritures.findIndex((t) => /BEGIN/.test(t)) > -1
    && dernierEnvoiWebhook !== null
    && !ecritures.slice(0, ecritures.findIndex((t) => /BEGIN/.test(t))).some((t) => /INSERT|DELETE|UPDATE/.test(t)));
dit('les lignes sont effacees puis reecrites',
    ecritures.some((t) => /DELETE FROM lignes_commande/.test(t))
    && ecritures.filter((t) => /INSERT INTO lignes_commande/.test(t)).length === 7);
dit('ce sont les lignes de WooCommerce qui sont ecrites, pas les notres',
    sql.filter((s) => /INSERT INTO lignes_commande/.test(s.texte))
       .every((s) => reponseWebhook.lignes.some((l) => l.woo_line_id === s.params[1])));
dit('le total vient de WooCommerce',
    sql.some((s) => /UPDATE commandes SET total_cts/.test(s.texte) && s.params[1] === 26857));
dit('la transaction est validee', ecritures.some((t) => /COMMIT/.test(t)));

// --- 2. Les garde-fous, cote SERVEUR ---------------------------------
const plafond = await appeler('/api/commandes/457118/modifier', {
    varietes: [{ nom: 'SMALL BUD OG', grammes: 70 }], retirer_lignes: [],
});
dit('plus de 50 g ajoutes : refuse par le serveur',
    plafond.statut === 400 && /50 g/.test(plafond.corps?.erreur ?? ''), plafond.corps);

const inconnue = await appeler('/api/commandes/457118/modifier', {
    varietes: [{ nom: 'VARIETE QUI N EXISTE PAS', grammes: 10 }], retirer_lignes: [],
});
dit('variete inconnue : refusee', inconnue.statut === 400, inconnue.corps);

const cadeau = await appeler('/api/commandes/457118/modifier', {
    varietes: [{ nom: '🎁 - GORILLA GLUE', grammes: 4 }], retirer_lignes: [],
});
dit('un cadeau n est pas modifiable au gramme', cadeau.statut === 400, cadeau.corps);

const impossible = await appeler('/api/commandes/457118/modifier', {
    varietes: [{ nom: 'LA CRÈME', grammes: 15 }], retirer_lignes: [],
});
dit('un grammage incomposable est refuse, jamais arrondi',
    impossible.statut === 400 && /impossible/.test(impossible.corps?.erreur ?? ''), impossible.corps);

const etrangere = await appeler('/api/commandes/457118/modifier', {
    varietes: [], retirer_lignes: [999],
});
dit('une ligne d une autre commande est refusee', etrangere.statut === 400, etrangere.corps);

const rien = await appeler('/api/commandes/457118/modifier', { varietes: [], retirer_lignes: [] });
dit('aucun changement : refuse', rien.statut === 400, rien.corps);

// --- 3. Le webhook tombe : RIEN ne doit etre ecrit -------------------
sql.length = 0;
reponseWebhook = 'panne';
const panne = await appeler('/api/commandes/457118/modifier', {
    varietes: [{ nom: 'WHITE WIDOW V3', grammes: 4 }], retirer_lignes: [],
});
dit('webhook injoignable : 502', panne.statut === 502, panne.corps?.erreur);
dit('webhook injoignable : AUCUNE ecriture en base',
    !sql.some((s) => /INSERT|DELETE|UPDATE|BEGIN/.test(s.texte)),
    sql.map((s) => s.texte));

// --- 4. n8n repond sans les lignes : on refuse d ecrire --------------
sql.length = 0;
reponseWebhook = { ok: true, total_cts: 1000 };          // `lignes` manquant
const creuse = await appeler('/api/commandes/457118/modifier', {
    varietes: [{ nom: 'WHITE WIDOW V3', grammes: 4 }], retirer_lignes: [],
});
dit('reponse sans lignes : 502 et rien en base',
    creuse.statut === 502 && !sql.some((s) => /INSERT|DELETE|BEGIN/.test(s.texte)),
    creuse.corps?.erreur);

// --- 5. La base tombe APRES WooCommerce : l ecart doit se voir -------
sql.length = 0;
echecTransaction = true;
reponseWebhook = {
    ok: true, total_cts: 500,
    lignes: [{ woo_line_id: '1', produit: 'X - 1 gramme', quantite: 1, prix_unitaire_cts: 500 }],
};
const ecart = await appeler('/api/commandes/457118/modifier', {
    varietes: [{ nom: 'WHITE WIDOW V3', grammes: 4 }], retirer_lignes: [],
});
dit('base en panne apres WooCommerce : 500 explicite',
    ecart.statut === 500 && /WooCommerce/.test(ecart.corps?.erreur ?? ''), ecart.corps?.erreur);
dit('et la transaction est annulee', sql.some((s) => /ROLLBACK/.test(s.texte)));
echecTransaction = false;

// --- 5 bis. Commande EXPORTEE : la modification PASSE, rien ne bloque ----
// Chantier Stock SAV, decision de Karol du 23/09/2026 (DECISIONS-stock.md,
// D3) : l'avertissement et la saisie SAV preremplie sont cote panneau ;
// le serveur ne refuse rien. Une garde 409 avait existe le temps d'une
// matinee, ce cas garantit qu'elle ne revient pas.
sql.length = 0;
dernierEnvoiWebhook = null;
etatExport = { ok: true, statut: 'completed',
               meta: { _wc_customer_order_csv_export_is_exported: '1' } };
reponseWebhook = {
    ok: true, total_cts: 500,
    lignes: [{ woo_line_id: '1', produit: 'X - 1 gramme', quantite: 1, prix_unitaire_cts: 500 }],
};
const exportee = await appeler('/api/commandes/457118/modifier', {
    varietes: [{ nom: 'WHITE WIDOW V3', grammes: 4 }], retirer_lignes: [],
});
dit('commande exportee : la modification passe (200), pas de blocage serveur',
    exportee.statut === 200 && exportee.corps?.ok === true, exportee.corps);
dit('et WooCommerce est bien appele', dernierEnvoiWebhook !== null);
// Etat d'export INCONNU (webhook en panne) : pareil, la route ne le lit plus.
etatExport = 'panne';
const inconnu = await appeler('/api/commandes/457118/modifier', {
    varietes: [{ nom: 'WHITE WIDOW V3', grammes: 4 }], retirer_lignes: [],
});
dit('export inconnu : la modification passe aussi', inconnu.statut === 200, inconnu.corps);
etatExport = { ok: true, statut: 'processing', meta: {} };
// --- 6. Sans session, rien ne passe ----------------------------------
const memoire = cookie;
cookie = '';
const anonyme = await appeler('/api/commandes/457118/modifier', {
    varietes: [{ nom: 'WHITE WIDOW V3', grammes: 4 }], retirer_lignes: [],
});
dit('sans session : refuse', anonyme.statut === 401 || anonyme.statut === 403, anonyme.statut);
cookie = memoire;

console.log(ko === 0 ? '\nTOUT PASSE' : `\n${ko} ECHEC(S)`);
process.exit(ko === 0 ? 0 : 1);
