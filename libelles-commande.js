// Les libelles COURTS des moyens de paiement et des modes de livraison.
//
// PARTAGE ENTRE LE SERVEUR ET L'APPLI, sur le modele de mouvements-stock.js :
// server.js s'en sert pour les filtres de l'onglet Commandes et pour
// deviner le transporteur d'une commande ; src/ l'utilise pour l'affichage
// (liste, panneau, filtres). UN SEUL FICHIER DE CORRESPONDANCE : c'est ici,
// et nulle part ailleurs, qu'on complete le dictionnaire.
//
// =====================================================================
// COMMENT COMPLETER
//
// PAIEMENT : une entree = { motif, court }. `motif` est le DEBUT du libelle
// brut, compare :
//   - sans distinction de casse,
//   - sans les accents,
//   - en ignorant tout ce qui suit « : » (ex. « Point Relais (24h): Offert »
//     se compare sur « point relais (24h) »).
// Pour lister les libelles bruts a mapper, dans DBeaver (base CRM) :
//
//   SELECT paiement, count(*) FROM commandes GROUP BY 1 ORDER BY 2 DESC;
//   SELECT mode_livraison, transporteur, count(*) FROM commandes
//    GROUP BY 1, 2 ORDER BY 3 DESC;
//
// Un libelle absent du dictionnaire n'est jamais perdu : il tombe sur un
// REPLI automatique (le texte avant « - » ou « ( »), et l'ecran garde le
// libelle brut au survol. GET /api/commandes/libelles?non_mappes=1 les
// liste, pour voir ce qui reste a completer.
//
// LIVRAISON : pas de dictionnaire, une REGLE (voir plus bas). La regle
// « 24h » : un mode de livraison qui annonce « 24h » sans nommer de
// transporteur est du Chronopost (releve du 20/08/2026,
// infra/n8n-colis-polling.md : « Livraison Domicile (24h) » et « Point
// Relais (24h) » sont du Chronopost non etiquete).
// =====================================================================

export const PAIEMENTS = [
    { motif: 'payu', court: 'PayU' },
    { motif: 'virement bancaire', court: 'Virement' },
    { motif: 'syspay', court: 'Syspay' },
];

// =====================================================================
// LES MODES DE LIVRAISON : SIX VALEURS, ET UNE REGLE — PAS UN DICTIONNAIRE
// (fix du 24/09/2026). Le repli automatique produisait des doublons
// (« Colissimo avec signature », « Colissimo Point relais », « Colissimo
// Point Relais », « Colissimo relais »...). Le mode se CALCULE depuis le
// libelle brut, insensible a la casse et aux accents :
//   - transporteur : « chronopost », « colissimo » ou « gls » nomme dans
//     le libelle ; sinon celui de commandes.transporteur s'il est
//     renseigne ; sinon « 24h » present -> Chronopost ; sinon Autre ;
//   - type : « relais » present -> Point relais ; sinon Domicile (« avec
//     signature » et toute autre variante domicile comprises).
// Resultat : « <Transporteur> <Type> », ou « Autre » — avec le libelle
// brut au survol, jamais perdu ni devine.
// =====================================================================
export const NOMS_TRANSPORTEURS = { chronopost: 'Chronopost', colissimo: 'Colissimo', gls: 'GLS' };
export const TYPES_LIVRAISON = { domicile: 'Domicile', relais: 'Point relais' };
export const MODE_AUTRE = 'Autre';

/** Les six modes, dans l'ordre des listes deroulantes. */
export const MODES_LIVRAISON = ['chronopost', 'colissimo', 'gls'].flatMap((t) =>
    ['domicile', 'relais'].map((k) => `${NOMS_TRANSPORTEURS[t]} ${TYPES_LIVRAISON[k]}`));

/** Les trois transporteurs connus du CRM (table colis + vue_colis). */
export const TRANSPORTEURS = ['chronopost', 'colissimo', 'gls'];

/**
 * La forme comparable d'un libelle : minuscules, sans accents, coupee au
 * premier « : », espaces reduits. C'est sur ELLE que `motif` se compare.
 */
export function normaliserLibelle(brut) {
    return String(brut ?? '')
        .split(':')[0]
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Le repli quand rien ne correspond : le texte avant « - » ou « ( »,
 * sinon le libelle entier (coupe au « : »). Jamais vide si le brut ne
 * l'est pas.
 */
function repli(brut) {
    const base = String(brut ?? '').split(':')[0];
    const coupe = base.split(/\s+-\s+|\s*\(/)[0].trim();
    return coupe.length > 0 ? coupe : base.trim();
}

/** Le transporteur NOMME dans un texte, ou null. */
function transporteurNomme(normalise) {
    if (normalise.includes('chronopost')) return 'chronopost';
    if (normalise.includes('colissimo')) return 'colissimo';
    if (/\bgls\b/.test(normalise)) return 'gls';
    return null;
}

function chercher(liste, brut) {
    const n = normaliserLibelle(brut);
    if (n.length === 0) return null;
    return liste.find((e) => n.startsWith(e.motif)) ?? null;
}

/**
 * Un moyen de paiement -> { brut, court, connu }.
 * `connu` dit si le dictionnaire a repondu ; sinon `court` est le repli.
 * Un brut vide rend court null : l'ecran affiche « — ».
 */
export function libellePaiement(brut) {
    if (brut === null || brut === undefined || String(brut).trim() === '') {
        return { brut: null, court: null, connu: false };
    }
    const e = chercher(PAIEMENTS, brut);
    return e
        ? { brut: String(brut), court: e.court, connu: true }
        : { brut: String(brut), court: repli(brut), connu: false };
}

/**
 * Un mode de livraison -> { brut, court, connu, transporteur, type }.
 *   brut         le libelle tel que WooCommerce le donne (mode_livraison)
 *   colonne      commandes.transporteur, le transporteur par defaut quand
 *                le libelle ne le nomme pas (facultatif)
 *   court        « Chronopost Point relais »... ou « Autre »
 *   transporteur chronopost | colissimo | gls | null
 *   type         domicile | relais
 *   connu        false quand le transporteur n'a pas pu etre etabli
 */
export function libelleLivraison(brut, colonne = null) {
    const texte = brut === null || brut === undefined ? '' : String(brut).trim();
    const n = normaliserLibelle(texte);
    const nc = normaliserLibelle(colonne);
    const transporteur = transporteurNomme(n)
        ?? transporteurNomme(nc)
        ?? (n.includes('24h') ? 'chronopost' : null);
    const type = n.includes('relais') ? 'relais' : 'domicile';
    if (texte === '' && !transporteur) {
        return { brut: null, court: null, connu: false, transporteur: null, type };
    }
    return {
        brut: texte || null,
        court: transporteur ? `${NOMS_TRANSPORTEURS[transporteur]} ${TYPES_LIVRAISON[type]}` : MODE_AUTRE,
        connu: transporteur !== null,
        transporteur,
        type,
    };
}

/**
 * Le transporteur d'une commande, par ordre de confiance :
 *   1. la ligne `colis` (Chronopost / GLS, posee par n8n depuis les notes) ;
 *   2. un statut Colissimo (lpc_*) ou un numero Colissimo dans tracking ;
 *   3. le mode de livraison (dictionnaire, puis regle « 24h ») ;
 *   4. la colonne `transporteur` de la commande, meme traitement.
 * null quand rien ne se reconnait.
 */
export function transporteurDeCommande({ colis_transporteur, statut, mode_livraison, transporteur }) {
    if (colis_transporteur && TRANSPORTEURS.includes(colis_transporteur)) return colis_transporteur;
    if (typeof statut === 'string' && statut.startsWith('lpc_')) return 'colissimo';
    return libelleLivraison(mode_livraison, transporteur).transporteur;
}
