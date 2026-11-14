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
    JOURS_RELAIS_ALERTE, JOURS_RELAIS_NON_CONFIRME,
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

/**
 * REGLE STOCK / STATUT (lot UX + stock, 29/09/2026, partie 0).
 *
 * Une commande « Non validée » (failed, cancelled, refunded, attente
 * expiree) ou « En attente » (on-hold, pending, wait-transfert) n'a
 * JAMAIS de mouvement de stock : rien n'est parti, rien ne part. Le
 * panneau Modifier n'ecrit que la note ; un renvoi n'ecrit pas de
 * mouvement ; le serveur refuse ce que l'ecran n'aurait pas du proposer.
 * SEULE EXCEPTION : « Retour revendable » (+), qui rend de la fleur au
 * stock — une commande remboursee (refunded) est justement le cas normal
 * d'un retour. Et la contre-passation, qui ne fait qu'annuler.
 */
export const STATUTS_CRM_SANS_STOCK = new Set(['non_validee', 'en_attente']);
export const stockAutorise = (code) => !STATUTS_CRM_SANS_STOCK.has(code);
/** Le message court, le meme a l'ecran et dans la reponse du serveur. */
export const messageNoteSeule = (code) =>
    `Commande ${code === 'en_attente' ? 'en attente' : 'non validée'} : note seule, stock inchangé`;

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
    // Partie 0 (29/09/2026) : une commande qui a des mouvements SAV et
    // passe « Non validée » apres coup, ou une note ecrite « En attente »
    // sur une commande devenue payee. Le motif porte la cle de l'alerte
    // (commande_annulee:<id>, note_a_reporter:<note>, ignoree:<cle>).
    { valeur: 'alerte_stock', texte: 'Alerte stock' },
    // Partie 4 : la reception d'un retour confirmee par Jay, avec le
    // revendable par produit (les mouvements + suivent, journalises a part).
    { valeur: 'retour_recu', texte: 'Retour reçu' },
    // Partie B (05/10/2026) : le clic « Retiré » sur un colis au point
    // relais (GLS, Colissimo), et l'archivage de la tache « Colis non
    // retiré » passe par archivage_auto, motif colis_retire.
    { valeur: 'colis_retire', texte: 'Colis retiré' },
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
        || Boolean(c.livre_confirme_le)
        // Le code du transporteur dit livre (RI, D) meme si n8n n'a pas
        // encore bascule la ligne colis : l'ecran n'attend pas la base.
        || codeDitLivre(c.colis_transporteur, c.colis_dernier_code);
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

    // Au point relais (partie B) : pas livre tant que le client n'a pas
    // retire — Envoyee, avec le badge « Au relais · X j » (rouge au-dela
    // du seuil). Vaut pour lpc_delivered aussi : chez Colissimo, livre sur
    // une commande Point relais = depose au relais.
    if (c.colis_etat === 'relais' && (SLUGS_ENVOYEE.has(slug) || slug === SLUGS_WOO.lpcDelivered)) {
        const jours = c.colis_relais_jours ?? joursCalendairesDepuis(c.colis_relais_depuis, maintenant) ?? 0;
        badges.push({ texte: `Au relais · ${jours} j`, ton: jours > JOURS_RELAIS_ALERTE ? 'redVif' : 'amber' });
        return rendre('envoyee');
    }

    if (slug === SLUGS_WOO.lpcDelivered || estLivree(c)) {
        // Tenu pour retire apres JOURS_RELAIS_NON_CONFIRME jours au relais sans retrait connu.
        if (c.colis_non_confirme) badges.push({ texte: 'non confirmé', ton: 'ink' });
        return rendre('terminee');
    }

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
    // DC = « en cours de preparation chez l'expediteur » : le colis a un
    // code mais n'est pas parti. Il compte comme sans scan.
    if (codeDitNonScanne(c.colis_transporteur, c.colis_dernier_code)) return false;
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
    { code: 'pas_expedie',       texte: 'Pas expédié',       ton: 'gris',   ordre: 3 },
    { code: 'acheminement',      texte: 'En acheminement',   ton: 'blue',   ordre: 3 },
    { code: 'relais',            texte: 'Au point relais',   ton: 'amber',  ordre: 3 },
    { code: 'livre',             texte: 'Livré',             ton: 'sage',   ordre: 4 },
];
const COLIS_PAR_CODE = new Map(STATUTS_COLIS.map((s) => [s.code, s]));
export const statutColisParCode = (code) => COLIS_PAR_CODE.get(code) ?? COLIS_PAR_CODE.get('acheminement');

/**
 * Les codes transporteur et ce qu'ils veulent dire.
 *
 * CHRONOPOST — inventaire REEL de la base (colis.dernier_code), releve par
 * Karol le 24/09/2026, qui corrige le releve initial (DC n'est pas « en
 * cours de livraison », TA n'est pas « pris en charge ») :
 *   D   Livraison effectuee                                  livre
 *   RI  Colis remis au destinataire au point de retrait      LIVRE aussi
 *       (453474 : RI depuis le 22/09, jamais passe livre, donc jamais
 *       Terminee ni appel de bienvenue — c'est le cas qui a tout revele)
 *   AB  Mis a disposition au point de retrait                relais
 *   DC  Colis en cours de preparation chez l'expediteur     PAS ENCORE
 *       EXPEDIE : compte comme un colis sans scan pour « Expedition en
 *       retard »
 *   SM  Destinataire informe par SMS ou mail                 NOTIFICATION,
 *       pas un etat : n8n ne doit jamais l'ecrire en dernier_code (voir
 *       infra/n8n-colis-polling.md, correctif du 24/09/2026) ; s'il y est
 *       deja, l'ecran ne sait rien de plus qu'« en acheminement »
 *   A2  Colis retarde a l'agence de distribution             incident
 *   CR  Colis retarde durant l'acheminement                  incident
 *       (453341, releve prod du 24/09 au soir)
 *   NA  Echec de livraison, en attente d'instructions        incident
 *   AN  Remise du colis annulee par l'expediteur             incident
 *   FI  Fin d'instance (non retire, retour)                  incident
 *   SC, O, TA, TS, RB, CL, I                                 en acheminement
 *       (tri, acheminement, en cours de livraison — domicile ou point de
 *       retrait —, instruction recue, en attente)
 * GLS (releve prod du 24/09/2026) :
 *   DELIVERED / DELIVEREDPS                                  livre
 *   NOTDELIVERED / CANCELED / FINAL                          incident
 *   PREADVICE  etiquette creee, colis pas encore scanne     PAS ENCORE
 *              par GLS (10 colis, certains depuis le 21/09)  EXPEDIE, comme DC
 *   INTRANSIT / INDELIVERY                                   en acheminement
 *
 * Un code absent de toutes les listes vaut « En acheminement », et reste
 * visible brut au survol. Pour lister ce qui n'est pas classe, tous
 * transporteurs, dans DBeaver : voir infra/n8n-colis-polling.md,
 * « Codes non classes ».
 */
export const CODES_COLIS = {
    chronopost: {
        relais: ['AB'],
        livre: ['D', 'RI'],
        incident: ['A2', 'CR', 'NA', 'AN', 'FI'],
        non_scanne: ['DC'],
        notification: ['SM'],
        acheminement: ['SC', 'O', 'TA', 'TS', 'RB', 'CL', 'I'],
    },
    gls: {
        // DELIVEREDPS = depose au point relais (05/10/2026, partie B ;
        // REGLE confirmee le 25/10/2026 : on ne sait pas si c'est le depot
        // ou le retrait, on le tient pour le depot) : ce n'est plus
        // « livre » mais « au relais », jusqu'au clic « Retiré » de Jay —
        // le SEUL retrait GLS connu, et le seul declencheur de l'appel de
        // bienvenue (migration 032). Apres JOURS_RELAIS_NON_CONFIRME jours
        // sans clic : « non confirmé », toujours sans date de livraison.
        // Si GLS envoie DELIVERED apres DELIVEREDPS au retrait, le polling
        // ne le voit pas (il s'arrete a DELIVEREDPS, ligne livre).
        relais: ['DELIVEREDPS'],
        livre: ['DELIVERED'],
        incident: ['NOTDELIVERED', 'CANCELED', 'FINAL'],
        non_scanne: ['PREADVICE'],
        notification: [],
        acheminement: ['INTRANSIT', 'INDELIVERY'],
    },
    // COLISSIMO (migration 029, 05/10/2026) : la ligne colis est posee par
    // le rattrapage depuis la timeline (timelineCompany). C'est l'ETAT de
    // la ligne (livre / anomalie / clos) qui tranche, pas le code : les
    // codes d'evenement Colissimo ne sont pas inventories dans la base.
    // dernier_code porte le dernier evenement, pour le survol et pour dire
    // « scanne ». Les listes restent vides tant qu'un releve prod ne les a
    // pas remplies — un code absent vaut « en acheminement ».
    //
    // PCHMQT N'EST PAS UN SCAN (14/11/2026, commande 460849). Libelle reel
    // en base : « Votre Colissimo va bientot nous etre confie ! Il est en
    // cours de preparation » — c'est l'ANNONCE, posee par La Poste a la
    // creation de l'etiquette (meme minute que le passage en completed).
    // Le colis n'a pas encore ete remis. 460849 : etiquette le 04/11 08:21,
    // depot au point postal le 07/11 (lpc_transit a 10:47) ; entre les deux
    // le CRM le disait « En acheminement » parce que tout code Colissimo
    // valait scan, et la « Retard expedition » n'est jamais sortie.
    // Releve prod du 14/11/2026 : 35 lignes colis en dernier_code PCHMQT,
    // et colis.expedie_le (premier evenement = PCHMQT) precede le premier
    // lpc_transit de 22 h 36 en mediane sur 358 colis : lpc_transit, lui,
    // suit bien la remise a La Poste.
    colissimo: {
        relais: [],
        livre: [],
        incident: [],
        non_scanne: ['PCHMQT'],
        notification: [],
        acheminement: [],
    },
};
const CODES_VIDES = { relais: [], livre: [], incident: [], non_scanne: [], notification: [], acheminement: [] };
const codesDe = (transporteur) => CODES_COLIS[transporteur] ?? CODES_VIDES;
const codeNormalise = (code) => (code ? String(code).trim().toUpperCase() : null);

/** Le dernier code transporteur dit-il « livre » (D, RI, DELIVERED...) ? */
export function codeDitLivre(transporteur, code) {
    const c = codeNormalise(code);
    return c !== null && codesDe(transporteur).livre.includes(c);
}

/** Le dernier code dit-il « pas encore parti » (DC) ? */
export function codeDitNonScanne(transporteur, code) {
    const c = codeNormalise(code);
    return c !== null && codesDe(transporteur).non_scanne.includes(c);
}

/**
 * PLUSIEURS NUMEROS DE SUIVI (partie 5, 29/09/2026). Une commande peut
 * avoir plusieurs lignes `colis` — etiquette reimprimee (457103 :
 * XS485343628FR jamais scanne, XS485344668FR livre). Le statut CRM et
 * l'onglet Transporteur prennent le MEILLEUR etat de tous ses colis :
 *   livre > relais > acheminement > incident > pas scanne
 * — un numero jamais scanne alors qu'un autre l'est n'est pas un retard.
 * L'incident passe apres l'acheminement : quand une etiquette a ete
 * reimprimee, c'est le colis qui bouge qui compte, pas le fantome.
 *
 * `k` : une ligne colis { transporteur, statut (etat), dernier_code }.
 * Rend le rang (0 = le meilleur).
 */
export function rangColis(k) {
    if (!k) return 99;
    const t = k.transporteur;
    const code = codeNormalise(k.dernier_code);
    const etat = k.statut ?? k.etat ?? null;
    if (etat === 'livre' || codeDitLivre(t, code)) return 0;
    if (etat === 'relais' || (code !== null && codesDe(t).relais.includes(code))) return 1;
    if (etat === 'anomalie' || etat === 'clos' || (code !== null && codesDe(t).incident.includes(code))) return 3;
    if (code === null || codeDitNonScanne(t, code)) return 4;
    return 2;   // acheminement, notification, code inconnu : ca bouge
}

/** Le meilleur colis d'une liste (rangColis), null si la liste est vide.
 *  A rang egal, le plus recemment mis a jour. */
export function meilleurColis(liste) {
    let meilleur = null;
    for (const k of liste ?? []) {
        if (meilleur === null) { meilleur = k; continue; }
        const r = rangColis(k) - rangColis(meilleur);
        if (r < 0 || (r === 0 && new Date(k.maj_le ?? k.dernier_evenement_le ?? 0) > new Date(meilleur.maj_le ?? meilleur.dernier_evenement_le ?? 0))) {
            meilleur = k;
        }
    }
    return meilleur;
}

/**
 * LE POINT RELAIS (05/10/2026, partie B). Situe une ligne `colis` (la
 * TABLE, pas la vue) : depose au relais ? retire ? tenu pour retire ?
 *   Chronopost : AB = depose (date de l'evenement), RI = retire, D = livre
 *                (domicile). Source : l'inventaire des codes du 24/09
 *                (ci-dessus, CODES_COLIS).
 *   GLS        : DELIVEREDPS = depose au point relais (livre_le, que le
 *                polling pose), DELIVERED = remis. REGLE du 25/10/2026
 *                (Karol) : on ne sait pas si DELIVEREDPS est le depot ou le
 *                retrait, on le tient pour le DEPOT, et le retrait GLS
 *                n'est connu QUE par le clic « Retiré » de Jay (retire_le).
 *                Sans clic, aucune date de livraison, meme « tenu pour
 *                retire » apres JOURS_RELAIS_NON_CONFIRME jours : l'appel
 *                de bienvenue part au clic, jamais a DELIVEREDPS (migration
 *                032). Voir infra/n8n-colis-polling.md.
 *   Colissimo  : livre (ligne, lpc_delivered ou confirmation) EST LE
 *                RETRAIT — verifie par Karol sur trois colis reels le
 *                05/10/2026 (laposte.fr : « Votre Colissimo a ete retire »).
 *                Le depot est l'evenement « vous attend dans votre point
 *                de retrait », que le rattrapage ecrit dans
 *                colis.relais_depuis (migration 031). Jamais 'relais' sur
 *                un colis livre.
 * MEME REGLE QUE vue_colis (migrations 030 et 031), ecrite deux fois a
 * dessein : le statut CRM lit la table colis (SQL_COLONNES_STATUT_CRM), la
 * tache de livraison n8n lit la vue. Les deux doivent dire la meme chose.
 *
 * Options : modeRelais (commande point relais), statutWoo, livreConfirmeLe,
 * livreWebhookLe (la date du webhook lpc_delivered : statut_depuis quand
 * la commande est lpc_delivered), maintenant.
 * Rend { etat, relais_depuis, relais_jours, alerte, non_confirme, retire_le, livre_le }.
 *   etat : 'relais' | 'livre' | le statut de la ligne (en_cours, anomalie, clos)
 *   retire_le : le retrait CONNU, toutes sources (clic de Jay, RI, livre
 *               Colissimo sur une commande relais)
 */
export function situerColis(k, { modeRelais = false, statutWoo = null, livreConfirmeLe = null, livreWebhookLe = null, maintenant = new Date() } = {}) {
    const t = k.transporteur;
    const code = codeNormalise(k.dernier_code);
    const statut = k.statut ?? k.etat ?? null;
    const retire = k.retire_le ?? null;
    let depose = null;
    if (t === 'chronopost' && code !== null && codesDe(t).relais.includes(code)) {
        depose = k.dernier_evenement_le ?? k.maj_le ?? null;
    } else if (t === 'gls' && code !== null && codesDe(t).relais.includes(code)) {
        depose = k.livre_le ?? k.dernier_evenement_le ?? k.maj_le ?? null;
    } else if (t === 'colissimo') {
        depose = k.relais_depuis ?? null;
    }
    const base = { relais_depuis: depose, relais_jours: null, alerte: false, non_confirme: false, retire_le: retire };
    if (retire) return { ...base, etat: 'livre', livre_le: retire };
    if (t === 'chronopost' && codeDitLivre(t, code)) {
        const quand = k.livre_le ?? k.dernier_evenement_le ?? null;
        return { ...base, etat: 'livre', livre_le: quand, retire_le: code === 'RI' ? quand : null };
    }
    if (t === 'colissimo'
        && (statut === 'livre'
            || (statut === 'en_cours' && (statutWoo === SLUGS_WOO.lpcDelivered || Boolean(livreConfirmeLe))))) {
        // Livre : la ligne (rattrapage, date de la timeline), ou le plugin
        // sur une ligne encore en_cours (confirmation, sinon la date du
        // webhook lpc_delivered — `livreWebhookLe`, comme livre_webhook
        // dans la vue). Jamais une ligne close ni en anomalie. Sur une
        // commande relais, c'est le retrait.
        const quand = k.livre_le ?? livreConfirmeLe ?? livreWebhookLe ?? k.maj_le ?? null;
        return { ...base, etat: 'livre', livre_le: quand, retire_le: (modeRelais || depose) ? quand : null };
    }
    if (depose) {
        const jours = joursCalendairesDepuis(depose, maintenant) ?? 0;
        if (jours > JOURS_RELAIS_NON_CONFIRME) {
            // GLS (25/10/2026, migration 032) : le retrait n'est connu que
            // par le clic « Retiré » — « tenu pour retire » ne donne AUCUNE
            // date de livraison, jamais celle du DELIVEREDPS (le depot).
            return { ...base, relais_jours: jours, etat: 'livre', non_confirme: true,
                     livre_le: t === 'gls' ? null : depose };
        }
        return { ...base, relais_jours: jours, alerte: jours > JOURS_RELAIS_ALERTE, etat: 'relais', livre_le: null };
    }
    return { ...base, etat: statut, livre_le: k.livre_le ?? null };
}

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

    const codes = codesDe(transporteur);

    // 0. Au point relais (partie B) : la vue le dit (etat 'relais', avec
    //    relais_depuis). « depuis X j », rouge au-dela du seuil. La vue ne
    //    dit jamais 'relais' sur un colis livre : chez Colissimo, livre /
    //    lpc_delivered EST le retrait (031).
    if (k.etat === 'relais') {
        const jours = joursCalendairesDepuis(k.relais_depuis, maintenant) ?? 0;
        return rendre('relais', { jours, alerte: jours > JOURS_RELAIS_ALERTE, depuis: k.relais_depuis });
    }

    // 1. Livre — sert au passage en Terminee, la liste ne l'affiche pas.
    //    Le code livre (D, RI) suffit, meme si la ligne colis est encore
    //    en_cours : c'est le cas RI du 24/09/2026.
    if (k.etat === 'livre' || slug === SLUGS_WOO.lpcDelivered || k.livre_confirme_le
        || (codeBrut && codes.livre.includes(codeBrut))) {
        return rendre('livre');
    }

    // 2. Incident : le transporteur a conclu, ou Colissimo signale une anomalie.
    if (slug === SLUGS_WOO.lpcAnomaly || k.etat === 'anomalie' || k.etat === 'clos'
        || (codeBrut && codes.incident.includes(codeBrut))) {
        return rendre('incident');
    }

    // 3. Pas encore expedie : connu, mais aucun scan — ou un DC, « en
    //    preparation chez l'expediteur », qui vaut pas de scan. Peut etre
    //    en retard.
    // Colissimo (029) : le statut lpc_* du plugin, OU un evenement de la
    // timeline pose par le rattrapage sur la ligne colis (dernier_code) —
    // sauf l'annonce PCHMQT (14/11/2026, voir CODES_COLIS.colissimo) : une
    // commande completed dont le seul evenement est l'annonce n'est PAS
    // partie, et doit pouvoir passer en « Retard expedition ».
    const codeEstUnScan = Boolean(codeBrut) && !codes.non_scanne.includes(codeBrut);
    const scanne = transporteur === 'colissimo'
        ? slug.startsWith('lpc_') || codeEstUnScan
        : codeEstUnScan;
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
