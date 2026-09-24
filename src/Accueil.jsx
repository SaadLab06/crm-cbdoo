// Ossature de l'appli connectee : en-tete, bandeau de degradation, contenu.
//
// L'ecran affiche est decide ici, pas dans App.jsx : App tranche la SESSION,
// Accueil tranche la NAVIGATION. Deux questions differentes.
//
// Trois ecrans : la FILE DU JOUR — l'accueil —, la recherche, et la fiche.
// La recherche s'atteint depuis la file, jamais l'inverse : Jay commence sa
// journee par ce qu'il a a faire, pas devant un champ vide.
//
// LES ONGLETS HORS PERIMETRE RESTENT MASQUES, `actif: false` ci-dessous.
// Ni visibles, ni grises, ni cliquables-mais-vides. Un onglet sur lequel on
// clique et ou il n'y a rien fait perdre confiance dans tout le reste de
// l'appli — c'est la decision de CLAUDE.md, section 7. Le code des entrees
// est conserve pour que l'ordre du prototype se retrouve le jour ou un lot
// les ouvre, mais rien ne s'affiche tant que `actif` est faux.

import { useCallback, useEffect, useRef, useState } from 'react';
import { C, font } from './palette.js';
import { Onglets } from './composants.jsx';
import { usePouls } from './pouls.js';
import { installerRacine } from './navigation.js';
import FileDuJour from './FileDuJour.jsx';
import Clients from './Clients.jsx';
import Commandes from './Commandes.jsx';
import Telephone from './Telephone.jsx';
import Mails from './Mails.jsx';
import Retours from './Retours.jsx';
import Renvois from './Renvois.jsx';
import Avis from './Avis.jsx';
import Transporteur from './Transporteur.jsx';
import Stock from './Stock.jsx';
import Historique from './Historique.jsx';
import Fiche from './Fiche.jsx';

/**
 * Bandeau de degradation. Persistant, non bloquant, sans terme technique.
 *
 * REGLE, valable pour tous les ecrans : quand la base ne repond pas, l'appli
 * le DIT et laisse Jay circuler. Jamais de fenetre modale, jamais de message
 * technique — Jay ne doit voir ni la base ni un outil technique — et surtout
 * elle ne laisse jamais croire qu'une liste vide signifie « aucun resultat »
 * alors qu'elle signifie « donnees indisponibles ».
 */
function BandeauBaseInjoignable({ surReessayer, enCours }) {
    return (
        <div style={styles.bandeau} role="status">
            <span>
                <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                L’application reste utilisable, mais aucune fiche ni commande ne
                s’affichera tant que la connexion n’est pas rétablie.
            </span>
            <button type="button" onClick={surReessayer} disabled={enCours} style={styles.boutonBandeau}>
                {enCours ? 'Vérification…' : 'Réessayer'}
            </button>
        </div>
    );
}

/**
 * Ordre repris du prototype. `actif: false` = pas rendu du tout.
 */
const ONGLETS = [
    { id: 'file', libelle: 'File du jour', actif: true },
    { id: 'clients', libelle: 'Clients', actif: true },
    { id: 'commandes', libelle: 'Commandes', actif: true },
    { id: 'telephone', libelle: 'Téléphone', actif: true },
    { id: 'mails', libelle: 'Mails', actif: true },
    { id: 'retours', libelle: 'Retours', actif: true },
    { id: 'renvois', libelle: 'Renvois', actif: true },
    // « Transporteur » et non « Chronopost » : l'onglet du prototype ne
    // montrait qu'un transporteur, or Jay veut ses colis non livres TOUS
    // transporteurs confondus — et Colissimo en represente le plus gros
    // volume. Un onglet par transporteur l'obligerait a regarder a trois
    // endroits pour se faire une idee.
    { id: 'transporteur', libelle: 'Transporteur', actif: true },
    // Stock SAV (23/09/2026) : Jay ENVOIE ses mouvements de stock a la
    // base Stock et verifie qu'ils sont arrives. Brief : brief-stock.md.
    { id: 'stock', libelle: 'Stock SAV', actif: true },
    // Historique (lot C5, 24/09/2026) : le journal de toutes les actions de
    // Jay sur les commandes, filtrable. Lecture seule.
    { id: 'historique', libelle: 'Historique', actif: true },
    // Ouvert par le Lot Avis (18/08/2026). Trois sources, rattachement a la
    // main : la collecte est automatique, le rattachement ne l'est pas et ne
    // peut pas l'etre — voir l'en-tete de Avis.jsx.
    { id: 'avis', libelle: 'Avis', actif: false },
    { id: 'regles', libelle: 'Règles SAV', actif: false }, // Lot 6
];

const ONGLETS_VISIBLES = ONGLETS.filter((o) => o.actif);

// Les entrees de pile qui sont des ONGLETS, par opposition a un ecran de
// detail comme la fiche. Sert a retrouver l'onglet a souligner quand le
// sommet de la pile est une fiche.
const IDS_ONGLETS = new Set(ONGLETS.map((o) => o.id));

const LIBELLES_RETOUR = {
    file: '\u2190 Retour \u00e0 la file',
    clients: '\u2190 Retour aux clients',
    commandes: '\u2190 Retour aux commandes',
    telephone: '\u2190 Retour au t\u00e9l\u00e9phone',
    mails: '\u2190 Retour aux mails',
    retours: '\u2190 Retour aux retours',
    renvois: '\u2190 Retour aux renvois',
    transporteur: '\u2190 Retour au transporteur',
    stock: '\u2190 Retour au stock SAV',
    historique: '\u2190 Retour \u00e0 l\u2019historique',
    avis: '\u2190 Retour aux avis',
    fiche: '\u2190 Retour \u00e0 la fiche pr\u00e9c\u00e9dente',
};

// Numero du telephone SAV, celui que Tasker fait remonter. Il vient du cahier
// des charges, pas d'un reglage : en constante plutot qu'au milieu du JSX,
// pour qu'il se trouve du premier coup le jour ou il change.
const TELEPHONE_SAV = '07 83 34 82 95';

export default function Accueil({
    baseJoignable, surReessayer, verificationEnCours, surDeconnexion, surSessionExpiree,
}) {
    // =================================================================
    // UNE PILE DE NAVIGATION, PAS UN ECRAN COURANT.
    //
    // L'etat precedent tenait UN SEUL cran d'histoire, dans `ecran.origine` :
    // une fiche ouverte depuis une fiche — c'est possible, `surOuvrirFiche`
    // est passe a Fiche.jsx — perdait le chainage et renvoyait a l'onglet.
    // La pile le garde, et le sommet est l'ecran affiche.
    //
    // LES ONGLETS EMPILENT AUSSI. Fichier -> Clients -> Mails, puis retour
    // ramene a Clients : c'est ce que fait un navigateur, c'est ce qu'attend
    // le geste retour. Deux clics de suite sur le meme onglet n'empilent
    // rien — on ecrase les doublons consecutifs, sinon la fleche defilerait
    // des ecrans identiques.
    //
    // Une entree : { nom: 'file' | 'clients' | ... } | { nom: 'fiche', clientId }
    // =================================================================
    const pileRef = useRef([{ nom: 'file' }]);
    const [pile, setPile] = useState(pileRef.current);

    // La pile vit dans une ref ET dans un etat. La ref est L'AUTORITE : elle
    // est lue par le gestionnaire de `popstate`, qui n'est abonne qu'une fois
    // et ne verrait sinon que la valeur du premier rendu. L'etat ne sert qu'a
    // declencher le re-rendu. Ne les desynchronise jamais : passe par poser().
    const poser = useCallback((suivante) => {
        pileRef.current = suivante;
        setPile(suivante);
    }, []);

    // Le pare-chocs de la racine — voir l'effet d'historique plus bas.
    const sortieArmee = useRef(false);

    const empiler = useCallback((entree) => {
        const sommet = pileRef.current[pileRef.current.length - 1];
        // Doublon consecutif : recliquer l'onglet actif ne cree pas d'entree.
        if (sommet.nom === entree.nom && sommet.clientId === entree.clientId) return;

        const suivante = [...pileRef.current, entree];
        window.history.pushState({ crm: 'ecran', profondeur: suivante.length }, '');
        // Jay a navigue : le droit de sortir par la fleche se reperd. Sans ce
        // rearmement, un « retour » refuse le matin laisserait l'appli
        // sortable d'un seul geste pour le reste de la journee.
        sortieArmee.current = false;
        poser(suivante);
    }, [poser]);

    // Le SEUL depilement passe par l'historique du navigateur. La fleche a
    // l'ecran ne touche pas la pile : elle demande un retour au navigateur,
    // qui emet `popstate`, qui depile. Un seul chemin — deux sources de
    // verite finiraient par diverger, et le symptome serait une fleche qui
    // marche une fois sur deux.
    const revenir = useCallback(() => { window.history.back(); }, []);

    useEffect(() => {
        // Pose la sentinelle sous la racine. Idempotent — voir
        // navigation.js : StrictMode rejoue cet effet en developpement.
        installerRacine();

        function surRetourNavigateur(ev) {
            if (ev.state?.crm === 'ecran') {
                // Retour a l'interieur de l'appli. On depile jusqu'a la
                // profondeur portee par l'entree, jamais en dessous de 1.
                const profondeur = Math.max(1, ev.state.profondeur ?? 1);
                poser(pileRef.current.slice(0, profondeur));
                sortieArmee.current = false;
                return;
            }

            // On a atterri sur la sentinelle : Jay demande a sortir depuis la
            // racine.
            //
            // ON REFUSE UNE SEULE FOIS, PUIS ON LAISSE PASSER. Une appli dont
            // la fleche du navigateur ne sort jamais est un bug en soi sur PC.
            // Le premier retour repose la racine — il protege du geste
            // involontaire, celui qui ferait perdre un formulaire en cours.
            // Le second traverse : s'il insiste, c'est qu'il veut sortir.
            if (!sortieArmee.current) {
                sortieArmee.current = true;
                window.history.pushState(
                    { crm: 'ecran', profondeur: pileRef.current.length }, '',
                );
                return;
            }
            // Il insiste : on laisse partir.
            window.history.back();

            // MAIS LE RETOUR PEUT NE RIEN FAIRE. Si le CRM a ete ouvert dans
            // un onglet neuf — un signet, le cas courant — il n'y a rien
            // derriere : la page ne se decharge pas et on reste GARE SUR LA
            // SENTINELLE. L'historique se retrouve alors decale d'un cran par
            // rapport a la pile, et le retour suivant ne ramene plus au bon
            // ecran : Jay quitte la fiche et reste sur la fiche.
            //
            // On ne peut pas fermer un onglet a la place de Jay, et c'est tres
            // bien ainsi. Ce qu'on peut faire, c'est ne pas laisser l'appli
            // desaccordee : si l'on est toujours la, on repose la racine et on
            // rearme le refus. Constate au banc du 08/09/2026.
            window.setTimeout(() => {
                if (window.history.state?.crm !== 'sentinelle') return;
                sortieArmee.current = false;
                window.history.pushState(
                    { crm: 'ecran', profondeur: pileRef.current.length }, '',
                );
            }, 150);
        }

        window.addEventListener('popstate', surRetourNavigateur);
        return () => window.removeEventListener('popstate', surRetourNavigateur);
    }, [poser]);

    const ecran = pile[pile.length - 1];

    // L'onglet a souligner quand le sommet est une fiche : le dernier onglet
    // traverse en descendant la pile. Une fiche ouverte depuis une fiche
    // ouverte depuis les mails souligne toujours « Mails ».
    let ongletActif = 'file';
    for (let i = pile.length - 1; i >= 0; i -= 1) {
        if (IDS_ONGLETS.has(pile[i].nom)) { ongletActif = pile[i].nom; break; }
    }

    // Ce qu'il y a SOUS le sommet : c'est la que la fleche ramene, et c'est
    // donc ce que son libelle doit nommer.
    const dessous = pile.length > 1 ? pile[pile.length - 2] : null;

    // LE SOUS-ONGLET DU TELEPHONE VIT ICI, pas dans Telephone.jsx.
    // Cet ecran est demonte des qu'une fiche s'ouvre — c'est ce qui garantit
    // son rechargement au retour. Un etat local disparaitrait avec lui : Jay
    // partirait des conversations SMS et reviendrait sur l'historique
    // d'appels. Accueil, lui, ne se demonte jamais.
    const [sousOngletTel, setSousOngletTel] = useState('appels');

    // LE SONDAGE VIT ICI, comme le sous-onglet du telephone, et pour la meme
    // raison : Accueil ne se demonte jamais. Pose dans FileDuJour, il mourrait
    // a chaque ouverture de fiche et repartirait decale au retour.
    //
    // ETAPE 2 : seule la file du jour s'en sert. Les trois autres ecrans le
    // recevront quand la forme aura tourne une vraie journee — le pouls porte
    // deja leurs groupes, il n'y a rien a ajouter cote serveur.
    const { pouls, battre } = usePouls();

    const surErreurDonnees = useCallback((err) => {
        if (err?.name === 'SessionExpiree') surSessionExpiree();
    }, [surSessionExpiree]);

    const ouvrirFiche = useCallback((clientId) => {
        empiler({ nom: 'fiche', clientId });
    }, [empiler]);

    // L'onglet Stock, PREREMPLI : c'est ce que fait le panneau « Modifier
    // la commande » quand la commande est deja exportee (type « Cadeau ou
    // ajout », commande en place). L'entree porte le preremplissage ; un
    // onglet Stock ouvert a la main n'en a pas.
    const ouvrirStock = useCallback((prerempli) => {
        empiler({ nom: 'stock', prerempli });
    }, [empiler]);

    // L'onglet Commandes, CIBLE sur une commande : depuis la file du jour
    // (expedition en retard, commande a valider) et l'historique. L'entree
    // porte la cible ; un onglet ouvert a la main n'en a pas. Deux clics
    // sur deux commandes differentes empilent deux entrees, c'est voulu.
    const ouvrirCommande = useCallback((commande) => {
        const cible = { id: commande.id, numero: commande.numero_affiche ?? commande.numero ?? commande.id };
        const sommet = pileRef.current[pileRef.current.length - 1];
        if (sommet.nom === 'commandes' && sommet.cible?.id === cible.id) return;
        const suivante = [...pileRef.current, { nom: 'commandes', cible }];
        window.history.pushState({ crm: 'ecran', profondeur: suivante.length }, '');
        sortieArmee.current = false;
        poser(suivante);
    }, [poser]);

    return (
        <div style={styles.page}>
            {/* Bandeau repris du prototype : vert fonce pleine largeur, marque
                en gros a gauche, etat de session a droite. C'est lui qui donne
                a l'ecran son air de logiciel installe plutot que de page web.
                La marque n'est plus cliquable : les onglets, juste dessous,
                sont desormais la navigation. */}
            <header style={styles.entete}>
                <div style={styles.marqueBloc}>
                    <span style={styles.marque}>CBDOO</span>
                    <span style={styles.sousMarque}>CRM SAV</span>
                </div>
                <div style={styles.enteteDroite}>
                    <span style={styles.session}>
                        Connecté : Jay · téléphone SAV {TELEPHONE_SAV}
                    </span>
                    <button type="button" onClick={surDeconnexion} style={styles.boutonDeconnexion}>
                        Se déconnecter
                    </button>
                </div>
            </header>

            {/* L'onglet actif d'une fiche est celui d'ou elle a ete ouverte :
                l'ecran garde son contexte, et recliquer l'onglet actif ramene
                a la liste — un retour naturel, en plus du bouton dedie. */}
            <Onglets
                onglets={ONGLETS_VISIBLES}
                actif={ongletActif}
                surChanger={(id) => empiler({ nom: id })}
            />

            {!baseJoignable && (
                <BandeauBaseInjoignable surReessayer={surReessayer} enCours={verificationEnCours} />
            )}

            {/*
              Rendu CONDITIONNEL et non masquage : quitter un ecran le demonte,
              y revenir le remonte, donc le recharge. C'est ce qui garantit
              qu'une tache close depuis une fiche ne reapparait pas dans la
              file au retour, sans aucun code de synchronisation.
            */}
            <main style={styles.contenu}>
                {ecran.nom === 'file' && (
                    <FileDuJour
                        pouls={pouls}
                        surBattre={battre}
                        surOuvrirFiche={ouvrirFiche}
                        surOuvrirCommande={ouvrirCommande}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'clients' && (
                    <Clients
                        surOuvrirFiche={ouvrirFiche}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'commandes' && (
                    <Commandes
                        key={ecran.cible?.id ?? 'liste'}
                        cible={ecran.cible ?? null}
                        surOuvrirFiche={ouvrirFiche}
                        surOuvrirStock={ouvrirStock}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'historique' && (
                    <Historique
                        surOuvrirCommande={ouvrirCommande}
                        surOuvrirFiche={ouvrirFiche}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'telephone' && (
                    <Telephone
                        sousOnglet={sousOngletTel}
                        surChangerSousOnglet={setSousOngletTel}
                        surOuvrirFiche={ouvrirFiche}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'mails' && (
                    <Mails
                        surOuvrirFiche={ouvrirFiche}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'retours' && (
                    <Retours surErreurDonnees={surErreurDonnees} />
                )}
                {ecran.nom === 'stock' && (
                    <Stock
                        prerempli={ecran.prerempli ?? null}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'renvois' && (
                    <Renvois
                        surOuvrirFiche={ouvrirFiche}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'transporteur' && (
                    <Transporteur
                        surOuvrirFiche={ouvrirFiche}
                        surOuvrirCommande={ouvrirCommande}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'avis' && (
                    <Avis
                        surOuvrirFiche={ouvrirFiche}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'fiche' && (
                    <Fiche
                        clientId={ecran.clientId}
                        surOuvrirFiche={ouvrirFiche}
                        surRetour={revenir}
                        libelleRetour={LIBELLES_RETOUR[dessous?.nom] ?? '← Retour à la file'}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
            </main>
        </div>
    );
}

const styles = {
    page: {
        minHeight: '100vh', background: C.paper,
        font: `16px/1.5 ${font}`, color: C.ink,
        display: 'flex', flexDirection: 'column',
    },
    entete: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 12, flexWrap: 'wrap',
        background: C.forestDark, color: '#FFFFFF', padding: '14px 22px',
    },
    marqueBloc: { display: 'flex', alignItems: 'baseline', gap: 10 },
    marque: { font: `800 19px ${font}`, letterSpacing: '-0.02em' },
    sousMarque: {
        font: `600 13px ${font}`, opacity: 0.75,
        letterSpacing: '0.08em', textTransform: 'uppercase',
    },
    enteteDroite: { display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' },
    session: { fontSize: 12.5, opacity: 0.8 },
    // Le bouton passe sur fond vert fonce : les couleurs de bordure et de
    // texte du reste de l'appli y seraient illisibles.
    boutonDeconnexion: {
        font: `13px ${font}`, color: '#FFFFFF',
        background: 'rgba(255, 255, 255, 0.10)',
        border: '1px solid rgba(255, 255, 255, 0.28)',
        borderRadius: 8, padding: '6px 12px', cursor: 'pointer',
    },
    bandeau: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 16, flexWrap: 'wrap', background: C.amberBg, color: C.amber,
        borderBottom: '1px solid #E8D3AE', padding: '11px 24px', fontSize: 14,
    },
    boutonBandeau: {
        font: `600 13px ${font}`, color: C.amber, background: 'transparent',
        border: `1px solid ${C.amber}`, borderRadius: 8,
        padding: '6px 12px', cursor: 'pointer', whiteSpace: 'nowrap',
    },
    contenu: { flex: 1 },
};
