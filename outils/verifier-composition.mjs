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

import {
    decouperProduit, nommerProduit, redigerNoteModification, normaliserNoteClient, cleNom,
    retirerAjoutDeLaNote, estLigneProduit,
} from '../composition-commande.js';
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
    redigerNoteModification([echantillon]) === 'Échantillon 2 g GORILLA GLUE.');
verifier('note : echange',
    redigerNoteModification([echange]) === 'Échange 4 g LIFTER USA.');
verifier('note : les retraits passent apres les ajouts, quel que soit l ordre saisi',
    redigerNoteModification([retrait, ajout, echantillon])
    === 'Ajouter 10 g WHITE WIDOW V3 ; échantillon 2 g GORILLA GLUE ; retirer 20 g AMNESIA HAZE.',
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

// --- 2 bis. LE CONTRAT DU FORMAT (Saad, 30/09/2026 ; total en grammes
// confirme par Karol le 07/10/2026) ------------------------------------
// Exactement : verbe (Ajouter | échantillon | échange | retirer, premiere
// lettre en capitale sur le premier segment seulement), « N g » = LE
// TOTAL en grammes entiers (jamais « 2 × 4 g » : « 8 g »), le nom en
// majuscules, « ; » entre les segments, « — » avant le commentaire, point
// final. Un poids libre (3 g) passe ; jamais de decimale :
// redigerNoteModification ne recoit que des entiers (les routes refusent
// 2,5 avant).
verifier('contrat : poids libre « Ajouter 3 g GELATO. »',
    redigerNoteModification([{ ...ajout, variete: 'GELATO', grammage: 3 }]) === 'Ajouter 3 g GELATO.');
verifier('contrat : jamais de « × » avec un poids',
    !/×/.test(redigerNoteModification([ajout, { ...ajout, quantite: 2 }, { ...retrait, quantite: 3 }])));
verifier('contrat : quantite 2 sur 10 g -> le total, « Ajouter 20 g WHITE WIDOW V3. »',
    redigerNoteModification([{ ...ajout, quantite: 2 }]) === 'Ajouter 20 g WHITE WIDOW V3.');
verifier('contrat : retirer 3 × 20 g -> « Retirer 60 g AMNESIA HAZE. »',
    redigerNoteModification([{ ...retrait, quantite: 3 }]) === 'Retirer 60 g AMNESIA HAZE.');
verifier('contrat : un produit sans poids garde sa quantite (« Retirer 2 × Grinder. »)',
    redigerNoteModification([{ ...retrait, variete: 'Grinder', grammage: null, quantite: 2 }]) === 'Retirer 2 × Grinder.');
verifier('contrat : les verbes gardent leur casse (échantillon, échange, retirer en minuscules apres le premier)',
    redigerNoteModification([echantillon, echange, retrait])
    === 'Échantillon 2 g GORILLA GLUE ; échange 4 g LIFTER USA ; retirer 20 g AMNESIA HAZE.');
// Les deux notes reelles du 07/10, telles que le CRM doit les ecrire.
verifier('reel 458360 : « Ajouter 2 g WHITE WIDOW V3. »',
    redigerNoteModification([{ ...ajout, grammage: 1, quantite: 2 }]) === 'Ajouter 2 g WHITE WIDOW V3.');
verifier('reel 458387 : « Échange 8 g LE ROYAL ; retirer 10 g GORILLA GLUE — Remplacement de cadeau. »',
    redigerNoteModification([{ ...echange, variete: 'LE ROYAL', grammage: 4, quantite: 2 },
                             { ...retrait, variete: 'GORILLA GLUE', grammage: 10 }], 'Remplacement de cadeau')
    === 'Échange 8 g LE ROYAL ; retirer 10 g GORILLA GLUE — Remplacement de cadeau.');
verifier('contrat : un grammage decimal ne fait jamais « 2.5 g » (il est ignore, la route l a refuse avant)',
    !/2\.5|2,5/.test(redigerNoteModification([{ ...ajout, grammage: 2.5 }])));
// GRAMMES LIBRES (07/10/2026) : le panneau Modifier envoie les grammes
// tapes par Jay, quantite 1, palier ou pas. La note dit « N g NOM »,
// jamais le decoupage en variantes (« 15 × 1 g »).
verifier('grammes libres : 20 g (un palier) -> « Ajouter 20 g SNOW WHITE. »',
    redigerNoteModification([{ ...ajout, variete: 'SNOW WHITE', grammage: 20 }]) === 'Ajouter 20 g SNOW WHITE.');
verifier('grammes libres : 15 g (pas un palier) -> « Ajouter 15 g SNOW WHITE. », jamais « 15 × 1 g »',
    redigerNoteModification([{ ...ajout, variete: 'SNOW WHITE', grammage: 15 }]) === 'Ajouter 15 g SNOW WHITE.');
verifier('grammes libres : le verbe suit le motif (« Échantillon 3 g SNOW WHITE. »)',
    redigerNoteModification([{ ...ajout, motif: 'echantillon', variete: 'SNOW WHITE', grammage: 3 }]) === 'Échantillon 3 g SNOW WHITE.');
verifier('grammes libres : 0 g ne fait pas « 0 g » (la route le refuse avant)',
    !/0 g/.test(redigerNoteModification([{ ...ajout, grammage: 0 }])));

// --- 2 ter. LE CRAYON « NOTE CLIENT » : normalisation des lignes produit --
// normaliserNoteClient remet chaque ligne qui commence par un verbe ET
// qu'il sait lire au format exact, via redigerNoteModification ; les
// autres lignes ne bougent pas. Une ligne illisible PASSE TELLE QUELLE
// (07/10/2026, Karol), listee dans `ignorees` avec son numero — rien ne
// bloque la sauvegarde.
const CATALOGUE_TEST = ['GELATO', 'GORILLA GLUE', 'WHITE WIDOW V3', 'AMNESIA HAZE'];
const resoudre = (nom) => CATALOGUE_TEST.find((v) => cleNom(v) === cleNom(nom)) ?? null;
const norm = (t) => normaliserNoteClient(t, resoudre);
const memeTexte = (t, attendu) => { const r = norm(t); return r.ok && r.texte === attendu; };
// « Telle quelle » : la note ressort identique, la ligne est dans ignorees.
const telleQuelle = (t, motif) => { const r = norm(t); return r.ok && r.texte === t && r.ignorees.some((e) => e.includes(motif)); };

verifier('crayon : « ajouter 3g gelato » -> « Ajouter 3 g GELATO. »',
    memeTexte('ajouter 3g gelato', 'Ajouter 3 g GELATO.'), JSON.stringify(norm('ajouter 3g gelato')));
verifier('crayon : « Ajouter 2x4 g Gorilla Glue » -> « Ajouter 8 g GORILLA GLUE. » (le total, plus de « × »)',
    memeTexte('Ajouter 2x4 g Gorilla Glue', 'Ajouter 8 g GORILLA GLUE.'));
verifier('crayon : une ancienne note « 2 × 1 g » ressort au total (« Ajouter 2 g WHITE WIDOW V3. »)',
    memeTexte('Ajouter 2 × 1 g WHITE WIDOW V3.', 'Ajouter 2 g WHITE WIDOW V3.'));
verifier('crayon : 458387 ressort « Échange 8 g LE ROYAL ; retirer 10 g GORILLA GLUE — Remplacement de cadeau. »',
    memeTexte('Échange 2 × 4 g LE ROYAL ; retirer 10 g GORILLA GLUE — Remplacement de cadeau.',
        'Échange 8 g LE ROYAL ; retirer 10 g GORILLA GLUE — Remplacement de cadeau.'));
verifier('crayon : la note manuelle « Ajouter KDO1: 4g Seed weed; » passe telle quelle, sans bloquer (decision du 07/10)',
    telleQuelle('Ajouter KDO1: 4g Seed weed;', 'Ligne 1'));
verifier('crayon : verbe sans accent ni casse (« ECHANTILLON 1 gramme white widow v3 »)',
    memeTexte('ECHANTILLON 1 gramme white widow v3', 'Échantillon 1 g WHITE WIDOW V3.'));
verifier('crayon : plusieurs segments et un commentaire, les retraits en dernier',
    memeTexte('retirer 20 g amnesia haze ; ajouter 10g gelato — anniversaire',
        'Ajouter 10 g GELATO ; retirer 20 g AMNESIA HAZE — anniversaire.'));
verifier('crayon : un produit hors catalogue garde le nom tape',
    memeTexte('ajouter 5 g Pollen Bleu', 'Ajouter 5 g Pollen Bleu.'));
verifier('crayon : « retirer Grinder » passe sans poids',
    memeTexte('retirer Grinder', 'Retirer Grinder.'));
verifier('crayon : une ligne deja au format ressort identique',
    memeTexte('Ajouter 3 g GELATO ; échantillon 2 g GORILLA GLUE.', 'Ajouter 3 g GELATO ; échantillon 2 g GORILLA GLUE.'));
verifier('crayon : les lignes libres restent telles quelles, seule la ligne produit bouge',
    memeTexte('Sonner deux fois.\nCode porte 1234\najouter 3 g gelato',
        'Sonner deux fois.\nCode porte 1234\nAjouter 3 g GELATO.'));
verifier('crayon : une decimale (« 2,5 g ») n est pas arrondie : la ligne passe telle quelle',
    telleQuelle('ajouter 2,5 g gelato', 'grammes entiers'));
verifier('crayon : une decimale a point aussi (« 2.5g »)',
    telleQuelle('ajouter 2.5g gelato', 'grammes entiers'));
verifier('crayon : poids manquant, telle quelle, avec le numero de ligne',
    telleQuelle('Sonner deux fois.\najouter gelato', 'Ligne 2 : poids manquant'));
verifier('crayon : un nombre sans unite (« ajouter 3 GELATO ») passe tel quel',
    telleQuelle('ajouter 3 GELATO', 'poids'));
verifier('crayon : produit manquant, telle quelle',
    telleQuelle('ajouter 3 g', 'produit manquant'));
verifier('crayon : un segment illisible laisse TOUTE la ligne telle quelle (pas de ligne a moitie reecrite)',
    telleQuelle('ajouter 3 g gelato ; échange gorilla glue', 'Ligne 1, produit 2 : poids manquant'));
verifier('crayon : une ligne illisible au milieu, les autres lignes produit sont quand meme normalisees',
    memeTexte('ajouter 3g gelato\nAjouter KDO1: 4g Seed weed;\nechantillon 2x1 g gorilla glue',
        'Ajouter 3 g GELATO.\nAjouter KDO1: 4g Seed weed;\nÉchantillon 2 g GORILLA GLUE.'));
verifier('crayon : une note entierement lisible n a rien dans ignorees',
    norm('ajouter 3 g gelato').ignorees.length === 0);
verifier('crayon : une note sans ligne produit ressort intacte',
    memeTexte('Livrer avant vendredi.', 'Livrer avant vendredi.'));
verifier('crayon : un verbe au milieu d une phrase ne fait pas une ligne produit',
    memeTexte('Merci d ajouter un mot', 'Merci d ajouter un mot'));

// --- 2 quater. RETIRER UN AJOUT de la note client (15/10/2026) ----------
// Jay sur 459149 : « 2 g LIBANAIS ROUGE » ajoute par erreur doit partir. La
// note perd CE segment et rien d'autre : ni les lignes du client, ni les
// autres segments, ni le commentaire de Jay. Jamais de « retirer » ecrit.
// Le tiret du commentaire est ecrit \u2014 ici, c'est le meme caractere.
const T = '\u2014';
const LIBANAIS = { motif: 'cadeau_ajout', variete: 'LIBANAIS ROUGE', grammes: 2 };
const retire = (texte, ajout, attendu) => {
    const r = retirerAjoutDeLaNote(texte, ajout);
    return r.trouve === true && r.texte === attendu;
};
const intact = (texte, ajout) => {
    const r = retirerAjoutDeLaNote(texte, ajout);
    return r.trouve === false && r.texte === texte;
};

verifier('retrait : la note ne portait que l ajout -> note vide',
    retire('Ajouter 2 g LIBANAIS ROUGE.', LIBANAIS, ''));
verifier('retrait : la ligne du CRM part, la note du client reste a l identique',
    retire('Livrer avant vendredi, code 12A.\nAjouter 2 g LIBANAIS ROUGE.', LIBANAIS, 'Livrer avant vendredi, code 12A.'),
    JSON.stringify(retirerAjoutDeLaNote('Livrer avant vendredi, code 12A.\nAjouter 2 g LIBANAIS ROUGE.', LIBANAIS)));
verifier('retrait : une ligne au milieu, les deux autres restent',
    retire('Sonner deux fois.\nAjouter 2 g LIBANAIS ROUGE.\nMerci !', LIBANAIS, 'Sonner deux fois.\nMerci !'));
verifier('retrait : premier segment parti, le suivant prend la capitale',
    retire('Ajouter 2 g LIBANAIS ROUGE ; échantillon 1 g GELATO.', LIBANAIS, 'Échantillon 1 g GELATO.'));
verifier('retrait : segment du milieu parti, retrait et commentaire de Jay intacts',
    retire(`Ajouter 10 g WHITE WIDOW V3 ; ajouter 2 g LIBANAIS ROUGE ; retirer 20 g AMNESIA HAZE ${T} pour l anniversaire.`, LIBANAIS,
        `Ajouter 10 g WHITE WIDOW V3 ; retirer 20 g AMNESIA HAZE ${T} pour l anniversaire.`));
verifier('retrait : dernier segment parti',
    retire('Ajouter 10 g WHITE WIDOW V3 ; ajouter 2 g LIBANAIS ROUGE.', LIBANAIS, 'Ajouter 10 g WHITE WIDOW V3.'));
verifier('retrait : seul segment avec commentaire, le commentaire de Jay reste derriere son tiret',
    retire(`Ajouter 2 g LIBANAIS ROUGE ${T} pour l anniversaire.`, LIBANAIS, `${T} pour l anniversaire.`));
verifier('retrait : un commentaire qui commence par un verbe ne devient pas une ligne produit',
    retire(`Ajouter 2 g LIBANAIS ROUGE ${T} retirer le flyer.`, LIBANAIS, `${T} retirer le flyer.`)
    && !estLigneProduit(retirerAjoutDeLaNote(`Ajouter 2 g LIBANAIS ROUGE ${T} retirer le flyer.`, LIBANAIS).texte));
verifier('retrait : « -- » devient le tiret long quand le commentaire reste seul',
    retire('Ajouter 2 g LIBANAIS ROUGE -- merci.', LIBANAIS, `${T} merci.`));
verifier('retrait : le verbe doit correspondre (un échantillon ne retire pas un ajout)',
    intact('Ajouter 2 g LIBANAIS ROUGE.', { ...LIBANAIS, motif: 'echantillon' }));
verifier('retrait : un échantillon se retire par son verbe',
    retire('Échantillon 2 g LIBANAIS ROUGE.', { ...LIBANAIS, motif: 'echantillon' }, ''));
verifier('retrait : un échange aussi, son « retirer » voisin reste',
    retire(`Échange 4 g LE ROYAL ; retirer 10 g GORILLA GLUE ${T} Remplacement de cadeau.`,
        { motif: 'echange_envoi', variete: 'LE ROYAL', grammes: 4 },
        `Retirer 10 g GORILLA GLUE ${T} Remplacement de cadeau.`));
verifier('retrait : les grammes doivent correspondre (4 g ne retire pas 2 g)',
    intact('Ajouter 2 g LIBANAIS ROUGE.', { ...LIBANAIS, grammes: 4 }));
verifier('retrait : une ancienne note « 2 × 1 g » vaut 2 g',
    retire('Ajouter 2 × 1 g LIBANAIS ROUGE.', LIBANAIS, ''));
verifier('retrait : casse et accents ignores (ligne tapee a la main)',
    retire('ajouter 2g libanais rouge', LIBANAIS, ''));
verifier('retrait : un « retirer 2 g LIBANAIS ROUGE » n est jamais pris pour l ajout',
    intact('Retirer 2 g LIBANAIS ROUGE.', LIBANAIS));
verifier('retrait : une autre variete ne bouge pas',
    intact('Ajouter 2 g LIBANAIS NOIR.', LIBANAIS));
verifier('retrait : deux ajouts identiques, le plus recent (le dernier) part seul',
    retire('Ajouter 2 g LIBANAIS ROUGE.\nSonner.\nAjouter 2 g LIBANAIS ROUGE.', LIBANAIS, 'Ajouter 2 g LIBANAIS ROUGE.\nSonner.'));
verifier('retrait : un verbe dans une phrase du client n est pas une ligne produit',
    retire('Merci d ajouter 2 g LIBANAIS ROUGE si possible\nAjouter 2 g LIBANAIS ROUGE.', LIBANAIS,
        'Merci d ajouter 2 g LIBANAIS ROUGE si possible'));
verifier('retrait : Jay l a deja enleve dans WordPress -> rien trouve, texte intact',
    intact('Livrer avant vendredi.', LIBANAIS));
verifier('retrait : note vide ou absente -> rien trouve',
    intact('', LIBANAIS) && retirerAjoutDeLaNote(null, LIBANAIS).trouve === false);
verifier('retrait : fins de ligne Windows, la ligne du client garde son texte',
    retire('Sonner.\r\nAjouter 2 g LIBANAIS ROUGE.\r\nMerci.', LIBANAIS, 'Sonner.\r\nMerci.'));
verifier('retrait : une ligne illisible pour le crayon reste telle quelle a cote',
    retire('Ajouter KDO1: 4g Seed weed;\nAjouter 2 g LIBANAIS ROUGE.', LIBANAIS, 'Ajouter KDO1: 4g Seed weed;'));
verifier('retrait : ce que le panneau Modifier ecrit se retire (aller-retour)',
    retire(redigerNoteModification([{ action: 'ajouter', motif: 'cadeau_ajout', variete: 'LIBANAIS ROUGE', grammage: 2, quantite: 1 },
                                    { action: 'ajouter', motif: 'echantillon', variete: 'GELATO', grammage: 1, quantite: 1 }], 'merci'),
        LIBANAIS, `Échantillon 1 g GELATO ${T} merci.`));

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
