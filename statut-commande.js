// LE STATUT CRM d'une commande, et ses retards — calcules a la lecture,
// jamais figes (lot C du 24/09/2026).
//
// PARTAGE ENTRE LE SERVEUR ET L'APPLI, comme mouvements-stock.js : le
// serveur l'applique sur chaque ligne de /api/commandes (pour filtrer,
// compter, et remplir la file du jour), l'appli s'en sert pour les
// libelles et les couleurs. UNE SEULE IMPLEMENTATION : un statut qui
// changerait selon l'ecran serait pire qu'un statut faux.
//
// =====================================================================
// POURQUOI « CALCULE, JAMAIS FIGE »
//
// Les statuts WooCommerce bougent (une on-hold devient processing, une
// lpc_transit devient lpc_delivered), le temps passe (une pending de deux
// jours devient une pending de trois), et Jay valide. Une colonne
// « statut_crm » ecrite en base serait fausse des le lendemain matin. On
// recalcule donc a chaque lecture, a partir de faits stables :
//   - commandes.statut (le slug Woo, ecrit par n8n) ;
//   - la validation de Jay (commandes_crm, migration 019) ;
//   - le colis (table colis, vue_colis) et la livraison Colissimo ;
//   - la date d'entree dans le statut courant (evenements_woo si present,
//     sinon date_commande) ;
//   - l'heure qu'il est.
// La regle de repli est constante : UN SLUG INCONNU N'EST JAMAIS UNE
// ERREUR. Il tombe en « En attente » avec le badge « statut inconnu », et
// le slug reste visible au survol.
// =====================================================================

import {
    jourExpeditionPrevu, instantAlerteRetardExpedition, badgeAvantHeureLimite,
    joursCalendairesDepuis, joursOuvresDepuis, delaiLivraisonMax,
    JOURS_ENVOYEE_SANS_NOUVELLES, JOURS_ATTENTE_MAX, estAvantMiseEnService,
} from './config-metier.js';
import { transporteurDeCommande } from './libelles-commande.js';

/**
 * Les six statuts CRM, dans l'ordre de la colonne et des pastilles. Le
 * `ton` est un nom de la palette de badges (src/format.js, `tons`).
 */
export const STATUTS_CRM = [
    { code: 'a_valider',   texte: 'À valider',        ton: 'jaune' },
    { code: 'prete',       texte: 'Prête à expédier', ton: 'blue' },
    // Une commande processing ANTERIEURE a la mise en service (config-
    // metier.js, MISE_EN_SERVICE) : le CRM ne sait pas si elle est
    // vraiment a valider, il ne le pretend pas. Gris, slug Woo au survol.
    { code: 'ancienne',    texte: 'Ancienne',         ton: 'gris' },
    { code: 'envoyee',     texte: 'Envoyée',          ton: 'ink' },
    { code: 'terminee',    texte: 'Terminée',         ton: 'sage' },
    { code: 'en_attente',  texte: 'En attente',       ton: 'gris' },
    { code: 'non_validee', texte: 'Non validée',      ton: 'barre' },
];
const PAR_CODE = new Map(STATUTS_CRM.map((s) => [s.code, s]));
export const statutCrm = (code) => PAR_CODE.get(code) ?? PAR_CODE.get('en_attente');

/** Les slugs WooCommerce confirmes le 24/09/2026 (brief, C1). */
export const SLUGS_WOO = {
    processing: 'processing',
    pending: 'pending',
    onHold: 'on-hold',
    waitTransfert: 'wait-transfert',
    completed: 'completed',
    lpcTransit: 'lpc_transit',
    lpcDelivered: 'lpc_delivered',
    lpcAnomaly: 'lpc_anomaly',
    failed: 'failed',
    cancelled: 'cancelled',
    refunded: 'refunded',
};
const SLUGS_CONNUS = new Set(Object.values(SLUGS_WOO));
const SLUGS_MORTS = new Set([SLUGS_WOO.failed, SLUGS_WOO.cancelled, SLUGS_WOO.refunded]);
const SLUGS_ENVOYEE = new Set([SLUGS_WOO.completed, SLUGS_WOO.lpcTransit, SLUGS_WOO.lpcAnomaly]);

/** Les motifs de « Signaler un probleme » (C3), liste blanche des deux cotes. */
export const MOTIFS_PROBLEME = [
    { valeur: 'mauvaise_adresse', texte: 'Mauvaise adresse' },
    { valeur: 'note_a_ajouter', texte: 'Note à ajouter' },
    { valeur: 'produit_manquant', texte: 'Produit manquant' },
    { valeur: 'autre', texte: 'Autre' },
];
export const libelleMotifProbleme = (valeur) =>
    MOTIFS_PROBLEME.find((m) => m.valeur === valeur)?.texte ?? String(valeur ?? '');

/** Les actions du journal (C5), liste blanche des deux cotes. */
export const ACTIONS_JOURNAL = [
    { valeur: 'validation', texte: 'Validation' },
    { valeur: 'remise_a_valider', texte: 'Remise à valider' },
    { valeur: 'signalement', texte: 'Problème signalé' },
    { valeur: 'note', texte: 'Note' },
    { valeur: 'mouvement_stock', texte: 'Mouvement de stock' },
    // Les taches (migration 022) : l'archivage automatique des vieilles
    // taches, et le retour en file d'une tache archivee.
    { valeur: 'archivage_auto', texte: 'Archivage auto' },
    { valeur: 'desarchivage', texte: 'Désarchivage' },
];
export const libelleAction = (valeur) =>
    ACTIONS_JOURNAL.find((a) => a.valeur === valeur)?.texte ?? String(valeur ?? '');

/**
 * Une commande a-t-elle une information de LIVRAISON ? Trois sources, la
 * premiere qui repond gagne : le colis (Chronopost / GLS, statut 'livre'),
 * le statut Colissimo lpc_delivered, la confirmation Colissimo par l'API
 * (livre_confirme_le, migration 011).
 */
export function estLivree(c) {
    return c.colis_etat === 'livre'
        || c.statut === SLUGS_WOO.lpcDelivered
        || Boolean(c.livre_confirme_le);
}

/**
 * LE STATUT CRM.
 *
 * `c` : une ligne de commande enrichie par le serveur —
 *   statut, validee_le, probleme_motif, colis_etat, colis_transporteur,
 *   colis_dernier_code, livre_confirme_le, statut_depuis, expedie_le,
 *   date_commande.
 * Rend { code, texte, ton, badges: [{ texte, ton }], slug, depuis_jours }.
 */
export function calculerStatutCrm(c, maintenant = new Date()) {
    const slug = String(c.statut ?? '').trim();
    const depuis = c.statut_depuis ?? c.date_commande;
    const depuisJours = joursCalendairesDepuis(depuis, maintenant);
    const badges = [];
    const rendre = (code) => ({ ...statutCrm(code), badges, slug, depuis_jours: depuisJours });

    if (!SLUGS_CONNUS.has(slug)) {
        // Deux statuts personnalises affiches « Cancelled » existent sans
        // qu'on ait leurs slugs : ils passent ici, visibles, jamais caches.
        badges.push({ texte: `statut inconnu : ${slug || '(vide)'}`, ton: 'amber' });
        return rendre('en_attente');
    }

    if (slug === SLUGS_WOO.processing) {
        if (c.probleme_motif) badges.push({ texte: 'Problème', ton: 'amber' });
        if (c.validee_le) return rendre('prete');
        // Anterieure a la mise en service : jamais « A valider ».
        return rendre(estAvantMiseEnService(c.date_commande) ? 'ancienne' : 'a_valider');
    }

    if (slug === SLUGS_WOO.lpcDelivered || estLivree(c)) return rendre('terminee');

    if (SLUGS_ENVOYEE.has(slug)) {
        if (slug === SLUGS_WOO.lpcAnomaly) badges.push({ texte: 'Anomalie', ton: 'red' });
        if (c.colis_etat === 'anomalie') badges.push({ texte: 'Anomalie transporteur', ton: 'red' });
        if (c.colis_etat === 'clos') badges.push({ texte: 'Clos par le transporteur', ton: 'red' });
        // Envoyee depuis trop longtemps sans nouvelles : on cesse de
        // l'attendre, mais on le dit.
        const partieDepuis = joursCalendairesDepuis(c.expedie_le ?? depuis, maintenant);
        if (partieDepuis !== null && partieDepuis > JOURS_ENVOYEE_SANS_NOUVELLES) {
            badges.push({ texte: 'non confirmé', ton: 'ink' });
            return rendre('terminee');
        }
        return rendre('envoyee');
    }

    if (slug in JOURS_ATTENTE_MAX) {
        const max = JOURS_ATTENTE_MAX[slug];
        return rendre(depuisJours !== null && depuisJours > max ? 'non_validee' : 'en_attente');
    }

    if (SLUGS_MORTS.has(slug)) return rendre('non_validee');

    // Inatteignable tant que SLUGS_CONNUS et les branches ci-dessus
    // restent alignes ; le repli reste le meme qu'un slug inconnu.
    badges.push({ texte: `statut inconnu : ${slug}`, ton: 'amber' });
    return rendre('en_attente');
}

/**
 * Le colis a-t-il ete SCANNE par le transporteur ? — au sens du lot C2.
 *   Chronopost / GLS : une ligne colis avec un dernier code, ou livree.
 *   Colissimo : le statut est passe a lpc_* (transit, delivered, anomaly).
 * Une commande encore processing n'a jamais ete scannee, par definition.
 */
export function estScannee(c) {
    const slug = String(c.statut ?? '');
    if (slug.startsWith('lpc_')) return true;
    if (c.colis_etat === 'livre' || c.colis_etat === 'anomalie' || c.colis_etat === 'clos') return true;
    return Boolean(c.colis_dernier_code);
}

/**
 * EXPEDITION EN RETARD (C2) : pas encore scannee alors que le jour
 * d'expedition prevu est depasse, delai de grace compris.
 *
 * Rend null quand tout va bien, ou { prevu: 'AAAA-MM-JJ', alerte_le, transporteur }.
 * Ne concerne que ce qui DOIT partir : processing (a valider ou prete),
 * et completed sans scan. Une commande morte, en attente, livree ou
 * deja scannee n'est jamais en retard d'expedition.
 */
export function calculerRetardExpedition(c, maintenant = new Date()) {
    const slug = String(c.statut ?? '');
    const doitPartir = slug === SLUGS_WOO.processing || slug === SLUGS_WOO.completed;
    if (!doitPartir || estScannee(c) || estLivree(c)) return null;
    // Anterieure a la mise en service : le CRM n'a pas l'histoire de cette
    // commande, il ne crie pas au retard.
    if (estAvantMiseEnService(c.date_commande)) return null;

    const transporteur = transporteurDeCommande(c);
    const prevu = jourExpeditionPrevu(c.date_paiement ?? c.date_commande, transporteur);
    if (!prevu) return null;
    const alerte = instantAlerteRetardExpedition(prevu);
    if (!alerte || new Date(maintenant).getTime() < alerte.getTime()) return null;
    return { prevu: prevu.cle, alerte_le: alerte.toISOString(), transporteur };
}

/**
 * Ce que l'ecran doit savoir d'une commande, en un objet : statut CRM,
 * retard d'expedition, badge « A valider avant 14h », jour prevu.
 * C'est CE que le serveur pose sous `crm` sur chaque ligne.
 */
export function enrichirCommande(c, maintenant = new Date()) {
    const transporteur = transporteurDeCommande(c);
    const prevu = jourExpeditionPrevu(c.date_paiement ?? c.date_commande, transporteur);
    const statut = calculerStatutCrm(c, maintenant);
    const retard = calculerRetardExpedition(c, maintenant);
    const avantLimite = statut.code === 'a_valider'
        ? badgeAvantHeureLimite(prevu, transporteur, maintenant)
        : null;
    return {
        code: statut.code,
        texte: statut.texte,
        ton: statut.ton,
        badges: statut.badges,
        slug: statut.slug,
        depuis_jours: statut.depuis_jours,
        transporteur,
        expedition_prevue: prevu?.cle ?? null,
        retard_expedition: retard,
        avant_heure_limite: avantLimite,
        ancienne: estAvantMiseEnService(c.date_commande),
        validee_le: c.validee_le ?? null,
        probleme: c.probleme_motif
            ? { motif: c.probleme_motif, texte: libelleMotifProbleme(c.probleme_motif),
                detail: c.probleme_detail ?? null, le: c.probleme_le ?? null }
            : null,
    };
}

// =====================================================================
// LOT E — le statut d'un COLIS de l'onglet Transporteur.
// =====================================================================

/** Les six statuts d'un colis, dans l'ordre du tri E3 (les retards et
 *  incidents d'abord). `ton` : palette des badges. */
export const STATUTS_COLIS = [
    { code: 'retard_expedition', texte: 'Retard expédition', ton: 'redVif', ordre: 0 },
    { code: 'retard_livraison',  texte: 'Retard livraison',  ton: 'redVif', ordre: 1 },
    { code: 'incident',          texte: 'Incident',          ton: 'red',    ordre: 2 },
    { code: 'pas_expedie',       texte: 'Pas encore expédié', ton: 'gris',  ordre: 3 },
    { code: 'acheminement',      texte: 'En acheminement',   ton: 'blue',   ordre: 3 },
    { code: 'relais',            texte: 'Disponible au point relais', ton: 'amber', ordre: 3 },
    { code: 'livre',             texte: 'Livré',             ton: 'sage',   ordre: 4 },
];
const COLIS_PAR_CODE = new Map(STATUTS_COLIS.map((s) => [s.code, s]));
export const statutColisParCode = (code) => COLIS_PAR_CODE.get(code) ?? COLIS_PAR_CODE.get('acheminement');

/**
 * Les codes transporteur et ce qu'ils veulent dire. Releve du depot
 * (infra/n8n-colis-polling.md, outils/bancs/*-timeline.mjs) :
 *   Chronopost : AB = mis a disposition au point de retrait, D = livre,
 *                TA = pris en charge, DC = en cours de livraison.
 *   GLS : DELIVERED / DELIVEREDPS = livre, NOTDELIVERED / CANCELED / FINAL
 *         = le colis n'arrivera pas comme prevu.
 * LES CODES D'INCIDENT CHRONOPOST (retour expediteur, echec de livraison)
 * NE SONT PAS CONNUS DU DEPOT : la liste est vide et se complete ici des
 * qu'un vrai colis en montre un. Un code absent de toutes les listes vaut
 * « En acheminement », et reste visible brut au survol.
 */
export const CODES_COLIS = {
    chronopost: {
        relais: ['AB'],
        livre: ['D'],
        incident: [], // A COMPLETER : codes de retour / echec de livraison Chronopost
    },
    gls: {
        relais: [],   // aucun statut « en attente au point relais » observe
        livre: ['DELIVERED', 'DELIVEREDPS'],
        incident: ['NOTDELIVERED', 'CANCELED', 'FINAL'],
    },
};

/**
 * Le statut d'un colis de vue_colis, enrichi par le serveur (ligne
 * /api/colis + les colonnes de la commande : statut, date_paiement,
 * date_commande, pays, mode_livraison, transporteur).
 *
 * Rend { code, texte, ton, nature, code_brut, detail } ou `detail` porte
 * ce que le badge doit dire en plus (jour prevu, delai depasse).
 */
export function calculerStatutColis(k, maintenant = new Date()) {
    const transporteur = k.transporteur;
    const codeBrut = k.dernier_code ? String(k.dernier_code).trim().toUpperCase() : null;
    const slug = String(k.statut ?? '');
    const rendre = (code, detail = null) => ({ ...statutColisParCode(code), code_brut: codeBrut, detail });

    // 1. Livre — sert au passage en Terminee, la liste ne l'affiche pas.
    if (k.etat === 'livre' || slug === SLUGS_WOO.lpcDelivered || k.livre_confirme_le) {
        return rendre('livre');
    }

    // 2. Incident : le transporteur a conclu, ou Colissimo signale une anomalie.
    const codes = CODES_COLIS[transporteur] ?? { relais: [], livre: [], incident: [] };
    if (slug === SLUGS_WOO.lpcAnomaly || k.etat === 'anomalie' || k.etat === 'clos'
        || (codeBrut && codes.incident.includes(codeBrut))) {
        return rendre('incident');
    }

    // 3. Pas encore expedie : connu, mais aucun scan. Peut etre en retard.
    const scanne = transporteur === 'colissimo'
        ? slug.startsWith('lpc_')
        : Boolean(codeBrut);
    if (!scanne) {
        const retard = calculerRetardExpedition({
            ...k, colis_etat: k.etat, colis_transporteur: transporteur, colis_dernier_code: k.dernier_code,
        }, maintenant);
        if (retard) return rendre('retard_expedition', { prevu: retard.prevu });
        const prevu = jourExpeditionPrevu(k.date_paiement ?? k.date_commande,
            transporteurDeCommande({ ...k, colis_transporteur: transporteur }));
        return rendre('pas_expedie', prevu ? { prevu: prevu.cle } : null);
    }

    // 4. Point relais.
    if (codeBrut && codes.relais.includes(codeBrut)) return rendre('relais');

    // 5. En acheminement — ou en retard de livraison si le delai est depasse.
    // L'expedition REELLE : le premier webhook completed / lpc_transit
    // (expedie_le). Sans elle (webhook purge a 30 jours), pas de calcul :
    // on ne devine pas un retard.
    const delai = delaiLivraisonMax(transporteur, k.pays);
    const ouvres = joursOuvresDepuis(k.expedie_le, maintenant);
    if (ouvres !== null && ouvres > delai) {
        return rendre('retard_livraison', { delai, ouvres });
    }
    return rendre('acheminement', ouvres !== null ? { delai, ouvres } : null);
}
