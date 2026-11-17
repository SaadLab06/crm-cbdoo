// Le seul endroit du front qui parle au serveur.
//
// Toutes les URL sont RELATIVES — « /api/... » — jamais absolues. Une seule
// origine sert l'appli et l'API : pas de CORS, et le meme code fonctionne en
// developpement, ou Vite renvoie /api vers le port 3000 (voir vite.config.js).
//
// Le cookie de session est HttpOnly : le JavaScript ne peut pas le lire, et
// n'a pas a le faire. Le navigateur l'envoie tout seul avec chaque requete de
// meme origine. Rien a gerer ici.

/** Levee quand le serveur repond 401 : la session est absente ou expiree. */
export class SessionExpiree extends Error {
    constructor() {
        super('session expiree');
        this.name = 'SessionExpiree';
    }
}

/**
 * Appelle l'API et rend le JSON.
 *
 * Un 401 devient une SessionExpiree, que l'appli traite en un seul endroit —
 * App.jsx — en renvoyant Jay a l'ecran de connexion. Sans ca, chaque ecran de
 * l'etape 1 devrait penser a gerer le cas.
 */
export async function appelerApi(chemin, options = {}) {
    const aUnCorps = options.corps !== undefined;
    const reponse = await fetch(chemin, {
        headers: aUnCorps ? { 'Content-Type': 'application/json' } : undefined,
        method: options.methode ?? 'GET',
        body: aUnCorps ? JSON.stringify(options.corps) : undefined,
    });

    if (reponse.status === 401) throw new SessionExpiree();

    // Le serveur repond toujours en JSON sous /api, y compris pour ses
    // erreurs : le repli sur index.html ne s'applique qu'aux autres chemins.
    const donnees = await reponse.json().catch(() => ({}));

    if (!reponse.ok) {
        const err = new Error(donnees.erreur ?? `erreur ${reponse.status}`);
        // On attache la reponse complete : sans ca, un conflit d'unicite
        // perdrait `conflit`, donc l'identifiant de la fiche qui detient deja
        // l'adresse — precisement l'information utile.
        err.statut = reponse.status;
        err.donnees = donnees;
        throw err;
    }
    return donnees;
}

/** Etat de la session. Ne touche pas a la base : repond meme base a terre. */
export const lireSession = () => appelerApi('/api/session');

export const seConnecter = (motDePasse) =>
    appelerApi('/api/login', { methode: 'POST', corps: { motDePasse } });

export const seDeconnecter = () =>
    appelerApi('/api/logout', { methode: 'POST' });

export const lireSante = () => appelerApi('/api/sante');

/**
 * Compteurs et dates, regroupes par ecran. AUCUNE DONNEE METIER.
 * Sert uniquement a comparer : voir pouls.js. Repond 503 base a terre, et le
 * sondage garde alors son dernier pouls connu.
 */
export const lirePouls = () => appelerApi('/api/pouls');

/**
 * Recherche clients — nom, e-mail, telephone, numero de commande.
 *
 * encodeURIComponent est indispensable : sans lui, un `&` ou un `+` tape par
 * Jay serait interprete comme un separateur d'URL. Un `+` est frequent, les
 * numeros etant parfois copies au format international.
 */
export const rechercherClients = (q, { page = 1, champ = '', fidelite = '' } = {}) => {
    const p = new URLSearchParams({ q });
    if (page > 1) p.set('page', String(page));
    if (champ) p.set('champ', champ);
    if (fidelite) p.set('fidelite', fidelite);
    return appelerApi(`/api/clients?${p.toString()}`);
};

export const lireFiche = (id) => appelerApi(`/api/clients/${id}`);

/**
 * File du jour : les taches a_faire, plus la sante du canal Tasker.
 * Les deux arrivent ensemble parce qu'une file vide ne veut rien dire sans
 * la preuve que la chaine est vivante.
 */
export const lireFileDuJour = () => appelerApi('/api/file-du-jour');

/** Les taches archivees (migration 022), pour l'onglet Historique. */
export const lireTachesArchivees = () => appelerApi('/api/taches/archivees');

/** L'historique des taches closes un jour donne (AAAA-MM-JJ, jour de Paris). */
export const lireTachesFaites = (date) =>
    appelerApi(`/api/taches/faites?date=${encodeURIComponent(date)}`);

/**
 * Historique d'appels, tous clients confondus. La deduplication entre
 * interactions et vue_appels_rattaches est faite cote serveur.
 */
export const lireAppels = () => appelerApi('/api/appels');

/** Volet gauche : une conversation par NUMERO, jamais par client. */
export const lireConversations = () => appelerApi('/api/sms/conversations');

/**
 * Fil complet d'un numero. Le « + » d'un E.164 n'a rien a faire dans un
 * segment d'URL : le numero passe en parametre de requete, encode.
 */
export const lireFil = (numero) =>
    appelerApi(`/api/sms/fil?numero=${encodeURIComponent(numero)}`);

/**
 * Ce que le SERVEUR comprend d'un numero tape a la main : sa forme E.164, la
 * fiche qui le porte, et l'existence d'une conversation.
 *
 * LE FRONT NE NORMALISE PAS. La regle « refuser plutot que deviner » vit dans
 * normaliserE164(), cote serveur, et une seconde implementation ici finirait
 * par diverger — c'est deja arrive avec le compteur de segments.
 * `numero: null` est une reponse normale pendant la frappe, pas une erreur.
 */
export const resoudreNumero = (saisie) =>
    appelerApi(`/api/numero?saisie=${encodeURIComponent(saisie)}`);

/**
 * Les commandes, paginees et filtrees COTE SERVEUR (lot B).
 * `filtres` : { page, q, periode, paiement, livraison, statut, retard } —
 * seuls les champs non vides partent dans l'URL. La reponse porte la page,
 * le total, le nombre de pages et les valeurs possibles des listes.
 */
export const lireCommandes = (filtres = {}) => {
    const p = new URLSearchParams();
    for (const [cle, valeur] of Object.entries(filtres)) {
        if (valeur !== undefined && valeur !== null && valeur !== '' && valeur !== false) {
            p.set(cle, String(valeur));
        }
    }
    const chaine = p.toString();
    return appelerApi(`/api/commandes${chaine ? `?${chaine}` : ''}`);
};

// --- Validation par Jay, journal (lot C) --------------------------------
//
// Rien de tout ceci n'ecrit dans WooCommerce : l'etat vit dans
// commandes_crm et journal_actions (migration 019). Chaque route rend la
// commande enrichie (`commande.crm`) pour que la ligne se mette a jour
// sans recharger la liste.

/** « Valider » : la commande passe Prete a expedier, le probleme ouvert est leve. */
export const validerCommande = (id) =>
    appelerApi(`/api/commandes/${encodeURIComponent(id)}/valider`, { methode: 'POST' });

/** Le bandeau « Annuler » et le bouton de l'historique. */
export const remettreAValider = (id) =>
    appelerApi(`/api/commandes/${encodeURIComponent(id)}/remettre-a-valider`, { methode: 'POST' });

/** « Signaler un probleme » : { motif, detail }. La commande reste a valider. */
export const signalerProbleme = (id, { motif, detail }) =>
    appelerApi(`/api/commandes/${encodeURIComponent(id)}/signaler`, {
        methode: 'POST', corps: { motif, detail },
    });

/** Le panneau d'une commande : commande enrichie, adresse, journal, notes. */
export const lireDetailsCommande = (id) =>
    appelerApi(`/api/commandes/${encodeURIComponent(id)}/details`);

/** La tete de la file du jour : commandes a valider et expeditions en retard. */
export const lireCommandesATraiter = () => appelerApi('/api/commandes/a-traiter');

/** La vue « Historique » : { date, action, numero }, tous facultatifs. */
export const lireJournal = ({ date, action, numero } = {}) => {
    const p = new URLSearchParams();
    if (date) p.set('date', date);
    if (action) p.set('action', action);
    if (numero) p.set('numero', numero);
    const chaine = p.toString();
    return appelerApi(`/api/journal${chaine ? `?${chaine}` : ''}`);
};

/**
 * L'historique COMPLET (partie 2.7, 29/09/2026) : le journal des actions
 * + appels, SMS, mails traites, taches faites, dans une forme commune.
 * `type` : '' | code d'action | appel | appel_manque | sms | mail | tache.
 */
export const lireHistorique = ({ date, type, numero } = {}) => {
    const p = new URLSearchParams();
    if (date) p.set('date', date);
    if (type) p.set('type', type);
    if (numero) p.set('numero', numero);
    const chaine = p.toString();
    return appelerApi(`/api/historique${chaine ? `?${chaine}` : ''}`);
};

/**
 * Le catalogue : une variete, ses paliers de poids REELS.
 * Deduit de ce qui a ete vendu, il n'existe pas de table `produits`.
 * Sert la recherche du panneau « Modifier la commande ».
 */
export const lireProduits = () => appelerApi('/api/produits');

/**
 * « Modifier » une commande (27/09/2026) : UNE NOTE vers customer_note
 * WooCommerce et LES MOUVEMENTS Stock SAV, en une fois. Jamais les lignes
 * ni le total de la commande.
 *
 *   uuid        l'identifiant de la saisie, garde jusqu'au succes complet :
 *               un nouvel essai ne recree rien, il refait ce qui a echoue.
 *   lignes      [{ action: 'ajouter' | 'enlever', motif, variete, grammage,
 *                  quantite, libre? }] — motif : cadeau_ajout | echantillon |
 *               echange_envoi pour un ajout ; un retrait est une annulation ;
 *               libre: true = poids tape a la main, hors des paliers du site.
 *               Un retrait porte `ligne_id` (lignes_commande.id) : le serveur
 *               relit variete, grammage et quantite dans la ligne (12/11/2026).
 *   commentaire texte libre, facultatif.
 *
 * Rend 200 meme si Woo ou le stock a echoue : la base est ecrite, `note.woo_ok`
 * et `mouvements[].envoi_statut` disent ce qui manque.
 */
export const modifierCommande = (id, { uuid, lignes, commentaire }) =>
    appelerApi(`/api/commandes/${encodeURIComponent(id)}/modifier`, {
        methode: 'POST',
        corps: { uuid, lignes, commentaire: commentaire ?? '' },
    });

/**
 * Le crayon « Note client » (29/09/2026) : customer_note WooCommerce est
 * REMPLACEE par `texte` — Woo d'abord, trace ensuite (note genre
 * 'remplacement' + journal). Aucun effet stock. Rend { ok, deja, note,
 * commande } avec la commande enrichie ET sa livraison a jour.
 */
export const remplacerNoteClient = (id, texte) =>
    appelerApi(`/api/commandes/${encodeURIComponent(id)}/note-client`, {
        methode: 'PUT',
        corps: { texte },
    });

/**
 * Retirer un produit AJOUTE depuis le panneau Modifier (15/10/2026) :
 * `mouvementId` est le mouvement Stock SAV de l'ajout (details.ajouts).
 * La note client perd son segment (Woo d'abord), le mouvement est
 * contre-passe. Rend { ok, note: { modifiee, texte, avant }, mouvements,
 * commande } avec la commande enrichie ET sa livraison a jour.
 */
export const retirerAjout = (id, mouvementId) =>
    appelerApi(`/api/commandes/${encodeURIComponent(id)}/retirer-ajout`, {
        methode: 'POST',
        corps: { mouvement_id: mouvementId },
    });

/**
 * Volet gauche des mails : une conversation par FIL Gmail, jamais par client.
 * `filtre` ∈ a_traiter | traites | tous ; `q` cherche sur l'adresse du
 * correspondant et le nom du client rattache — pas le sujet, pas le corps.
 */
export const lireMailsConversations = (filtre, q) =>
    appelerApi(`/api/mails/conversations?filtre=${encodeURIComponent(filtre)}`
        + `&q=${encodeURIComponent(q ?? '')}`);

/**
 * Fil Gmail complet. L'identifiant est opaque et passe en parametre de
 * requete, encode — meme convention que le numero d'un fil SMS.
 */
export const lireMailFil = (thread) =>
    appelerApi(`/api/mails/fil?thread=${encodeURIComponent(thread)}`);

/**
 * Repondre dans un fil Gmail. L'appli n'envoie pas elle-meme : le serveur
 * relaie au webhook n8n, qui envoie via Gmail et journalise le mail_envoye
 * AVANT de repondre — un succes ici veut donc dire que le fil recharge
 * contiendra la reponse.
 */
export const repondreMail = (thread, corps) =>
    appelerApi('/api/mails/repondre', {
        methode: 'POST',
        corps: { thread_id: thread, corps },
    });

/**
 * Marquer un fil « traite ». Le serveur relaie au webhook n8n, qui pose le
 * libelle crm-traite sur le fil Gmail — la source de verite — et met
 * est_traite a true en base AVANT de repondre : recharger apres suffit.
 * Le retour a « a traiter » est automatique cote n8n quand le client repond.
 */
export const traiterMail = (thread) =>
    appelerApi('/api/mails/traiter', {
        methode: 'POST',
        corps: { thread_id: thread },
    });

// --- Retours ---------------------------------------------------------
//
// Tableau saisi entierement a la main par Jay. La suppression est LA SEULE
// de toute l'appli — exception nommee a la regle « aucun DELETE », motivee
// dans db/grants.sql — et l'ecran demande confirmation avant de l'appeler.

/** Le tableau des retours ; `q` filtre par nom du client rattache. */
export const lireRetours = (q) =>
    appelerApi(`/api/retours?q=${encodeURIComponent(q ?? '')}`);

/** Noter un retour. Le serveur exige produit, motif et date_retour. */
export const creerRetour = (champs) =>
    appelerApi('/api/retours', { methode: 'POST', corps: champs });

/**
 * Faire evoluer le statut, seul champ modifiable. Liste blanche serveur.
 * La RECEPTION (partie 4, 29/09/2026) : au passage a « Reçu » d'un retour
 * avec des produits structures, `revendable` (une quantite par ligne, dans
 * l'ordre) et `uuid` — le serveur cree les mouvements « Retour revendable »
 * et repond 409 `reception_a_confirmer` tant qu'ils manquent.
 */
export const changerStatutRetour = (id, statut, { revendable, uuid } = {}) =>
    appelerApi(`/api/retours/${id}`, {
        methode: 'PATCH',
        corps: { statut, ...(revendable ? { revendable, uuid } : {}) },
    });

/** Effacer une ligne — APRES la confirmation explicite de l'ecran. */
export const supprimerRetour = (id) =>
    appelerApi(`/api/retours/${id}`, { methode: 'DELETE' });

/**
 * La decision de Jay sur un retour venu de LUMECAV (migration 034) :
 * 'remise_en_stock' ou 'renvoi'. Le serveur l'ecrit PUIS l'envoie a
 * LUMECAV ; `envoi` vaut 'envoyee', 'en_attente' (le serveur retentera
 * seul) ou 'refusee' (avec `message`). Rejouable sans doublon.
 */
export const deciderRetourLumecav = (id, decision) =>
    appelerApi(`/api/retours/${id}/decision`, { methode: 'POST', corps: { decision } });

/** Jay revient sur sa decision : LUMECAV d'abord, puis le renvoi est retire. */
export const annulerDecisionLumecav = (id) =>
    appelerApi(`/api/retours/${id}/decision/annuler`, { methode: 'POST' });

/** Ce que Jay ecrit sur un colis venu de LUMECAV : motif, transporteur, suivi, note. */
export const completerRetourLumecav = (id, champs) =>
    appelerApi(`/api/retours/${id}/complement`, { methode: 'PATCH', corps: champs });

/** « Relever maintenant » : le tour de la minuterie, sans attendre. */
export const releverRetoursLumecav = () =>
    appelerApi('/api/retours/lumecav/relever', { methode: 'POST' });

// --- Renvois ---------------------------------------------------------
//
// LE CRM ECRIT, IL NE LIT JAMAIS LE SHEET. Jay saisit, modifie, coche
// « traite » et supprime ici ; n8n repercutera vers le Google Sheet en
// etape 2 (webhooks a venir, relais cote serveur). Une modification faite
// directement dans le Sheet ne remontera jamais — assume. La suppression
// est la DEUXIEME exception nommee a la regle « aucun DELETE »
// (db/grants.sql, section 6 ter), derriere la meme confirmation en deux
// temps que les retours.

/** Le tableau ; `q` filtre par nom (fiche ou libre) et numero de commande. */
export const lireRenvois = (q) =>
    appelerApi(`/api/renvois?q=${encodeURIComponent(q ?? '')}`);

/** Noter un renvoi. Le serveur exige produits et date_renvoi. */
export const creerRenvoi = (champs) =>
    appelerApi('/api/renvois', { methode: 'POST', corps: champs });

/** Modification PARTIELLE : seuls les champs envoyes bougent. La bascule du
 *  traite passe par ici, en n'envoyant que { traite }. */
export const modifierRenvoi = (id, champs) =>
    appelerApi(`/api/renvois/${id}`, { methode: 'PATCH', corps: champs });

/** Effacer une ligne — APRES la confirmation explicite de l'ecran. */
export const supprimerRenvoi = (id) =>
    appelerApi(`/api/renvois/${id}`, { methode: 'DELETE' });

/**
 * Deposer (ou remplacer) l'etiquette transporteur d'un renvoi : le PDF part
 * TEL QUEL en corps, pas en JSON (migration 037). Le poste d'expedition
 * l'imprime ensuite au scan du bac. Memes erreurs qu'appelerApi.
 */
export async function deposerEtiquetteRenvoi(id, fichier) {
    const reponse = await fetch(`/api/renvois/${id}/etiquette`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/pdf', 'x-nom-fichier': encodeURIComponent(fichier.name ?? '') },
        body: fichier,
    });
    if (reponse.status === 401) throw new SessionExpiree();
    const donnees = await reponse.json().catch(() => ({}));
    if (!reponse.ok) {
        const err = new Error(donnees.erreur ?? (reponse.status === 413 ? 'fichier trop lourd (2 Mo au plus)' : `erreur ${reponse.status}`));
        err.statut = reponse.status;
        throw err;
    }
    return donnees;
}

/** L'adresse du PDF depose, a ouvrir dans un nouvel onglet. */
export const urlEtiquetteRenvoi = (id) => `/api/renvois/${id}/etiquette`;

/**
 * Le client d'une commande, par son numero — pour remplir le nom tout seul
 * dans le formulaire Renvois. Table locale seulement, pas de webhook.
 * `{ trouvee: false }` est une reponse normale pendant la frappe.
 */
export const lireClientDeCommande = (numero) =>
    appelerApi(`/api/commandes/client?numero=${encodeURIComponent(numero)}`);

// --- Avis ------------------------------------------------------------
//
// Trois sources, deux chemins d'entree, et AUCUN rattachement automatique.
// Avis Garantis est collecte par le serveur toutes les 30 minutes ; Google
// et Trustpilot arrivent par n8n, qui lit leurs mails de notification et
// POSTe sur une route d'ingestion que le navigateur n'appelle jamais.
// Ce que l'ecran fait, lui : lire, filtrer, et RATTACHER a la main.

/**
 * La liste. `filtre` ∈ tous | a_traiter | a_rattacher, liste blanche cote
 * serveur ; `q` cherche sur l'auteur, le texte et le nom de la fiche.
 * Plafonnee a 100 avis — la reponse porte `total` et `tronque`, ainsi que
 * `releve`, l'etat de la derniere collecte.
 */
export const lireAvis = (filtre, q) =>
    appelerApi(`/api/avis?filtre=${encodeURIComponent(filtre)}`
        + `&q=${encodeURIComponent(q ?? '')}`);

/**
 * Les fiches a PROPOSER pour un avis : celles qui ont commande le jour de la
 * commande a l'origine de l'avis, a un jour pres. Une suggestion, jamais une
 * conclusion — la recherche libre reste disponible en dessous.
 */
export const lireCandidatsAvis = (id) => appelerApi(`/api/avis/${id}/candidats`);

/** Rattacher (id de fiche) ou detacher (null). Seul champ modifiable. */
export const rattacherAvis = (id, clientId) =>
    appelerApi(`/api/avis/${id}`, { methode: 'PATCH', corps: { client_id: clientId } });

/**
 * Forcer une collecte Avis Garantis. La minuterie du serveur le fait toute
 * seule ; ce bouton evite d'attendre trente minutes pour savoir si le canal
 * fonctionne. Rend le releve, y compris quand la collecte a echoue.
 */
export const releverAvis = () =>
    appelerApi('/api/avis/collecter', { methode: 'POST' });

// --- Ecriture (etape 2) ----------------------------------------------
//
// Les trois seules ecritures de l'appli. crm_web n'a INSERT et UPDATE que sur
// clients, taches et interactions, et aucun DELETE nulle part.

/**
 * Creer une fiche client. `nom` seul est obligatoire ; l'e-mail est nullable
 * depuis la migration 001, le telephone est normalise en E.164 par le serveur
 * qui REFUSE ce dont il n'est pas sur.
 */
export const creerClient = (champs) =>
    appelerApi('/api/clients', { methode: 'POST', corps: champs });

/** Note apres appel : ligne interactions autonome, type note_vocale. */
export const enregistrerNote = (id, contenu) =>
    appelerApi(`/api/clients/${id}/note`, { methode: 'POST', corps: { contenu } });

/**
 * note_sav, aime, evite.
 * LES TABLEAUX COMPLETS SONT ENVOYES, jamais un ajout incrementiel : voir le
 * commentaire de PATCH /api/clients/:id dans server.js.
 */
export const modifierClient = (id, champs) =>
    appelerApi(`/api/clients/${id}`, { methode: 'PATCH', corps: champs });

/**
 * Creer une tache a la main. Le corps porte SOIT client_id, SOIT numero.
 * Le serveur normalise le type en minuscules et refuse un numero dont il
 * n'est pas sur — voir POST /api/taches.
 */
export const creerTache = (champs) =>
    appelerApi('/api/taches', { methode: 'POST', corps: champs });

/**
 * Deposer un SMS dans la file. L'appli N'ENVOIE PAS : Tasker vient chercher
 * la file toutes les 2 minutes. Le motif unique est genere par le serveur.
 */
export const envoyerSms = (champs) =>
    appelerApi('/api/sms', { methode: 'POST', corps: champs });

/** Etat d'envoi des SMS d'une fiche, plus la fenetre horaire. */
export const lireSms = (id) => appelerApi(`/api/clients/${id}/sms`);

/** statut vaut 'fait' ou 'a_faire' — les deux sens sont autorises. */
export const modifierTache = (id, statut) =>
    appelerApi(`/api/taches/${id}`, { methode: 'PATCH', corps: { statut } });

/**
 * Le panneau « Je suis en train d'appeler le client ». C'est CETTE route qui
 * clot la tache : cocher la case n'appelle jamais modifierTache() pour une
 * tache qualifiable — la cloture et la qualification sont une seule ecriture,
 * transactionnelle cote serveur.
 */
export const qualifierTache = (id, { probleme, issue, ressenti, commentaire }) =>
    appelerApi(`/api/taches/${id}/qualifier`, {
        // `ressenti` est FACULTATIF et voyage tel quel, chaine vide comprise :
        // le serveur normalise '' en NULL. Ne pas l'omettre du corps quand il
        // est vide — la destructuration explicite de cette signature est ce
        // qui garantit qu'un champ nouveau ne se perde pas en silence, et
        // c'est exactement ce qui a failli arriver le 22/08/2026.
        methode: 'POST', corps: { probleme, issue, ressenti, commentaire },
    });

// ---------------------------------------------------------------------
// Onglet Transporteur
// ---------------------------------------------------------------------

/**
 * Les colis NON LIVRES, tous transporteurs confondus — TOUS, sans plafond
 * (25/10/2026 : l'ancienne limite de 200 lignes, livrees comprises, en
 * laissait une vingtaine a l'ecran).
 *
 * `q` (2 caracteres au moins) : la RECHERCHE — numero de commande avec ou
 * sans espaces, nom du client, numero de suivi. Elle porte sur tous les
 * colis, toutes dates, livres compris, et ignore `avecAnciens` ; une
 * commande trouvee sans colis sort aussi (statut « Aucun colis »).
 */
export const lireColis = ({ avecAnciens = false, q = '' } = {}) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    else if (avecAnciens) params.set('anciens', '1');
    const chaine = params.toString();
    return appelerApi(`/api/colis${chaine ? `?${chaine}` : ''}`);
};

/**
 * Barrer une ligne de l'onglet Transporteur, ou la reactiver.
 *
 * VALEUR EXPLICITE, pas une bascule : l'appelant dit l'etat voulu, jamais
 * « inverse ». La route est idempotente, et deux onglets ouverts sur la
 * meme liste ne peuvent pas s'inverser mutuellement.
 *
 * `commandeId` est du TEXTE — commandes.id est l'identifiant WooCommerce,
 * pas un entier. D'ou l'encodage.
 */
export const ecarterColis = (commandeId, ecarte) =>
    appelerApi(`/api/colis/${encodeURIComponent(commandeId)}`, {
        methode: 'PATCH', corps: { ecarte },
    });

/**
 * « Retiré » (partie B, 05/10/2026) : Jay a verifie que le client a
 * retire son colis au point relais (GLS, Colissimo). Ecrit colis.retire_le,
 * journalise, archive la tache « Colis non retiré » s'il y en a une.
 */
export const retirerColis = (commandeId, numeroSuivi) =>
    appelerApi(`/api/colis/${encodeURIComponent(commandeId)}/retire`, {
        methode: 'POST', corps: { numero_suivi: numeroSuivi },
    });

// --- ONGLET STOCK SAV --------------------------------------------------
//
// Le SAV ENVOIE des mouvements de stock (par le serveur, qui les relaie a
// n8n), il ne lit jamais le stock — sauf pour l'ecran Mouvements, un ecran
// de controle : brief-stock.md, DECISIONS-stock.md.

/**
 * Une commande par son numero, telle que le formulaire Stock la montre :
 * en-tete, client, lignes de fleur (variete, grammage, quantite, grammes,
 * cadeau) et l'etat d'export { exportee: true | false | null, detail }.
 */
export const lireCommandePourStock = (numero) =>
    appelerApi(`/api/stock/commande?numero=${encodeURIComponent(numero)}`);


/** Le carnet des saisies, rapproche du stock. `q` filtre reference / produit. */
export const lireMouvementsStock = (q = '') =>
    appelerApi(`/api/stock/mouvements${q ? `?q=${encodeURIComponent(q)}` : ''}`);

/**
 * Une saisie : { type, numero_commande?, commentaire?, lignes: [...] }.
 * Repond 200 MEME si l'envoi vers le stock a echoue : chaque ligne rendue
 * porte son envoi_statut, et une ligne en echec se renvoie.
 */
export const saisirMouvementsStock = (corps) =>
    appelerApi('/api/stock/mouvements', { methode: 'POST', corps });

/** Renvoyer une ligne en echec (meme uuid : jamais comptee deux fois). */
export const renvoyerMouvementStock = (id) =>
    appelerApi(`/api/stock/mouvements/${id}/renvoyer`, { methode: 'POST' });

/** La contre-passation : annule une ligne recue par le stock. */
export const annulerMouvementStock = (id, commentaire) =>
    appelerApi(`/api/stock/mouvements/${id}/annuler`, { methode: 'POST', corps: { commentaire } });

/**
 * Les alertes stock (partie 0, 29/09/2026) : commandes annulees apres des
 * mouvements SAV (a contre-passer), notes ecrites En attente sur une
 * commande payee depuis (a reporter). { alertes: [{ cle, motif, ... }] }.
 */
export const lireAlertesStock = () => appelerApi('/api/stock/alertes');

/** L'alerte ne revient plus (journalisee). */
export const ignorerAlerteStock = (cle) =>
    appelerApi('/api/stock/alertes/ignorer', { methode: 'POST', corps: { cle } });
