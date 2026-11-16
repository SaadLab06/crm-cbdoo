// Lire et ecrire les noms de produits, et rediger la note de modification.
//
// PARTAGE ENTRE LE SERVEUR ET L'APPLI, sur le modele de sms-segments.js :
// server.js s'en sert pour la note qui part vers customer_note WooCommerce
// et pour lire les lignes de commande ; src/ModificationCommande.jsx pour
// montrer a Jay la note AVANT qu'il enregistre. Une seule implementation,
// donc l'apercu ne peut pas mentir sur ce qui sera ecrit.
//
// =====================================================================
// CE QUE CE FICHIER NE FAIT PLUS (27/09/2026)
//
// Jusqu'au 27/09, il composait des grammages en paliers (15 g = 10 + 4 +
// 1) et classait les lignes d'une commande pour que le panneau « Modifier
// la commande » reecrive les line_items chez WooCommerce. Regle definitive
// de Karol : LE CRM NE MODIFIE JAMAIS LES PRODUITS NI LE TOTAL D'UNE
// COMMANDE WOOCOMMERCE. « Modifier » ecrit une note (customer_note) et
// des mouvements Stock SAV, au palier pres, tels que le catalogue les
// vend. composerGrammage et classerLignes sont donc partis avec le
// panneau ; il reste la lecture des noms et la note.
//
// La boutique ne vend PAS au gramme : « WHITE WIDOW V3 - 20 grammes » est
// un produit, « ... - 15 grammes » n'existe pour aucune variete. Un
// mouvement de stock porte donc UN palier et une quantite (D9).
// =====================================================================

import { sansMarqueCadeau } from './mouvements-stock.js';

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

/**
 * Ce qu'on RETIRE d'une ligne de commande WooCommerce (12/11/2026, commande
 * 46 14 33) : { variete, grammage, cadeau }, lu dans le nom de LA LIGNE,
 * jamais dans le catalogue.
 *
 * Un cadeau peut avoir un grammage que la boutique ne vend pas
 * (« 🎁 AMNESIA HAZE - 2 grammes » alors qu'AMNESIA HAZE se vend en 1, 4,
 * 10... g) ou un nom habille de la promo : on le retire tel qu'il est
 * dans la commande. La variete est celle du stock (sans le paquet-cadeau
 * ni la promo, D10) ; sans grammage lisible (grinder, box), grammage null :
 * la ligne se retire dans la note seulement.
 *
 * PARTAGE : le panneau s'en sert pour l'apercu de la note, le serveur pour
 * la note et le mouvement. Meme lecture des deux cotes.
 */
export function ligneARetirer(produit) {
    const d = decouperProduit(produit);
    if (!d) {
        const { nom, cadeau } = sansMarqueCadeau(produit);
        return { variete: nom.replace(/\s+/g, ' '), grammage: null, cadeau };
    }
    const { nom, cadeau } = sansMarqueCadeau(d.variete);
    return { variete: nom.replace(/\s+/g, ' '), grammage: d.grammes, cadeau };
}

/** L'inverse. Le singulier de « 1 gramme » existe dans les vraies donnees. */
export function nommerProduit(variete, grammes) {
    return `${variete} - ${grammes} gramme${grammes > 1 ? 's' : ''}`;
}

/**
 * Le texte ajoute a la « customer note » WordPress, depuis le panneau
 * « Modifier » (27/09/2026 — le CRM ne touche plus aux lignes Woo, la
 * note EST la modification, avec les mouvements Stock SAV derriere).
 *
 * `lignes` : [{ action: 'ajouter' | 'enlever', motif, variete, grammage,
 *              quantite }] — grammage null pour un produit sans poids.
 * `commentaire` : le texte libre de Jay, ou vide.
 *
 *   « Ajouter 10 g WHITE WIDOW V3 ; échantillon 1 g AMNESIA ;
 *     échange 4 g LIFTER ; retirer 4 g GORILLA GLUE — pour l'anniversaire. »
 *
 * TOUJOURS LE TOTAL EN GRAMMES (regle confirmee par Karol le 07/10/2026
 * sur les notes reelles) : jamais plusieurs sachets, jamais « N × ». Une
 * quantite de 2 sur 4 g s'ecrit « 8 g », pour tous les verbes (ajouter,
 * échantillon, échange, retirer). Seul un produit SANS poids (grinder)
 * garde « 2 × », il n'a rien d'autre a dire. Les ajouts d'abord, dans
 * l'ordre saisi, les retraits ensuite. Rend null s'il n'y a ni ligne ni
 * commentaire : rien a ecrire.
 */
export const VERBES_NOTE = {
    cadeau_ajout: 'ajouter',
    echantillon: 'échantillon',
    echange_envoi: 'échange',
    annulation_export: 'retirer',
};

export function redigerNoteModification(lignes, commentaire = '') {
    const bouts = [];
    const ordre = (l) => (l.action === 'enlever' ? 1 : 0);
    for (const l of [...(lignes ?? [])].sort((a, b) => ordre(a) - ordre(b))) {
        const verbe = l.action === 'enlever' ? VERBES_NOTE.annulation_export
            : (VERBES_NOTE[l.motif] ?? 'ajouter');
        const quantite = Number.isInteger(Number(l.quantite)) && Number(l.quantite) > 1 ? Number(l.quantite) : 1;
        const avecPoids = Number.isInteger(l.grammage) && l.grammage > 0;
        // Le total en grammes ; « N × » seulement sans poids.
        const poids = avecPoids ? `${l.grammage * quantite} g ` : '';
        const q = !avecPoids && quantite > 1 ? `${quantite} × ` : '';
        bouts.push(`${verbe} ${q}${poids}${String(l.variete ?? '').trim()}`.replace(/\s+/g, ' ').trim());
    }
    const libre = String(commentaire ?? '').trim();
    if (bouts.length === 0 && libre.length === 0) return null;
    let texte = bouts.join(' ; ');
    if (texte.length > 0) texte = texte.charAt(0).toUpperCase() + texte.slice(1);
    if (libre.length > 0) texte = texte.length > 0 ? `${texte} — ${libre}` : libre;
    return /[.!?]$/.test(texte) ? texte : `${texte}.`;
}

// =====================================================================
// LE CRAYON « NOTE CLIENT » (30/09/2026, exigence de Saad) : quand Jay
// reecrit customer_note a la main, chaque LIGNE PRODUIT est remise au
// format exact de redigerNoteModification — ou bloquee, avec la raison.
//
// Une ligne produit = une ligne qui commence par un des verbes
// (ajouter, échantillon, échange, retirer — sans egard a la casse ni aux
// accents). Elle peut porter plusieurs segments separes par « ; », et un
// commentaire apres « — ». Chaque segment : verbe, quantite facultative
// (« 2 × », « 2x », « 2 * » — elle est MULTIPLIEE dans le poids a la
// sortie : « 2 × 4 g » ressort « 8 g », 07/10/2026), poids en GRAMMES
// ENTIERS (« 3 g », « 3g », « 3 grammes ») — facultatif seulement pour
// « retirer » (un grinder n'a pas de poids) —, puis le nom du produit,
// remis tel qu'au catalogue s'il y est reconnu. Les autres lignes
// (livraison, code porte...) restent telles quelles.
//
// LA SORTIE PASSE PAR redigerNoteModification : c'est LA garantie que le
// format est le meme que celui du panneau Modifier, aujourd'hui et le
// jour ou il changera. Une ligne que le crayon ne sait pas lire passe
// telle quelle (07/10/2026) : voir normaliserNoteClient.
// =====================================================================

/** Une cle de comparaison : minuscules, sans accents, espaces reduits. */
export function cleNom(texte) {
    return String(texte ?? '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[‐-―−]/g, '-')
        .replace(/\s+/g, ' ')
        .trim();
}

// verbe (cle sans accent) -> { action, motif }
const VERBES_LUS = new Map([
    ['ajouter', { action: 'ajouter', motif: 'cadeau_ajout' }],
    ['echantillon', { action: 'ajouter', motif: 'echantillon' }],
    ['echange', { action: 'ajouter', motif: 'echange_envoi' }],
    ['retirer', { action: 'enlever', motif: 'annulation_export' }],
]);
const MOTIF_VERBE = /^(ajouter|echantillon|echange|retirer)\b/;

/** La ligne commence-t-elle par un verbe de note ? */
export function estLigneProduit(ligne) {
    return MOTIF_VERBE.test(cleNom(ligne));
}

/**
 * Un segment (« ajouter 2x4 g Gorilla Glue ») -> { ok, ligne } ou
 * { ok: false, erreur }. `resoudreProduit(nom)` rend le nom du catalogue
 * ou null : le nom tape reste alors tel quel.
 */
export function analyserSegment(segment, resoudreProduit = () => null) {
    const brut = String(segment ?? '').trim().replace(/\.$/, '').trim();
    const cle = cleNom(brut);
    const mv = cle.match(MOTIF_VERBE);
    if (!mv) return { ok: false, erreur: 'verbe manquant' };
    const { action, motif } = VERBES_LUS.get(mv[1]);
    // Le reste, dans le texte d'origine (pour garder la casse du nom) :
    // on coupe au premier espace — la cle sans accents n'a pas la meme
    // longueur que le verbe tape (« échantillon »).
    let reste = brut.replace(/^\S+/, '').trim();

    // La quantite : « 2 × », « 2x », « 2 * », « 2 fois ».
    let quantite = 1;
    const mq = reste.match(/^(\d+)\s*(?:×|x|X|\*|fois)\s*/);
    if (mq) { quantite = parseInt(mq[1], 10); reste = reste.slice(mq[0].length); }
    if (!Number.isInteger(quantite) || quantite < 1 || quantite > 99) return { ok: false, erreur: 'quantité invalide' };

    // Le poids : « 3 g », « 3g », « 3 gr », « 3 grammes » — entiers. Une
    // decimale (« 2,5 g », « 2.5g ») est refusee, pas arrondie.
    let grammage = null;
    const mp = reste.match(/^(\d+(?:[.,]\d+)?)\s*(?:grammes?|gr|g)\b\.?\s*/i);
    if (mp) {
        if (/[.,]/.test(mp[1])) return { ok: false, erreur: 'grammes entiers' };
        grammage = parseInt(mp[1], 10);
        if (!Number.isInteger(grammage) || grammage <= 0) return { ok: false, erreur: 'poids invalide' };
        reste = reste.slice(mp[0].length);
    } else if (/^\d/.test(reste)) {
        return { ok: false, erreur: 'poids invalide' };   // « 3 GELATO » : un nombre sans unite
    }
    if (grammage === null && action !== 'enlever') return { ok: false, erreur: 'poids manquant' };

    const nom = reste.replace(/\s+/g, ' ').trim();
    if (nom.length === 0) return { ok: false, erreur: 'produit manquant' };
    const variete = resoudreProduit(nom) ?? nom;
    return { ok: true, ligne: { action, motif, variete, grammage, quantite } };
}

/**
 * Une note client entiere -> { ok: true, texte, ignorees }. Chaque ligne
 * produit RECONNUE (tous ses segments lus) est remise au format ; une
 * ligne que le crayon ne sait pas lire (« Ajouter KDO1: 4g Seed weed; »,
 * une note manuelle d'un autre style) PASSE TELLE QUELLE, sans bloquer la
 * sauvegarde — decision de Karol du 07/10/2026 : le crayon ne normalise
 * que ce qu'il reconnait, il n'arbitre pas le reste. `ignorees` liste ces
 * lignes avec la raison (« Ligne 2 : poids manquant »), pour les controles
 * et le journal ; l'ecran ne l'affiche pas. `ok` est toujours vrai : il
 * reste pour les appelants qui le testent.
 * Les lignes qui ne commencent pas par un verbe ne sont pas touchees.
 */
export function normaliserNoteClient(texte, resoudreProduit = () => null) {
    const lignes = String(texte ?? '').split(/\r?\n/);
    const ignorees = [];
    const sortie = lignes.map((ligne, i) => {
        if (!estLigneProduit(ligne)) return ligne;
        // Le commentaire, apres le premier « — » (ou « -- ») ; la fin de
        // phrase « . » tombe, redigerNoteModification la remet.
        const sansPoint = ligne.trim().replace(/\.$/, '');
        const coupe = sansPoint.split(/\s+(?:—|--)\s+/);
        const segments = coupe[0].split(/\s*;\s*/).filter((s) => s.length > 0);
        const commentaire = coupe.slice(1).join(' — ').trim();
        const pretes = [];
        for (let j = 0; j < segments.length; j += 1) {
            const r = analyserSegment(segments[j], resoudreProduit);
            if (!r.ok) {
                // Un segment illisible : TOUTE la ligne reste comme tapee.
                ignorees.push(`Ligne ${i + 1}${segments.length > 1 ? `, produit ${j + 1}` : ''} : ${r.erreur}`);
                return ligne;
            }
            pretes.push(r.ligne);
        }
        return redigerNoteModification(pretes, commentaire) ?? ligne;
    });
    return { ok: true, texte: sortie.join('\n'), ignorees };
}

// =====================================================================
// RETIRER UN AJOUT (15/10/2026, demande de Jay sur 459149) : un produit
// ajoute par le panneau Modifier (« Ajouter 2 g LIBANAIS ROUGE ») doit
// pouvoir s'enlever. La note client perd CE SEGMENT-LA et rien d'autre :
// les autres segments de la ligne, le commentaire de Jay et les lignes du
// client restent caractere pour caractere. On n'ecrit PAS « retirer » : le
// poste d'expedition ne retire que des sachets que la commande PAYEE
// contient, un « retirer » sur un produit ajoute n'y ferait qu'un
// avertissement.
// =====================================================================

// Le separateur du commentaire de Jay : le tiret long (U+2014) ou « -- ».
const SEPARATEUR_COMMENTAIRE = /\s+(?:\u2014|--)\s+/;

const TIRET_LONG = String.fromCharCode(0x2014);

/**
 * Enleve de `texte` (customer_note) le segment qui demande `ajout` :
 * { motif, variete, grammes }, soit le mouvement Stock SAV de l'ajout.
 * Rend { trouve, texte }.
 *
 * Un segment correspond s'il a le meme verbe (le motif : ajouter,
 * échantillon, échange), la meme variete (casse et accents ignores) et le
 * meme TOTAL en grammes (« 2 × 1 g » d'une ancienne note vaut « 2 g »).
 * Un segment « retirer » ne correspond jamais. Les lignes sont lues de la
 * derniere a la premiere (n8n ajoute a la fin) : de deux ajouts identiques,
 * le plus recent part.
 *
 * Le segment parti, son « ; » part avec lui ; s'il ouvrait la ligne, le
 * suivant prend la capitale. Une ligne qui n'a plus aucun segment garde le
 * commentaire de Jay s'il y en avait un, DERRIERE SON TIRET (U+2014, « -- »
 * compris) : sans lui, « retirer le flyer » ouvrirait la ligne et se lirait
 * comme un produit, ici comme au poste. Sans commentaire, la ligne
 * disparait. Rien trouve :
 * le texte est rendu tel quel. Trouve : le texte est rendu sans espaces aux
 * deux bouts, comme n8n l'ecrit de toute facon.
 */
export function retirerAjoutDeLaNote(texte, { motif, variete, grammes }) {
    const brut = String(texte ?? '');
    const cible = cleNom(variete);
    const lignes = brut.split('\n');
    for (let i = lignes.length - 1; i >= 0; i -= 1) {
        const cr = lignes[i].endsWith('\r') ? '\r' : '';
        const ligne = cr ? lignes[i].slice(0, -1) : lignes[i];
        if (!estLigneProduit(ligne)) continue;
        // [espaces][corps][point final][espaces]
        const [, debut, corps, point, fin] = ligne.match(/^(\s*)(.*?)(\.?)(\s*)$/);
        const sep = corps.match(SEPARATEUR_COMMENTAIRE);
        const tete = sep ? corps.slice(0, sep.index) : corps;
        const queue = sep ? corps.slice(sep.index) : '';   // le separateur et le commentaire, intacts
        // Les segments aux rangs pairs, leurs « ; » aux rangs impairs.
        const morceaux = tete.split(/(\s*;\s*)/);
        for (let j = morceaux.length - 1; j >= 0; j -= 2) {
            const r = analyserSegment(morceaux[j]);
            if (!r.ok || r.ligne.action !== 'ajouter' || r.ligne.motif !== motif) continue;
            if (cleNom(r.ligne.variete) !== cible) continue;
            if ((r.ligne.grammage ?? 0) * r.ligne.quantite !== grammes) continue;

            if (j > 0) morceaux.splice(j - 1, 2);
            else morceaux.splice(0, Math.min(2, morceaux.length));
            let reste = morceaux.join('');
            if (j === 0 && reste.length > 0 && tete.charAt(0) !== tete.charAt(0).toLowerCase()) {
                reste = reste.charAt(0).toUpperCase() + reste.slice(1);
            }
            if (reste.length > 0) {
                lignes[i] = `${debut}${reste}${queue}${point}${fin}${cr}`;
            } else if (queue.length > 0) {
                lignes[i] = `${debut}${TIRET_LONG} ${queue.replace(SEPARATEUR_COMMENTAIRE, '')}${point}${fin}${cr}`;
            } else {
                lignes.splice(i, 1);
            }
            return { trouve: true, texte: lignes.join('\n').trim() };
        }
    }
    return { trouve: false, texte: brut };
}
