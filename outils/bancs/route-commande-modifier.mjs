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
let prochainId = 100;

// Le statut Woo de la commande du banc : processing (A valider), ou
// on-hold pour la regle stock / statut (partie 0, 29/09/2026).
let statutWoo = 'processing';

function repondre(texte, params = []) {
    const t = texte.replace(/\s+/g, ' ').trim();
    sql.push({ texte: t.slice(0, 90), params });
    if (/FROM commandes WHERE id = \$1 FOR UPDATE/.test(t)) {
        return { rows: [{ id: '457118', numero_affiche: '457118', statut: statutWoo, date_commande: new Date() }] };
    }
    // La commande enrichie (lireCommandesEnrichies) : la lecture qui
    // donne le statut CRM avant d'ecrire, et la commande rendue apres.
    if (/FROM commandes o/.test(t) && /o\.id = ANY\(\$1::text\[\]\)/.test(t)) {
        if (!(params[0] ?? []).includes('457118')) return { rows: [] };
        return { rows: [{ id: '457118', numero_affiche: '457118', statut: statutWoo,
                          date_commande: new Date(), date_paiement: new Date(), lignes: [],
                          validee_le: null, probleme_motif: null }] };
    }
    if (/FROM mouvements_sav m/.test(t) && /m\.uuid = ANY/.test(t)) {
        return { rows: (params[0] ?? []).map((u) => mouvementsBase.get(u)).filter(Boolean) };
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
        return { rows: [{ commande_id: '457118', recu_le: new Date(Date.now() - 60_000),
                          shipping: { address_1: '1 rue du Banc', city: 'Lille', postcode: '59000' },
                          billing: {}, note_client: noteClientWoo }] };
    }
    if (/INSERT INTO journal_actions/.test(t)) {
        journalBase.push({ action: params[3], motif: params[4], detail: params[5] });
        return { rows: [] };
    }
    if (/UPDATE notes_commande SET woo_ok/.test(t)) {
        const n = notesBase.find((x) => x.id === params[0]);
        if (n) { n.woo_ok = params[1]; n.woo_erreur = params[2]; }
        return { rows: [] };
    }
    if (/nextval\('mouvements_sav_id_seq'\)/.test(t)) return { rows: [{ nextval: String(prochainId++) }] };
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
// Un retrait hors catalogue PASSE (produit retire de la vente, D17) :
mouvementsBase.clear(); notesBase.length = 0; envoisStock.length = 0;
const hors = await appeler('/api/commandes/457118/modifier', {
    uuid: '44444444-2222-4333-8444-555555555555',
    lignes: [{ action: 'enlever', variete: 'VIEILLE VARIETE RETIREE', grammage: 20, quantite: 1 }],
});
dit('un retrait hors catalogue passe, sans identifiant boutique',
    hors.statut === 200 && [...mouvementsBase.values()][0]?.product_id === null
    && [...mouvementsBase.values()][0]?.grammes === 20, hors.corps?.erreur);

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
// Commande en attente (on-hold du jour) : une ligne de produit est
// refusee (409, message court), la note seule passe et porte le code CRM.
statutWoo = 'on-hold';
mouvementsBase.clear(); notesBase.length = 0; envoisStock.length = 0; envoisWoo.length = 0;
const attenteLignes = await appeler('/api/commandes/457118/modifier', {
    uuid: '55555555-2222-4333-8444-555555555555',
    lignes: [{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'WHITE WIDOW V3', grammage: 10, quantite: 1 }],
});
dit('en attente + ligne : 409, note seule, aucun mouvement, rien vers Woo ni le stock',
    attenteLignes.statut === 409 && attenteLignes.corps?.note_seule === true
    && attenteLignes.corps?.erreur === 'Commande en attente : note seule, stock inchangé'
    && mouvementsBase.size === 0 && envoisWoo.length === 0 && envoisStock.length === 0,
    attenteLignes.corps);
const attenteNote = await appeler('/api/commandes/457118/modifier', {
    uuid: '55555555-2222-4333-8444-555555555555', lignes: [], commentaire: 'ajouter 2 g quand payee',
});
dit('en attente + note seule : 200, note vers Woo, statut_crm = en_attente sur la note',
    attenteNote.statut === 200 && envoisWoo.length === 1 && notesBase[0]?.statut_crm === 'en_attente',
    { statut: attenteNote.statut, note: notesBase[0]?.statut_crm });
statutWoo = 'cancelled';
const morteLignes = await appeler('/api/commandes/457118/modifier', {
    uuid: '66666666-2222-4333-8444-555555555555',
    lignes: [{ action: 'enlever', variete: 'AK-47 CBD', grammage: 100, quantite: 1 }],
});
dit('annulee + retrait : 409 « non validée », aucun mouvement',
    morteLignes.statut === 409 && morteLignes.corps?.erreur === 'Commande non validée : note seule, stock inchangé'
    && mouvementsBase.size === 0, morteLignes.corps);
statutWoo = 'processing';

// --- 6. Sans session, rien ne passe ----------------------------------
const memoire = cookie;
cookie = '';
const anonyme = await appeler('/api/commandes/457118/modifier', saisie);
dit('sans session : refuse', anonyme.statut === 401 || anonyme.statut === 403, anonyme.statut);
cookie = memoire;

console.log(ko === 0 ? '\nTOUT PASSE' : `\n${ko} ECHEC(S)`);
process.exit(ko === 0 ? 0 : 1);
