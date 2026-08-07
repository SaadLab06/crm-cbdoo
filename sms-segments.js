// =====================================================================
// Comptage de segments SMS — GSM 03.38
// =====================================================================
//
// A LA RACINE DU DEPOT, ET PAS DANS src/, VOLONTAIREMENT.
// Ce module sert des DEUX cotes : le front l'utilise pour avertir Jay en
// direct, le serveur pour refuser le « | ». Or `server.js` ne peut pas
// importer depuis `src/` — l'etage d'execution du Dockerfile ne copie que
// `server.js` et `dist/`. Un module partage doit donc etre a la racine ET
// ajoute explicitement au COPY. Il l'est.
//
// -------------------------------------------------------------------
// DEUX IMPLEMENTATIONS DU MEME COMPTEUR EXISTENT DESORMAIS.
// Celle-ci, et `compteur_segments_sms.js` cote n8n, introuvable depuis le
// depot — il vit dans le volume custom_modules ou dans un noeud Code.
// Elles doivent etre comparees sur les trois gabarits de l'annexe A.
// Procedure : infra/points-ouverts.md, point 5.
// -------------------------------------------------------------------
//
// LES REGLES, telles que la norme les pose :
//
//   Alphabet GSM 7 bits : 160 septets en message simple, 153 par segment en
//   message concatene — l'en-tete de concatenation consomme 7 octets.
//
//   Dix caracteres comptent DOUBLE, ils vivent dans la table d'extension et
//   sont precedes d'un caractere d'echappement :   ^ { } \ [ ~ ] | €  et \f
//
//   Un seul caractere hors alphabet GSM fait basculer TOUT le message en
//   UCS-2 : 70 caracteres en message simple, 67 par segment en concatene.
//   Ce n'est pas proportionnel — un seul « ç » divise la capacite par deux.
//
// CE QUE CA DONNE EN FRANCAIS, et ce que dit deja CLAUDE.md :
//   passent en GSM     : é  à  è  ù  ì  ò  Ç  Ä Ö Ñ Ü ä ö ñ ü  ß  É
//   font basculer      : î  ï  â  ê  ô  û  et le « ç » MINUSCULE
//                        (seul le Ç majuscule figure dans la table)
// La regle n'a rien d'arbitraire : la table de base contient les caracteres
// retenus en 1990 pour les langues europeennes, et le c cedille minuscule
// n'en fait pas partie.
// =====================================================================

// Table de base, dans l'ordre de la norme. Les positions n'ont pas
// d'importance ici : seule l'APPARTENANCE compte.
const GSM_BASE = new Set([
    ...'@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ',
    ...' !"#¤%&\'()*+,-./0123456789:;<=>?',
    ...'¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§',
    ...'¿abcdefghijklmnopqrstuvwxyzäöñüà',
]);

// Table d'extension : presents dans l'alphabet, mais a DEUX septets chacun.
const GSM_EXTENSION = new Set([...'\f^{}\\[~]|€']);

const GSM_SIMPLE = 160;
const GSM_CONCATENE = 153;
const UCS2_SIMPLE = 70;
const UCS2_CONCATENE = 67;

/** Le separateur du canal Tasker. Interdit, voir analyser(). */
export const SEPARATEUR_CANAL = '|';

/**
 * Analyse un texte de SMS.
 *
 * Rend TOUJOURS un objet, jamais une exception : c'est un compteur
 * d'avertissement, il doit fonctionner sur une saisie en cours, y compris
 * vide ou absurde.
 *
 * @returns {{
 *   longueur: number,        nombre de caracteres percus par Jay
 *   unites: number,          septets en GSM, unites UTF-16 en UCS-2
 *   alphabet: 'gsm'|'unicode',
 *   segments: number,
 *   limite: number,          capacite du segment courant, pour l'affichage
 *   restants: number,        avant le prochain segment
 *   coupables: string[],     caracteres qui forcent l'UCS-2, dedoublonnes
 *   doubles: string[],       caracteres GSM comptant pour deux
 *   contientSeparateur: boolean
 * }}
 */
export function analyser(texte) {
    const t = typeof texte === 'string' ? texte : '';

    // On parcourt par POINT DE CODE et non par unite UTF-16 : un emoji est un
    // seul caractere pour Jay, meme s'il occupe deux unites. Le comptage
    // UCS-2, lui, se fait bien en unites — d'ou les deux mesures.
    const caracteres = [...t];

    const coupables = [];
    const doubles = [];
    let septets = 0;

    for (const c of caracteres) {
        if (GSM_EXTENSION.has(c)) {
            septets += 2;
            if (!doubles.includes(c)) doubles.push(c);
        } else if (GSM_BASE.has(c)) {
            septets += 1;
        } else {
            if (!coupables.includes(c)) coupables.push(c);
        }
    }

    const gsm = coupables.length === 0;
    const unites = gsm ? septets : t.length; // t.length = unites UTF-16
    const simple = gsm ? GSM_SIMPLE : UCS2_SIMPLE;
    const concatene = gsm ? GSM_CONCATENE : UCS2_CONCATENE;

    const segments = unites === 0 ? 0
        : unites <= simple ? 1
        : Math.ceil(unites / concatene);

    const limite = segments <= 1 ? simple : concatene * segments;

    return {
        longueur: caracteres.length,
        unites,
        alphabet: gsm ? 'gsm' : 'unicode',
        segments,
        limite,
        restants: Math.max(0, limite - unites),
        coupables,
        doubles,
        contientSeparateur: t.includes(SEPARATEUR_CANAL),
    };
}

/**
 * Phrase d'explication, en francais, destinee a Jay.
 *
 * UN COMPTEUR NU NE SERT A RIEN. « 2 SMS » annonce un probleme sans dire quoi
 * corriger : Jay retire des mots au hasard et le compteur ne bouge pas. Ce
 * qu'il lui faut, c'est LE CARACTERE FAUTIF, parce qu'il peut le remplacer.
 */
export function expliquer(analyse) {
    if (analyse.contientSeparateur) {
        return 'Le caractère « | » est interdit : il sert de séparateur au canal '
             + 'd’envoi et casserait le message.';
    }
    if (analyse.segments <= 1) return null;

    if (analyse.alphabet === 'unicode') {
        const liste = analyse.coupables.map((c) => `« ${c} »`).join(', ');
        return `${liste} force l’alphabet Unicode : la limite passe de 160 à 70 `
             + 'caractères par SMS. En remplaçant ce caractère, le message '
             + 'tiendrait probablement en un seul.';
    }
    if (analyse.doubles.length > 0) {
        const liste = analyse.doubles.map((c) => `« ${c} »`).join(', ');
        return `Le message dépasse 160 caractères. À noter : ${liste} compte double.`;
    }
    return 'Le message dépasse 160 caractères et partira en plusieurs SMS.';
}
