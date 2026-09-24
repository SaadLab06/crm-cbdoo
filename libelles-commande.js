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
// Une entree = { motif, court } (paiement) ou { motif, court, transporteur }
// (livraison). `motif` est le DEBUT du libelle brut, compare :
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
// LA REGLE « 24h » : un mode de livraison qui annonce « 24h » sans nommer
// de transporteur est du Chronopost (releve du 20/08/2026,
// infra/n8n-colis-polling.md : « Livraison Domicile (24h) » et « Point
// Relais (24h) » sont du Chronopost non etiquete). Elle s'applique aussi
// au repli, pas seulement au dictionnaire.
// =====================================================================

export const PAIEMENTS = [
    { motif: 'payu', court: 'PayU' },
    { motif: 'virement bancaire', court: 'Virement' },
    { motif: 'syspay', court: 'Syspay' },
];

export const LIVRAISONS = [
    { motif: 'point relais (24h)', court: 'Chronopost Point relais', transporteur: 'chronopost' },
    { motif: 'livraison domicile (24h)', court: 'Chronopost Domicile', transporteur: 'chronopost' },
    { motif: 'colissimo domicile', court: 'Colissimo Domicile', transporteur: 'colissimo' },
];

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

/**
 * Le transporteur devine dans un libelle de livraison, dictionnaire ou
 * pas : « colissimo » et « gls » se nomment ; « chronopost » aussi, et
 * « 24h » sans autre nom vaut Chronopost. null si rien ne se reconnait —
 * on ne devine pas au-dela.
 */
function transporteurDevine(normalise) {
    if (normalise.includes('colissimo')) return 'colissimo';
    if (/\bgls\b/.test(normalise)) return 'gls';
    if (normalise.includes('chronopost') || normalise.includes('24h')) return 'chronopost';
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
 * Un mode de livraison -> { brut, court, connu, transporteur }.
 * `transporteur` ∈ chronopost | colissimo | gls | null, dictionnaire ou
 * devine (regle « 24h »).
 */
export function libelleLivraison(brut) {
    if (brut === null || brut === undefined || String(brut).trim() === '') {
        return { brut: null, court: null, connu: false, transporteur: null };
    }
    const e = chercher(LIVRAISONS, brut);
    if (e) return { brut: String(brut), court: e.court, connu: true, transporteur: e.transporteur };
    return {
        brut: String(brut), court: repli(brut), connu: false,
        transporteur: transporteurDevine(normaliserLibelle(brut)),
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
    const l = libelleLivraison(mode_livraison);
    if (l.transporteur) return l.transporteur;
    return libelleLivraison(transporteur).transporteur;
}
