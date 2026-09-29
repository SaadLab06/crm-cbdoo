// Controle de PRE-DEPLOIEMENT : les noms de produits et la note de
// modification sont-ils justes ?
//
// =====================================================================
// POURQUOI CE FICHIER EXISTE.
//
// Depuis le 27/09/2026, « Modifier » n'ecrit plus une ligne chez
// WooCommerce : il ecrit UNE NOTE dans customer_note (ce que le
// preparateur lira) et des MOUVEMENTS Stock SAV. Deux choses peuvent se
// tromper en silence, et personne ne le verrait a l'ecran :
//   - la lecture d'un nom de produit (« VARIETE - N grammes ») : un
//     grammage mal lu fait un mouvement de stock faux ;
//   - la note generee : un verbe ou une quantite de travers, et le
//     preparateur fait le contraire de ce que Jay a demande.
//
// Ce controle ne teste pas une route ni la base. Il teste les fonctions
// partagees par le serveur et l'appli (composition-commande.js,
// catalogue-boutique.js), sur de vrais noms de produits.
// Le nom du fichier date de l'epoque ou il verifiait la composition des
// grammages en paliers (retiree le 27/09/2026) ; package.json le connait
// sous ce nom, il le garde.
// =====================================================================

import { decouperProduit, nommerProduit, redigerNoteModification } from '../composition-commande.js';
import { estCadeau, normaliserNom } from '../catalogue-boutique.js';

let ok = 0;
const echecs = [];

function verifier(intitule, condition, detail) {
    if (condition) { ok += 1; return; }
    echecs.push(detail ? `${intitule} (${detail})` : intitule);
}

// --- 1. Lire et ecrire les noms de produits --------------------------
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

// --- 2. La note de modification (customer_note) ----------------------
// Les ajouts d'abord, dans l'ordre saisi, les retraits ensuite, « ; »
// entre les deux, le commentaire apres un tiret, un point final.
const ajout = { action: 'ajouter', motif: 'cadeau_ajout', variete: 'WHITE WIDOW V3', grammage: 10, quantite: 1 };
const echantillon = { action: 'ajouter', motif: 'echantillon', variete: 'GORILLA GLUE', grammage: 1, quantite: 2 };
const echange = { action: 'ajouter', motif: 'echange_envoi', variete: 'LIFTER USA', grammage: 4, quantite: 1 };
const retrait = { action: 'enlever', motif: 'annulation_export', variete: 'AMNESIA HAZE', grammage: 20, quantite: 1 };
const grinder = { action: 'enlever', motif: 'annulation_export', variete: 'Grinder', grammage: null, quantite: 1 };

verifier('note : ajout seul',
    redigerNoteModification([ajout]) === 'Ajouter 10 g WHITE WIDOW V3.');
verifier('note : retrait seul',
    redigerNoteModification([retrait]) === 'Retirer 20 g AMNESIA HAZE.');
verifier('note : echantillon avec quantite',
    redigerNoteModification([echantillon]) === 'Échantillon 2 × 1 g GORILLA GLUE.');
verifier('note : echange',
    redigerNoteModification([echange]) === 'Échange 4 g LIFTER USA.');
verifier('note : les retraits passent apres les ajouts, quel que soit l ordre saisi',
    redigerNoteModification([retrait, ajout, echantillon])
    === 'Ajouter 10 g WHITE WIDOW V3 ; échantillon 2 × 1 g GORILLA GLUE ; retirer 20 g AMNESIA HAZE.',
    redigerNoteModification([retrait, ajout, echantillon]));
verifier('note : un produit sans poids se retire sans grammage',
    redigerNoteModification([grinder]) === 'Retirer Grinder.');
verifier('note : le commentaire suit un tiret',
    redigerNoteModification([ajout], 'pour l anniversaire')
    === 'Ajouter 10 g WHITE WIDOW V3 — pour l anniversaire.');
verifier('note : un commentaire seul fait une note',
    redigerNoteModification([], 'mettre un mot') === 'mettre un mot.');
verifier('note : un commentaire deja ponctue ne recoit pas de second point',
    redigerNoteModification([], 'Merci !') === 'Merci !');
verifier('note : rien a dire rend null', redigerNoteModification([], '') === null);
verifier('note : des espaces seuls valent rien', redigerNoteModification([], '   ') === null);
verifier('note : un motif inconnu tombe sur « ajouter », jamais sur un vide',
    redigerNoteModification([{ ...ajout, motif: 'autre' }]) === 'Ajouter 10 g WHITE WIDOW V3.');

// --- 3. Les cadeaux et les noms de la boutique -----------------------
// La Store API sert les cadeaux comme n'importe quel produit :
// « 🎁 - GORILLA GLUE » y est bel et bien (21/09/2026). Sans estCadeau,
// un ecran proposerait d'ajouter un paquet-cadeau comme une variete.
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
    console.error('\n[composition] LES NOMS DE PRODUITS OU LA NOTE SONT FAUX.');
    for (const e of echecs) console.error(`[composition]   ${e}`);
    console.error('[composition] NE DEPLOIE PAS.\n');
    process.exit(1);
}
console.log(`[composition] ${ok} controles passes.`);
