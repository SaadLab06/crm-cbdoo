// Le catalogue, lu sur la boutique elle-meme.
//
// =====================================================================
// POURQUOI PAS L'HISTORIQUE DES VENTES
//
// Une premiere version deduisait le catalogue de `lignes_commande` : les
// noms vendus, les grammages vus, le prix le plus eleve observe. Ca
// marchait pour savoir QUELS paliers existent, et ca echouait sur les
// deux choses dont « Modifier la commande » a besoin.
//
//   1. AUCUN IDENTIFIANT. WooCommerce n'ajoute pas une ligne a partir
//      d'un nom : il lui faut un `product_id` et, pour un produit
//      variable, un `variation_id`. L'historique n'en porte aucun.
//
//   2. DES PRIX PERIMES. « WHITE WIDOW V3 - 10 grammes » ressortait a
//      30,80 EUR de l'historique, contre 29,63 EUR sur la boutique le
//      21/09/2026. Sur 569 couples variete/poids, 441 portaient au moins
//      deux prix differents. Un historique de ventes n'est pas un tarif.
//
// La Store API de WooCommerce donne les deux, et SANS AUCUN
// IDENTIFIANT : elle est publique, c'est elle qui sert la boutique aux
// navigateurs. On ne fait donc entrer ni WOO_CK ni WOO_CS dans le
// conteneur, ce que .env.example interdit explicitement.
//
// =====================================================================
// LE PIEGE QUE CA EVITE : LES HOMONYMES
//
// Trois produits distincts portent presque le meme nom :
//     WHITE WIDOW V3                 45380
//     🎁 – WHITE WIDOW V3           243894   (le cadeau)
//     🎁 – WHITE WIDOW V3 old        95780   (un residu)
//
// Un workflow n8n qui chercherait le produit PAR SON NOM finirait par
// choisir le mauvais, un jour, en silence. En resolvant l'identifiant
// ici et en le transmettant a n8n, ce risque disparait : n8n ne cherche
// plus rien, il applique.
// =====================================================================

const PAR_PAGE = 100;
const PAGES_MAX = 20;           // 590 produits au 21/09/2026, large de reste
const DELAI_MS = 15000;
const FRAICHEUR_MS = 30 * 60 * 1000;

let cache = null;               // { pose_le, varietes }

/** &#x1f381; et &#8211; arrivent encodes dans les noms de la Store API. */
function decoder(texte) {
    return String(texte)
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&nbsp;/g, ' ');
}

/**
 * Rapproche un nom de la boutique d'un nom en base.
 *
 * La boutique ecrit « 🎁 – WHITE WIDOW V3 » avec un TIRET DEMI-CADRATIN
 * (&#8211;), la base porte des noms rendus par WooCommerce au moment de
 * la commande. Comparer les chaines brutes ferait rater des varietes sur
 * un caractere invisible : on ramene donc tous les tirets au meme, et on
 * ecrase les espaces multiples.
 */
export function normaliserNom(nom) {
    return decoder(nom)
        .replace(/[‐-―−]/g, '-')
        .replace(/\s+/g, ' ')
        .trim();
}

/** « 10-grammes », « 1-gramme » -> 10, 1. null si ce n'est pas un poids. */
function poidsDeAttribut(valeur) {
    const m = String(valeur).match(/(\d+)\s*-?\s*grammes?/i);
    return m ? Number(m[1]) : null;
}

// Le cadeau est un PRODUIT A PART ENTIERE sur la boutique, prefixe d'un
// paquet-cadeau : « 🎁 - GORILLA GLUE » est un produit distinct de
// « GORILLA GLUE », avec ses propres variations et ses propres prix a
// zero. Il y en a des dizaines.
const MARQUE_CADEAU = '\u{1F381}';

/**
 * Un cadeau se RETIRE d'un bloc, il ne se modifie pas au gramme.
 *
 * Karol l'a demande le 21/09/2026 dans ces termes : « Jay can remove a
 * gift also ». Retirer, pas redimensionner : un cadeau est la contrepartie
 * d'un achat (« 2 grammes achetés = 1 gramme offert ; 15 g max » est
 * ecrit dans le nom d'un produit reel), pas une ligne que Jay negocie.
 *
 * C'EST AUSSI CE QUI TIENT LA REGLE DE TRI. `classerLignes` ne rend
 * modifiable au gramme que ce qui figure au catalogue : en ecartant les
 * cadeaux ICI, ils retombent automatiquement du cote « retirable
 * entierement », avec les box sans poids et les accessoires.
 *
 * La premiere version du catalogue deduisait tout de l'historique des
 * ventes, ou les cadeaux etaient ecartes parce qu'ils valent zero centime.
 * La Store API, elle, les sert comme n'importe quel produit : sans cette
 * exclusion explicite, le panneau proposerait une case en grammes sur un
 * cadeau. Constate sur la commande d'essai 457118.
 */
export function estCadeau(nom) {
    return normaliserNom(nom).startsWith(MARQUE_CADEAU);
}

/**
 * Lit toute la boutique et rend une Map :
 *     nom normalise -> { nom, product_id, poids: Map(grammes -> variation_id) }
 *
 * Seuls les produits VARIABLES dont au moins une variation porte un
 * grammage entrent. Un produit simple (grinder, feuilles) n'a pas de
 * grammage a composer : il se retire d'un bloc, il ne se modifie pas.
 */
export async function chargerCatalogue(baseUrl) {
    const varietes = new Map();

    for (let page = 1; page <= PAGES_MAX; page += 1) {
        const url = `${baseUrl.replace(/\/+$/, '')}`
            + `/wp-json/wc/store/v1/products?per_page=${PAR_PAGE}&page=${page}`;
        const reponse = await fetch(url, { signal: AbortSignal.timeout(DELAI_MS) });
        if (!reponse.ok) throw new Error(`boutique : statut ${reponse.status} page ${page}`);
        const lot = await reponse.json();
        if (!Array.isArray(lot) || lot.length === 0) break;

        for (const produit of lot) {
            if (produit?.type !== 'variable' || !Array.isArray(produit.variations)) continue;
            const poids = new Map();
            for (const v of produit.variations) {
                for (const attribut of v.attributes ?? []) {
                    const g = poidsDeAttribut(attribut.value);
                    // Le premier gagne : deux variations au meme grammage
                    // sont une anomalie de la boutique, pas a nous d'arbitrer.
                    if (g !== null && !poids.has(g)) poids.set(g, v.id);
                }
            }
            if (poids.size === 0) continue;
            const nom = normaliserNom(produit.name);
            if (estCadeau(nom)) continue;   // voir estCadeau()
            if (!varietes.has(nom)) {
                varietes.set(nom, { nom, product_id: produit.id, poids });
            }
        }
        if (lot.length < PAR_PAGE) break;
    }

    if (varietes.size === 0) throw new Error('boutique : catalogue vide');
    return varietes;
}

/**
 * Le catalogue, avec un cache d'une demi-heure.
 *
 * Le cache PERIME EST SERVI si la boutique ne repond plus. Un catalogue
 * d'il y a quarante minutes laisse Jay travailler ; une erreur ferme le
 * panneau. Les grammages disponibles ne changent pas dans l'heure.
 */
export async function catalogueBoutique(baseUrl) {
    const maintenant = Date.now();
    if (cache && maintenant - cache.pose_le < FRAICHEUR_MS) return cache.varietes;
    try {
        const varietes = await chargerCatalogue(baseUrl);
        cache = { pose_le: maintenant, varietes };
        return varietes;
    } catch (err) {
        if (cache) {
            console.error('[boutique] catalogue non rafraichi, on sert le precedent :',
                err.message);
            return cache.varietes;
        }
        throw err;
    }
}
