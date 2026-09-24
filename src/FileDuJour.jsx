// La file du jour — ecran d'ACCUEIL de Jay.
//
// =====================================================================
// LE NOM EST TROMPEUR, ET IL VIENT DU CAHIER DES CHARGES.
//
// CETTE FILE N'EST PAS QUOTIDIENNE. Elle affiche TOUTES les taches
// `a_faire`, sans aucun filtre de date : une tache non faite reste affichee
// jusqu'a ce qu'on la coche, qu'elle date d'aujourd'hui ou du mois dernier.
// C'est voulu — une promesse non tenue ne s'efface pas a minuit.
//
// SEULE la section « Fait aujourd'hui » est quotidienne, bornee a minuit
// HEURE DE PARIS cote serveur. Elle se vide donc chaque nuit, pas la file.
//
// Ne pas « corriger » l'un pour le faire ressembler a l'autre : ce sont deux
// intentions differentes qui partagent un ecran.
// =====================================================================
//
// =====================================================================
// CE QUE CET ECRAN DOIT REUSSIR, ET OU IL PEUT MENTIR
//
// Une file vide est une bonne nouvelle. Une file vide parce que le telephone
// ne parle plus au serveur est une panne. LES DEUX PRODUISENT LE MEME ECRAN
// SEREIN — et c'est le seul vrai danger de cet ecran : Jay lit « rien a
// rappeler », et rentre chez lui pendant que des appels manques ne remontent
// plus depuis trois jours.
//
// D'ou trois etats STRICTEMENT distincts, jamais interchangeables :
//   - chargement          -> on ne sait pas encore
//   - donnees indisponibles -> on ne PEUT pas savoir  (jamais « rien a faire »)
//   - file vide + preuve de vie -> il n'y a vraiment rien a faire
//
// C'est la regle posee au livrable 7 — « pas de donnees » ne doit jamais
// ressembler a « donnees indisponibles » — appliquee la ou elle coute le plus
// cher.
// =====================================================================
//
// DEUX GESTES DISTINCTS SUR CHAQUE LIGNE :
//   - un clic sur la CARTE ouvre la fiche ;
//   - un clic sur la CASE coche la tache.
// La case arrete la propagation, sinon cocher ouvrirait aussi la fiche.
//
// L'objection au fait de clore depuis la file — on risque de cocher avant
// d'avoir appele — tombe grace au BARRE : la tache cochee ne disparait pas,
// elle passe sous « Fait aujourd'hui », decochable d'un clic sans quitter
// l'ecran. Voir sa journee avancer vaut mieux que voir des lignes
// s'evanouir, et une erreur reparable sur place n'est plus une erreur.

import { useCallback, useEffect, useState } from 'react';
import { C, font, mono } from './palette.js';
import {
    lireFileDuJour, lireTachesFaites, modifierTache, qualifierTache, lireCommandesATraiter,
} from './api.js';
import ValidationCommande, { recemmentValidee } from './ValidationCommande.jsx';
import { Badge, Carte, TitreSection, Vide, BoutonSecondaire } from './composants.jsx';
import FormulaireTache from './FormulaireTache.jsx';
import { plusRecent } from './pouls.js';
import {
    ancrage, memoriserDepart, useRetourEnPlace, filtresMemorises, memoriserFiltres,
} from './navigation.js';
import {
    telephoneLisible, dateCourte, dateHeure, detailTache, typeTache,
    sourceAvis, etoilesAvis, couleurNoteAvis, numeroCommandeLisible,
    badgesQualification, PROBLEMES_APPEL, ISSUES_APPEL, RESSENTIS_APPEL,
} from './format.js';

/**
 * L'ORDRE FIXE DE LA FILE (lot A du 24/09/2026, point A8) :
 *   1. Appels a completer   — la priorite de la direction : Jay remplit le
 *                             CRM avant tout le reste ;
 *   2. Appels manques       — a rappeler ;
 *   3. Appels de bienvenue.
 * Tout autre type (avis, tache libre) vient apres, dans l'ordre du serveur.
 * A L'INTERIEUR d'un groupe, l'ordre du serveur est conserve (priorite,
 * insistance, anciennete — server.js, /api/file-du-jour). Le lot C placera
 * « Commandes a valider » devant le tout.
 *
 * Le tri se fait ICI et non en SQL : le serveur garde son tri par priorite
 * pour le pouls et l'historique, l'ecran decide de ce qu'il montre en
 * premier. Un ORDER BY qui saurait cet ordre metier serait a modifier a
 * chaque changement de consigne.
 */
const ORDRE_TYPES = ['a_completer', 'rappeler', 'appeler_nouveau'];
const rangType = (type) => {
    const i = ORDRE_TYPES.indexOf(type);
    return i === -1 ? ORDRE_TYPES.length : i;
};
function ordonner(taches) {
    // L'index d'origine departage : le tri reste stable quel que soit le
    // moteur, et l'ordre du serveur est respecte dans chaque groupe.
    return taches
        .map((t, i) => ({ t, i }))
        .sort((a, b) => rangType(a.t.type) - rangType(b.t.type) || a.i - b.i)
        .map((x) => x.t);
}

/**
 * Les pastilles de filtre, en haut de la file (point A7). Chacune compte
 * ses taches sur la liste COMPLETE, pas sur la liste filtree — le compteur
 * dit ce qui reste a faire, pas ce qui est affiche. « Tout » montre aussi
 * les types qui n'ont pas de pastille (avis, taches libres).
 * Les pastilles « Commandes a valider » (lot C) et « Colis non retires »
 * (lot E) s'ajouteront ici.
 */
const FILTRES = [
    { id: 'tout', texte: 'Tout', types: null },
    // Les deux groupes de COMMANDES (lot C4) : ils n'ont pas de type de
    // tache, `types: []` — ils se filtrent sur les donnees de commandes.
    { id: 'commandes', texte: 'Commandes à valider', types: [] },
    { id: 'retards', texte: 'Expéditions en retard', types: [] },
    { id: 'a_completer', texte: 'Appels à compléter', types: ['a_completer'] },
    { id: 'rappeler', texte: 'Appels manqués', types: ['rappeler'] },
    { id: 'appeler_nouveau', texte: 'Appels de bienvenue', types: ['appeler_nouveau'] },
];
const compterFiltre = (f, taches) => (f.types === null
    ? taches.length
    : taches.filter((t) => f.types.includes(t.type)).length);

/**
 * Ce que le serveur annonce, comparé à CE QUI EST A L'ECRAN.
 *
 * =====================================================================
 * LA REFERENCE EST DERIVEE DE L'AFFICHAGE, JAMAIS MEMORISEE A PART.
 *
 * C'est ce qui rend le rééalonnage STRUCTUREL au lieu d'être une règle que
 * quelqu'un doit penser à appliquer. Jay coche une case : la tâche quitte
 * `donnees.taches`, donc la référence baisse d'elle-même, en même temps que
 * le compteur du serveur. Aucune arithmétique à tenir à jour, aucun endroit
 * où l'on puisse oublier de rééalonner.
 *
 * UN BANDEAU QUI SIGNALE DU BRUIT APPREND A ETRE IGNORE — et la seule façon
 * de rater un vrai appel manqué, c'est d'avoir appris à ne plus regarder.
 *
 * La solution rejetée : mémoriser le pouls au chargement et l'ajuster de ±1 à
 * chaque clic. Elle tombe sur la réouverture — rouvrir une tâche plus récente
 * que toutes les autres fait remonter le maximum côté serveur, et le bandeau
 * annonce à Jay le geste qu'il vient de faire.
 * =====================================================================
 *
 * Rend null quand il n'y a rien d'honnête à dire : pas encore de pouls, pas
 * encore de données, ou écran en échec — dans ce dernier cas la carte
 * « données indisponibles » dit déjà tout.
 */
function nouveautes(pouls, donnees) {
    if (!pouls?.file || !donnees) return null;

    const affichees = donnees.taches;
    const derniereAffichee = affichees.reduce(
        (max, t) => (plusRecent(t.cree_le, max) ? t.cree_le : max), null
    );

    // Le compteur du pouls porte sur TOUTES les taches a_faire, la liste est
    // plafonnee a LIMITE_FILE. Tant qu'elle n'est pas tronquee les deux sont
    // comparables ; tronquee, l'écart ne veut plus rien dire et seule la date
    // reste utilisable.
    const deplus = donnees.tronque ? 0 : pouls.file.taches - affichees.length;

    if (deplus > 0) return { texte: `${deplus} tâche${deplus > 1 ? 's' : ''} de plus dans la file` };
    if (plusRecent(pouls.file.derniere, derniereAffichee)) return { texte: 'La file a changé' };
    return null;
}

/**
 * Bandeau de nouveauté. Il SIGNALE, il ne rafraîchit pas.
 *
 * Placé au-dessus de la liste et non au-dessus du titre : il parle de la file,
 * pas de l'application. Et il ne pousse rien vers le bas une fois la liste
 * lue — il apparaît là où le regard revient.
 */
function BandeauNouveautes({ nouveau, surActualiser, enCours }) {
    return (
        <Carte style={styles.bandeau} role="status">
            <span><strong>{nouveau.texte}</strong> depuis l’affichage de cette liste.</span>
            <button type="button" onClick={surActualiser} disabled={enCours} style={styles.boutonBandeau}>
                {enCours ? 'Actualisation…' : 'Actualiser'}
            </button>
        </Carte>
    );
}

export default function FileDuJour({ pouls, surBattre, surOuvrirFiche, surOuvrirCommande, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);
    const [echecBascule, setEchecBascule] = useState(null);
    const [formulaire, setFormulaire] = useState(false);
    const [actualisation, setActualisation] = useState(false);
    // La tache dont le panneau de qualification est ouvert, ou null.
    const [enQualification, setEnQualification] = useState(null);
    // La pastille active, memorisee comme les filtres des autres onglets :
    // au retour d'une fiche, Jay retrouve la categorie qu'il traitait.
    const [filtre, setFiltre] = useState(() => filtresMemorises('file', { filtre: 'tout' }).filtre);
    useEffect(() => { memoriserFiltres('file', { filtre }); }, [filtre]);

    // LES COMMANDES EN TETE DE FILE (lot C4) : a valider, et expeditions
    // en retard. Chargees a part des taches : si cette lecture echoue, la
    // file des appels reste la, et l'ecran dit ce qui manque — jamais
    // « rien a valider » quand on n'en sait rien.
    const [commandes, setCommandes] = useState(null);
    const [echecCommandes, setEchecCommandes] = useState(false);
    const chargerCommandes = useCallback(async () => {
        try {
            const d = await lireCommandesATraiter();
            setCommandes(d);
            setEchecCommandes(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchecCommandes(true);
        }
    }, [surErreurDonnees]);
    useEffect(() => { chargerCommandes(); }, [chargerCommandes]);
    // Une commande rendue par le serveur apres un geste remplace la sienne
    // dans le groupe ; le bloc affiche alors le bandeau « Annuler », et
    // quand il expire on recharge (la commande quitte le groupe).
    const remplacerCommande = useCallback((c) => {
        setCommandes((d) => d && {
            ...d,
            a_valider: d.a_valider.map((o) => (o.id === c.id ? { ...o, ...c, livraison: o.livraison } : o)),
        });
    }, []);
    const aValider = commandes?.a_valider ?? [];
    const retards = commandes?.retards ?? [];

    // CE QUI EST A L'ECRAN : la liste ordonnee (A8), puis filtree (A7).
    // Calcule avant useRetourEnPlace : le rang a restaurer est celui de la
    // liste affichee, pas celui de la reponse du serveur.
    const filtreActif = FILTRES.find((f) => f.id === filtre) ?? FILTRES[0];
    const ordonnees = donnees ? ordonner(donnees.taches) : null;
    const affichees = ordonnees === null
        ? null
        : filtreActif.types === null
            ? ordonnees
            : ordonnees.filter((t) => filtreActif.types.includes(t.type));
    const montrerCommandes = filtre === 'tout' || filtre === 'commandes';
    const montrerRetards = filtre === 'tout' || filtre === 'retards';
    const montrerTaches = filtre !== 'commandes' && filtre !== 'retards';

    // REPOSITIONNEMENT AU RETOUR D'UNE FICHE. C'est ici que ca compte le
    // plus : Jay enchaine une quinzaine de fiches par jour, et clore une
    // tache depuis la fiche la RETIRE de cette liste. La ligne d'ou il est
    // parti n'existe donc plus au retour — il doit retomber sur celle qui a
    // pris sa place, la tache suivante, pas en haut de l'ecran ni sur une
    // position en pixels devenue fausse. Voir navigation.js, cas 2.
    useRetourEnPlace('file', affichees ? affichees.map((t) => t.id) : null);

    const charger = useCallback(async () => {
        try {
            const d = await lireFileDuJour();
            setDonnees(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [surErreurDonnees]);

    // Le clic du bandeau. Rien d'autre que `charger()`, avec de quoi désactiver
    // le bouton pendant le trajet : cliquer trois fois de suite parce que rien
    // ne semble se passer est la première chose que fait un utilisateur.
    const actualiser = useCallback(async () => {
        setActualisation(true);
        try { await charger(); } finally { setActualisation(false); }
    }, [charger]);

    // Rechargement a chaque montage. Accueil.jsx demonte cet ecran quand une
    // fiche s'ouvre : revenir le remonte, donc le rafraichit. Une tache close
    // sur la fiche ne peut pas reapparaitre ici.
    useEffect(() => { charger(); }, [charger]);

    /**
     * Cocher une tache d'appel — « À rappeler », « À compléter » — N'EST PAS
     * la clore : ca ouvre le panneau de qualification, et c'est sa validation
     * qui clot, cote serveur, dans la meme transaction que l'ecriture de la
     * qualification. La case reste decochee tant que rien n'est valide.
     *
     * Les autres types de taches — « verifier », texte libre — se cochent
     * directement : la qualification decrit un appel, pas une course a faire.
     * Decocher (rouvrir) est toujours direct, quel que soit le type.
     */
    function cocher(tache) {
        if (typeTache(tache.type).qualifiable) {
            setEchecBascule(null);
            setEnQualification(tache.id);
        } else {
            basculer(tache, 'fait');
        }
    }

    /** La reponse du panneau : la tache est close ET qualifiee, d'un bloc. */
    function qualifiee(tache, maj) {
        setEnQualification(null);
        setDonnees((d) => {
            const ouvertes = d.taches.filter((t) => t.id !== tache.id);
            const faites = d.taches_faites.filter((t) => t.id !== tache.id);
            return { ...d, taches: ouvertes, taches_faites: [{ ...tache, ...maj }, ...faites] };
        });
        // Meme raison que dans basculer() : le geste de Jay rebat le pouls,
        // sinon le bandeau annonce la tache qu'il vient de fermer.
        surBattre?.();
    }

    /**
     * Coche ou decoche. On ne deplace la ligne QU'APRES confirmation du
     * serveur : cocher optimiste puis echouer laisserait Jay croire une tache
     * close alors qu'elle est toujours due.
     */
    async function basculer(tache, statut) {
        setEchecBascule(null);
        try {
            const { tache: maj } = await modifierTache(tache.id, statut);
            setDonnees((d) => {
                const ouvertes = d.taches.filter((t) => t.id !== tache.id);
                const faites = d.taches_faites.filter((t) => t.id !== tache.id);
                const fusion = { ...tache, ...maj };
                return statut === 'fait'
                    ? { ...d, taches: ouvertes, taches_faites: [fusion, ...faites] }
                    : { ...d, taches: [...ouvertes, fusion], taches_faites: faites };
            });
            // LE GESTE DE JAY REBAT LE POULS, sinon il s'annonce lui-meme.
            // La liste vient de changer a l'instant ; le dernier pouls peut
            // dater de 59 secondes et compter encore la tache qu'on ferme.
            // Sans ce rappel, le bandeau dirait « 1 tache de plus » juste
            // apres un clic sur la case — le bruit exact qui apprend a ne
            // plus regarder le bandeau.
            surBattre?.();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchecBascule(statut === 'fait'
                ? 'La tâche n’a pas pu être marquée comme faite.'
                : 'La tâche n’a pas pu être rouverte.');
        }
    }

    // Le compteur ne compte QUE les taches a faire : ce qui est fait n'est
    // plus « a traiter », meme si la ligne reste affichee.
    const nombre = donnees ? donnees.taches.length + aValider.length + retards.length : undefined;
    const nouveau = echec ? null : nouveautes(pouls, donnees);
    // « File du jour » ne reste que pour les etats ou le nombre est inconnu :
    // le titre ne peut pas compter ce qu'on n'a pas pu lire. Des que le compte
    // est connu, il EST le titre — retour de demo du 11/08/2026.
    const titre = (echec || donnees === null)
        ? 'File du jour'
        : nombre === 0
            ? 'Rien à traiter'
            : `${nombre} tâche${nombre > 1 ? 's' : ''} à traiter`;

    return (
        <div style={styles.page}>
            {/* Le compteur n'apparait QUE lorsque le nombre est connu. Ecrire
                « rien a traiter » pendant un chargement ou un echec serait
                exactement le mensonge que cet ecran doit eviter : Jay lirait
                qu'il n'a rien a faire alors qu'on n'en sait rien. */}
            {/* Creneau droit du titre : l'action de l'ecran, et elle seule.
                Voir la regle sur TitreSection dans composants.jsx. */}
            <TitreSection
                titre={titre}
                droite={!formulaire && (
                    <BoutonSecondaire onClick={() => setFormulaire(true)}>
                        + Ajouter une tâche
                    </BoutonSecondaire>
                )}
            />

            {formulaire && (
                <FormulaireTache
                    client={null}
                    surOuvrirFiche={surOuvrirFiche}
                    surAnnuler={() => setFormulaire(false)}
                    surErreurDonnees={surErreurDonnees}
                    surCreee={() => {
                        setFormulaire(false);
                        // On RECHARGE au lieu d'inserer la reponse dans la
                        // liste. POST /api/taches rend la ligne `taches`
                        // brute : ni le nom du client, ni sa ville, ni le
                        // compteur d'appels manques, tous calcules par la
                        // requete de la file. Fabriquer un objet partiel
                        // afficherait une ligne incomplete jusqu'au prochain
                        // chargement — un rechargement coute une requete et
                        // rend l'ecran exact.
                        charger();
                    }}
                />
            )}

            {echec && (
                <Carte style={styles.alerte}>
                    <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                    Impossible de savoir ce qu’il y a à faire. Ce n’est pas une
                    liste vide : c’est une liste inconnue.
                </Carte>
            )}

            {!echec && donnees === null && (
                <div style={styles.attente}>Chargement…</div>
            )}

            {!echec && donnees !== null && (
                <>
                    {/* LES PASTILLES (A7), en haut, avec leur compteur. Un
                        seul filtre a la fois ; « Tout » ramene la liste
                        complete. Le compteur ne change pas avec le filtre :
                        il compte ce qui reste a faire dans la categorie. */}
                    <div style={styles.pastilles} role="tablist" aria-label="Filtrer la file">
                        {FILTRES.map((f) => {
                            const n = f.id === 'commandes' ? aValider.length
                                : f.id === 'retards' ? retards.length
                                : f.id === 'tout' ? donnees.taches.length + aValider.length + retards.length
                                : compterFiltre(f, donnees.taches);
                            const actif = f.id === filtreActif.id;
                            return (
                                <button
                                    key={f.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={actif}
                                    onClick={() => setFiltre(f.id)}
                                    style={{
                                        ...styles.pastille,
                                        ...(f.id === 'retards' && n > 0 ? styles.pastilleRetard : null),
                                        ...(actif ? styles.pastilleActive : null),
                                        ...(actif && (f.id === 'a_completer' || f.id === 'retards') ? styles.pastilleActiveRouge : null),
                                    }}
                                >
                                    {f.texte} <span style={styles.pastilleCompte}>({n})</span>
                                </button>
                            );
                        })}
                    </div>

                    {echecBascule && (
                        <Carte style={styles.alerte}>{echecBascule}</Carte>
                    )}

                    {/* RIEN NE BOUGE SANS CLIC. Le bandeau s'ajoute au-dessus
                        de la liste, il ne la remplace pas et ne la reordonne
                        pas. Jay peut cocher ses cases sans y toucher, et
                        l'ignorer aussi longtemps qu'il veut. */}
                    {nouveau && (
                        <BandeauNouveautes
                            nouveau={nouveau}
                            surActualiser={actualiser}
                            enCours={actualisation}
                        />
                    )}

                    {/* 1. LES COMMANDES A VALIDER — memes infos et memes
                        boutons que l'onglet Commandes, meme composant. Le
                        serveur les a deja triees : « A valider avant 14h »
                        d'abord, puis les plus anciennes. */}
                    {echecCommandes && (
                        <Carte style={styles.alerte}>
                            Les commandes à valider et les expéditions en retard n’ont pas pu
                            être lues : ce qui suit ne les compte pas.
                        </Carte>
                    )}
                    {montrerCommandes && aValider.length > 0 && (
                        <>
                            <div style={styles.titreGroupe}>Commandes à valider</div>
                            {aValider.map((c) => (
                                <CarteCommandeAValider
                                    key={c.id}
                                    commande={c}
                                    surOuvrirFiche={surOuvrirFiche}
                                    surOuvrirCommande={surOuvrirCommande}
                                    surMiseAJour={remplacerCommande}
                                    surTermine={chargerCommandes}
                                    surErreurDonnees={surErreurDonnees}
                                />
                            ))}
                        </>
                    )}
                    {filtre === 'commandes' && commandes && aValider.length === 0 && (
                        <Carte><Vide>Aucune commande à valider.</Vide></Carte>
                    )}

                    {/* 2. LES EXPEDITIONS EN RETARD — rouge. Clic : la commande. */}
                    {montrerRetards && retards.length > 0 && (
                        <>
                            <div style={{ ...styles.titreGroupe, color: C.redVif }}>Expéditions en retard</div>
                            {retards.map((c) => (
                                <CarteRetard
                                    key={c.id}
                                    commande={c}
                                    surOuvrirCommande={surOuvrirCommande}
                                />
                            ))}
                        </>
                    )}
                    {filtre === 'retards' && commandes && retards.length === 0 && (
                        <Carte><Vide>Aucune expédition en retard.</Vide></Carte>
                    )}

                    {montrerTaches && montrerCommandes && (aValider.length > 0 || retards.length > 0)
                        && donnees.taches.length > 0 && (
                        <div style={styles.titreGroupe}>Appels</div>
                    )}

                    {!montrerTaches
                        ? null
                        : donnees.taches.length === 0
                        ? <Carte><Vide>Rien à rappeler.</Vide></Carte>
                        : affichees.length === 0
                        ? <Carte><Vide>Rien dans « {filtreActif.texte} ». Les autres pastilles ont encore des tâches.</Vide></Carte>
                        : affichees.map((t, rang) => (
                            <LigneTache
                                key={t.id}
                                tache={t}
                                faite={false}
                                ancre={ancrage('file', t.id)}
                                surBasculer={() => cocher(t)}
                                surOuvrir={t.client_id ? () => {
                                    memoriserDepart('file', t.id, rang);
                                    surOuvrirFiche(t.client_id);
                                } : null}
                                panneau={enQualification === t.id && (
                                    <PanneauQualification
                                        surValidee={(maj) => qualifiee(t, maj)}
                                        surAnnuler={() => setEnQualification(null)}
                                        surErreurDonnees={surErreurDonnees}
                                        tache={t}
                                    />
                                )}
                            />
                        ))}

                    {(donnees.taches_faites ?? []).length > 0 && (
                        <>
                            <div style={styles.titreFaites}>Fait aujourd’hui</div>
                            {donnees.taches_faites.map((t) => (
                                <LigneTache
                                    key={t.id}
                                    tache={t}
                                    faite
                                    surBasculer={() => basculer(t, 'a_faire')}
                                    surOuvrir={t.client_id ? () => surOuvrirFiche(t.client_id) : null}
                                />
                            ))}
                        </>
                    )}
                    {donnees.tronque && (
                        <div style={styles.note}>Liste tronquée : toutes les tâches ne sont pas affichées.</div>
                    )}

                    {/* TOUT l'etat Tasker vit EN BAS, apres la liste — la
                        ligne factuelle comme l'alerte. Le haut de page ne
                        garde que le titre et « + Ajouter une tache ».
                        Precision du 12/08/2026 sur le retour de demo. */}
                    <EtatTasker tasker={donnees.tasker} />

                    {/* L'archive, tout en bas : « Fait aujourd'hui » est le
                        raccourci du jour, ceci sert a remonter plus loin. */}
                    <Historique
                        surOuvrirFiche={surOuvrirFiche}
                        surErreurDonnees={surErreurDonnees}
                        surFileChangee={() => { charger(); surBattre?.(); }}
                    />
                </>
            )}
        </div>
    );
}

/**
 * Preuve de vie du canal Tasker — rendue EN BAS de la file, en entier.
 *
 * Le retour de demo du 11/08/2026, precise le 12/08 : le haut de page ne
 * garde que le titre-compteur et « + Ajouter une tache ». La ligne factuelle
 * « Dernier appel reçu le ... » ET l'alerte descendent toutes les deux sous
 * la liste — Jay ouvre cet ecran pour savoir qui rappeler, pas pour lire
 * l'etat de la tuyauterie.
 *
 * La ligne factuelle reste affichee en permanence : une file vide sans elle
 * ne prouve rien — c'est elle qui distingue « rien a faire » de « le
 * telephone ne parle plus au serveur ». Elle a change de place, pas de role.
 *
 * L'alerte de silence ne se declenche que pendant les heures ouvrees (calcul
 * cote serveur). La nuit, le silence est normal : alerter en permanence
 * apprendrait a ignorer l'alerte, et elle ne servirait plus le jour ou elle
 * compte.
 */
function EtatTasker({ tasker }) {
    const quand = tasker?.dernier_evenement;

    return (
        <>
            <div style={styles.piedTasker}>
                {quand
                    ? <>Dernier appel reçu le {dateHeure(quand)}.</>
                    : <>Aucun appel reçu à ce jour.</>}
                {!tasker?.fenetre_ouverte && <> Hors des heures d’ouverture.</>}
            </div>

            {tasker?.silence_anormal && (
                <Carte style={styles.panneBas}>
                    <strong>Le téléphone ne transmet plus rien depuis plus de deux heures.</strong>
                    <div style={styles.panneDetail}>
                        {quand
                            ? <>Dernier événement reçu le {dateHeure(quand)}. Les appels manqués
                               n’arrivent probablement plus : la liste ci-dessus peut être incomplète.</>
                            : <>Aucun événement n’a jamais été reçu. La liste ci-dessus ne peut pas être fiable.</>}
                    </div>
                </Carte>
            )}
        </>
    );
}

/**
 * L'historique des taches closes, un jour a la fois.
 *
 * Un bouton discret, un champ de date natif (Chrome est la seule cible —
 * aucune librairie de calendrier), et les MEMES cartes que « Fait
 * aujourd'hui », qualification comprise. Rien ne se charge tant qu'aucune
 * date n'est choisie.
 *
 * ROUVRIR RESTE POSSIBLE DEPUIS L'HISTORIQUE, comme depuis « Fait
 * aujourd'hui » : rouvrir AJOUTE une tache a la file — geste visible et
 * reparable d'un clic — il ne detruit rien. La regle d'interface ne demande
 * un geste explicite qu'a ce qui peut detruire. Apres reouverture, la ligne
 * quitte l'historique (elle n'est plus close) et la file au-dessus se
 * recharge par surFileChangee.
 */
function Historique({ surOuvrirFiche, surErreurDonnees, surFileChangee }) {
    const [ouvert, setOuvert] = useState(false);
    const [date, setDate] = useState('');
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);
    const [chargement, setChargement] = useState(false);

    // La date du jour du POSTE, en AAAA-MM-JJ : borne haute du calendrier.
    // fr-CA rend exactement ce format ; toISOString serait la date UTC, en
    // avance d'un jour sur Paris a partir de 22h ou 23h l'hiver.
    const aujourdhui = new Date().toLocaleDateString('fr-CA');

    async function charger(jour) {
        setChargement(true);
        setEchec(false);
        setDonnees(null);
        try {
            setDonnees(await lireTachesFaites(jour));
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        } finally {
            setChargement(false);
        }
    }

    function choisirDate(jour) {
        setDate(jour);
        if (jour) charger(jour);
        else setDonnees(null);
    }

    async function rouvrir(tache) {
        try {
            await modifierTache(tache.id, 'a_faire');
            // La ligne n'est plus close : elle quitte l'archive, et la file
            // au-dessus recupere sa tache par rechargement.
            setDonnees((d) => d && { ...d, taches: d.taches.filter((t) => t.id !== tache.id) });
            surFileChangee();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }

    if (!ouvert) {
        return (
            <button type="button" onClick={() => setOuvert(true)} style={styles.boutonHistorique}>
                Historique
            </button>
        );
    }

    return (
        <div style={styles.historique}>
            <div style={styles.historiqueHaut}>
                <span style={styles.historiqueTitre}>Historique</span>
                <input
                    type="date"
                    value={date}
                    max={aujourdhui}
                    onChange={(e) => choisirDate(e.target.value)}
                    style={styles.historiqueDate}
                    aria-label="Jour à consulter"
                />
                <BoutonSecondaire onClick={() => setOuvert(false)}>Fermer</BoutonSecondaire>
            </div>

            {!date && !chargement && (
                <div style={styles.historiqueAide}>
                    Choisissez un jour pour voir les tâches faites ce jour-là.
                </div>
            )}
            {chargement && <div style={styles.historiqueAide}>Chargement…</div>}
            {echec && (
                <Carte style={styles.alerte}>
                    <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                    L’historique de ce jour ne peut pas être lu.
                </Carte>
            )}
            {!echec && donnees && donnees.taches.length === 0 && (
                <Carte><Vide>Aucune tâche faite le {dateCourte(date)}.</Vide></Carte>
            )}
            {!echec && donnees && donnees.taches.map((t) => (
                <LigneTache
                    key={t.id}
                    tache={t}
                    faite
                    surBasculer={() => rouvrir(t)}
                    surOuvrir={t.client_id ? () => surOuvrirFiche(t.client_id) : null}
                />
            ))}
            {!echec && donnees?.tronque && (
                <div style={styles.note}>Liste tronquée : toutes les tâches de ce jour ne sont pas affichées.</div>
            )}
        </div>
    );
}

/** « 24/09 » depuis 'AAAA-MM-JJ'. */
const jourCourt = (cle) => (cle ? `${cle.slice(8, 10)}/${cle.slice(5, 7)}` : '');

/**
 * Une commande A VALIDER, en tete de file (lot C4). L'en-tete dit qui et
 * quoi ; le bloc dessous est LE MEME que dans l'onglet Commandes.
 */
function CarteCommandeAValider({ commande, surOuvrirFiche, surOuvrirCommande, surMiseAJour, surTermine, surErreurDonnees }) {
    const crm = commande.crm;
    // Validee a l'instant : la carte reste le temps du bandeau « Annuler »,
    // puis surTermine recharge et elle quitte le groupe.
    const validee = crm.code !== 'a_valider' && recemmentValidee(commande);
    return (
        <Carte style={{ ...styles.ligne, ...styles.carteCommande, ...(validee ? styles.ligneFaite : null) }}>
            <div style={styles.ligneHaut}>
                <div style={styles.groupeClient}>
                    <button type="button" onClick={() => surOuvrirCommande(commande)} style={styles.numeroCommande}
                        title="Ouvrir dans l’onglet Commandes">
                        {numeroCommandeLisible(commande.numero_affiche ?? commande.id)}
                    </button>
                    {commande.client_id
                        ? <button type="button" onClick={() => surOuvrirFiche(commande.client_id)} style={styles.lienClient}>
                            {commande.client_nom}
                          </button>
                        : <span style={styles.sansFiche}>Aucune fiche client</span>}
                    {commande.livraison_court && <Badge ton="ink">{commande.livraison_court}</Badge>}
                    {commande.primo && <Badge ton="blue">1re commande</Badge>}
                    {crm.retard_expedition && (
                        <Badge ton="redVif">Expédition en retard · prévue le {jourCourt(crm.retard_expedition.prevu)}</Badge>
                    )}
                </div>
                <Badge ton={crm.ton}>{crm.texte}</Badge>
            </div>
            <ValidationCommande
                commande={commande}
                surMiseAJour={surMiseAJour}
                surTermine={surTermine}
                surAjouterNote={() => surOuvrirCommande(commande)}
                surErreurDonnees={surErreurDonnees}
            />
        </Carte>
    );
}

/** Une EXPEDITION EN RETARD (lot C2/C4) : numero, client, transporteur,
 *  jour prevu, statut CRM. Toute la carte ouvre la commande. */
function CarteRetard({ commande, surOuvrirCommande }) {
    const crm = commande.crm;
    const retard = crm.retard_expedition;
    return (
        <Carte
            style={{ ...styles.ligne, ...styles.carteRetard, ...styles.cliquable }}
            role="button" tabIndex={0}
            onClick={() => surOuvrirCommande(commande)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); surOuvrirCommande(commande); } }}
        >
            <div style={styles.ligneHaut}>
                <div style={styles.groupeClient}>
                    <span style={styles.numeroCommandeTexte}>
                        {numeroCommandeLisible(commande.numero_affiche ?? commande.id)}
                    </span>
                    <span style={styles.nom}>{commande.client_nom ?? 'Aucune fiche client'}</span>
                    {commande.livraison_court && <Badge ton="ink">{commande.livraison_court}</Badge>}
                    <Badge ton={crm.ton}>{crm.texte}</Badge>
                </div>
                <Badge ton="redVif">Expédition en retard · prévue le {jourCourt(retard?.prevu)}</Badge>
            </div>
            <div style={styles.ligneBas}>
                {retard?.transporteur ? `Transporteur : ${retard.transporteur}` : 'Transporteur inconnu'}
                {' · '}aucun scan du transporteur
            </div>
        </Carte>
    );
}

/**
 * Le badge de la carte dit le NOMBRE DE COMMANDES de la fiche rattachee —
 * c'est ce qui situe l'appelant avant de composer : un habitue, un premier
 * achat, ou quelqu'un qui n'a encore rien commande (panier abandonne).
 *
 * SANS FICHE RATTACHEE : AUCUN BADGE, et c'est une decision, pas un oubli
 * (retour de demo du 11/08/2026). Ni « Nouveau client » — faux, on n'en sait
 * rien —, ni « Inconnu » ou « Aucune fiche client » — redondant avec la carte
 * elle-meme, qui n'affiche que le numero et la ligne de detail. Ne pas
 * remettre de badge de repli.
 */
function BadgeCommandes({ tache }) {
    if (!tache.client_id || tache.nb_commandes === null || tache.nb_commandes === undefined) {
        return null;
    }
    if (tache.nb_commandes === 0) return <Badge ton="blue">Nouveau client</Badge>;
    if (tache.nb_commandes === 1) return <Badge ton="blue">1re commande</Badge>;
    return <Badge ton="sage">{tache.nb_commandes} commandes</Badge>;
}

function LigneTache({ tache, faite, surBasculer, surOuvrir, panneau, ancre }) {
    const tel = telephoneLisible(tache.numero);
    const etiquette = typeTache(tache.type);
    const cliquable = surOuvrir !== null;
    // ROUGE VIF pour « A completer » (A9) : bordure gauche epaisse, fond
    // rouge tres clair, badge plein. Seulement tant que la tache est
    // ouverte — une fois faite, elle redevient une ligne barree comme les
    // autres, sinon « Fait aujourd'hui » crierait encore.
    const prioritaire = !faite && tache.type === 'a_completer';

    return (
        <Carte
            {...ancre}
            style={{
                ...styles.ligne,
                ...(cliquable ? styles.cliquable : styles.orpheline),
                ...(prioritaire ? styles.lignePrioritaire : null),
                ...(faite ? styles.ligneFaite : null),
            }}
            {...(cliquable
                ? {
                    onClick: surOuvrir,
                    role: 'button',
                    tabIndex: 0,
                    onKeyDown: (e) => {
                        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); surOuvrir(); }
                    },
                }
                : {})}
        >
          <div style={styles.corps}>
            {/* stopPropagation : sans lui, cocher declencherait AUSSI le clic
                de la carte et ouvrirait la fiche dans le meme geste. */}
            <input
                type="checkbox"
                checked={faite}
                onChange={surBasculer}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
                style={styles.case}
                aria-label={faite ? 'Rouvrir la tâche' : 'Marquer la tâche comme faite'}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
            {/* PAS DE BADGE DE PRIORITE : la priorite continue de trier la
                file cote serveur, elle ne s'affiche plus. Retour de demo du
                11/08/2026. Le badge de TYPE, lui, est requis : « À rappeler »
                et « À compléter » cohabitent et doivent se distinguer au
                premier coup d'oeil (etape D). */}
            <div style={styles.ligneHaut}>
                {/* DEUX GROUPES, ET LA SEPARATION EST LE PROPOS.
                    A GAUCHE, CE QUI DECRIT LE CLIENT : son nom, son
                    anciennete, son insistance. Trois faits sur la meme
                    personne, qui se lisent ensemble et dans cet ordre.
                    A DROITE, CE QU'IL Y A A FAIRE : le type de la tache.
                    Ce n'est pas une caracteristique du client, c'est une
                    consigne pour Jay — la coller aux autres badges les
                    faisait lire comme une seule liste de qualites, et « A
                    rappeler » se noyait entre « 3 commandes » et « 2 appels
                    manques ». Separe, il redevient ce qu'il est : la nature
                    de la ligne. */}
                <div style={styles.groupeClient}>
                    {tache.client_nom && (
                        <span style={{ ...styles.nom, ...(faite ? styles.barre : null) }}>
                            {tache.client_nom}
                        </span>
                    )}
                    {!faite && <BadgeCommandes tache={tache} />}

                    {/* A PARTIR DE 2 SEULEMENT. « 1 appel manqué » est le cas
                        normal : l'afficher partout noierait l'exception. Au-dela,
                        la personne a insiste, et c'est la seule information qui
                        distingue vraiment les lignes — elles ont toutes la meme
                        priorite. C'est aussi le critere de tri, apres priorite. */}
                    {!faite && tache.nb_appels_manques >= 2 && (
                        <Badge ton="red">{tache.nb_appels_manques} appels manqués</Badge>
                    )}
                </div>

                {!faite && <Badge ton={etiquette.ton}>{etiquette.texte}</Badge>}
            </div>

            {/* LE NUMERO EST L'ELEMENT DOMINANT DE LA LIGNE, forme reprise du
                prototype : chasse fixe, 19 px, gras. C'est ce que Jay va
                composer — la seule information de la carte dont il a besoin
                les yeux sur son telephone plutot que sur l'ecran. Il est donc
                en gros pour toutes les lignes, avec fiche ou non.

                SAUF POUR UNE TACHE D'AVIS, qui est le seul type de la file a
                ne viser ni une fiche ni un numero : elle vise un avis. Sans
                cette exception, la carte afficherait « numéro inconnu » en
                19 px pour un avis Trustpilot — l'element le plus visible de
                la ligne serait une information fausse. Elle affiche a la
                place la note et la source, et dit ou aller. */}
            {tache.avis_id
                ? <div style={{ ...styles.avis, ...(faite ? styles.barre : null) }}>
                    <span style={{ color: couleurNoteAvis(tache.avis_note) }}>
                        {etoilesAvis(tache.avis_note) ?? 'Note inconnue'}
                    </span>
                    <span style={styles.avisSource}>
                        {sourceAvis(tache.avis_source).texte}
                        {!tache.client_id && ' · onglet Avis pour rattacher la fiche'}
                    </span>
                  </div>
                : <div style={{ ...styles.telephone, ...(faite ? styles.barre : null) }}>
                    <span aria-hidden="true">📞</span> {tel ?? 'numéro inconnu'}
                  </div>}

            {/* LA LIGNE DE DETAIL NE DIT QUE LE FAIT — « Appel manqué le
                07/08 à 15:59 » — et rien d'autre. Ville, numero repete,
                « depuis le ... » : tout ce que la carte disait deja ailleurs
                a ete retire au retour de demo du 11/08/2026. Seule exception,
                les taches faites gardent leur heure de cloture : c'est
                l'information qui permet de rouvrir la bonne ligne apres un
                clic sur la mauvaise. */}
            <div style={styles.ligneBas}>
                {[
                    detailTache(tache.detail),
                    faite && tache.fait_le
                        ? `fait à ${dateHeure(tache.fait_le).slice(-5)}`
                        : null,
                ]
                    .filter(Boolean)
                    .map((morceau, i) => (
                        <span key={i}>{i > 0 && '· '}{morceau}</span>
                    ))}
            </div>

            {/* La qualification, sur les cartes CLOSES qui en portent une —
                c'est l'historique qui fournit ces champs. Les lignes de
                /api/file-du-jour ne les envoient pas : « Fait aujourd'hui »
                ne change pas, par decision du 13/08/2026. Une tache close
                sans qualification (avant la migration 005, ou type non
                qualifiable) n'affiche simplement rien. */}
            {faite && (() => {
                const badges = badgesQualification(tache.qualif_probleme, tache.qualif_issue,
                                                  tache.qualif_ressenti);
                if (badges.length === 0 && !tache.qualif_commentaire) return null;
                return (
                    <div style={styles.qualifClose}>
                        {badges.map((b, i) => <Badge key={i} ton={b.ton}>{b.texte}</Badge>)}
                        {tache.qualif_commentaire && (
                            <span style={styles.qualifCommentaire}>{tache.qualif_commentaire}</span>
                        )}
                    </div>
                );
            })()}

            {/* Le panneau de qualification, rendu DANS la carte de la tache
                qu'il concerne. stopPropagation : la carte est cliquable et
                ouvrirait la fiche a chaque clic dans un menu deroulant. */}
            {panneau && (
                <div
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                >
                    {panneau}
                </div>
            )}
            </div>
          </div>
        </Carte>
    );
}

/**
 * Un groupe de choix en BOUTONS, pas en menu deroulant.
 *
 * Jay remplit ce panneau le telephone a l'oreille, en parlant. Un menu a
 * huit entrees demande d'ouvrir une popup et de LIRE une liste ; des boutons
 * montrent tout d'un coup, se reperent par position — le meme motif est
 * toujours au meme endroit — et se choisissent d'un seul clic. Meme
 * raisonnement que le numero en gros sur la carte : ce qui se fait les yeux
 * ailleurs doit se faire sans lecture attentive.
 *
 * Se corrige d'un clic : choisir un autre bouton remplace le choix, il n'y a
 * pas d'etat coche/decoche a comprendre.
 *
 * `retirable` — POUR LES CHOIX FACULTATIFS SEULEMENT. Recliquer le bouton
 * actif le desactive et revient a « pas de reponse ».
 * Un facultatif qui devient irreversible au premier clic n'est plus
 * facultatif : Jay clique « mecontent » par erreur et n'a plus aucun moyen
 * de revenir a « je ne sais pas ». Il ne lui resterait qu'a annuler tout le
 * panneau et a le rouvrir.
 * VOLONTAIREMENT PAS ACTIF PAR DEFAUT : sur « Probleme » et « Issue », qui
 * sont obligatoires, pouvoir tout deselectionner n'offrirait qu'une facon
 * de bloquer « Valider » sans comprendre pourquoi.
 */
function ChoixBoutons({ options, valeur, surChoisir, enCours, retirable = false }) {
    return (
        <div style={styles.groupeChoix} role="radiogroup">
            {options.map((o) => {
                const actif = valeur === o.valeur;
                return (
                    <button
                        key={o.valeur}
                        type="button"
                        onClick={() => surChoisir(actif && retirable ? '' : o.valeur)}
                        disabled={enCours}
                        role="radio"
                        aria-checked={actif}
                        // Le titre n'apparait qu'au survol, mais il est le
                        // seul endroit ou le comportement est ecrit : sans
                        // lui, la deselection ne se decouvre que par accident.
                        title={actif && retirable ? 'Cliquer à nouveau pour retirer' : undefined}
                        style={actif ? styles.choixActif : styles.choix}
                    >{o.texte}</button>
                );
            })}
        </div>
    );
}

/**
 * « Je suis en train d'appeler le client » — le panneau de l'etape D.
 *
 * Probleme et issue OBLIGATOIRES, commentaire facultatif. Tant que Valider
 * n'a pas abouti, la tache reste ouverte : fermer le panneau, recharger la
 * page, tout laisse la file intacte. C'est le serveur qui clot la tache et
 * ecrit la qualification en une transaction — POST /api/taches/:id/qualifier.
 *
 * EN CAS D'ECHEC, LA SAISIE NE DISPARAIT JAMAIS : le panneau reste ouvert,
 * choix et commentaire en place, avec un bouton « Réessayer ». Meme regle que
 * la note apres appel.
 */
function PanneauQualification({ tache, surValidee, surAnnuler, surErreurDonnees }) {
    const [probleme, setProbleme] = useState('');
    const [issue, setIssue] = useState('');
    // FACULTATIF : '' est une reponse valable, pas un formulaire incomplet.
    // Il ne figure donc PAS dans `pret` ci-dessous.
    const [ressenti, setRessenti] = useState('');
    const [commentaire, setCommentaire] = useState('');
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);

    const pret = probleme !== '' && issue !== '';

    async function valider(evenement) {
        evenement.preventDefault();
        if (!pret || enCours) return;
        setEnCours(true);
        setErreur(null);
        try {
            const { tache: maj } = await qualifierTache(
                tache.id, { probleme, issue, ressenti, commentaire });
            surValidee(maj);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur(err.message === 'tache deja close'
                ? 'Cette tâche a déjà été close — actualisez la liste.'
                : 'La qualification n’a pas pu être enregistrée. Votre saisie est conservée.');
        } finally {
            setEnCours(false);
        }
    }

    return (
        <form onSubmit={valider} style={styles.panneau}>
            <div style={styles.panneauTitre}>Je suis en train d’appeler le client</div>

            <div style={styles.panneauEtiquette}>Problème rencontré</div>
            <ChoixBoutons
                options={PROBLEMES_APPEL}
                valeur={probleme}
                surChoisir={setProbleme}
                enCours={enCours}
            />

            <div style={styles.panneauEtiquette}>Issue</div>
            <ChoixBoutons
                options={ISSUES_APPEL}
                valeur={issue}
                surChoisir={setIssue}
                enCours={enCours}
            />

            {/* TROISIEME QUESTION, ENTRE ISSUE ET COMMENTAIRE.
                Deux dimensions differentes : l'issue dit ou en est LE
                PROBLEME, celle-ci ou en est LE CLIENT. « Resolu » +
                « mecontent » est frequent, et c'est le cas qui compte le
                plus — un troisieme bouton dans Issue aurait force a choisir
                entre les deux et perdu l'information a chaque fois.
                `retirable` : voir ChoixBoutons. */}
            <div style={styles.panneauEtiquette}>Ressenti client (facultatif)</div>
            <ChoixBoutons
                options={RESSENTIS_APPEL}
                valeur={ressenti}
                surChoisir={setRessenti}
                enCours={enCours}
                retirable
            />

            <label style={styles.panneauChampCommentaire}>
                <span style={styles.panneauEtiquette}>Commentaire (facultatif)</span>
                <textarea
                    value={commentaire}
                    onChange={(e) => setCommentaire(e.target.value)}
                    rows={2}
                    style={styles.panneauSaisie}
                    disabled={enCours}
                />
            </label>

            {erreur && <div style={styles.panneauErreur}>{erreur}</div>}

            <div style={styles.panneauActions}>
                <button
                    type="submit"
                    disabled={enCours || !pret}
                    style={{
                        ...styles.panneauBouton,
                        ...(enCours || !pret ? styles.panneauBoutonInactif : null),
                    }}
                >
                    {enCours ? 'Enregistrement…' : erreur ? 'Réessayer' : 'Valider'}
                </button>
                <BoutonSecondaire onClick={surAnnuler} disabled={enCours}>
                    Annuler
                </BoutonSecondaire>
                {/* Un bouton desactive doit dire pourquoi — meme regle que le
                    formulaire de tache. */}
                {!pret && !enCours && (
                    <span style={styles.panneauRaison}>
                        Choisissez le problème et l’issue.
                    </span>
                )}
            </div>
        </form>
    );
}

const styles = {
    page: { maxWidth: 900, margin: '0 auto', padding: '28px 24px 48px' },
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    alerte: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    // Vert et non ambre : une nouvelle tache n'est pas un incident. L'ambre est
    // reserve a ce qui va mal — Tasker muet, echec de bascule, base a terre.
    bandeau: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 14, flexWrap: 'wrap',
        padding: '11px 14px', background: C.sage, borderColor: C.sageLine,
        color: C.forestDark, fontSize: 14, marginBottom: 10,
    },
    boutonBandeau: {
        font: `600 13px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8,
        padding: '7px 14px', cursor: 'pointer', whiteSpace: 'nowrap',
    },
    panneBas: { padding: '14px 16px', marginTop: 12, background: C.redBg, borderColor: '#EBC7C1', color: C.red, fontSize: 14 },
    panneDetail: { marginTop: 5, fontSize: 13.5 },
    piedTasker: { fontSize: 13, color: C.soft, margin: '18px 2px 0' },
    ligne: { padding: '14px 16px', marginBottom: 10 },
    // « A completer » : la priorite de la direction, visible de loin. Le
    // numero reste en 22 px sur fond clair, le contraste tient.
    lignePrioritaire: { borderLeft: `7px solid ${C.redVif}`, background: C.redVifBg },
    ligneFaite: { opacity: 0.55, borderColor: C.line },
    // Les pastilles de filtre (A7).
    pastilles: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 },
    pastille: {
        font: `600 13.5px ${font}`, color: C.ink, background: C.card,
        border: `1px solid ${C.sageLine}`, borderRadius: 999,
        padding: '7px 14px', cursor: 'pointer', whiteSpace: 'nowrap',
    },
    pastilleActive: { background: C.forest, borderColor: C.forest, color: '#FFFFFF' },
    pastilleActiveRouge: { background: C.redVif, borderColor: C.redVif, color: '#FFFFFF' },
    pastilleRetard: { color: C.redVif, borderColor: C.redVif },
    // Les groupes de commandes en tete (lot C4).
    titreGroupe: {
        fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em',
        color: C.soft, fontWeight: 700, margin: '14px 2px 8px',
    },
    carteCommande: { borderLeft: `7px solid ${C.jaune}`, background: '#FFFEF7' },
    carteRetard: { borderLeft: `7px solid ${C.redVif}`, background: C.redVifBg },
    numeroCommande: {
        font: `700 22px ${mono}`, letterSpacing: '0.02em', color: C.ink,
        background: 'transparent', border: 'none', padding: 0, cursor: 'pointer',
        textDecoration: 'underline', textUnderlineOffset: 4, textDecorationColor: C.sageLine,
    },
    numeroCommandeTexte: { font: `700 22px ${mono}`, letterSpacing: '0.02em', color: C.ink },
    lienClient: {
        font: `700 15px ${font}`, color: C.forest, background: 'transparent',
        border: 'none', padding: 0, cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 3,
    },
    sansFiche: { font: `13px ${font}`, color: C.amber },
    pastilleCompte: { fontWeight: 500, opacity: 0.85 },
    corps: { display: 'flex', gap: 14, alignItems: 'flex-start' },
    case: { marginTop: 3, width: 17, height: 17, accentColor: C.forest, cursor: 'pointer', flex: '0 0 auto' },
    barre: { textDecoration: 'line-through' },
    titreFaites: {
        fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em',
        color: C.soft, fontWeight: 700, margin: '22px 2px 10px',
    },
    cliquable: { cursor: 'pointer' },
    // Une carte sans fiche n'a plus AUCUN marqueur visuel — ni badge, ni
    // phrase, ni bordure ambre : elle n'est simplement pas cliquable.
    // Decision du retour de demo du 11/08/2026.
    orpheline: {},
    // space-between pousse le badge de type a l'extreme droite. Le
    // flexWrap est garde : sur une fenetre etroite le badge passe a la
    // ligne plutot que d'ecraser le nom, et il reste a droite.
    ligneHaut: {
        display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        justifyContent: 'space-between',
    },
    // Le groupe de gauche garde le comportement d'avant : les trois faits
    // sur le client, colles les uns aux autres.
    groupeClient: {
        display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        minWidth: 0,
    },
    nom: { fontWeight: 700, fontSize: 16, color: C.ink },
    // 22 px : LE NUMERO DOMINE LA CARTE. C'est ce que Jay compose, les yeux
    // sur son telephone — monte d'un cran au retour de demo du 11/08/2026.
    telephone: {
        font: `700 22px ${mono}`, letterSpacing: '0.02em',
        color: C.ink, marginTop: 8,
    },
    // La ligne dominante d'une tache d'AVIS. Meme place et meme poids que le
    // numero — c'est l'information qu'on regarde en premier — mais en
    // etoiles : il n'y a personne a appeler tant que la fiche n'est pas
    // rattachee.
    avis: {
        display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap',
        font: `700 20px ${font}`, letterSpacing: '0.06em', marginTop: 8,
    },
    avisSource: { font: `600 13px ${font}`, letterSpacing: 0, color: C.soft },
    ligneBas: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6, fontSize: 13.5, color: C.soft },
    note: { marginTop: 12, fontSize: 13, color: C.soft },
    qualifClose: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 },
    qualifCommentaire: { fontSize: 13.5, color: C.ink, whiteSpace: 'pre-wrap' },

    // L'acces a l'archive : un bouton texte, pas une carte — il ne doit pas
    // concurrencer la file, juste etre trouvable.
    boutonHistorique: {
        font: `600 13px ${font}`, color: C.soft, background: 'transparent',
        border: 'none', padding: 0, margin: '14px 2px 0', cursor: 'pointer',
        textDecoration: 'underline', textUnderlineOffset: 3,
    },
    historique: { marginTop: 16 },
    historiqueHaut: {
        display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
        marginBottom: 10,
    },
    historiqueTitre: {
        fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em',
        color: C.soft, fontWeight: 700,
    },
    historiqueDate: {
        font: `14px ${font}`, color: C.ink, padding: '7px 10px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        background: C.card, outlineColor: C.forest,
    },
    historiqueAide: { fontSize: 13, color: C.soft, margin: '4px 2px 8px' },

    // Le panneau de qualification, dans la carte de la tache. Fond et bordure
    // sauge comme le formulaire de tache : c'est une saisie, pas une alerte.
    //
    // TOUT EST PLUS GROS QUE LE RESTE DE L'ECRAN, et c'est voulu (retour du
    // 13/08/2026) : Jay le remplit le telephone a l'oreille, en parlant a un
    // client. Meme raisonnement que le numero en 22 px sur la carte — ce qui
    // se fait les yeux ailleurs doit se voir sans lecture attentive. Ne pas
    // « harmoniser » ces tailles vers le bas.
    panneau: {
        marginTop: 14, padding: '18px 20px', cursor: 'default',
        background: '#FBFCFA', border: `1px solid ${C.sageLine}`, borderRadius: 10,
    },
    panneauTitre: { font: `700 19px ${font}`, color: C.ink, marginBottom: 14 },
    panneauEtiquette: {
        display: 'block', fontSize: 13, textTransform: 'uppercase',
        letterSpacing: '0.05em', fontWeight: 700, color: C.soft, marginBottom: 8,
    },
    groupeChoix: { display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 },
    choix: {
        font: `600 15.5px ${font}`, color: C.ink, background: C.card,
        border: `1.5px solid ${C.sageLine}`, borderRadius: 10,
        padding: '12px 18px', cursor: 'pointer', textAlign: 'left',
    },
    choixActif: {
        font: `700 15.5px ${font}`, color: '#FFFFFF', background: C.forest,
        border: `1.5px solid ${C.forest}`, borderRadius: 10,
        padding: '12px 18px', cursor: 'pointer', textAlign: 'left',
    },
    panneauChampCommentaire: { display: 'block', marginBottom: 14 },
    panneauSaisie: {
        font: `15px/1.5 ${font}`, color: C.ink, padding: '11px 13px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        background: C.card, outlineColor: C.forest, width: '100%',
        resize: 'vertical',
    },
    panneauErreur: { color: C.red, fontSize: 14, marginBottom: 10 },
    panneauActions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
    panneauBouton: {
        font: `700 15.5px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 10, padding: '12px 22px', cursor: 'pointer',
    },
    panneauBoutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },
    panneauRaison: { fontSize: 13.5, color: C.amber },
};
