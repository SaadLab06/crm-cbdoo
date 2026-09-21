// Controle de PRE-DEPLOIEMENT : la composition des grammages est-elle juste ?
//
// =====================================================================
// POURQUOI CE FICHIER EXISTE.
//
// « Modifier la commande » repose entierement sur une idee : un grammage
// que la boutique ne vend pas se compose en empilant des paliers qu'elle
// vend. 15 g = 10 + 4 + 1.
//
// Si cette composition se trompe, PERSONNE NE LE VOIT A L'ECRAN. Le
// panneau affiche « composé avec 10 g + 4 g + 1 g », l'air parfaitement
// normal, et c'est WooCommerce qui part de travers : un colis avec le
// mauvais poids, ou un client facture pour ce qu'il n'a pas commande.
//
// Les deux erreurs qui coutent le plus cher sont silencieuses :
//   - une somme de paliers qui ne fait PAS le grammage demande ;
//   - un palier INVENTE, qui n'existe pas au catalogue et donc pas chez
//     WooCommerce, ou la ligne partira en erreur ou en silence.
//
// Ce controle ne teste pas une route ni la base. Il teste la fonction
// dont tout le reste depend, sur les vrais paliers du catalogue.
// =====================================================================

import {
    classerLignes, composerGrammage, decouperProduit, nommerProduit, redigerNote,
} from '../composition-commande.js';
import { estCadeau, normaliserNom } from '../catalogue-boutique.js';

let ok = 0;
const echecs = [];

function verifier(intitule, condition, detail) {
    if (condition) { ok += 1; return; }
    echecs.push(detail ? `${intitule} (${detail})` : intitule);
}

// Paliers REELS, releves le 21/09/2026 sur la boutique (Store API).
// WHITE WIDOW V3 est le produit 45380, ses six variations donnent
// exactement cette echelle.
const WHITE_WIDOW = [1, 4, 10, 20, 50, 100];
const BLUE_SHERBET = [1, 4, 10, 20, 50, 100];
// Une variete SANS petit palier : 15 varietes sont dans ce cas.
const TRIM = [20, 50, 100, 200];

// --- 1. Le cas du cahier des charges ---------------------------------
const quinze = composerGrammage(WHITE_WIDOW, 15);
verifier('15 g se compose', quinze !== null);
verifier('15 g = 10 + 4 + 1', quinze && quinze.paliers.join('+') === '10+4+1',
    quinze && quinze.paliers.join(' + '));

// --- 2. Les deux invariants silencieux -------------------------------
// Sur TOUTES les varietes d'exemple et tous les grammages jusqu'a 60.
for (const [nom, paliers] of [['WHITE WIDOW', WHITE_WIDOW],
                              ['BLUE SHERBET', BLUE_SHERBET],
                              ['TRIM', TRIM]]) {
    const existants = new Set(paliers);
    for (let g = 0; g <= 60; g++) {
        const c = composerGrammage(paliers, g);
        if (c === null) continue;
        const somme = c.paliers.reduce((s, p) => s + p, 0);
        if (somme !== g) {
            echecs.push(`${nom} : ${g} g compose une somme de ${somme} g`);
            continue;
        }
        const invente = c.paliers.find((p) => !existants.has(p));
        if (invente !== undefined) {
            echecs.push(`${nom} : ${g} g utilise un palier inexistant de ${invente} g`);
            continue;
        }
        ok += 1;
    }
}

// --- 2 bis. A nombre de lignes egal, les PLUS GROS paliers -----------
// 20 g se fait en une ligne de 20, jamais en deux de 10 : c'est moins
// cher pour le client (le gramme est degressif) et plus lisible sur un
// bon de preparation.
const vingt = composerGrammage(WHITE_WIDOW, 20);
verifier('20 g tient en une seule ligne', vingt && vingt.paliers.length === 1,
    vingt && vingt.paliers.join(' + '));
const cent = composerGrammage(WHITE_WIDOW, 100);
verifier('100 g tient en une seule ligne', cent && cent.paliers.length === 1,
    cent && cent.paliers.join(' + '));
const soixante = composerGrammage(WHITE_WIDOW, 60);
verifier('60 g = 50 + 10, pas six lignes de 10',
    soixante && soixante.paliers.join('+') === '50+10',
    soixante && soixante.paliers.join(' + '));

// --- 3. Refuser plutot qu'arrondir -----------------------------------
verifier('15 g impossible sur une variete sans petit palier',
    composerGrammage(TRIM, 15) === null);
verifier('3 g impossible sur cette meme variete',
    composerGrammage(TRIM, 3) === null);
verifier('mais 70 g y reste possible (20 + 50)',
    composerGrammage(TRIM, 70) !== null);
verifier('un catalogue vide ne compose rien', composerGrammage([], 5) === null);
verifier('un grammage negatif est refuse', composerGrammage(WHITE_WIDOW, -1) === null);
verifier('un grammage non entier est refuse', composerGrammage(WHITE_WIDOW, 2.5) === null);

// --- 4. Zero gramme = ligne retiree, pas une erreur ------------------
const zero = composerGrammage(WHITE_WIDOW, 0);
verifier('0 g rend une composition vide',
    zero !== null && zero.paliers.length === 0);

// --- 5. Le moins de lignes possible ----------------------------------
// Un bon de preparation a quinze lignes de 1 g serait inutilisable.
const quatorze = composerGrammage(WHITE_WIDOW, 14);
verifier('14 g tient en deux lignes', quatorze && quatorze.paliers.length === 2,
    quatorze && quatorze.paliers.join(' + '));
const cinq = composerGrammage(WHITE_WIDOW, 5);
verifier('5 g tient en deux lignes', cinq && cinq.paliers.length === 2,
    cinq && cinq.paliers.join(' + '));

// --- 6. Lire et ecrire les noms de produits --------------------------
// Noms REELS, singulier de « 1 gramme » compris.
verifier('lecture de « WHITE WIDOW V3 - 20 grammes »',
    decouperProduit('WHITE WIDOW V3 - 20 grammes')?.grammes === 20);
verifier('la variete est bien isolee',
    decouperProduit('WHITE WIDOW V3 - 20 grammes')?.variete === 'WHITE WIDOW V3');
verifier('le singulier « 1 gramme » est lu',
    decouperProduit('BLUE SHERBET - 1 gramme')?.grammes === 1);
verifier('une variete avec un tiret dans son nom reste entiere',
    decouperProduit('WENEED - TARMAC - 10 grammes')?.variete === 'WENEED - TARMAC');
verifier('un accessoire n a pas de grammage',
    decouperProduit('GRINDER CBDOO 420') === null);
verifier('une box sans poids non plus',
    decouperProduit('BOX DECOUVERTE') === null);
verifier('un cadeau se lit comme un produit normal',
    decouperProduit('\u{1F381} - BIG BUDDHA CHEESE - 2 grammes')?.grammes === 2);
verifier('ecriture au pluriel', nommerProduit('OG KUSH', 10) === 'OG KUSH - 10 grammes');
verifier('ecriture au singulier', nommerProduit('OG KUSH', 1) === 'OG KUSH - 1 gramme');
// Aller-retour : ce qu'on ecrit doit se relire a l'identique.
for (const g of [1, 2, 4, 5, 10, 20, 50, 100, 200]) {
    const relu = decouperProduit(nommerProduit('LA CRÈME', g));
    verifier(`aller-retour a ${g} g`,
        relu !== null && relu.grammes === g && relu.variete === 'LA CRÈME');
}

// --- 7. La note client, au format du cahier des charges --------------
verifier('note : retraits puis ajouts',
    redigerNote(['enlever 20 g Super Royal Haze'],
                ['ajouter 10 g White Widow V3', 'ajouter 5 g Weneed - Tarmac'])
    === 'Enlever 20 g Super Royal Haze. Ajouter 10 g White Widow V3 ; ajouter 5 g Weneed - Tarmac.');
verifier('note : retraits seuls',
    redigerNote(['enlever 5 g OG KUSH'], []) === 'Enlever 5 g OG KUSH.');
verifier('note : ajouts seuls',
    redigerNote([], ['ajouter 4 g ZUSHI']) === 'Ajouter 4 g ZUSHI.');
verifier('note : rien a dire rend null', redigerNote([], []) === null);

// --- 8. Le tri des lignes, sur la VRAIE commande d'essai -------------
//
// Commande 457118, relevee le 21/09/2026. Elle a ete choisie par Karol
// pour porter tous les cas limites a la fois, et elle a effectivement
// attrape un bug : la premiere ligne est un CADEAU dont le nom se
// decoupe comme une variete a poids.
const COMMANDE_457118 = [
    { id: 69079, produit: '\u{1F381} - GORILLA GLUE - 10 grammes', quantite: 1 },
    { id: 69080, produit: 'LA CRÈME - 20 grammes', quantite: 1 },
    { id: 69081, produit: 'WHITE WIDOW V3 - 1 gramme', quantite: 1 },
    { id: 69082, produit: 'SMALL BUD OG - 10 grammes', quantite: 1 },
    { id: 69083, produit: 'AK-47 CBD - 100 grammes', quantite: 1 },
    { id: 69084, produit: 'BOX SIGNATURE - 5 grammes', quantite: 1 },
];
// Le catalogue ne contient QUE des references vendues a prix non nul :
// le cadeau n'y est pas, la box y est.
const CONNUES = new Set(['LA CRÈME', 'WHITE WIDOW V3', 'SMALL BUD OG',
                         'AK-47 CBD', 'BOX SIGNATURE']);

const tri = classerLignes(COMMANDE_457118, CONNUES);
const nomsGroupes = tri.groupes.map((g) => g.nom);

verifier('le cadeau n est PAS modifiable au gramme',
    !nomsGroupes.includes('\u{1F381} - GORILLA GLUE'),
    nomsGroupes.join(' | '));
verifier('le cadeau se retire d un bloc',
    tri.horsPoids.some((l) => l.id === 69079));
verifier('les cinq varietes reelles sont modifiables', tri.groupes.length === 5,
    `${tri.groupes.length} groupes`);
verifier('la box a un poids, elle reste modifiable',
    nomsGroupes.includes('BOX SIGNATURE'));
verifier('le singulier 1 gramme est bien regroupe',
    tri.groupes.find((g) => g.nom === 'WHITE WIDOW V3')?.commande === 1);
verifier('AK-47 CBD garde ses 100 g',
    tri.groupes.find((g) => g.nom === 'AK-47 CBD')?.commande === 100);

// Sans catalogue charge, RIEN n'est modifiable au gramme : le panneau
// prefere ne rien proposer plutot que proposer une case fausse.
const triVide = classerLignes(COMMANDE_457118, new Set());
verifier('catalogue vide : aucun groupe', triVide.groupes.length === 0);
verifier('catalogue vide : toutes les lignes sont conservees',
    triVide.horsPoids.length === COMMANDE_457118.length);

// Deux lignes d'une meme variete se regroupent : c'est le cas reel de la
// commande 451987 (BLUE SHERBET 10 g + 4 g).
const triCumul = classerLignes([
    { id: 1, produit: 'BLUE SHERBET - 10 grammes', quantite: 1 },
    { id: 2, produit: 'BLUE SHERBET - 4 grammes', quantite: 1 },
], new Set(['BLUE SHERBET']));
verifier('10 g + 4 g de la meme variete font un seul groupe de 14 g',
    triCumul.groupes.length === 1 && triCumul.groupes[0].commande === 14,
    JSON.stringify(triCumul.groupes));
// Une quantite superieure a 1 multiplie le grammage.
const triQte = classerLignes(
    [{ id: 1, produit: 'OG KUSH - 10 grammes', quantite: 3 }], new Set(['OG KUSH']));
verifier('quantite 3 sur une ligne de 10 g fait 30 g',
    triQte.groupes[0]?.commande === 30, triQte.groupes[0]?.commande);

// --- 9. Les cadeaux, et le piege des noms encodes --------------------
//
// LE TRI DE LA SECTION 8 NE TIENT QUE SI LE CATALOGUE EXCLUT LES CADEAUX.
// La premiere version du catalogue venait de l'historique des ventes, ou
// les cadeaux tombaient d'eux-memes puisqu'ils valent zero centime. La
// Store API les sert comme n'importe quel produit : « 🎁 - GORILLA GLUE »
// y est bel et bien, verifie le 21/09/2026. Sans `estCadeau`, le panneau
// reproposerait une case en grammes sur un cadeau, soit exactement le bug
// que la commande d'essai 457118 avait attrape.
verifier('un cadeau est reconnu', estCadeau('\u{1F381} - GORILLA GLUE'));
verifier('le meme, ecrit par la boutique avec ses entites HTML',
    estCadeau('&#x1f381; &#8211; GORILLA GLUE'));
verifier('un produit normal n en est pas un', !estCadeau('GORILLA GLUE'));
verifier('une variete qui contient le mot cadeau n en est pas un',
    !estCadeau('CADEAU SURPRISE'));

// La boutique ecrit un tiret DEMI-CADRATIN, la base un tiret normal.
// Comparer les chaines brutes ferait rater des varietes sur un caractere
// invisible a l'oeil nu.
verifier('les entites HTML sont decodees',
    normaliserNom('&#x1f381; &#8211; WHITE WIDOW V3') === '\u{1F381} - WHITE WIDOW V3',
    normaliserNom('&#x1f381; &#8211; WHITE WIDOW V3'));
verifier('le tiret demi-cadratin devient un tiret normal',
    normaliserNom('WHITE – WIDOW') === 'WHITE - WIDOW');
verifier('les espaces multiples sont ecrases',
    normaliserNom('  AK-47   CBD  ') === 'AK-47 CBD');
verifier('un nom deja propre ne bouge pas',
    normaliserNom('WHITE WIDOW V3') === 'WHITE WIDOW V3');
// Le nom de variete lu en base doit retrouver son entree au catalogue.
verifier('le nom en base rejoint le nom boutique',
    normaliserNom(decouperProduit('LA CRÈME - 20 grammes').variete)
    === normaliserNom('LA CRÈME'));

// --- Verdict ---------------------------------------------------------
if (echecs.length > 0) {
    console.error('\n[composition] LA COMPOSITION DES GRAMMAGES EST FAUSSE.');
    for (const e of echecs) console.error(`[composition]   ${e}`);
    console.error('[composition] NE DEPLOIE PAS.\n');
    process.exit(1);
}
console.log(`[composition] ${ok} controles passes.`);
