// Mise en forme pour l'affichage. Rien ne remonte en base depuis ici.
//
// C'est le seul endroit ou le format lisible existe. La base fait foi :
// telephones en E.164, montants en centimes, dates en timestamptz. On ne
// transforme qu'a l'affichage, jamais dans l'autre sens.

import { C } from './palette.js';

/**
 * +33642187703  ->  06 42 18 77 03
 *
 * La base stocke en E.164 et ne stockera jamais autre chose. Le formatage
 * lisible se fait ICI, cote appli, jamais en base.
 *
 * Un numero qui ne ressemble pas a du francais est rendu tel quel plutot que
 * deforme : les numeros etrangers existent, le motif pays_hors_perimetre:XX
 * de clients.telephone_motif en atteste.
 */
export function telephoneLisible(e164) {
    if (!e164) return null;
    const fr = /^\+33(\d{9})$/.exec(e164);
    if (!fr) return e164;
    const n = '0' + fr[1];
    return n.replace(/(\d{2})(?=\d)/g, '$1 ').trim();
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
 * jamais a jour. Quand l'appelant etait inconnu, le detail porte une mention
 * du genre « (aucune fiche client) ». Si la fiche apparait ensuite — cas
 * courant, on appelle avant de commander — la ligne affiche le nom du client
 * ET « aucune fiche client » dans la meme phrase.
 *
 * ON NE CORRIGE PAS LA BASE : ce detail est une trace historique, vraie au
 * moment ou elle a ete ecrite. On retire seulement la mention a l'affichage,
 * et uniquement quand une fiche existe reellement.
 *
 * Le rattachement de fond — poser `client_id` sur les taches orphelines dont
 * la fiche est apparue depuis — est un point ouvert, voir
 * infra/points-ouverts.md, section 2.
 */
export function detailTache(detail, aUneFiche) {
    if (!detail) return null;
    if (!aUneFiche) return detail;
    const nettoye = detail
        // Entre parentheses : « ... (aucune fiche client) ».
        .replace(/\s*\([^)]*aucune?\s+fiche[^)]*\)/giu, '')
        // Apres un separateur : « ... — aucune fiche client », « ..., aucune fiche »
        .replace(/\s*[—–,-]\s*aucune?\s+fiche[^,;.]*/giu, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    return nettoye.length > 0 ? nettoye : null;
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
};
