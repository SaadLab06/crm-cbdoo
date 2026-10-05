// Mise en forme pour l'affichage. Rien ne remonte en base depuis ici.
//
// C'est le seul endroit ou le format lisible existe. La base fait foi :
// telephones en E.164, montants en centimes, dates en timestamptz. On ne
// transforme qu'a l'affichage, jamais dans l'autre sens.

import { C } from './palette.js';
import { parsePhoneNumberFromString } from 'libphonenumber-js';

/**
 * +33642187703  ->  06 42 18 77 03      (francais : format national)
 * +32465219829  ->  +32 465 21 98 29    (etranger : format international
 *                                        du pays, via libphonenumber-js)
 *
 * La base stocke en E.164 et ne stockera jamais autre chose. Le formatage
 * lisible se fait ICI, cote appli, jamais en base — et NULLE PART AILLEURS :
 * tous les ecrans passent par cette fonction.
 *
 * Le decoupage etranger vient de libphonenumber-js — le meme paquet qui
 * normalise dans n8n — parce que chaque pays a son propre groupement de
 * chiffres : un decoupage par paires a la francaise rendrait un numero belge
 * illisible pour un Belge. Un numero que la librairie ne comprend pas est
 * rendu tel quel plutot que deforme.
 */
export function telephoneLisible(e164) {
    if (!e164) return null;
    const fr = /^\+33(\d{9})$/.exec(e164);
    if (fr) {
        const n = '0' + fr[1];
        return n.replace(/(\d{2})(?=\d)/g, '$1 ').trim();
    }
    const p = parsePhoneNumberFromString(e164);
    return p ? p.formatInternational() : e164;
}

/**
 * Un telephone TEL QUE WOOCOMMERCE LE DONNE (webhook, adresse de
 * livraison) — pas normalise par n8n, donc pas forcement en E.164 :
 * « 0612345678 », « 06 12 34 56 78 », « +33612345678 »... On le rend
 * lisible sans jamais le deformer : un numero francais a dix chiffres se
 * groupe par deux, un E.164 passe par telephoneLisible, le reste s'affiche
 * tel quel.
 */
export function telephoneBrutLisible(brut) {
    if (!brut) return null;
    const s = String(brut).trim();
    if (s.startsWith('+')) return telephoneLisible(s.replace(/[\s.-]/g, '')) ?? s;
    const chiffres = s.replace(/\D/g, '');
    if (/^0\d{9}$/.test(chiffres)) return chiffres.replace(/(\d{2})(?=\d)/g, '$1 ').trim();
    return s;
}

/**
 * Traduit clients.telephone_motif en une phrase comprehensible.
 *
 * Ces colonnes sont ecrites par n8n a la normalisation, jamais par l'appli.
 * Elles sont VIDES sur toutes les fiches anterieures au 31/07/2026 — c'est le
 * cas courant aujourd'hui — et la fiche doit s'afficher proprement quand elles
 * sont toutes nulles.
 */
export function motifTelephone(motif) {
    return {
        absent: 'aucun numéro fourni',
        illisible: 'numéro illisible',
        invalide: 'numéro invalide',
        pays_inconnu: 'indicatif pays inconnu',
    }[motif] ?? (motif?.startsWith('pays_hors_perimetre:')
        ? `numéro étranger (${motif.split(':')[1]})`
        : null);
}

/** 1990 centimes -> « 19,90 € ». Les montants sont en centimes en base. */
export function euros(centimes) {
    if (centimes === null || centimes === undefined) return null;
    return (centimes / 100).toLocaleString('fr-FR', {
        style: 'currency', currency: 'EUR',
    });
}

export function dateCourte(iso) {
    if (!iso) return null;
    return new Date(iso).toLocaleDateString('fr-FR', {
        day: '2-digit', month: '2-digit', year: 'numeric',
    });
}

export function dateHeure(iso) {
    if (!iso) return null;
    return new Date(iso).toLocaleString('fr-FR', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
    });
}

/** L'heure seule, « 14:07 ». Pour les lignes deja rangees sous un jour. */
export function heureCourte(iso) {
    if (!iso) return null;
    return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Le jour en toutes lettres, « Jeudi 24/09/2026 » — l'en-tete de groupe de
 * l'onglet Commandes. Majuscule initiale : fr-FR rend « jeudi ».
 */
export function jourLong(iso) {
    if (!iso) return null;
    const d = new Date(iso);
    const jour = d.toLocaleDateString('fr-FR', { weekday: 'long' });
    return jour.charAt(0).toUpperCase() + jour.slice(1) + ' ' + dateCourte(iso);
}

/**
 * La cle de jour d'une date, en heure LOCALE : « 2026-09-24 ». Sert a
 * regrouper — deux commandes de la meme journee de Paris ont la meme cle,
 * meme si l'une est a 23h59 et l'autre a 00h01 en UTC. toISOString()
 * rendrait la date UTC, en avance d'un jour sur Paris a partir de 22h.
 */
export function cleJour(iso) {
    if (!iso) return null;
    return new Date(iso).toLocaleDateString('fr-CA');
}

/**
 * Un numero de commande, GROUPE PAR DEUX CHIFFRES EN PARTANT DE LA DROITE :
 * 457308 -> « 45 73 08 », 57308 -> « 5 73 08 ».
 *
 * AFFICHAGE SEULEMENT. La valeur stockee (commandes.id, numero_affiche) ne
 * change pas, et c'est elle qui voyage vers le serveur. Un numero qui
 * n'est pas fait que de chiffres est rendu tel quel : on ne deforme pas ce
 * qu'on ne comprend pas. La recherche accepte les deux formes, cote
 * serveur (numeroSansEspaces dans server.js).
 */
export function numeroCommandeLisible(numero) {
    if (numero === null || numero === undefined) return null;
    const brut = String(numero).trim();
    if (!/^\d+$/.test(brut)) return brut;
    return groupesNumero(brut).join(' ');
}

/** Les groupes de deux chiffres, de la droite : '457308' -> ['45','73','08'].
 *  Pour <Numero> (composants.jsx), qui les espace en CSS : la copie donne
 *  457308, sans espace (partie 2.4 du 29/09/2026). */
export function groupesNumero(brut) {
    const groupes = [];
    for (let fin = brut.length; fin > 0; fin -= 2) {
        groupes.unshift(brut.slice(Math.max(0, fin - 2), fin));
    }
    return groupes;
}

/**
 * LE NOM D'UN PRODUIT, POUR L'AFFICHAGE SEULEMENT (partie 1 du
 * 24/09/2026, demande de la direction : le minimum de texte a l'ecran).
 *
 *   « GORILLA GLUE - 4 grammes »                        -> « GORILLA GLUE 4g »
 *   « AMNESIA HAZE - 20 grammes »                       -> « AMNESIA HAZE 20g »
 *   « 🎁 - SMALL BUD OG (2 grammes achetes = 1 gramme
 *      offert ; 30 g max) »                             -> « 🎁 SMALL BUD OG »
 *
 * Insensible a la casse. Le nom STOCKE ne change pas : lignes_commande,
 * ce qui part vers WooCommerce (crm-commande-modifier) et le
 * rapprochement avec le catalogue Stock SAV (catalogue-boutique.js,
 * composition-commande.js) lisent toujours le brut. Cette fonction n'est
 * appelee que la ou une commande LISTE ses produits en lecture — jamais
 * dans « Modifier la commande », qui doit montrer ce que Woo connait.
 *
 * Les trois regles, dans cet ordre (le cadeau d'abord : sa parenthese
 * contient elle-meme « 2 grammes ») :
 *   1. cadeau (nom qui commence par 🎁) : plus de « - » apres l'emoji, et
 *      la parenthese de regle promo qui termine le nom disparait ;
 *   2. « - N grammes » ou « - N g » -> « Ng » colle, sans le tiret ;
 *   3. « N grammes » sans tiret -> « Ng ».
 * Les tirets typographiques (–, —) valent un tiret simple, comme dans
 * catalogue-boutique.js.
 */
export function nomProduitAffiche(brut) {
    let s = String(brut ?? '').replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim();
    if (s.startsWith('🎁')) {
        s = s.replace(/^🎁\s*(?:-\s*)?/, '🎁 ').replace(/\s*\([^()]*\)\s*$/, '');
    }
    s = s.replace(/\s*-\s*(\d+(?:[.,]\d+)?)\s*(?:grammes?|g)\b\.?/gi, ' $1g');
    s = s.replace(/(\d+(?:[.,]\d+)?)\s*grammes?\b/gi, '$1g');
    return s.trim();
}

/**
 * Les lignes d'une commande TELLES QU'ON LES LISTE : plus de « 2 × », une
 * quantite N donne N lignes identiques (partie 1). Chaque element garde
 * la ligne d'origine (`ligne`) — prix unitaire, id — et porte `libelle`
 * (nomProduitAffiche) et `cle` (stable pour React).
 */
export function lignesProduitsAffichees(lignes) {
    const resultat = [];
    for (const [i, l] of (lignes ?? []).entries()) {
        const n = Math.max(1, Math.round(Number(l?.quantite)) || 1);
        const libelle = nomProduitAffiche(l?.produit);
        for (let k = 0; k < n; k += 1) {
            resultat.push({ ligne: l, libelle, cle: `${l?.ligne_id ?? l?.id ?? i}-${k}` });
        }
    }
    return resultat;
}

/**
 * commandes.statut N'A AUCUNE CONTRAINTE CHECK en base.
 *
 * Les valeurs observees sont completed, on-hold, wait-transfert, failed,
 * cancelled — wait-transfert etant un statut maison. Mais rien n'empeche
 * WooCommerce d'en introduire un autre demain.
 *
 * REGLE : un statut inconnu s'affiche BRUT, en style neutre, sans jamais
 * casser l'ecran. On ne rend donc jamais null, et on ne masque jamais la
 * valeur — Jay verra un mot anglais inconnu plutot qu'un vide, ce qui est
 * strictement plus informatif.
 */
export function statutCommande(statut) {
    if (!statut) return { texte: 'statut inconnu', ton: 'ink' };
    const connus = {
        completed: { texte: 'Terminée', ton: 'sage' },
        'on-hold': { texte: 'En attente', ton: 'amber' },
        'wait-transfert': { texte: 'Attente virement', ton: 'amber' },
        failed: { texte: 'Échouée', ton: 'red' },
        cancelled: { texte: 'Annulée', ton: 'ink' },
        processing: { texte: 'En cours', ton: 'blue' },
        refunded: { texte: 'Remboursée', ton: 'ink' },
    };
    return connus[statut] ?? { texte: statut, ton: 'ink' };
}

export function prioriteTache(priorite) {
    return {
        haute: { texte: 'Haute', ton: 'red' },
        moyenne: { texte: 'Moyenne', ton: 'amber' },
        basse: { texte: 'Basse', ton: 'ink' },
    }[priorite] ?? { texte: priorite, ton: 'ink' };
}

/** 154 -> « 2 min 34 s ». Les deux sources rendent des secondes. */
export function duree(secondes) {
    if (secondes === null || secondes === undefined) return null;
    if (secondes < 60) return `${secondes} s`;
    const m = Math.floor(secondes / 60);
    const s = secondes % 60;
    return s === 0 ? `${m} min` : `${m} min ${s} s`;
}

/**
 * interactions.type accepte NEUF valeurs, contraintes par un CHECK en base.
 * note_vocale est la note que Jay saisit apres un appel : c'est une ligne
 * autonome, jamais une modification de la ligne d'appel.
 *
 * Contrairement a commandes.statut, cette liste EST fermee par le schema :
 * une valeur inconnue serait un changement de contrainte, pas une surprise
 * WooCommerce. On garde quand meme un repli, au meme prix.
 */
export function typeInteraction(type) {
    return {
        appel_entrant: { texte: 'Appel reçu', ton: 'sage' },
        appel_sortant: { texte: 'Appel passé', ton: 'sage' },
        appel_manque: { texte: 'Appel manqué', ton: 'red' },
        sms_recu: { texte: 'SMS reçu', ton: 'blue' },
        sms_envoye: { texte: 'SMS envoyé', ton: 'blue' },
        mail_recu: { texte: 'E-mail reçu', ton: 'ink' },
        mail_envoye: { texte: 'E-mail envoyé', ton: 'ink' },
        chat: { texte: 'Chat', ton: 'ink' },
        note_vocale: { texte: 'Note', ton: 'amber' },
    }[type] ?? { texte: type, ton: 'ink' };
}

/**
 * Appel venant de vue_appels_rattaches, pas encore repris dans interactions.
 * issue vaut joint, manque ou sortant — en_cours est exclu par la vue, qui
 * filtre sur est_termine.
 */
export function issueAppel(sens, issue) {
    if (issue === 'manque') return { texte: 'Appel manqué', ton: 'red' };
    if (sens === 'sortant') return { texte: 'Appel passé', ton: 'sage' };
    return { texte: 'Appel reçu', ton: 'sage' };
}

/**
 * Nettoie le `detail` d'une tache a l'AFFICHAGE.
 *
 * `taches.detail` est fige par n8n au moment de la creation et ne se met
 * jamais a jour. Il porte des mentions que la carte affiche deja ailleurs :
 * « depuis +33608946932 » double le numero en gros juste au-dessus, et
 * « (aucune fiche client) » double l'absence de badge commandes. Depuis le
 * retour de demo du 11/08/2026, la ligne de detail ne garde que le fait —
 * « Appel manque le 07/08 a 15:59 » — et rien d'autre.
 *
 * ON NE CORRIGE PAS LA BASE : ce detail est une trace historique, vraie au
 * moment ou elle a ete ecrite. On retire seulement les mentions a
 * l'affichage. Un detail tape a la main par Jay n'est touche que s'il
 * contient exactement ces motifs-la.
 *
 * Le rattachement de fond — poser `client_id` sur les taches orphelines dont
 * la fiche est apparue depuis — est un point ouvert, voir
 * infra/points-ouverts.md, section 2.
 */
export function detailTache(detail) {
    if (!detail) return null;
    const nettoye = detail
        // « ... depuis +33608946932 » : le numero est deja en gros au-dessus.
        .replace(/\s*depuis\s+\+\d{6,15}/giu, '')
        // Entre parentheses : « ... (aucune fiche client) ».
        .replace(/\s*\([^)]*aucune?\s+fiche[^)]*\)/giu, '')
        // Apres un separateur : « ... — aucune fiche client », « ..., aucune fiche »
        .replace(/\s*[—–,-]\s*aucune?\s+fiche[^,;.]*/giu, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    return nettoye.length > 0 ? nettoye : null;
}

/**
 * Qualification d'un appel — retour de demo du 11/08/2026, migration 005.
 *
 * Les VALEURS STABLES vivent en base sur `interactions.qualif_probleme` et
 * `qualif_issue` ; les libelles francais n'existent qu'ici, cote appli. Ces
 * deux listes sont LA SOURCE UNIQUE : elles remplissent les menus deroulants
 * du panneau de qualification ET traduisent l'affichage — un ecart entre les
 * deux ferait saisir une valeur qu'aucun badge ne sait nommer.
 *
 * Elles doivent rester alignees avec les listes blanches du serveur
 * (PROBLEMES_APPEL / ISSUES_APPEL dans server.js), qui refusent tout le reste.
 */
export const PROBLEMES_APPEL = [
    { valeur: 'livraison', texte: 'Problème livraison' },
    { valeur: 'produits', texte: 'Non content des produits' },
    { valeur: 'information', texte: 'Demande information' },
    { valeur: 'grattage', texte: 'Demande de grattage' },
    { valeur: 'paiement', texte: 'Problème paiement' },
    { valeur: 'satisfaction', texte: 'Enquête satisfaction' },
    // Le motif de repli pour un vrai echange client qui n'entre dans aucune
    // case. A garder AVANT sans_suite : l'ordre de la liste est l'ordre des
    // boutons du panneau, et les deux replis ferment la marche.
    { valeur: 'autre', texte: 'Autre' },
    // La sortie honnete pour ce qui n'est pas un client : demarcheur, faux
    // numero, appel sans reponse. Sans elle, ces taches seraient
    // INCLOTURABLES — les motifs ci-dessus presupposent tous un client,
    // et la validation est obligatoire pour fermer. Constate en production
    // le 12/08/2026 : la plus vieille tache de ce genre datait du 05/08.
    // `texteBadge` : le libelle complet guide le choix dans le panneau, la
    // parenthese n'apporte rien sur un badge de tableau.
    { valeur: 'sans_suite', texte: 'Sans suite (pas un client, faux numéro, sans réponse)', texteBadge: 'Sans suite' },
];

export const ISSUES_APPEL = [
    { valeur: 'resolu', texte: 'Problème résolu' },
    { valeur: 'en_cours', texte: 'Problème toujours en cours' },
];

/**
 * LE RESSENTI DU CLIENT — quatrieme question du panneau, et DIMENSION
 * DISTINCTE de l'issue.
 *
 * « Probleme resolu » + « client mecontent » est frequent, et c'est le cas
 * qui compte le plus : le SAV a fait son travail, la personne reste
 * fachee. Il n'etait pas representable dans ISSUES_APPEL, qui dit ou en
 * est LE PROBLEME. Celle-ci dit ou en est LE CLIENT.
 *
 * FACULTATIVE, contrairement aux deux autres. Jay ne sait pas toujours —
 * un client expeditif, un message laisse, un demarcheur. L'obliger
 * produirait des clics au hasard : on croirait mesurer un ressenti, on
 * mesurerait une contrainte d'interface. L'absence se lit « je ne sais
 * pas », jamais « neutre ».
 */
export const RESSENTIS_APPEL = [
    { valeur: 'satisfait', texte: 'Client satisfait' },
    { valeur: 'mecontent', texte: 'Client mécontent' },
];

/**
 * Les badges affiches sur la fiche et l'onglet Telephone. Rien tant que
 * l'appel n'est pas qualifie : les emplacements restent simplement vides.
 *
 * Meme regle que statutCommande : une valeur inconnue s'affiche BRUTE en ton
 * neutre plutot que de casser l'ecran ou de disparaitre.
 */
export function badgesQualification(probleme, issue, ressenti) {
    const badges = [];
    if (probleme) {
        const connu = PROBLEMES_APPEL.find((p) => p.valeur === probleme);
        badges.push(connu
            ? { texte: connu.texteBadge ?? connu.texte, ton: connu.valeur === 'sans_suite' ? 'ink' : 'blue' }
            : { texte: probleme, ton: 'ink' });
    }
    if (issue) {
        badges.push({
            resolu: { texte: 'Problème résolu', ton: 'sage' },
            en_cours: { texte: 'Problème toujours en cours', ton: 'amber' },
        }[issue] ?? { texte: issue, ton: 'ink' });
    }
    // EN DERNIER, ET SEULEMENT S'IL EXISTE. Le champ est facultatif :
    // l'emplacement reste vide plutot que d'afficher un « ressenti
    // inconnu » qui ferait croire a une donnee manquante alors que c'est
    // une reponse legitime.
    // Le ton dit le client, pas le dossier : un « resolu » vert peut donc
    // voisiner un « mecontent » rouge, et c'est tout l'interet de la
    // quatrieme question — les deux badges disent deux choses vraies.
    if (ressenti) {
        badges.push({
            satisfait: { texte: 'Client satisfait', ton: 'sage' },
            mecontent: { texte: 'Client mécontent', ton: 'red' },
        }[ressenti] ?? { texte: ressenti, ton: 'ink' });
    }
    return badges;
}

/**
 * Les deux types de taches de la file, distinguables au premier coup d'oeil :
 * « À rappeler » vient d'un appel manque, « À compléter » d'un appel recu —
 * tous deux ouvrent le meme panneau de qualification a la cloture.
 *
 * `taches.type` est du texte libre : tout autre type s'affiche brut, en ton
 * neutre, et se coche sans panneau — la qualification ne concerne que les
 * appels.
 */
export function typeTache(type) {
    return {
        rappeler: { texte: 'À rappeler', ton: 'red', qualifiable: true },
        // ROUGE VIF, badge plein : priorite demandee par la direction
        // (lot A, 24/09/2026) — Jay remplit le CRM avant tout le reste.
        a_completer: { texte: 'À compléter', ton: 'redVif', qualifiable: true },
        // La tache J+2 du primo-client (spec infra/n8n-appel-nouveau-client.md).
        // Qualifiable : c'est un appel, le panneau s'applique — et sans_suite
        // couvre le client injoignable.
        appeler_nouveau: { texte: 'Appel de bienvenue', ton: 'blue', qualifiable: true },
        // Le rappel declenche par un avis note autrement que 5 (Lot Avis).
        // NON QUALIFIABLE, et ce n'est pas un oubli : le panneau de
        // qualification ecrit sur l'INTERACTION de l'appel d'origine, et un
        // avis n'a pas d'appel d'origine. La case a cocher clot donc la tache
        // directement, comme n'importe quel type libre. Si Jay appelle le
        // client apres coup, sa note se prend sur la fiche, la ou elle vit.
        avis: { texte: 'Avis à rappeler', ton: 'amber', qualifiable: false },
        // Chronopost AB depuis plus de JOURS_RELAIS_ALERTE jours sans RI
        // (partie B, 05/10/2026) : Jay relance le client. Archivee toute
        // seule au retrait. Pas d'appel d'origine : non qualifiable.
        colis_non_retire: { texte: 'Colis non retiré', ton: 'amber', qualifiable: false },
    }[type] ?? { texte: type, ton: 'ink', qualifiable: false };
}

/**
 * Etat d'un SMS, calcule cote serveur a partir de pris_le / envoye_le /
 * tentatives — les trois colonnes que crm_web peut lire mais pas ecrire.
 *
 * « PARTI », JAMAIS « RECU ». envoye_le signifie que le message a quitte le
 * telephone. Il n'existe AUCUN accuse de reception dans ce schema : laisser
 * croire que le client l'a lu serait un mensonge de l'interface.
 */
export function etatSms(etat) {
    return {
        en_file: { texte: 'En attente d’envoi', ton: 'amber' },
        en_cours: { texte: 'Envoi en cours', ton: 'blue' },
        envoye: { texte: 'Parti', ton: 'sage' },
        echec: { texte: 'Non envoyé après 3 tentatives', ton: 'red' },
    }[etat] ?? { texte: etat, ton: 'ink' };
}

export const tons = {
    sage: { bg: C.sage, fg: C.forestDark, bd: C.sageLine },
    amber: { bg: C.amberBg, fg: C.amber, bd: '#E8D3AE' },
    red: { bg: C.redBg, fg: C.red, bd: '#EBC7C1' },
    blue: { bg: C.blueBg, fg: C.blue, bd: '#C6D6EE' },
    ink: { bg: '#EDEFEA', fg: C.soft, bd: C.line },
    // Plein, texte blanc : le seul ton qui ne soit pas un fond pale. Reserve
    // a « A completer » — voir palette.js.
    redVif: { bg: C.redVif, fg: '#FFFFFF', bd: C.redVif },
    // Les tons du STATUT CRM (lot C, statut-commande.js) : « A valider » en
    // jaune franc — c'est la pastille que Jay cherche —, « En attente » en
    // gris, « Non validee » en gris barre.
    jaune: { bg: C.jaune, fg: C.ink, bd: C.jauneLigne },
    gris: { bg: '#EDEFEA', fg: C.soft, bd: C.line },
    barre: { bg: '#EDEFEA', fg: C.soft, bd: C.line, barre: true },
};


/**
 * Les trois sources d'avis. LIBELLES FRANCAIS, ICI ET NULLE PART AILLEURS —
 * meme regle que PROBLEMES_APPEL : les valeurs stables vivent en base
 * ('google' | 'trustpilot' | 'avis_garantis'), la liste blanche qui les
 * accepte vit dans server.js (SOURCES_AVIS), et le francais vit ici.
 *
 * Une source inconnue s'affiche BRUTE en ton neutre plutot que de casser
 * l'ecran — meme repli que statutCommande.
 */
export function sourceAvis(source) {
    return {
        google: { texte: 'Google', ton: 'ink' },
        trustpilot: { texte: 'Trustpilot', ton: 'ink' },
        avis_garantis: { texte: 'Avis Garantis', ton: 'ink' },
    }[source] ?? { texte: source, ton: 'ink' };
}

/**
 * Les etoiles d'un avis, forme reprise du prototype : pleines puis vides,
 * sur cinq.
 *
 * `null` QUAND LA NOTE EST INCONNUE, et l'ecran affiche alors un badge au
 * lieu d'etoiles. Rendre « ☆☆☆☆☆ » pour une note inconnue la ferait lire
 * comme un zero — soit exactement le contraire de « on ne sait pas ».
 * Le cas ne devrait plus se produire : la note est extraite de chaque mail,
 * groupe ou non. S'il reapparait, c'est le signal que le gabarit des mails
 * Google a change — d'ou un badge explicite plutot qu'un silence.
 */
export function etoilesAvis(note) {
    if (!Number.isInteger(note)) return null;
    return '\u2605'.repeat(note) + '\u2606'.repeat(5 - note);
}

/**
 * La couleur des etoiles, seuils du prototype : vert a partir de 4, ambre a
 * 3, rouge en dessous. Une note inconnue prend le gris du texte secondaire —
 * elle n'est ni bonne ni mauvaise, elle est absente.
 */
export function couleurNoteAvis(note) {
    if (!Number.isInteger(note)) return C.soft;
    if (note >= 4) return C.forest;
    if (note === 3) return C.amber;
    return C.red;
}

/**
 * vue_colis.transporteur — TROIS valeurs, contre deux dans la table colis :
 * 'chronopost', 'gls', et 'colissimo' que la vue fabrique depuis
 * commandes.statut (le plugin LPC n'a pas d'API, il n'a donc pas de ligne
 * dans colis). Voir db/migrations/008.
 *
 * Meme repli que statutCommande : une valeur inconnue s'affiche BRUTE
 * plutot que de laisser un vide. Un mot inattendu est strictement plus
 * informatif qu'une case blanche.
 */
export function libelleTransporteur(transporteur) {
    const noms = { chronopost: 'Chronopost', gls: 'GLS', colissimo: 'Colissimo' };
    return noms[transporteur] ?? (transporteur || '—');
}

/**
 * L'age d'une expedition, en clair.
 *
 * AUCUN SEUIL, AUCUNE COULEUR, ET C'EST LE POINT. Cette fonction ne dit
 * jamais si un delai est anormal — elle rend un texte a lire. Un point
 * relais et une livraison a domicile n'ont pas le meme rythme, un envoi
 * du vendredi soir n'a pas le meme sens qu'un envoi du mardi matin :
 * c'est Jay qui juge, avec le transporteur et le dernier evenement sous
 * les yeux. Coder un seuil ici, ce serait decider a sa place, et se
 * tromper la moitie du temps.
 *
 * Rend null si la date manque — evenements_woo est purge a 30 jours, un
 * colis parti il y a plus d'un mois n'a plus de date d'expedition.
 */
export function ageDepuis(iso) {
    if (!iso) return null;
    const ms = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(ms) || ms < 0) return null;
    const heures = Math.floor(ms / 3_600_000);
    if (heures < 24) return `${heures} h`;
    const jours = Math.floor(heures / 24);
    return jours === 1 ? '1 jour' : `${jours} jours`;
}

/**
 * Le pays de livraison, en francais, depuis un code ISO-2.
 *
 * `commandes.pays` stocke le code BRUT rendu par WooCommerce ('FR', 'BE',
 * 'PT'...). La traduction est le travail de l'affichage, jamais de la
 * base : une table de 250 pays en dur en SQL serait a maintenir pour
 * rien. Intl.DisplayNames est fourni par le navigateur — la cible est
 * Chrome — et rend « Belgique » depuis « BE ».
 *
 * REPLI SUR LE CODE, jamais sur un vide : si le navigateur ne connait pas
 * la valeur, ou si elle n'a pas la forme d'un code pays, Jay lit « BE »
 * plutot que rien. Meme regle que statutCommande — une valeur inattendue
 * s'affiche brute et ne casse pas l'ecran.
 *
 * Rend null quand le pays est absent : c'est a l'appelant de choisir quoi
 * en dire, et l'onglet Transporteur ecrit « pays inconnu ».
 */
let nomsDePays;
export function libellePays(code) {
    if (!code) return null;
    const iso = String(code).trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(iso)) return iso;
    if (nomsDePays === undefined) {
        // Construit UNE FOIS : l'onglet appelle cette fonction par ligne.
        try {
            nomsDePays = new Intl.DisplayNames(['fr'], { type: 'region' });
        } catch {
            nomsDePays = null;
        }
    }
    if (!nomsDePays) return iso;
    try {
        return nomsDePays.of(iso) ?? iso;
    } catch {
        return iso;
    }
}

/**
 * Le badge d'anciennete d'un client — UN FAIT, PAS UN VERDICT.
 *
 * =====================================================================
 * POURQUOI CE N'EST PAS UN COMPTE DE COMMANDES, ET POURQUOI IL N'Y A
 * AUCUN SEUIL.
 *
 * Le CRM ne compte pas les commandes du client : IL COMPTE CE QU'IL A
 * INGERE. Jusqu'au 22/08/2026 le filtre d'entree du Lot 1 ne laissait
 * passer que la premiere commande d'un client, et les suivantes
 * seulement si sa fiche existait deja — un habitue jamais entre
 * n'entrait jamais. Depuis l'ouverture, tout entre, MAIS SEULEMENT A
 * PARTIR DE CETTE DATE.
 *
 * Consequence : un client qui commande depuis deux ans peut apparaitre
 * avec UNE commande en base. « Premier achat » serait un mensonge, et
 * « 1 commande » une demi-verite. Un compte brut mesurerait la date
 * d'ouverture du filtre, pas la fidelite.
 *
 * CE QUI SAUVE LA MISE : `commandes.primo`. Le Lot 1 le calcule depuis
 * l'HISTORIQUE WOOCOMMERCE (`anterieures.length === 0` sur
 * billing.email), pas depuis la presence en base. Donc :
 *
 *   une commande primo en base  -> le CRM tient la PREMIERE commande de
 *                                  ce client. LE COMPTE EST EXACT.
 *   aucune commande primo       -> il commandait avant qu'on regarde.
 *                                  LE COMPTE EST UN PLANCHER.
 *
 * C'est `bool_or(primo)`, et c'est tout ce qu'il faut pour ne jamais
 * mentir. D'ou « suivies » dans le troisieme cas : le chiffre dit ce
 * qu'on a vu, pas ce qui s'est passe.
 *
 * AUCUN SEUIL DE FIDELITE. Pas de « fidele a partir de 5 commandes » :
 * ce serait le meme seuil code en dur qu'on a refuse sur l'onglet
 * Transporteur, pour la meme raison. Jay sait mieux que nous ce que
 * trois commandes valent chez lui. On affiche le fait, il juge.
 * =====================================================================
 *
 * @param nbCommandes       commandes du client PRESENTES EN BASE.
 * @param historiqueComplet bool_or(primo) — le CRM tient-il la premiere
 *                          commande ? NULL/undefined est traite comme
 *                          « non », le cas prudent.
 * @returns { texte, ton, precision } — `precision` est un complement a
 *          afficher en petit a cote du badge, ou null.
 */
export function badgeFidelite(nbCommandes, historiqueComplet) {
    const n = Number.isInteger(nbCommandes) ? nbCommandes : 0;

    // Aucune commande : le cas se lit pareil dans les deux mondes, et il
    // passe AVANT le test d'historique — bool_or sur un ensemble vide
    // rend NULL, ce qui n'apprendrait rien ici.
    if (n === 0) return { texte: 'Aucune commande', ton: 'blue', precision: null };

    if (!historiqueComplet) {
        return {
            texte: 'Déjà client',
            ton: 'sage',
            // « suivies » et non « passées » : c'est ce que le chiffre
            // veut dire, et la nuance est tout l'interet du badge.
            precision: n === 1 ? '1 commande suivie' : `${n} commandes suivies`,
        };
    }

    if (n === 1) return { texte: 'Premier achat', ton: 'blue', precision: null };
    return { texte: `${n} commandes`, ton: 'sage', precision: null };
}

/**
 * Le libelle du badge de date, sur la fiche.
 *
 * `clients.cree_le` est la date de creation de la FICHE, pas celle a
 * laquelle la personne est devenue cliente. Tant que le CRM tenait la
 * premiere commande, les deux se confondaient et « Client depuis le… »
 * disait vrai. Depuis l'ouverture du 22/08/2026, une fiche peut naitre
 * bien apres la premiere commande : le meme libelle deviendrait faux, et
 * faux d'autant plus que le client est ancien.
 */
export function libelleAncienneteClient(historiqueComplet) {
    return historiqueComplet ? 'Client depuis le' : 'Fiche créée le';
}
