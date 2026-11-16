// =====================================================================
// Banc d'essai — la ROUTE « Modifier » du serveur (contrat du 27/09/2026)
// =====================================================================
//
// POURQUOI CE FICHIER EXISTE.
// Regle definitive de Karol (27/09/2026) : LE CRM NE MODIFIE JAMAIS LES
// PRODUITS NI LE TOTAL D'UNE COMMANDE WOOCOMMERCE. Sur 457668, l'ancien
// panneau reecrivait les line_items et le total avait change. La route
// ecrit desormais UNE NOTE (customer_note, par n8n) et LES MOUVEMENTS
// Stock SAV, et ne touche jamais a lignes_commande.
//
// Ce qu'il attrape, et qui ne se verrait sinon qu'en production :
//   - une ligne (retirer, ajouter, line_items) qui partirait encore vers
//     n8n, donc vers WooCommerce ;
//   - un DELETE ou un INSERT sur lignes_commande ;
//   - un mouvement de stock qui ne partirait pas, ou partirait deux fois
//     quand Jay reessaie apres un echec (idempotence par uuid) ;
//   - un echec Woo ou stock qui passerait en silence au lieu d'etre dans
//     la reponse ;
//   - un garde-fou qui ne tiendrait que cote navigateur (motif inconnu,
//     palier inexistant, variete inconnue, saisie vide).
//
// COMMENT, SANS BASE NI RESEAU.
// `pg.Pool.prototype` est remplace AVANT l'import de server.js : les deux
// voient le meme module, donc le serveur parle a un faux pool qui
// enregistre ses requetes et tient un petit etat (notes, mouvements).
// `fetch` est remplace pareil, pour la boutique et pour les deux webhooks
// n8n. Le serveur lui-meme n'est pas modifie d'un caractere.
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
import { randomUUID } from 'node:crypto';

const PORT = 3987;
const MOT_DE_PASSE = 'banc-essai-mot-de-passe';
const URL_BOUTIQUE = 'https://boutique.invalid';
const URL_WEBHOOK = 'https://n8n.invalid/webhook/crm-commande-modifier';
// Le webhook de LECTURE d'une commande : la route « Modifier » ne le
// consulte plus (exportee ou non, elle ecrit les mouvements). Il reste
// dans l'environnement parce que le serveur exige la variable.
const URL_WEBHOOK_LIRE = 'https://n8n.invalid/webhook/crm-commande-lire';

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
    // La variete du cadeau de 46 14 33 (12/11/2026) : vendue en 1, 4, 10,
    // 20, 50, 100 g — PAS en 2 g, le grammage du cadeau.
    produit(88001, 'AMNESIA HAZE', [[1, 88011], [4, 88014], [10, 88010], [20, 88020], [50, 88050], [100, 88100]]),
    // Le produit de 459149 (15/10/2026), ajoute par erreur puis retire.
    produit(77001, 'LIBANAIS ROUGE', [[2, 77002], [4, 77003]]),
    // Le piege : un cadeau, qui se decoupe parfaitement en « variete »
    // mais ne doit JAMAIS entrer au catalogue.
    produit(156101, '🎁 - GORILLA GLUE', [[10, 156104]]),
];

// --- Le faux pool ----------------------------------------------------
const sql = [];                      // tout ce que le serveur a demande
const mouvementsBase = new Map();    // uuid -> ligne mouvements_sav
const notesBase = [];                // notes_commande
const journalBase = [];              // journal_actions
let noteClientWoo = 'Livrer avant vendredi.';   // customer_note du dernier webhook
// L'heure de ce dernier webhook (null = une minute avant chaque lecture),
// et l'absence de tout webhook (commande purgee) : pour « Retirer ».
let webhookRecuLe = null;
let sansWebhook = false;
let prochainId = 100;

// Le statut Woo de la commande du banc : processing (A valider), ou
// on-hold pour la regle stock / statut (partie 0, 29/09/2026).
let statutWoo = 'processing';
// Les lignes de la commande que rend la lecture enrichie (le panneau et la
// route « Modifier » les lisent) : celles de 457118 par defaut, celles d'un
// cas d'essai sinon. Forme de lireCommandesEnrichies : { ligne_id, produit, quantite }.
const enLignes = (lignes) => lignes.map((l) => ({ ligne_id: l.id, produit: l.produit, quantite: l.quantite }));
let lignesCommande = enLignes(LIGNES);

// Ce qu'un ROLLBACK doit defaire (« Retirer » contre-passe AVANT l'appel
// Woo : un refus de Woo efface la contre-passation). Seules les ecritures
// de cette route s'y inscrivent.
let aDefaire = [];

function repondre(texte, params = []) {
    const t = texte.replace(/\s+/g, ' ').trim();
    sql.push({ texte: t.slice(0, 90), params });
    if (t === 'BEGIN' || t === 'COMMIT') { aDefaire = []; return { rows: [] }; }
    if (t === 'ROLLBACK') { for (const f of aDefaire.reverse()) f(); aDefaire = []; return { rows: [] }; }
    if (/FROM commandes WHERE id = \$1 FOR UPDATE/.test(t)) {
        return { rows: [{ id: '457118', numero_affiche: '457118', statut: statutWoo, date_commande: new Date() }] };
    }
    // La fraicheur de la note client (etatNoteClient, « Retirer »). AVANT
    // les lectures de notes_commande : la requete en contient.
    if (/AS webhook_le/.test(t)) {
        const max = (l) => (l.length ? new Date(Math.max(...l.map((n) => n.cree_le.getTime()))) : null);
        const deLaCommande = notesBase.filter((n) => n.commande_id === params[0]);
        return { rows: [{
            webhook_le: sansWebhook ? null : (webhookRecuLe ?? new Date(Date.now() - 60_000)),
            remplacement_le: max(deLaCommande.filter((n) => n.genre === 'remplacement' && n.woo_ok === true)),
            ajout_le: max(deLaCommande.filter((n) => n.genre === 'ajout' && n.woo_ok !== false)),
        }] };
    }
    // La commande enrichie (lireCommandesEnrichies) : la lecture qui
    // donne le statut CRM avant d'ecrire, et la commande rendue apres.
    if (/FROM commandes o/.test(t) && /o\.id = ANY\(\$1::text\[\]\)/.test(t)) {
        if (!(params[0] ?? []).includes('457118')) return { rows: [] };
        return { rows: [{ id: '457118', numero_affiche: '457118', statut: statutWoo,
                          date_commande: new Date(), date_paiement: new Date(), lignes: lignesCommande,
                          validee_le: null, probleme_motif: null }] };
    }
    if (/FROM mouvements_sav m/.test(t) && /m\.uuid = ANY/.test(t)) {
        return { rows: (params[0] ?? []).map((u) => mouvementsBase.get(u)).filter(Boolean).map(jointures) };
    }
    if (/FROM notes_commande WHERE commande_id = \$1 AND texte = \$2/.test(t)) {
        return { rows: notesBase.filter((n) => n.commande_id === params[0] && n.texte === params[1]).slice(-1) };
    }
    if (/INSERT INTO notes_commande/.test(t) && /genre, avant, woo_ok/.test(t)) {
        // Le remplacement de la note client (crayon, partie 1.2).
        const n = { id: prochainId++, commande_id: params[0], commande_numero: params[1], texte: params[2],
                    auteur: params[3], mouvement: null, statut_crm: params[4], genre: 'remplacement',
                    avant: params[5], woo_ok: true, woo_erreur: null, cree_le: new Date() };
        notesBase.push(n);
        aDefaire.push(() => notesBase.splice(notesBase.indexOf(n), 1));
        return { rows: [n] };
    }
    if (/INSERT INTO notes_commande/.test(t)) {
        const n = { id: prochainId++, commande_id: params[0], commande_numero: params[1], texte: params[2],
                    auteur: params[3], mouvement: params[4], statut_crm: params[5] ?? null, genre: 'ajout',
                    avant: null, woo_ok: null, woo_erreur: null, cree_le: new Date() };
        notesBase.push(n);
        return { rows: [n] };
    }
    if (/FROM notes_commande n/.test(t) && /genre = 'remplacement'/.test(t)) {
        const r = notesBase.filter((n) => n.genre === 'remplacement' && n.woo_ok === true).slice(-1);
        return { rows: r.map((n) => ({ commande_id: n.commande_id, texte: n.texte, cree_le: n.cree_le })) };
    }
    if (/FROM evenements_woo e/.test(t) && /customer_note/.test(t)) {
        if (sansWebhook) return { rows: [] };
        return { rows: [{ commande_id: '457118', recu_le: webhookRecuLe ?? new Date(Date.now() - 60_000),
                          shipping: { address_1: '1 rue du Banc', city: 'Lille', postcode: '59000' },
                          billing: {}, note_client: noteClientWoo }] };
    }
    if (/INSERT INTO journal_actions/.test(t)) {
        const j = { action: params[3], motif: params[4], detail: params[5] };
        journalBase.push(j);
        aDefaire.push(() => journalBase.splice(journalBase.indexOf(j), 1));
        return { rows: [] };
    }
    if (/UPDATE notes_commande SET woo_ok/.test(t)) {
        const n = notesBase.find((x) => x.id === params[0]);
        if (n) { n.woo_ok = params[1]; n.woo_erreur = params[2]; }
        return { rows: [] };
    }
    if (/nextval\('mouvements_sav_id_seq'\)/.test(t)) return { rows: [{ nextval: String(prochainId++) }] };
    // Les alertes stock (lireAlertesStock) : les mouvements vivants par
    // commande, sorties et retraits a part, comme la requete SQL.
    if (/FROM mouvements_sav m/.test(t) && /GROUP BY m\.commande_id/.test(t)) {
        const [typesAlerte, typesSortie] = params;
        const parCommande = new Map();
        for (const l of mouvementsBase.values()) {
            if (!l.commande_id || !typesAlerte.includes(l.type) || contrePasseur(l)) continue;
            const a = parCommande.get(l.commande_id)
                ?? { commande_id: l.commande_id, n: 0, grammes_sortis: 0, grammes_retires: 0, dernier_le: l.cree_le };
            a.n += 1;
            if (typesSortie.includes(l.type)) a.grammes_sortis += l.grammes;
            if (l.type === 'annulation_export') a.grammes_retires += l.grammes;
            parCommande.set(l.commande_id, a);
        }
        return { rows: [...parCommande.values()] };
    }
    // --- Retirer un ajout (15/10/2026) : la lecture d'un mouvement par id,
    // les ajouts vivants d'une commande, et la contre-passation.
    if (/FROM mouvements_sav m/.test(t) && /WHERE m\.id = \$1/.test(t)) {
        const l = [...mouvementsBase.values()].find((x) => x.id === params[0]);
        return { rows: l ? [jointures(l)] : [] };
    }
    if (/FROM mouvements_sav m/.test(t) && /m\.commande_id = \$1 AND m\.type = ANY/.test(t)) {
        return { rows: [...mouvementsBase.values()]
            .filter((l) => l.commande_id === params[0] && params[1].includes(l.type) && !contrePasseur(l))
            .map(jointures) };
    }
    if (/SELECT m\.\* FROM mouvements_sav m/.test(t)) {          // contrePasserSaisie
        const [renvoiId, retourId, typeCp, mouvementId] = params;
        return { rows: [...mouvementsBase.values()].filter((l) => l.type !== typeCp && !contrePasseur(l)
            && ((renvoiId !== null && l.renvoi_id === renvoiId) || (retourId !== null && l.retour_id === retourId)
                || (mouvementId !== null && l.id === mouvementId))) };
    }
    if (/INSERT INTO mouvements_sav/.test(t) && /annule_uuid/.test(t)) {
        const [type, variete, produit, product_id, variation_id, grammage, quantite, grammes,
               reference, commande_id, saisi_par, annule_uuid, commentaire] = params;
        // L'index unique partiel sur annule_uuid + ON CONFLICT DO NOTHING.
        if ([...mouvementsBase.values()].some((x) => x.annule_uuid === annule_uuid)) return { rows: [] };
        const l = { id: prochainId++, uuid: randomUUID(), type, variete, produit, product_id, variation_id,
                    grammage, quantite, grammes, reference, commande_id, saisi_par, commentaire,
                    cree_le: new Date(), annule_uuid, envoi_statut: 'en_attente', envoi_tentatives: 0,
                    envoye_le: null, envoi_erreur: null };
        mouvementsBase.set(l.uuid, l);
        aDefaire.push(() => mouvementsBase.delete(l.uuid));
        return { rows: [l] };
    }
    if (/INSERT INTO mouvements_sav/.test(t)) {
        const [id, uuid, type, variete, produit, product_id, variation_id, grammage, quantite, grammes,
               reference, commande_id, saisi_par, commentaire] = params;
        if (mouvementsBase.has(uuid)) return { rows: [] };           // ON CONFLICT DO NOTHING
        const l = { id, uuid, type, variete, produit, product_id, variation_id, grammage, quantite, grammes,
                    reference, commande_id, saisi_par, commentaire, cree_le: new Date(), annule_uuid: null,
                    envoi_statut: 'en_attente', envoi_tentatives: 0, envoye_le: null, envoi_erreur: null };
        mouvementsBase.set(uuid, l);
        return { rows: [l] };
    }
    if (/UPDATE mouvements_sav SET envoi_statut/.test(t)) {
        const l = [...mouvementsBase.values()].find((x) => x.id === params[0]);
        if (!l) return { rows: [] };
        l.envoi_statut = params[1]; l.envoi_tentatives += 1; l.envoi_erreur = params[2];
        if (params[1] === 'envoye') l.envoye_le = new Date();
        return { rows: [l] };
    }
    return { rows: [] };
}

// La contre-passation qui annule `l`, s'il y en a une ; et la ligne telle
// que SQL_MOUVEMENTS_SAV la rend (type_annule, annule_par_uuid).
const contrePasseur = (l) => [...mouvementsBase.values()].find((x) => x.annule_uuid === l.uuid) ?? null;
const jointures = (l) => ({
    ...l,
    type_annule: l.annule_uuid ? (mouvementsBase.get(l.annule_uuid)?.type ?? null) : null,
    annule_par_uuid: contrePasseur(l)?.uuid ?? null,
});

pg.Pool.prototype.query = async function (texte, params) { return repondre(texte, params); };
pg.Pool.prototype.connect = async function () {
    return {
        query: async (texte, params) => repondre(texte, params),
        release: () => {},
    };
};
pg.Pool.prototype.end = async function () {};

// --- Le faux reseau --------------------------------------------------
const URL_WEBHOOK_STOCK = 'https://banc.invalid/w6';
const envoisWoo = [];                // ce que n8n crm-commande-modifier a recu
const envoisStock = [];              // ce que n8n crm-stock-mouvement a recu
let modeWoo = 'ok';                  // 'ok' | 'panne' | 'refus'
let modeStock = 'ok';                // 'ok' | 'panne'

globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    if (u.startsWith(URL_BOUTIQUE)) {
        const page = Number(new URL(u).searchParams.get('page'));
        return { ok: true, status: 200, json: async () => (page === 1 ? CATALOGUE : []) };
    }
    if (u === URL_WEBHOOK) {
        sql.push({ texte: 'WEBHOOK commande-modifier', params: [] });   // l'ordre Woo / base, pour les controles
        envoisWoo.push({ secret: options.headers?.['x-crm-secret'], corps: JSON.parse(options.body) });
        if (modeWoo === 'panne') throw new Error('injoignable (simule)');
        if (modeWoo === 'refus') return { ok: false, status: 500, json: async () => ({ ok: false, erreur: 'panne cm' }) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (u === URL_WEBHOOK_STOCK) {
        envoisStock.push({ secret: options.headers?.['x-crm-secret'], corps: JSON.parse(options.body) });
        if (modeStock === 'panne') return { ok: false, status: 503, json: async () => ({ ok: false }) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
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
process.env.CRM_WEBHOOK_STOCK_MOUVEMENT = URL_WEBHOOK_STOCK;
process.env.CRM_STOCK_DATABASE_URL = 'postgres://banc@127.0.0.1:1/stock';
process.env.CRM_BOUTIQUE_URL = URL_BOUTIQUE;
process.env.CRM_AVIS_GARANTIS_CLE = 'cle-factice-de-banc';
process.env.CRM_SECRET_INGESTION_AVIS = 'banc-ingestion-avis-sans-valeur-reelle';
process.env.CRM_SECRET_EXPORT_POSTE = 'banc-export-poste-sans-valeur-reelle-32c';
process.env.CRM_AVIS_TACHES_DEPUIS = '2026-01-01';
process.env.CRM_PORT = String(PORT);

const RACINE = path.dirname(path.dirname(import.meta.dirname));
await import(pathToFileURL(path.join(RACINE, 'server.js')).href);
await new Promise((r) => setTimeout(r, 300));   // le temps que listen() prenne

// --- Petit client HTTP -----------------------------------------------
const BASE = `http://127.0.0.1:${PORT}`;
let cookie = '';

async function appeler(chemin, corps, methode = 'POST') {
    const r = await new Promise((resolve, reject) => {
        import('node:http').then(({ request }) => {
            const donnees = JSON.stringify(corps);
            const req = request(`${BASE}${chemin}`, {
                method: methode,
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

// --- 1. Le cas nominal : un ajout, un echantillon, deux retraits ----
sql.length = 0; envoisWoo.length = 0; envoisStock.length = 0;
const UUID = '11111111-2222-4333-8444-555555555555';
const saisie = {
    uuid: UUID,
    lignes: [
        { action: 'ajouter', motif: 'cadeau_ajout', variete: 'WHITE WIDOW V3', grammage: 10, quantite: 1 },
        { action: 'ajouter', motif: 'echantillon', variete: 'LA CRÈME', grammage: 10, quantite: 2 },
        { action: 'enlever', variete: 'AK-47 CBD', grammage: 100, quantite: 1 },
        { action: 'enlever', variete: 'BOX SIGNATURE', grammage: null, quantite: 1 },
    ],
    commentaire: 'pour l anniversaire',
};
const nominal = await appeler('/api/commandes/457118/modifier', saisie);
dit('la route repond 200', nominal.statut === 200, nominal.corps?.erreur);
dit('deja: false au premier passage', nominal.corps?.deja === false);

const woo = envoisWoo[0] ?? {};
dit('n8n commande-modifier est appele UNE fois', envoisWoo.length === 1, envoisWoo.length);
dit('le secret voyage dans l en-tete', woo.secret === process.env.CRM_SECRET_WEBHOOK_MAIL);
dit('le corps ne porte QUE commande_id, numero_affiche, note et mode (ajouter)',
    Object.keys(woo.corps ?? {}).sort().join(',') === 'commande_id,mode,note,numero_affiche'
    && woo.corps?.mode === 'ajouter',
    Object.keys(woo.corps ?? {}));
dit('AUCUNE ligne vers WooCommerce : ni retirer, ni ajouter, ni line_items',
    woo.corps && woo.corps.retirer === undefined && woo.corps.ajouter === undefined
    && woo.corps.line_items === undefined);
dit('la note : ajouts puis retraits, quantite, commentaire',
    woo.corps?.note === 'Ajouter 10 g WHITE WIDOW V3 ; échantillon 20 g LA CRÈME ; retirer 100 g AK-47 CBD ; retirer BOX SIGNATURE — pour l anniversaire.',
    woo.corps?.note);

const ecritures = sql.map((x) => x.texte);
dit('lignes_commande n est JAMAIS touchee',
    !ecritures.some((t) => /(DELETE FROM|INSERT INTO|UPDATE) lignes_commande/.test(t)));
dit('commandes n est pas reecrite (ni total, ni statut)',
    !ecritures.some((t) => /UPDATE commandes/.test(t)));
dit('la note est en base', notesBase.length === 1 && notesBase[0].texte === woo.corps?.note);
dit('trois mouvements en base (la box sans poids n en fait pas)',
    mouvementsBase.size === 3, mouvementsBase.size);
const mv = [...mouvementsBase.values()];
dit('les types suivent les motifs : ajout, echantillon, annulation',
    mv.map((l) => l.type).sort().join(',') === 'annulation_export,cadeau_ajout,echantillon', mv.map((l) => l.type));
dit('les grammes = palier x quantite', mv.find((l) => l.type === 'echantillon')?.grammes === 20);
dit('l ajout porte product_id et variation_id du catalogue',
    mv.find((l) => l.type === 'cadeau_ajout')?.variation_id === 45385);
dit('les uuid des lignes ont la forme v5 et sont tous differents',
    mv.every((l) => /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(l.uuid))
    && new Set(mv.map((l) => l.uuid)).size === 3, mv.map((l) => l.uuid));
dit('la base est ecrite AVANT tout webhook (BEGIN...COMMIT puis fetch)',
    ecritures.some((t) => /COMMIT/.test(t))
    && ecritures.indexOf(ecritures.find((t) => /COMMIT/.test(t))) < ecritures.findIndex((t) => /UPDATE notes_commande SET woo_ok/.test(t)));
dit('le journal porte la note et un mouvement par type',
    sql.filter((x) => /INSERT INTO journal_actions/.test(x.texte)).length === 4,
    sql.filter((x) => /INSERT INTO journal_actions/.test(x.texte)).map((x) => x.params[3]));
dit('trois lignes sont parties vers crm-stock-mouvement, avec leur uuid et source sav',
    envoisStock.length === 3 && envoisStock.every((e) => e.corps.source === 'sav' && mv.some((l) => l.uuid === e.corps.uuid)),
    envoisStock.length);
dit('tout est envoye dans la reponse',
    nominal.corps?.note?.woo_ok === true && nominal.corps?.mouvements?.every((m) => m.envoi_statut === 'envoye'));

// --- 2. Meme uuid, tout a deja reussi : rien ne repart ---------------
sql.length = 0; envoisWoo.length = 0; envoisStock.length = 0;
const bis = await appeler('/api/commandes/457118/modifier', saisie);
dit('nouvel essai : deja: true', bis.corps?.deja === true, bis.corps);
dit('nouvel essai : aucune insertion', !sql.some((x) => /INSERT INTO/.test(x.texte)));
dit('nouvel essai : rien ne repart, ni Woo ni stock', envoisWoo.length === 0 && envoisStock.length === 0);
dit('toujours trois mouvements, pas six', mouvementsBase.size === 3);

// --- 3. Woo et stock en panne, puis nouvel essai : on ne refait que ce qui a echoue
mouvementsBase.clear(); notesBase.length = 0;
sql.length = 0; envoisWoo.length = 0; envoisStock.length = 0;
modeWoo = 'refus'; modeStock = 'panne';
const UUID2 = '22222222-2222-4333-8444-555555555555';
const saisie2 = { ...saisie, uuid: UUID2 };
const panne = await appeler('/api/commandes/457118/modifier', saisie2);
dit('pannes : la route repond quand meme 200 (la base est ecrite)', panne.statut === 200, panne.corps?.erreur);
dit('pannes : la note dit woo_ok false avec la raison',
    panne.corps?.note?.woo_ok === false && /500/.test(panne.corps?.note?.woo_erreur ?? ''), panne.corps?.note);
dit('pannes : chaque mouvement est en echec, avec la raison',
    panne.corps?.mouvements?.every((m) => m.envoi_statut === 'echec' && /503/.test(m.envoi_erreur ?? '')));
dit('pannes : rien n est silencieux — 1 appel Woo, 3 appels stock', envoisWoo.length === 1 && envoisStock.length === 3);

sql.length = 0; envoisWoo.length = 0; envoisStock.length = 0;
modeWoo = 'ok'; modeStock = 'ok';
const reprise = await appeler('/api/commandes/457118/modifier', saisie2);
dit('reprise : deja: true, aucune insertion', reprise.corps?.deja === true && !sql.some((x) => /INSERT INTO/.test(x.texte)));
dit('reprise : la note Woo repart UNE fois et passe', envoisWoo.length === 1 && reprise.corps?.note?.woo_ok === true);
dit('reprise : les trois lignes stock repartent avec les MEMES uuid',
    envoisStock.length === 3 && envoisStock.every((e) => mouvementsBase.has(e.corps.uuid)));
dit('reprise : tentatives = 2, statut envoye',
    reprise.corps?.mouvements?.every((m) => m.envoi_statut === 'envoye' && m.envoi_tentatives === 2));
dit('reprise : toujours trois mouvements', mouvementsBase.size === 3);

// --- 4. Une note seule, deux fois : une seule note ------------------
notesBase.length = 0; envoisWoo.length = 0;
const seule = { uuid: '33333333-2222-4333-8444-555555555555', lignes: [], commentaire: 'mettre un mot' };
const n1 = await appeler('/api/commandes/457118/modifier', seule);
const n2 = await appeler('/api/commandes/457118/modifier', seule);
dit('note seule : 200, texte ponctue', n1.statut === 200 && n1.corps?.note?.texte === 'mettre un mot.', n1.corps?.note);
dit('note seule rejouee : deja: true, une seule note en base', n2.corps?.deja === true && notesBase.length === 1);

// --- 5. Les garde-fous, cote SERVEUR ---------------------------------
const refus = async (corps, attendu) => {
    const r = await appeler('/api/commandes/457118/modifier', corps);
    dit(attendu, r.statut === 400, r.corps);
};
await refus({ lignes: [] }, 'sans uuid : refuse');
await refus({ uuid: UUID, lignes: [], commentaire: '' }, 'rien a enregistrer : refuse');
await refus({ uuid: UUID, lignes: [{ action: 'ajouter', motif: 'renvoi_colis_perdu', variete: 'WHITE WIDOW V3', grammage: 10, quantite: 1 }] },
    'motif hors du panneau (renvoi colis perdu) : refuse');
await refus({ uuid: UUID, lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'WHITE WIDOW V3', grammage: 7, quantite: 1 }] },
    'palier inexistant (7 g) : refuse, jamais arrondi');
await refus({ uuid: UUID, lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'VARIETE QUI N EXISTE PAS', grammage: 10, quantite: 1 }] },
    'variete inconnue a l ajout : refusee');
await refus({ uuid: UUID, lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: '🎁 - GORILLA GLUE', grammage: 10, quantite: 1 }] },
    'un cadeau ne s ajoute pas comme une variete');
await refus({ uuid: UUID, lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'GRINDER', grammage: null, quantite: 1 }] },
    'un ajout sans poids : refuse');
await refus({ uuid: UUID, lignes: [{ action: 'enlever', variete: 'WHITE WIDOW V3', grammage: 10, quantite: 0 }] },
    'quantite 0 : refusee');
await refus({ uuid: UUID, lignes: [{ action: 'vendre', variete: 'WHITE WIDOW V3', grammage: 10, quantite: 1 }] },
    'action inconnue : refusee');
// Un retrait hors catalogue PASSE (produit retire de la vente, D17), s'il
// est dans la commande (12/11/2026 : un retrait porte sur une ligne) :
mouvementsBase.clear(); notesBase.length = 0; envoisStock.length = 0;
lignesCommande = enLignes([...LIGNES, { id: 17, produit: 'VIEILLE VARIETE RETIREE - 20 grammes', quantite: 1 }]);
const hors = await appeler('/api/commandes/457118/modifier', {
    uuid: '44444444-2222-4333-8444-555555555555',
    lignes: [{ action: 'enlever', ligne_id: 17, quantite: 1 }],
});
dit('un retrait hors catalogue passe, sans identifiant boutique',
    hors.statut === 200 && [...mouvementsBase.values()][0]?.product_id === null
    && [...mouvementsBase.values()][0]?.grammes === 20, hors.corps?.erreur);
lignesCommande = enLignes(LIGNES);
await refus({ uuid: '44444444-2222-4333-8444-555555555556',
              lignes: [{ action: 'enlever', variete: 'VIEILLE VARIETE RETIREE', grammage: 20, quantite: 1 }] },
    'un retrait qui n est PAS dans la commande : refuse (ancienne forme)');

// --- 5 a. Le poids libre (partie 1.1, 29/09/2026) --------------------
mouvementsBase.clear(); notesBase.length = 0; envoisStock.length = 0; envoisWoo.length = 0;
const libre = await appeler('/api/commandes/457118/modifier', {
    uuid: '77777777-2222-4333-8444-555555555555',
    lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'WHITE WIDOW V3', grammage: 3, quantite: 1, libre: true }],
});
const ligneLibre = [...mouvementsBase.values()][0];
dit('poids libre 3 g : 200, note « Ajouter 3 g WHITE WIDOW V3. »',
    libre.statut === 200 && envoisWoo[0]?.corps?.note === 'Ajouter 3 g WHITE WIDOW V3.', envoisWoo[0]?.corps?.note);
dit('poids libre : product_id de la variete, variation_id NULL, grammage 3, grammes 3',
    ligneLibre?.product_id === 45380 && ligneLibre?.variation_id === null
    && ligneLibre?.grammage === 3 && ligneLibre?.grammes === 3, ligneLibre);
dit('poids libre : le mode part au webhook (« ajouter »)', envoisWoo[0]?.corps?.mode === 'ajouter');
const tropLibre = await appeler('/api/commandes/457118/modifier', {
    uuid: '77777777-2222-4333-8444-555555555556',
    lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'WHITE WIDOW V3', grammage: 5000, quantite: 1, libre: true }],
});
dit('poids libre 5000 g : refuse', tropLibre.statut === 400, tropLibre.corps);
const decimal = await appeler('/api/commandes/457118/modifier', {
    uuid: '77777777-2222-4333-8444-555555555558',
    lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'WHITE WIDOW V3', grammage: 2.5, quantite: 1, libre: true }],
});
dit('poids libre 2,5 g : refuse, « grammes entiers », rien d ecrit',
    decimal.statut === 400 && /grammes entiers/.test(decimal.corps?.erreur ?? '') && mouvementsBase.size === 1, decimal.corps);
const libreInconnue = await appeler('/api/commandes/457118/modifier', {
    uuid: '77777777-2222-4333-8444-555555555557',
    lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'PAS AU CATALOGUE', grammage: 3, quantite: 1, libre: true }],
});
dit('poids libre sur une variete inconnue : refuse', libreInconnue.statut === 400, libreInconnue.corps);

// --- 5 c. Un retrait porte sur SA ligne de commande (12/11/2026) -------
// Commande 46 14 33 (11/11/2026, Steeve Richet) : « Enlever » sur le cadeau
// « 🎁 AMNESIA HAZE 2g » rendait « 2 g n'existe pas pour AMNESIA HAZE, cette
// variete existe en 1, 4, 10, 20, 50, 100 g », et « Réessayer » pareil.
// Un retrait se lit dans la ligne de la commande, jamais au catalogue.
const LIGNES_461433 = [
    { id: 21, produit: '🎁 AMNESIA HAZE - 2 grammes', quantite: 1 },                     // cadeau, 2 g pas vendu
    { id: 22, produit: 'SMALL BUD SHIVA HAZE - 20 grammes', quantite: 1 },              // pas au catalogue du banc
    { id: 23, produit: 'SMALL BUD EMERALD JACK - 10 grammes', quantite: 1 },
    { id: 24, produit: '🎁 – AMNESIA HAZE (2 grammes achetés = 1 gramme offert) - 1 gramme', quantite: 1 },  // cadeau, 1 g vendu, nom habille
    { id: 25, produit: 'WHITE WIDOW V3 - 4 grammes', quantite: 2 },                     // ligne normale
    { id: 26, produit: '🎁 – SMALL BUD OG (2 grammes achetés = 1 gramme offert ; 15 g max) - 3 grammes', quantite: 1 },  // cadeau, 3 g pas vendu
    { id: 27, produit: '🎁 – GRINDER', quantite: 1 },                                     // cadeau sans poids
];
const viderEssai = () => { mouvementsBase.clear(); notesBase.length = 0; envoisStock.length = 0; envoisWoo.length = 0; };
const retirer = (uuid, lignes) => appeler('/api/commandes/457118/modifier', { uuid, lignes });
const seulMouvement = () => [...mouvementsBase.values()][0];
lignesCommande = enLignes(LIGNES_461433);

// a) Cadeau a grammage INEXISTANT (2 g), commande a valider : stock autorise.
viderEssai(); statutWoo = 'processing';
const c2 = await retirer('46143300-0000-4000-8000-000000000001', [{ action: 'enlever', ligne_id: 21, quantite: 1 }]);
dit('cadeau 2 g (inexistant au catalogue) : 200', c2.statut === 200, c2.corps?.erreur);
dit('cadeau 2 g : note Woo « Retirer 2 g AMNESIA HAZE. »', envoisWoo[0]?.corps?.note === 'Retirer 2 g AMNESIA HAZE.', envoisWoo[0]?.corps?.note);
dit('cadeau 2 g : UN mouvement annulation, AMNESIA HAZE 2 g, product_id de la variete, variation_id NULL',
    mouvementsBase.size === 1 && seulMouvement()?.type === 'annulation_export' && seulMouvement()?.variete === 'AMNESIA HAZE'
    && seulMouvement()?.grammage === 2 && seulMouvement()?.grammes === 2
    && seulMouvement()?.product_id === 88001 && seulMouvement()?.variation_id === null, seulMouvement());
const c2bis = await retirer('46143300-0000-4000-8000-000000000001', [{ action: 'enlever', ligne_id: 21, quantite: 1 }]);
dit('cadeau 2 g, « Réessayer » : deja, rien en double', c2bis.corps?.deja === true && mouvementsBase.size === 1 && envoisWoo.length === 1,
    { deja: c2bis.corps?.deja, n: mouvementsBase.size });

// b) L'ANCIENNE FORME, celle de l'onglet ouvert hier (variete + grammage) :
//    retrouvee dans la commande, elle passe aussi.
viderEssai();
const ancien = await retirer('46143300-0000-4000-8000-000000000002', [{ action: 'enlever', motif: 'annulation_export', variete: 'AMNESIA HAZE', grammage: 2, quantite: 1 }]);
dit('ancienne forme (la requete exacte de 46 14 33) : 200, meme note',
    ancien.statut === 200 && envoisWoo[0]?.corps?.note === 'Retirer 2 g AMNESIA HAZE.', ancien.corps?.erreur ?? envoisWoo[0]?.corps?.note);

// c) Cadeau a grammage EXISTANT (1 g), nom habille de la promo.
viderEssai();
const c1 = await retirer('46143300-0000-4000-8000-000000000003', [{ action: 'enlever', ligne_id: 24, quantite: 1 }]);
dit('cadeau 1 g (palier vendu, nom avec promo) : 200, note « Retirer 1 g AMNESIA HAZE. »',
    c1.statut === 200 && envoisWoo[0]?.corps?.note === 'Retirer 1 g AMNESIA HAZE.', c1.corps?.erreur ?? envoisWoo[0]?.corps?.note);
dit('cadeau 1 g : variation_id du palier 1 g', seulMouvement()?.variation_id === 88011 && seulMouvement()?.grammes === 1, seulMouvement());

// d) Ligne normale, quantite 2 : on en retire 1 ; 3 est refuse.
viderEssai();
const normale = await retirer('46143300-0000-4000-8000-000000000004', [{ action: 'enlever', ligne_id: 25, quantite: 1 }]);
dit('ligne normale 4 g ×2, retirer 1 : note « Retirer 4 g WHITE WIDOW V3. », variation 4 g',
    normale.statut === 200 && envoisWoo[0]?.corps?.note === 'Retirer 4 g WHITE WIDOW V3.'
    && seulMouvement()?.variation_id === 45386 && seulMouvement()?.quantite === 1 && seulMouvement()?.grammes === 4,
    normale.corps?.erreur ?? envoisWoo[0]?.corps?.note);
await refus({ uuid: '46143300-0000-4000-8000-000000000005', lignes: [{ action: 'enlever', ligne_id: 25, quantite: 3 }] },
    'ligne normale : retirer 3 sur 2 : refuse');
await refus({ uuid: '46143300-0000-4000-8000-000000000006',
              lignes: [{ action: 'enlever', ligne_id: 25, quantite: 2 }, { action: 'enlever', ligne_id: 25, quantite: 1 }] },
    'la meme ligne deux fois au-dela de sa quantite : refuse');
await refus({ uuid: '46143300-0000-4000-8000-000000000007', lignes: [{ action: 'enlever', ligne_id: 999, quantite: 1 }] },
    'une ligne d une autre commande / inconnue : refusee');
await refus({ uuid: '46143300-0000-4000-8000-000000000008', lignes: [{ action: 'enlever', ligne_id: '21', quantite: 1 }] },
    'ligne_id pas entier : refuse');

// e) Plusieurs cadeaux dans la meme saisie (+ un cadeau sans poids, + une ligne normale).
viderEssai();
const plusieurs = await retirer('46143300-0000-4000-8000-000000000009', [
    { action: 'enlever', ligne_id: 21, quantite: 1 },
    { action: 'enlever', ligne_id: 24, quantite: 1 },
    { action: 'enlever', ligne_id: 26, quantite: 1 },
    { action: 'enlever', ligne_id: 27, quantite: 1 },
    { action: 'enlever', ligne_id: 22, quantite: 1 },
]);
dit('plusieurs cadeaux : 200, une note avec chaque ligne telle qu en commande',
    plusieurs.statut === 200 && envoisWoo.length === 1
    && envoisWoo[0]?.corps?.note === 'Retirer 2 g AMNESIA HAZE ; retirer 1 g AMNESIA HAZE ; retirer 3 g SMALL BUD OG ; retirer GRINDER ; retirer 20 g SMALL BUD SHIVA HAZE.',
    plusieurs.corps?.erreur ?? envoisWoo[0]?.corps?.note);
const mvs = [...mouvementsBase.values()];
dit('plusieurs cadeaux : 4 mouvements (le grinder n en fait pas), grammages de la commande',
    mvs.length === 4 && mvs.map((m) => `${m.variete}:${m.grammage}`).join(',')
        === 'AMNESIA HAZE:2,AMNESIA HAZE:1,SMALL BUD OG:3,SMALL BUD SHIVA HAZE:20'
    && mvs.every((m) => m.type === 'annulation_export'), mvs.map((m) => `${m.variete}:${m.grammage}:${m.variation_id}`));
dit('plusieurs cadeaux : 4 envois au stock', envoisStock.length === 4, envoisStock.length);

// f) Les memes retraits, commande EN ATTENTE puis NON VALIDEE : la note
//    seule, AUCUN mouvement, rien vers le stock (regle du 25/10/2026).
for (const [statut, code] of [['on-hold', 'en_attente'], ['cancelled', 'non_validee']]) {
    viderEssai(); statutWoo = statut;
    const r = await retirer(`46143300-0000-4000-8000-00000000010${statut === 'on-hold' ? '0' : '1'}`, [
        { action: 'enlever', ligne_id: 21, quantite: 1 },
        { action: 'enlever', ligne_id: 24, quantite: 1 },
        { action: 'enlever', ligne_id: 25, quantite: 1 },
    ]);
    dit(`${code} : cadeaux + ligne normale, 200, la note seule`,
        r.statut === 200 && envoisWoo[0]?.corps?.note === 'Retirer 2 g AMNESIA HAZE ; retirer 1 g AMNESIA HAZE ; retirer 4 g WHITE WIDOW V3.',
        r.corps?.erreur ?? envoisWoo[0]?.corps?.note);
    dit(`${code} : aucun mouvement, rien vers le stock, note marquee ${code === 'en_attente' ? 'en_attente' : ''}`,
        mouvementsBase.size === 0 && envoisStock.length === 0 && (r.corps?.mouvements ?? []).length === 0
        && (code !== 'en_attente' || notesBase[0]?.statut_crm === 'en_attente'),
        { mouvements: mouvementsBase.size, stock: envoisStock.length, statut_crm: notesBase[0]?.statut_crm });
}
statutWoo = 'processing';

// g) L'AJOUT garde son controle de palier : 2 g d'AMNESIA HAZE ne s'ajoute
//    pas comme un palier (il faut le poids libre).
viderEssai();
const ajout2 = await retirer('46143300-0000-4000-8000-000000000012', [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'AMNESIA HAZE', grammage: 2, quantite: 1 }]);
dit('ajout AMNESIA HAZE 2 g (palier) : toujours refuse, rien d ecrit',
    ajout2.statut === 400 && /2 g n'existe pas pour AMNESIA HAZE/.test(ajout2.corps?.erreur ?? '') && mouvementsBase.size === 0 && envoisWoo.length === 0,
    ajout2.corps);
// Ajout + retrait d'un cadeau dans la meme saisie (le cas de 46 14 33 en une fois).
viderEssai();
const mixte = await retirer('46143300-0000-4000-8000-000000000013', [
    { action: 'ajouter', motif: 'cadeau_ajout', variete: 'WHITE WIDOW V3', grammage: 1, quantite: 1 },
    { action: 'enlever', ligne_id: 21, quantite: 1 },
]);
dit('ajout + retrait de cadeau : 200, « Ajouter 1 g WHITE WIDOW V3 ; retirer 2 g AMNESIA HAZE. »',
    mixte.statut === 200 && envoisWoo[0]?.corps?.note === 'Ajouter 1 g WHITE WIDOW V3 ; retirer 2 g AMNESIA HAZE.',
    mixte.corps?.erreur ?? envoisWoo[0]?.corps?.note);
lignesCommande = enLignes(LIGNES);
viderEssai();

// --- 5 a bis. Les grammes libres du panneau Modifier (07/10/2026) --------
// Jay tape un nombre de grammes, quantite 1. Un palier du site part avec sa
// variation (libre: false) ; un autre nombre part en poids libre. La note
// dit « N g NOM » dans les deux cas, jamais « 15 × 1 g ».
mouvementsBase.clear(); notesBase.length = 0; envoisStock.length = 0; envoisWoo.length = 0;
const vingt = await appeler('/api/commandes/457118/modifier', {
    uuid: '77777777-2222-4333-8444-555555555560',
    lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'WHITE WIDOW V3', grammage: 20, quantite: 1, libre: false }],
});
const ligneVingt = [...mouvementsBase.values()][0];
dit('grammes libres, 20 g = un palier : note « Ajouter 20 g WHITE WIDOW V3. », variation 45384',
    vingt.statut === 200 && envoisWoo[0]?.corps?.note === 'Ajouter 20 g WHITE WIDOW V3.'
    && ligneVingt?.variation_id === 45384 && ligneVingt?.grammes === 20, envoisWoo[0]?.corps?.note ?? vingt.corps);
mouvementsBase.clear(); notesBase.length = 0; envoisStock.length = 0; envoisWoo.length = 0;
const quinze = await appeler('/api/commandes/457118/modifier', {
    uuid: '77777777-2222-4333-8444-555555555561',
    lignes: [{ action: 'ajouter', motif: 'echantillon', variete: 'WHITE WIDOW V3', grammage: 15, quantite: 1, libre: true }],
});
const ligneQuinze = [...mouvementsBase.values()][0];
dit('grammes libres, 15 g : note « Échantillon 15 g WHITE WIDOW V3. », jamais « 15 × 1 g », grammes 15',
    quinze.statut === 200 && envoisWoo[0]?.corps?.note === 'Échantillon 15 g WHITE WIDOW V3.'
    && !/×/.test(envoisWoo[0]?.corps?.note ?? '×') && ligneQuinze?.grammes === 15 && ligneQuinze?.variation_id === null,
    envoisWoo[0]?.corps?.note ?? quinze.corps);
const zero = await appeler('/api/commandes/457118/modifier', {
    uuid: '77777777-2222-4333-8444-555555555562',
    lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'WHITE WIDOW V3', grammage: 0, quantite: 1, libre: true }],
});
dit('grammes libres, 0 g : refuse, rien d ecrit', zero.statut === 400 && mouvementsBase.size === 1, zero.corps);

// --- 5 b. Le crayon « Note client » (partie 1.2) -----------------------
notesBase.length = 0; envoisWoo.length = 0; journalBase.length = 0; modeWoo = 'ok';
const envoisStockAvantCrayon = envoisStock.length;
const rempl = await appeler('/api/commandes/457118/note-client', { texte: 'Sonner deux fois.' }, 'PUT');
dit('note client remplacee : 200, webhook mode remplacer, note = le nouveau texte',
    rempl.statut === 200 && envoisWoo.length === 1 && envoisWoo[0].corps.mode === 'remplacer'
    && envoisWoo[0].corps.note === 'Sonner deux fois.', envoisWoo[0]?.corps);
dit('trace : note genre remplacement, avant = l ancienne, woo_ok true',
    notesBase[0]?.genre === 'remplacement' && notesBase[0]?.avant === 'Livrer avant vendredi.'
    && notesBase[0]?.texte === 'Sonner deux fois.' && notesBase[0]?.woo_ok === true, notesBase[0]);
dit('journal : action note, motif note_client, avant → apres',
    journalBase[0]?.action === 'note' && journalBase[0]?.motif === 'note_client'
    && /« Livrer avant vendredi\. » → « Sonner deux fois\. »/.test(journalBase[0]?.detail ?? ''), journalBase[0]);
dit('la commande rendue porte la note a jour (sans attendre le webhook)',
    rempl.corps?.commande?.livraison?.note_client === 'Sonner deux fois.', rempl.corps?.commande?.livraison);
dit('aucun mouvement de stock, aucune ligne (le crayon n ecrit que la note)',
    envoisStock.length === envoisStockAvantCrayon && mouvementsBase.size === 1);
modeWoo = 'panne';
const remplPanne = await appeler('/api/commandes/457118/note-client', { texte: 'Autre chose.' }, 'PUT');
dit('Woo en panne : 502, rien de trace (Woo d abord)',
    remplPanne.statut === 502 && notesBase.length === 1 && journalBase.length === 1, remplPanne.corps);
modeWoo = 'ok';
const remplMeme = await appeler('/api/commandes/457118/note-client', { texte: 'Sonner deux fois.' }, 'PUT');
dit('meme texte : deja: true, rien ne part', remplMeme.corps?.deja === true && envoisWoo.length === 2);
// Le format des lignes produit (Saad, 30/09) : normalise cote serveur,
// nom du catalogue. Une ligne que le crayon ne sait pas lire passe TELLE
// QUELLE (07/10/2026, Karol) : plus de 400, la note part vers Woo.
envoisWoo.length = 0; notesBase.length = 0; journalBase.length = 0;
const remplFormat = await appeler('/api/commandes/457118/note-client',
    { texte: 'Sonner deux fois.\najouter 3g white widow v3 ; echantillon 2x1g la crème' }, 'PUT');
dit('crayon : lignes produit remises au format, nom du catalogue, ligne libre intacte',
    remplFormat.statut === 200
    && envoisWoo[0]?.corps?.note === 'Sonner deux fois.\nAjouter 3 g WHITE WIDOW V3 ; échantillon 2 g LA CRÈME.',
    envoisWoo[0]?.corps?.note);
const remplManuel = await appeler('/api/commandes/457118/note-client',
    { texte: 'Ajouter KDO1: 4g Seed weed;\nSonner.' }, 'PUT');
dit('crayon : une note manuelle hors format (« Ajouter KDO1: 4g Seed weed; ») -> 200, texte identique vers Woo',
    remplManuel.statut === 200 && envoisWoo[1]?.corps?.note === 'Ajouter KDO1: 4g Seed weed;\nSonner.'
    && envoisWoo.length === 2 && notesBase.length === 2, remplManuel.corps?.erreur ?? envoisWoo[1]?.corps?.note);
const remplDecimal = await appeler('/api/commandes/457118/note-client', { texte: 'Ajouter 2,5 g WHITE WIDOW V3' }, 'PUT');
dit('crayon : une decimale n est pas arrondie, la ligne passe telle quelle (200)',
    remplDecimal.statut === 200 && envoisWoo[2]?.corps?.note === 'Ajouter 2,5 g WHITE WIDOW V3', remplDecimal.corps?.erreur ?? envoisWoo[2]?.corps?.note);

// --- 5 bis. La regle stock / statut (partie 0, 29/09/2026) ------------
// Regle de Karol du 25/10/2026 (7ee104d) : en attente ou non validee, les
// produits ajoutes / enleves vont DANS LA NOTE (200), sans aucun mouvement
// de stock ni envoi vers Stock SAV. Avant, c'etait un refus 409 « note
// seule » ; les trois controles suivent la nouvelle regle.
statutWoo = 'on-hold';
mouvementsBase.clear(); notesBase.length = 0; envoisStock.length = 0; envoisWoo.length = 0;
const attenteLignes = await appeler('/api/commandes/457118/modifier', {
    uuid: '55555555-2222-4333-8444-555555555555',
    lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'WHITE WIDOW V3', grammage: 10, quantite: 1 }],
});
dit('en attente + ligne : 200, le produit dans la note, aucun mouvement, rien vers le stock',
    attenteLignes.statut === 200 && /Ajouter 10 g WHITE WIDOW V3/.test(attenteLignes.corps?.note?.texte ?? '')
    && (attenteLignes.corps?.mouvements ?? []).length === 0
    && mouvementsBase.size === 0 && envoisStock.length === 0 && envoisWoo.length === 1
    && notesBase[0]?.statut_crm === 'en_attente',
    attenteLignes.corps);
notesBase.length = 0; envoisWoo.length = 0;
const attenteNote = await appeler('/api/commandes/457118/modifier', {
    uuid: '57575757-2222-4333-8444-555555555555', lignes: [], commentaire: 'ajouter 2 g quand payee',
});
dit('en attente + note seule : 200, note vers Woo, statut_crm = en_attente sur la note',
    attenteNote.statut === 200 && envoisWoo.length === 1 && notesBase[0]?.statut_crm === 'en_attente',
    { statut: attenteNote.statut, woo: envoisWoo.length, note: notesBase[0]?.statut_crm });
statutWoo = 'cancelled';
const morteLignes = await appeler('/api/commandes/457118/modifier', {
    uuid: '66666666-2222-4333-8444-555555555555',
    lignes: [{ action: 'enlever', variete: 'AK-47 CBD', grammage: 100, quantite: 1 }],
});
dit('annulee + retrait : 200, le retrait dans la note, aucun mouvement',
    morteLignes.statut === 200 && /Retirer 100 g AK-47 CBD/.test(morteLignes.corps?.note?.texte ?? '')
    && (morteLignes.corps?.mouvements ?? []).length === 0
    && mouvementsBase.size === 0 && envoisStock.length === 0, morteLignes.corps);
statutWoo = 'processing';

// --- 7. Retirer un ajout (15/10/2026, Jay sur 459149) -----------------
// « 2 g LIBANAIS ROUGE » ajoute par erreur doit partir : son segment sort
// de customer_note (et lui seul), son mouvement est contre-passe. Jamais
// de « retirer » ecrit, jamais de ligne ni de total Woo.
const ajouterLibanais = async (uuid, lignesEnPlus = []) => {
    const r = await appeler('/api/commandes/457118/modifier', {
        uuid,
        lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'LIBANAIS ROUGE', grammage: 2, quantite: 1 },
                 ...lignesEnPlus],
    });
    return { r, mv: [...mouvementsBase.values()].find((l) => l.type === 'cadeau_ajout' && l.variete === 'LIBANAIS ROUGE') };
};
const remettreAZero = () => {
    mouvementsBase.clear(); notesBase.length = 0; journalBase.length = 0;
    envoisWoo.length = 0; envoisStock.length = 0; sql.length = 0;
    webhookRecuLe = null; sansWebhook = false;
};
// Le webhook WooCommerce revient avec `note` : il est plus recent que les
// notes deja ecrites (la copie du CRM est a jour).
const webhookArrive = (note) => {
    for (const n of notesBase) n.cree_le = new Date(Date.now() - 2_000);
    webhookRecuLe = new Date(Date.now() - 1_000);
    noteClientWoo = note;
};
const retirerAjout = (mouvement_id, commande = '457118') =>
    appeler(`/api/commandes/${commande}/retirer-ajout`, { mouvement_id });

// 7 a. Le cas nominal : la ligne du CRM porte l'ajout et un retrait.
remettreAZero(); modeWoo = 'ok'; modeStock = 'ok';
const a1 = await ajouterLibanais('88888888-2222-4333-8444-555555555551',
    [{ action: 'enlever', variete: 'AK-47 CBD', grammage: 100, quantite: 1 }]);
dit('7 a : l ajout est enregistre, note « Ajouter 2 g LIBANAIS ROUGE ; retirer 100 g AK-47 CBD. »',
    a1.r.statut === 200 && envoisWoo[0]?.corps?.note === 'Ajouter 2 g LIBANAIS ROUGE ; retirer 100 g AK-47 CBD.'
    && a1.mv?.grammes === 2, envoisWoo[0]?.corps?.note ?? a1.r.corps);
// Le webhook WooCommerce qui suit : la ligne du CRM sous celle du client.
const noteAvecAjout = 'Livrer avant vendredi.\nAjouter 2 g LIBANAIS ROUGE ; retirer 100 g AK-47 CBD.';
webhookArrive(noteAvecAjout);
const mvAk = [...mouvementsBase.values()].find((l) => l.type === 'annulation_export');
const det1 = await appeler('/api/commandes/457118/details', {}, 'GET');
dit('details : ajouts = l ajout vivant seul (pas le retrait)',
    det1.statut === 200 && det1.corps?.ajouts?.length === 1 && det1.corps.ajouts[0].id === a1.mv.id
    && det1.corps.ajouts[0].type_libelle === 'Ajout' && det1.corps.ajouts[0].grammes === 2, det1.corps?.ajouts);

envoisWoo.length = 0; envoisStock.length = 0; journalBase.length = 0; sql.length = 0;
const r1 = await retirerAjout(a1.mv.id);
dit('retirer : 200', r1.statut === 200, r1.corps);
dit('retirer : Woo en mode remplacer, la note perd le segment de l ajout et RIEN d autre',
    envoisWoo.length === 1 && envoisWoo[0].corps.mode === 'remplacer'
    && envoisWoo[0].corps.note === 'Livrer avant vendredi.\nRetirer 100 g AK-47 CBD.', envoisWoo[0]?.corps);
dit('retirer : aucun « retirer ... LIBANAIS ROUGE » n est ecrit', !/libanais/i.test(envoisWoo[0]?.corps?.note ?? 'libanais'));
dit('retirer : AUCUNE ligne vers WooCommerce (corps : commande_id, mode, note, numero_affiche)',
    Object.keys(envoisWoo[0]?.corps ?? {}).sort().join(',') === 'commande_id,mode,note,numero_affiche');
const cp1 = [...mouvementsBase.values()].find((l) => l.annule_uuid === a1.mv.uuid);
dit('retirer : l ajout est contre-passe (memes grammes, meme commande) et la contre-passation part au stock',
    cp1?.type === 'contre_passation' && cp1.grammes === 2 && cp1.commande_id === '457118'
    && envoisStock.length === 1 && envoisStock[0].corps.type === 'contre_passation'
    && envoisStock[0].corps.annule_uuid === a1.mv.uuid, { cp1, envois: envoisStock.length });
dit('retirer : le retrait AK-47 n est pas touche',
    ![...mouvementsBase.values()].some((l) => l.annule_uuid === mvAk.uuid));
dit('retirer : trace « note client remplacée », avant = la note d avant',
    notesBase.some((n) => n.genre === 'remplacement' && n.avant === noteAvecAjout
        && n.texte === 'Livrer avant vendredi.\nRetirer 100 g AK-47 CBD.'), notesBase.at(-1));
dit('retirer : journal « Ajout retiré : Ajouter 2 g LIBANAIS ROUGE » + la contre-passation',
    journalBase.some((j) => j.action === 'note' && j.motif === 'ajout_retire' && j.detail === 'Ajout retiré : Ajouter 2 g LIBANAIS ROUGE')
    && journalBase.some((j) => j.action === 'mouvement_stock' && j.motif === 'contre_passation'), journalBase);
const rang = (re) => sql.findIndex((x) => re.test(x.texte));
dit('retirer : verrou, contre-passation, PUIS Woo, PUIS la trace, COMMIT a la fin',
    rang(/^BEGIN/) > -1 && rang(/FOR UPDATE/) > rang(/^BEGIN/)
    && rang(/INSERT INTO mouvements_sav/) > rang(/FOR UPDATE/)
    && rang(/^WEBHOOK commande-modifier$/) > rang(/INSERT INTO mouvements_sav/)
    && rang(/INSERT INTO notes_commande/) > rang(/^WEBHOOK commande-modifier$/)
    && rang(/^COMMIT/) > rang(/INSERT INTO notes_commande/), sql.map((x) => x.texte.slice(0, 30)));
dit('retirer : lignes_commande et commandes ne sont jamais ecrites',
    !sql.some((x) => /(DELETE FROM|INSERT INTO|UPDATE) (lignes_commande|commandes )/.test(x.texte)));
dit('retirer : la reponse dit tout (note modifiee, mouvement envoye, note client a jour)',
    r1.corps?.note?.modifiee === true && r1.corps?.mouvements?.[0]?.envoi_statut === 'envoye'
    && r1.corps?.mouvements?.[0]?.sens === 1
    && r1.corps?.commande?.livraison?.note_client === 'Livrer avant vendredi.\nRetirer 100 g AK-47 CBD.', r1.corps);
const det2 = await appeler('/api/commandes/457118/details', {}, 'GET');
dit('details : l ajout retire n est plus propose', det2.corps?.ajouts?.length === 0, det2.corps?.ajouts);
const r1bis = await retirerAjout(a1.mv.id);
dit('second clic : 409 « déjà retiré », rien ne repart', r1bis.statut === 409
    && envoisWoo.length === 1 && envoisStock.length === 1, r1bis.corps);

// 7 b. LE CAS 459149 : Jay a deja corrige la note dans WordPress.
remettreAZero();
const b = await ajouterLibanais('88888888-2222-4333-8444-555555555552');
webhookArrive('Livrer avant vendredi.');          // le webhook apres sa correction
envoisWoo.length = 0; envoisStock.length = 0; journalBase.length = 0;
const rb = await retirerAjout(b.mv.id);
dit('deja corrige dans WordPress : 200, RIEN vers Woo, la contre-passation se fait quand meme',
    rb.statut === 200 && rb.corps?.note?.modifiee === false && envoisWoo.length === 0
    && envoisStock.length === 1 && envoisStock[0].corps.annule_uuid === b.mv.uuid, rb.corps);
dit('deja corrige : le journal le dit, aucune trace de remplacement',
    journalBase.some((j) => j.motif === 'ajout_retire' && /déjà absent de la note client/.test(j.detail))
    && !notesBase.some((n) => n.genre === 'remplacement'), journalBase);

// 7 c. Woo en panne : rien ne change, l'ajout reste propose ; puis reprise.
remettreAZero();
const c = await ajouterLibanais('88888888-2222-4333-8444-555555555553');
webhookArrive('Ajouter 2 g LIBANAIS ROUGE.');
envoisWoo.length = 0; envoisStock.length = 0;
modeWoo = 'panne';
const rc = await retirerAjout(c.mv.id);
dit('Woo en panne : 502, la contre-passation est defaite (ROLLBACK), rien vers le stock, aucune trace',
    rc.statut === 502 && ![...mouvementsBase.values()].some((l) => l.type === 'contre_passation')
    && envoisStock.length === 0 && !notesBase.some((n) => n.genre === 'remplacement')
    && !journalBase.some((j) => j.motif === 'ajout_retire' || j.motif === 'contre_passation'), rc.corps);
modeWoo = 'ok';
const rc2 = await retirerAjout(c.mv.id);
dit('reprise : 200, la note client devient vide (trace « (vide) »), l ajout est contre-passe',
    rc2.statut === 200 && envoisWoo.at(-1)?.corps?.note === '' && envoisWoo.at(-1)?.corps?.mode === 'remplacer'
    && notesBase.some((n) => n.genre === 'remplacement' && n.texte === '(vide)')
    && [...mouvementsBase.values()].some((l) => l.annule_uuid === c.mv.uuid), rc2.corps);

// 7 d. L'ajout n'etait jamais arrive au stock : il part d'abord, puis sa
// contre-passation (la base Stock refuse une contre-passation d'un uuid
// qu'elle ne connait pas).
remettreAZero(); modeStock = 'panne';
const d = await ajouterLibanais('88888888-2222-4333-8444-555555555554');
modeStock = 'ok';
webhookArrive('Ajouter 2 g LIBANAIS ROUGE.');
dit('7 d : l ajout est en echec d envoi', d.mv?.envoi_statut === 'echec', d.mv?.envoi_statut);
envoisStock.length = 0;
const rd = await retirerAjout(d.mv.id);
dit('jamais parti : l ajout part d abord, sa contre-passation ensuite',
    rd.statut === 200 && envoisStock.length === 2 && envoisStock[0].corps.uuid === d.mv.uuid
    && envoisStock[1].corps.annule_uuid === d.mv.uuid, envoisStock.map((e) => e.corps.type));

// 7 d bis. Et si l'ajout n'arrive toujours pas : la contre-passation
// attend (en_attente, « Renvoyer » dans Stock SAV), elle ne part pas vers
// un refus certain.
remettreAZero(); modeStock = 'panne';
const d2 = await ajouterLibanais('88888888-2222-4333-8444-555555555556');
webhookArrive('Ajouter 2 g LIBANAIS ROUGE.');
envoisStock.length = 0;
const rd2 = await retirerAjout(d2.mv.id);
modeStock = 'ok';
dit('stock en panne : 200, l ajout retente UNE fois, la contre-passation reste en attente',
    rd2.statut === 200 && envoisStock.length === 1 && envoisStock[0].corps.uuid === d2.mv.uuid
    && rd2.corps?.mouvements?.[0]?.envoi_statut === 'en_attente', rd2.corps?.mouvements);

// 7 e. Les garde-fous, cote serveur.
remettreAZero();
const e = await ajouterLibanais('88888888-2222-4333-8444-555555555555',
    [{ action: 'enlever', variete: 'AK-47 CBD', grammage: 100, quantite: 1 }]);
const mvAkE = [...mouvementsBase.values()].find((l) => l.type === 'annulation_export');
const garde = async (corps, commande, attendu, statut) => {
    const r = await appeler(`/api/commandes/${commande}/retirer-ajout`, corps);
    dit(attendu, r.statut === statut, { statut: r.statut, corps: r.corps });
};
await garde({ mouvement_id: mvAkE.id }, '457118', 'un retrait (annulation) n est pas un ajout : 404', 404);
await garde({ mouvement_id: 999999 }, '457118', 'mouvement inconnu : 404', 404);
await garde({ mouvement_id: String(e.mv.id) }, '457118', 'mouvement_id pas entier : 400', 400);
await garde({}, '457118', 'sans mouvement_id : 400', 400);
await garde({ mouvement_id: e.mv.id }, '999999', 'l ajout d une autre commande : 404', 404);
dit('garde-fous : rien n est parti, rien n est contre-passe',
    ![...mouvementsBase.values()].some((l) => l.type === 'contre_passation'));

// 7 e bis. Une saisie MANUELLE de l'onglet Stock SAV (uuid aleatoire, v4,
// aucune note ecrite) n'est ni proposee ni retirable ici.
const manuelle = { id: prochainId++, uuid: randomUUID(), type: 'cadeau_ajout', variete: 'GELATO',
    produit: 'GELATO - 4 grammes', product_id: null, variation_id: null, grammage: 4, quantite: 1, grammes: 4,
    reference: '457118', commande_id: '457118', saisi_par: 'Jay', commentaire: null, cree_le: new Date(),
    annule_uuid: null, envoi_statut: 'envoye', envoi_tentatives: 1, envoye_le: new Date(), envoi_erreur: null };
mouvementsBase.set(manuelle.uuid, manuelle);
const detE = await appeler('/api/commandes/457118/details', {}, 'GET');
dit('saisie manuelle Stock SAV : absente des ajouts du panneau',
    detE.corps?.ajouts?.length === 1 && detE.corps.ajouts[0].id === e.mv.id, detE.corps?.ajouts?.map((a) => a.id));
await garde({ mouvement_id: manuelle.id }, '457118', 'saisie manuelle Stock SAV : 404 (elle s annule dans Stock SAV)', 404);

// 7 f. LE WEBHOOK N'EST PAS ENCORE REVENU : Jay retire juste apres
// Enregistrer. La copie du CRM n'a pas la ligne : refus, rien ne bouge.
remettreAZero();
webhookArrive('Livrer avant vendredi.');           // le webhook d'AVANT l'ajout
const f = await ajouterLibanais('88888888-2222-4333-8444-555555555557');
envoisWoo.length = 0; envoisStock.length = 0;
const rf = await retirerAjout(f.mv.id);
dit('webhook pas revenu : 409 « réessayez dans une minute », rien vers Woo ni le stock, rien contre-passe',
    rf.statut === 409 && /pas encore revenue/.test(rf.corps?.erreur ?? '') && envoisWoo.length === 0
    && envoisStock.length === 0 && ![...mouvementsBase.values()].some((l) => l.type === 'contre_passation'), rf.corps);
webhookArrive('Livrer avant vendredi.\nAjouter 2 g LIBANAIS ROUGE.');
const rf2 = await retirerAjout(f.mv.id);
dit('webhook revenu : le retrait passe et retrouve la note du client',
    rf2.statut === 200 && envoisWoo.at(-1)?.corps?.note === 'Livrer avant vendredi.', rf2.corps?.erreur ?? envoisWoo.at(-1)?.corps);

// 7 g. Aucun webhook connu (commande purgee) : refus, avec la marche a suivre.
remettreAZero();
const g = await ajouterLibanais('88888888-2222-4333-8444-555555555558');
sansWebhook = true;
envoisWoo.length = 0; envoisStock.length = 0;
const rg = await retirerAjout(g.mv.id);
sansWebhook = false;
dit('note client inconnue : 409, WordPress + Stock SAV, rien ne bouge',
    rg.statut === 409 && /inconnue du CRM/.test(rg.corps?.erreur ?? '') && envoisWoo.length === 0
    && envoisStock.length === 0, rg.corps);

// 7 h. « Réessayer » d'une saisie dont la note n'etait pas partie, APRES
// avoir retire son ajout : la note ne repart pas (elle remettrait le
// sachet dans le colis).
remettreAZero(); modeWoo = 'refus';
const h = await ajouterLibanais('88888888-2222-4333-8444-555555555559');
modeWoo = 'ok';
dit('7 h : la note n est pas dans Woo', h.r.corps?.note?.woo_ok === false, h.r.corps?.note);
webhookArrive('Livrer avant vendredi.');
const rh = await retirerAjout(h.mv.id);
dit('7 h : le retrait passe sans toucher Woo (le segment n y est pas)',
    rh.statut === 200 && rh.corps?.note?.modifiee === false && envoisWoo.length === 1, rh.corps);
const reessai = await appeler('/api/commandes/457118/modifier', {
    uuid: '88888888-2222-4333-8444-555555555559',
    lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'LIBANAIS ROUGE', grammage: 2, quantite: 1 }],
});
dit('Réessayer apres le retrait : 409 saisie close, AUCUNE note renvoyee vers Woo',
    reessai.statut === 409 && reessai.corps?.saisie_close === true && envoisWoo.length === 1, reessai.corps);
noteClientWoo = 'Livrer avant vendredi.'; webhookRecuLe = null;

// --- 5 d. L'alerte « commande annulee » voit aussi les RETRAITS (12/11/2026)
// Un ajout (−) et un retrait de cadeau (+) ecrits pendant « A valider »,
// puis la commande est annulee : les deux sont a contre-passer.
mouvementsBase.clear(); notesBase.length = 0; envoisWoo.length = 0; envoisStock.length = 0;
lignesCommande = enLignes(LIGNES_461433); statutWoo = 'processing';
const avantAnnulation = await appeler('/api/commandes/457118/modifier', {
    uuid: '46143300-0000-4000-8000-000000000020',
    lignes: [
        { action: 'ajouter', motif: 'cadeau_ajout', variete: 'WHITE WIDOW V3', grammage: 1, quantite: 1 },
        { action: 'enlever', ligne_id: 21, quantite: 1 },
    ],
});
dit('alerte : ajout 1 g + retrait 2 g ecrits pendant A valider', avantAnnulation.statut === 200 && mouvementsBase.size === 2,
    avantAnnulation.corps?.erreur);
const sansAlerte = await appeler('/api/stock/alertes', {}, 'GET');
dit('alerte : rien tant que la commande est A valider', (sansAlerte.corps?.alertes ?? []).length === 0, sansAlerte.corps);
statutWoo = 'cancelled';
const alerte = await appeler('/api/stock/alertes', {}, 'GET');
const alA = alerte.corps?.alertes?.[0];
dit('alerte : commande annulee, 2 mouvements, 1 g sortis et 2 g retires, a part',
    alerte.statut === 200 && alA?.motif === 'commande_annulee' && alA?.mouvements === 2
    && alA?.grammes === 1 && alA?.grammes_retires === 2 && /1 g sortis, 2 g retirés/.test(alA?.detail ?? ''), alA);
// Un retrait seul : il alerte aussi (avant le 12/11, il passait inapercu).
const ajoutOte = [...mouvementsBase.values()].find((m) => m.type === 'cadeau_ajout');
mouvementsBase.delete(ajoutOte.uuid);
const alerteRetrait = await appeler('/api/stock/alertes', {}, 'GET');
const alB = alerteRetrait.corps?.alertes?.[0];
dit('alerte : un retrait seul sur commande annulee alerte, 0 g sortis, 2 g retires',
    alB?.mouvements === 1 && alB?.grammes === 0 && alB?.grammes_retires === 2 && /2 g retirés/.test(alB?.detail ?? '')
    && !/sortis/.test(alB?.detail ?? ''), alB);
dit('libelle : le retrait s affiche « Retrait »',
    (await appeler('/api/commandes/457118/details', {}, 'GET')).statut === 200
    && (await import('../../mouvements-stock.js')).libelleType('annulation_export') === 'Retrait');
statutWoo = 'processing'; lignesCommande = enLignes(LIGNES);
mouvementsBase.clear(); notesBase.length = 0; envoisWoo.length = 0; envoisStock.length = 0;

// --- 6. Sans session, rien ne passe ----------------------------------
const memoire = cookie;
cookie = '';
const anonyme = await appeler('/api/commandes/457118/modifier', saisie);
dit('sans session : refuse', anonyme.statut === 401 || anonyme.statut === 403, anonyme.statut);
cookie = memoire;

console.log(ko === 0 ? '\nTOUT PASSE' : `\n${ko} ECHEC(S)`);
process.exit(ko === 0 ? 0 : 1);
