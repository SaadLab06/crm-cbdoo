// Les mouvements de stock du SAV : les types, et ce que chacun exige.
//
// PARTAGE ENTRE LE SERVEUR ET L'APPLI, sur le modele de
// composition-commande.js : server.js l'importe pour valider ce qui part
// vers la base Stock, src/Stock.jsx pour construire le formulaire. Une
// seule liste, donc l'ecran ne peut pas proposer un type que le serveur
// refuserait, ni l'inverse.
//
// =====================================================================
// LE PRINCIPE (brief-stock.md)
//
// La base Stock ne calcule rien : elle additionne des lignes. Chaque geste
// de Jay qui touche a la fleur envoie une ligne. LE SAV ENVOIE, IL NE LIT
// JAMAIS LE STOCK ET NE LE MODIFIE JAMAIS DIRECTEMENT.
//
// LES GRAMMES SONT TOUJOURS POSITIFS. Le sens (+ entree, - sortie) est une
// propriete du TYPE, ecrite une fois dans la table types_mouvement de la
// base Stock, et posee la-bas par un trigger. Le `sens` ci-dessous ne
// sert qu'a l'AFFICHAGE : il n'est jamais envoye dans le webhook, et un
// emetteur qui l'enverrait serait ignore.
// =====================================================================

/**
 * Les six types que Jay peut saisir, dans l'ordre du brief.
 *
 *   commande : 'obligatoire' | 'facultatif' — faut-il un n° de commande.
 *   produits : d'ou viennent les lignes :
 *       'commande'  -> les lignes de la commande, cochees une par une
 *                      (annulation, renvoi, retour : c'est ce colis-la)
 *       'catalogue' -> une variete, un palier et une quantite choisis
 *                      dans le catalogue de la boutique (ce qui PART)
 *   rappel : la phrase affichee sous le type, pour les cas composes
 *       (brief, point 6) — l'interface doit les rendre clairs a Jay.
 */
export const TYPES_MOUVEMENT = [
    {
        // LE CODE NE CHANGE PAS (base Stock, n8n, lignes existantes). Seuls
        // les libelles : « Retrait » a l'ecran depuis le 12/11/2026 (Karol),
        // c'est ce qu'ecrit « Enlever » du panneau Modifier, exportee ou non.
        code: 'annulation_export',
        libelle: 'Retrait d’un produit d’une commande déjà exportée',
        court: 'Retrait',
        sens: 1,
        commande: 'obligatoire',
        produits: 'commande',
        rappel: 'Uniquement si la commande est exportée. Avant l’export : rien à saisir. '
            + 'Décochez ce qui est bien parti : un produit non envoyé est un retrait '
            + 'partiel.',
    },
    {
        code: 'echantillon',
        libelle: 'Échantillon envoyé à un client',
        court: 'Échantillon',
        sens: -1,
        commande: 'facultatif',
        produits: 'catalogue',
        rappel: 'Sans n° de commande, le CRM donne un n° de ticket SAV à la saisie.',
    },
    {
        // LE CODE NE CHANGE PAS : il est dans les lignes existantes de
        // mouvements_sav, dans le payload n8n crm-stock-mouvement et dans
        // types_mouvement de la base Stock. Seul le libelle a change
        // (« Cadeau / ajout » -> « Ajout », lot A du 24/09/2026).
        code: 'cadeau_ajout',
        libelle: 'Ajout dans une commande (cadeau compris)',
        court: 'Ajout',
        sens: -1,
        commande: 'obligatoire',
        produits: 'catalogue',
        rappel: 'Plus jamais en note de commande WooCommerce : c’est ici que ça se saisit.',
    },
    {
        code: 'echange_envoi',
        libelle: 'Échange : produit envoyé en remplacement',
        court: 'Échange',
        sens: -1,
        commande: 'obligatoire',
        produits: 'catalogue',
        rappel: 'Saisissez le produit ENVOYÉ. Si l’ancien produit revient revendable, '
            + 'saisissez ensuite un « Retour d’un colis revendable ».',
    },
    {
        code: 'renvoi_colis_perdu',
        libelle: 'Renvoi d’un colis perdu',
        court: 'Renvoi colis perdu',
        sens: -1,
        commande: 'obligatoire',
        produits: 'commande',
        rappel: 'Une ligne par produit renvoyé. Si le colis perdu revient finalement à '
            + 'l’expéditeur, saisissez ensuite un « Retour d’un colis revendable ».',
    },
    {
        code: 'retour_revendable',
        libelle: 'Retour d’un colis revendable',
        court: 'Retour revendable',
        sens: 1,
        commande: 'obligatoire',
        produits: 'commande',
        rappel: 'Non revendable : rien à saisir. Décochez ce qui ne revient pas en rayon.',
    },
];

/** Le septieme type, TECHNIQUE : il annule une saisie par son uuid. */
export const TYPE_CONTRE_PASSATION = 'contre_passation';

const PAR_CODE = new Map(TYPES_MOUVEMENT.map((t) => [t.code, t]));

/** Le type, ou null. Ne connait pas la contre-passation : elle n'est pas saisie. */
export function typeMouvement(code) {
    return PAR_CODE.get(code) ?? null;
}

/** Le libelle court d'un type, contre-passation comprise. Jamais vide. */
export function libelleType(code) {
    if (code === TYPE_CONTRE_PASSATION) return 'Contre-passation';
    return PAR_CODE.get(code)?.court ?? String(code);
}

/**
 * Les grammes d'une ligne : le grammage de la variation fois la quantite.
 * Brief, point 8. Rend null si l'un des deux n'est pas un entier > 0 :
 * refuser vaut mieux qu'arrondir, ici comme dans la composition.
 */
export function grammesLigne(grammage, quantite) {
    if (!Number.isInteger(grammage) || grammage <= 0) return null;
    if (!Number.isInteger(quantite) || quantite <= 0) return null;
    return grammage * quantite;
}

/**
 * Le n° de ticket SAV d'un echantillon sans commande : SAV-<id de la
 * saisie>. Aucun ticket n'existe dans le CRM aujourd'hui (verifie le
 * 23/09/2026) ; le numero de la saisie est unique et croissant, Jay peut
 * le donner au client. DECISIONS-stock.md, D7.
 */
export function referenceTicket(id) {
    return `SAV-${id}`;
}

// Le paquet-cadeau qui prefixe les produits offerts sur la boutique
// (« 🎁 – GORILLA GLUE - 10 grammes »). Meme marque que catalogue-boutique.js.
const MARQUE_CADEAU = '\u{1F381}';

/**
 * La VARIETE DE STOCK d'un nom de cadeau : sans le paquet-cadeau, et sans
 * le texte de la promotion. Rend { nom, cadeau }.
 *
 *   « 🎁 – GORILLA GLUE »                                       -> GORILLA GLUE
 *   « 🎁 – SMALL BUD OG (2 grammes achetés = 1 gramme offert ;
 *      15 g max) »                                              -> SMALL BUD OG
 *   « 🎁 – SMALL BUD EXTRA – (2 grammes achetés = 1 gramme offert) »
 *                                                               -> SMALL BUD EXTRA
 *
 * Dix grammes offerts sont dix grammes de fleur de la meme variete
 * (DECISIONS-stock.md, D10). Le texte de promo est un habillage du site,
 * pas une variete : sans ce nettoyage, le stock compterait « SMALL BUD OG »
 * et « SMALL BUD OG (2 grammes achetés...) » comme deux varietes.
 * Releve du 23/09/2026 sur la Store API : cinq cadeaux portent cette
 * parenthese, toujours EN FIN de nom.
 */
export function sansMarqueCadeau(nom) {
    const brut = String(nom ?? '').trim();
    if (!brut.startsWith(MARQUE_CADEAU)) return { nom: brut, cadeau: false };
    const nettoye = brut.slice(MARQUE_CADEAU.length)
        .replace(/\s*\([^()]*\)\s*$/, '')          // la promo entre parentheses, a la fin
        .replace(/^[\s\u2010-\u2015\u2212-]+/, '')   // le tiret apres le paquet-cadeau
        .replace(/[\s\u2010-\u2015\u2212-]+$/, '')   // un tiret orphelin avant la promo
        .trim();
    return { nom: nettoye, cadeau: true };
}

/** Les etats d'envoi d'une saisie vers la base Stock, et leurs libelles. */
export const ETATS_ENVOI = {
    en_attente: 'En attente d’envoi',
    envoye: 'Reçu par le stock',
    echec: 'Échec d’envoi',
};
