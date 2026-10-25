// La configuration METIER de l'expedition et de la livraison, en un seul
// fichier — brief du 24/09/2026 (lots C et E).
//
// PARTAGE ENTRE LE SERVEUR ET L'APPLI, comme mouvements-stock.js. Tout ce
// qui dit « quand un colis aurait du partir » ou « quand il aurait du
// arriver » se lit et se change ICI, et nulle part ailleurs. Les valeurs
// viennent de Karol ; aucune n'est inventee.
//
// TOUT EST EN HEURE DE PARIS. Les dates de la base sont des timestamptz —
// des instants — et une heure limite « 14h00 » n'a de sens que dans un
// fuseau. Les fonctions de calendrier convertissent donc vers Paris avant
// de raisonner, avec Intl (fourni par Node et par Chrome), jamais avec
// getHours() qui rendrait l'heure du poste ou du conteneur (UTC sur le VPS).
//
// =====================================================================
// 1. HEURE LIMITE D'EXPEDITION (heure de Paris)
//   - lundi a vendredi : payee avant 14h00 -> part le jour meme, sinon le
//     jour d'expedition suivant ;
//   - samedi : depart seulement si payee avant 10h00, et UNIQUEMENT
//     Colissimo (pas de ramassage Chronopost ni GLS le samedi) ;
//   - dimanche : aucun depart.
//   Les jours feries sont IGNORES (decision du brief) : un colis paye le
//   13 juillet a 13h est attendu le 14. Le jour ou ca gene, la liste des
//   feries se met ici.
// =====================================================================
export const HEURE_LIMITE_SEMAINE = { heure: 14, minute: 0 };
export const HEURE_LIMITE_SAMEDI = { heure: 10, minute: 0 };
export const TRANSPORTEURS_SAMEDI = ['colissimo'];

// =====================================================================
// 2. DELAI DE GRACE AVANT « EXPEDITION EN RETARD »
//   Le lendemain du jour d'expedition prevu, a 12h00. Le suivi Chronopost
//   ne tourne que de 9h a 19h et un premier scan peut arriver dans la nuit :
//   alerter a minuit crierait au loup sur des colis partis.
// =====================================================================
export const GRACE_RETARD_EXPEDITION = { lendemain: true, heure: 12, minute: 0 };

// =====================================================================
// 3. DELAIS DE LIVRAISON MAXIMUM, en jours OUVRES (lundi-vendredi) depuis
//    l'expedition REELLE. Pays en ISO-2 (commandes.pays). « Autre Europe »
//    et tout pays absent du tableau : DELAI_LIVRAISON_DEFAUT.
// =====================================================================
export const DELAIS_LIVRAISON = {
    chronopost: { FR: 1, BE: 4 },
    colissimo:  { FR: 3, BE: 4 },
    gls:        { FR: 2, BE: 5 },
};
export const DELAI_LIVRAISON_DEFAUT = 5;

// =====================================================================
// 4. AUTRES SEUILS DU STATUT CRM (lot C1)
// =====================================================================
/** Envoyee depuis plus de N jours sans aucune information de livraison :
 *  Terminee, avec le badge « non confirme ». Le polling Chronopost s'arrete
 *  a 21 jours (n8n-colis-polling.md) : au-dela, rien ne viendra plus. */
export const JOURS_ENVOYEE_SANS_NOUVELLES = 21;
/** on-hold / pending : En attente jusqu'a N jours calendaires, Non validee
 *  ensuite. wait-transfert (virement) : idem avec son propre seuil. */
export const JOURS_ATTENTE_MAX = { 'on-hold': 2, pending: 2, 'wait-transfert': 5 };

// =====================================================================
// 4 bis. LE POINT RELAIS (lot Transporteur du 05/10/2026, partie B)
// =====================================================================
/** Un colis depose au point relais (Chronopost AB, GLS DELIVEREDPS,
 *  Colissimo « vous attend dans votre point de retrait » lu dans la
 *  timeline) et pas encore retire : « depuis X j », en ROUGE au-dela de ce
 *  seuil (jours calendaires). C'est aussi le seuil de la tache « Colis non
 *  retiré » de la File du jour (Chronopost seulement — c'est le seul dont
 *  le polling dit le retrait, code RI). */
export const JOURS_RELAIS_ALERTE = 3;
/** Au-dela, sans retrait connu (RI, livre Colissimo, ou le clic « Retiré »
 *  de Jay), le colis est tenu pour retire : la commande passe Terminee avec
 *  le badge « non confirmé » ; l'appel de bienvenue ne part pas (livre_le
 *  trop ancien — et pour GLS, livre_le NULL sans clic, migration 032 : le
 *  retrait GLS n'est connu que par le clic). 14 jours = le delai de garde
 *  reel en relais commercant Colissimo (5 j en consigne Pickup — on ne sait
 *  pas distinguer les deux). Meme valeur dans vue_colis (migrations 031 /
 *  032). Le rattrapage Colissimo n8n cesse d'interroger un colis 16 jours
 *  apres son depot (14 + 2 de marge, correctif du 25/10/2026 dans
 *  infra/n8n-colissimo-rattrapage.md) : valeur ecrite en dur dans son SQL,
 *  n8n ne lit pas ce fichier. */
export const JOURS_RELAIS_NON_CONFIRME = 14;

export const ZONE = 'Europe/Paris';

// =====================================================================
// 5. MISE EN SERVICE DU CYCLE DE VALIDATION (fix du 24/09/2026)
//   Le CRM ne connait pas l'histoire complete des commandes anterieures a
//   la refonte : les statuts Woo n'y sont pas fiables (voir le diagnostic
//   du 24/09, branche fix/statuts-mise-en-service). Une commande dont
//   date_commande est ANTERIEURE a cet instant n'est jamais « A valider »
//   ni « Expedition en retard » : pas de boutons, pas de file du jour, pas
//   de compteur rouge. Une ancienne encore en processing s'affiche
//   « Ancienne ». Les autres statuts CRM restent calcules normalement.
//   Minuit heure de Paris — la date est un jour de Jay, pas un instant UTC.
// =====================================================================
export const MISE_EN_SERVICE = { annee: 2026, mois: 9, jour: 24 };

// =====================================================================
// 6. ARCHIVAGE DES VIEILLES TACHES (migration 022)
//   Une tache encore « a faire » plus vieille que ce seuil (jours
//   calendaires depuis cree_le) est archivee : statut `archivee`, hors de
//   la file du jour et des compteurs, visible dans l'onglet Historique,
//   desarchivable d'un clic. JAMAIS a_completer : c'est la priorite de la
//   direction, elle attend Jay aussi longtemps qu'il faut.
//   Ces seuils sont RECOPIES dans db/migrations/022-archivage-taches.sql :
//   du SQL ne peut pas lire ce fichier. Les changer ici sans y toucher
//   changerait l'appli sans changer la migration deja jouee, ce qui est
//   normal — la migration est un geste unique, ceci sert a l'archivage
//   futur (route serveur) et a l'ecran.
// =====================================================================
export const JOURS_ARCHIVAGE_TACHES = { appeler_nouveau: 14, rappeler: 7 };

// ---------------------------------------------------------------------
// Outils de calendrier, heure de Paris.
// ---------------------------------------------------------------------

const JOURS_EN = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
let formateur;
function lireFormateur() {
    if (!formateur) {
        formateur = new Intl.DateTimeFormat('en-US', {
            timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
        });
    }
    return formateur;
}

/**
 * Un instant -> ses composantes en heure de Paris :
 * { annee, mois (1-12), jour, heure, minute, jourSemaine (0 = dimanche) }.
 * Rend null pour une date absente ou illisible.
 */
export function partiesParis(date) {
    if (date === null || date === undefined) return null;
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return null;
    const p = {};
    for (const { type, value } of lireFormateur().formatToParts(d)) {
        if (type === 'year') p.annee = Number(value);
        else if (type === 'month') p.mois = Number(value);
        else if (type === 'day') p.jour = Number(value);
        else if (type === 'hour') p.heure = Number(value) % 24;
        else if (type === 'minute') p.minute = Number(value);
        else if (type === 'weekday') p.jourSemaine = JOURS_EN[value] ?? 0;
    }
    return p;
}

const mur = (p) => Date.UTC(p.annee, p.mois - 1, p.jour, p.heure ?? 0, p.minute ?? 0);

/**
 * L'instant qui correspond a une heure « murale » de Paris.
 * Deux passes : la premiere lit le decalage a cet instant, la seconde le
 * corrige si l'on tombe sur un changement d'heure.
 */
export function instantParis(annee, mois, jour, heure = 0, minute = 0) {
    const voulu = Date.UTC(annee, mois - 1, jour, heure, minute);
    let d = new Date(voulu);
    for (let i = 0; i < 2; i += 1) {
        const decalage = mur(partiesParis(d)) - d.getTime();
        d = new Date(voulu - decalage);
    }
    return d;
}

/** 'AAAA-MM-JJ' d'une composante Paris — la cle de jour. */
export const cleJourParis = (p) => (p
    ? `${p.annee}-${String(p.mois).padStart(2, '0')}-${String(p.jour).padStart(2, '0')}`
    : null);

/** Le jour de Paris d'un instant, en 'AAAA-MM-JJ'. */
export const jourParis = (date) => cleJourParis(partiesParis(date));

/** Le jour suivant d'une composante { annee, mois, jour } (calendrier UTC
 *  sur des jours, donc sans piege de changement d'heure). */
function jourSuivant(p) {
    const d = new Date(Date.UTC(p.annee, p.mois - 1, p.jour + 1));
    return { annee: d.getUTCFullYear(), mois: d.getUTCMonth() + 1, jour: d.getUTCDate(),
             jourSemaine: d.getUTCDay() };
}

/** L'heure limite d'un jour donne pour un transporteur, ou null si aucun
 *  depart ce jour-la. */
export function heureLimite(jourSemaine, transporteur) {
    if (jourSemaine >= 1 && jourSemaine <= 5) return HEURE_LIMITE_SEMAINE;
    if (jourSemaine === 6 && TRANSPORTEURS_SAMEDI.includes(transporteur)) return HEURE_LIMITE_SAMEDI;
    return null;
}

/**
 * LE JOUR D'EXPEDITION PREVU d'une commande, depuis sa date de paiement
 * (a defaut, sa date de commande) et son transporteur.
 *
 * Rend { cle: 'AAAA-MM-JJ', annee, mois, jour, jourSemaine } ou null si
 * la date manque. Un transporteur inconnu (null) est traite comme un
 * transporteur SANS ramassage du samedi : c'est le cas prudent, il
 * repousse la prevision plutot que de crier au loup.
 */
export function jourExpeditionPrevu(datePaiement, transporteur) {
    const p = partiesParis(datePaiement);
    if (!p) return null;
    let candidat = { annee: p.annee, mois: p.mois, jour: p.jour, jourSemaine: p.jourSemaine };
    let memeJour = true;
    // 8 tours au plus : un dimanche suivi d'un samedi non Colissimo se
    // resout en moins d'une semaine.
    for (let i = 0; i < 8; i += 1) {
        const limite = heureLimite(candidat.jourSemaine, transporteur);
        if (limite) {
            const avantLimite = !memeJour
                || p.heure < limite.heure
                || (p.heure === limite.heure && p.minute < limite.minute);
            if (avantLimite) {
                return { ...candidat, cle: cleJourParis(candidat) };
            }
        }
        candidat = jourSuivant(candidat);
        memeJour = false;
    }
    return null;
}

/**
 * L'instant a partir duquel une expedition non scannee est EN RETARD :
 * le lendemain du jour prevu, a l'heure de grace (12h00 Paris).
 */
export function instantAlerteRetardExpedition(prevu) {
    if (!prevu) return null;
    const j = GRACE_RETARD_EXPEDITION.lendemain ? jourSuivant(prevu) : prevu;
    return instantParis(j.annee, j.mois, j.jour,
        GRACE_RETARD_EXPEDITION.heure, GRACE_RETARD_EXPEDITION.minute);
}

/**
 * Le badge « A valider avant 14h » (ou « avant 10h » le samedi) : quand
 * l'expedition est prevue AUJOURD'HUI et que l'heure limite n'est pas
 * passee. Rend le texte, ou null.
 */
export function badgeAvantHeureLimite(prevu, transporteur, maintenant = new Date()) {
    if (!prevu) return null;
    const p = partiesParis(maintenant);
    if (cleJourParis(p) !== prevu.cle) return null;
    const limite = heureLimite(p.jourSemaine, transporteur);
    if (!limite) return null;
    const avant = p.heure < limite.heure || (p.heure === limite.heure && p.minute < limite.minute);
    if (!avant) return null;
    return `À valider avant ${limite.heure}h${limite.minute ? String(limite.minute).padStart(2, '0') : ''}`;
}

/** Le delai de livraison maximum, en jours ouvres, pour un transporteur et
 *  un pays ISO-2. Tout ce qui n'est pas dans le tableau vaut le defaut. */
export function delaiLivraisonMax(transporteur, pays) {
    const t = DELAIS_LIVRAISON[transporteur];
    const code = String(pays ?? '').trim().toUpperCase();
    return t?.[code] ?? DELAI_LIVRAISON_DEFAUT;
}

/**
 * Le nombre de jours OUVRES (lundi-vendredi, jours de Paris) ecoules
 * STRICTEMENT APRES le jour de `depuis`, jusqu'au jour de `jusqua` inclus.
 * Expedie vendredi, regarde lundi : 1. Expedie lundi, regarde jeudi : 3.
 * Rend null si l'une des dates manque.
 */
export function joursOuvresDepuis(depuis, jusqua = new Date()) {
    const a = partiesParis(depuis);
    const b = partiesParis(jusqua);
    if (!a || !b) return null;
    let courant = { annee: a.annee, mois: a.mois, jour: a.jour, jourSemaine: a.jourSemaine };
    const fin = mur({ ...b, heure: 0, minute: 0 });
    let n = 0;
    // 400 tours au plus : au-dela d'un an, la question ne se pose plus.
    for (let i = 0; i < 400; i += 1) {
        courant = jourSuivant(courant);
        if (mur({ ...courant, heure: 0, minute: 0 }) > fin) break;
        if (courant.jourSemaine >= 1 && courant.jourSemaine <= 5) n += 1;
    }
    return n;
}

/** Jours calendaires entiers ecoules entre deux instants (>= 0). */
export function joursCalendairesDepuis(depuis, jusqua = new Date()) {
    if (!depuis) return null;
    const ms = new Date(jusqua).getTime() - new Date(depuis).getTime();
    if (!Number.isFinite(ms)) return null;
    return Math.max(0, Math.floor(ms / 86_400_000));
}

/**
 * La commande est-elle ANTERIEURE a la mise en service du cycle de
 * validation ? Compare le jour de Paris de date_commande a MISE_EN_SERVICE.
 * Une date absente ou illisible est traitee comme ancienne : on ne fait pas
 * valider ce qu'on ne sait pas dater.
 */
export function estAvantMiseEnService(dateCommande) {
    const p = partiesParis(dateCommande);
    if (!p) return true;
    const cle = cleJourParis(p);
    const seuil = cleJourParis(MISE_EN_SERVICE);
    return cle < seuil;
}
