// Composer un grammage avec les paliers que la boutique vend vraiment.
//
// PARTAGE ENTRE LE SERVEUR ET L'APPLI, sur le modele de sms-segments.js :
// server.js l'importe pour construire ce qui part chez WooCommerce, et
// src/Commandes.jsx pour montrer a Jay ce qui va se passer AVANT qu'il
// valide. Une seule implementation, donc l'apercu ne peut pas mentir sur
// le resultat.
//
// =====================================================================
// LE PROBLEME QUE CE FICHIER RESOUT
//
// La boutique ne vend PAS au gramme. Elle vend des references a poids
// fixe : « WHITE WIDOW V3 - 20 grammes » est un produit WooCommerce,
// « ... - 15 grammes » n'existe pour aucune variete.
//
// Releve du 21/09/2026 sur lignes_commande : 127 varietes, et les seuls
// paliers existants sont 1, 2, 4, 5, 10, 20, 50, 100 et 200 g.
//
// Or le cahier des charges demande que Jay puisse poser 15 g, parce qu'il
// le fait deja. La reponse etait dans les donnees : les montants non
// standard sont composes en EMPILANT des paliers.
//   commande 451987 = BLUE SHERBET 10 g + 4 g   (14 g)
//   commande 450877 = GORILLA GLUE  4 g + 1 g   (5 g)
// 15 g s'ecrit donc 10 + 4 + 1, avec trois lignes de commande reelles.
//
// LES PRIX NE SE CALCULENT PAS. Les paliers ne sont pas proportionnels :
// LIFTER USA vaut 3,96 EUR/g en 4 g et 3,08 EUR/g en 10 g. Aucune regle
// de trois n'est juste, un prix se LIT dans le catalogue. C'est pour cela
// que `composerGrammage` additionne des prix de paliers au lieu d'en
// deduire un, et que le prix qui fait foi reste celui de WooCommerce.
// =====================================================================

/**
 * Coupe « VARIETE - N grammes » en { variete, grammes }.
 *
 * Rend null pour tout le reste, et ce n'est pas un echec : 10 references
 * n'ont aucun grammage (grinder, feuilles, porte-briquet, spray, tube,
 * bougie, et les box sans poids). Une case en grammes n'a aucun sens pour
 * elles, elles se retirent entierement ou pas du tout.
 */
export function decouperProduit(nom) {
    const m = String(nom).match(/^(.*?)\s*-\s*(\d+)\s*grammes?$/i);
    if (!m) return null;
    return { variete: m[1].trim(), grammes: Number(m[2]) };
}

/** L'inverse. Le singulier de « 1 gramme » existe dans les vraies donnees. */
export function nommerProduit(variete, grammes) {
    return `${variete} - ${grammes} gramme${grammes > 1 ? 's' : ''}`;
}

/**
 * Compose `cible` grammes avec les paliers REELS de la variete.
 *
 * `poidsDisponibles` est un tableau de grammages, par exemple
 * [1, 4, 10, 20, 50, 100]. Rend { paliers: [10, 4, 1] } ou null.
 *
 * AUCUN PRIX N'ENTRE ICI, ET C'EST VOULU. Les prix du catalogue bougent
 * (« WHITE WIDOW V3 - 10 grammes » valait 30,80 EUR dans l'historique des
 * ventes et 29,63 EUR sur la boutique le 21/09/2026), et le total qui fait
 * foi est celui que WooCommerce renvoie apres la modification. Une fonction
 * qui ne connait pas les prix ne peut pas en inventer un.
 *
 * DEUX CRITERES, DANS CET ORDRE :
 *   1. le moins de lignes possible. Trois lignes pour 15 g sont deja
 *      penibles a lire sur un bon de preparation, quinze lignes de 1 g le
 *      rendraient inutilisable ;
 *   2. a egalite, les PLUS GROS paliers. C'est le plus economique pour le
 *      client (le gramme est degressif) et le plus lisible.
 * Le parcours en poids decroissant suffit a obtenir le second : a nombre
 * de lignes egal, la premiere solution trouvee est retenue.
 *
 * REFUSER VAUT MIEUX QU'ARRONDIR, d'ou le null. 15 varietes n'ont aucun
 * palier de 1 g (les TRIM, FLEURS FRAGMENTEES, CALI PLATE HASH, les BOX)
 * et beaucoup de grammages y sont inatteignables. Servir 16 g quand Jay
 * en demande 15 ferait partir un colis faux sans que personne le voie.
 */
export function composerGrammage(poidsDisponibles, cible) {
    if (!Number.isInteger(cible) || cible < 0) return null;
    if (cible === 0) return { paliers: [] };

    const poids = [...new Set((poidsDisponibles ?? []).map(Number))]
        .filter((w) => Number.isInteger(w) && w > 0)
        .sort((a, b) => b - a);
    if (poids.length === 0) return null;

    const best = Array.from({ length: cible + 1 }, () => ({ n: Infinity, w: null }));
    best[0] = { n: 0, w: null };

    for (let g = 1; g <= cible; g++) {
        for (const w of poids) {
            if (w > g || best[g - w].n === Infinity) continue;
            const n = best[g - w].n + 1;
            if (n < best[g].n) best[g] = { n, w };
        }
    }
    if (best[cible].n === Infinity) return null;

    const out = [];
    let g = cible;
    while (g > 0) { out.push(best[g].w); g -= best[g].w; }
    return { paliers: out.sort((a, b) => b - a) };
}

/**
 * Range les lignes d'une commande en deux tas : ce qui se modifie EN
 * GRAMMES, et ce qui se retire D'UN BLOC.
 *
 * `varietesConnues` est le catalogue, n'importe quoi qui reponde a
 * `.has(nom)` : une Map cote serveur, un Set cote appli.
 *
 * LA REGLE, ET POURQUOI ELLE N'EST PAS « EST-CE QUE LE NOM SE DECOUPE » :
 * « 🎁 - GORILLA GLUE - 10 grammes » se decoupe tres bien et donnerait la
 * variete « 🎁 - GORILLA GLUE ». Ce n'est pas une variete, c'est un
 * CADEAU. Le catalogue ecarte les lignes a zero centime, donc aucun cadeau
 * n'y figure, et exiger que la variete y soit range automatiquement les
 * cadeaux avec les box et les accessoires : retirables entierement, jamais
 * modifiables au gramme.
 *
 * Trouve sur la commande d'essai 457118 le 21/09/2026, ou la premiere
 * ligne est justement un cadeau.
 *
 * Les lignes d'une meme variete sont REGROUPEES (une commande porte
 * couramment 10 g + 4 g), sinon Jay devrait raisonner en paliers au lieu
 * de raisonner en grammes.
 */
export function classerLignes(lignes, varietesConnues) {
    const parVariete = new Map();
    const horsPoids = [];
    for (const l of lignes) {
        const d = decouperProduit(l.produit);
        if (d && varietesConnues.has(d.variete)) {
            parVariete.set(d.variete,
                (parVariete.get(d.variete) ?? 0) + d.grammes * (l.quantite || 1));
        } else {
            horsPoids.push(l);
        }
    }
    return {
        groupes: [...parVariete.entries()].map(([nom, commande]) => ({ nom, commande })),
        horsPoids,
    };
}

/**
 * Le texte ajoute a la « customer note » WordPress.
 *
 * Format impose par le cahier des charges du 21/09/2026 :
 *   « Enlever 20 g Super Royal Haze. Ajouter 10 g White Widow V3 ;
 *     ajouter 5 g Weneed - Tarmac »
 * Les retraits d'abord, les ajouts ensuite, « ; » a l'interieur d'un
 * groupe, « . » entre les deux groupes.
 *
 * ECRIT EN GRAMMES, PAS EN PALIERS. Jay a demande 15 g, le client lit
 * 15 g. Que la commande porte trois lignes derriere est un detail
 * d'execution qui n'a rien a faire dans une note client.
 */
export function redigerNote(retraits, ajouts) {
    const bouts = [];
    if (retraits.length) bouts.push(retraits.join(' ; '));
    if (ajouts.length) bouts.push(ajouts.join(' ; '));
    if (!bouts.length) return null;
    return bouts.map((b) => b.charAt(0).toUpperCase() + b.slice(1)).join('. ') + '.';
}
