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

import { useCallback, useState } from 'react';
import { C, font } from './palette.js';
import { Onglets } from './composants.jsx';
import { usePouls } from './pouls.js';
import FileDuJour from './FileDuJour.jsx';
import Clients from './Clients.jsx';
import Commandes from './Commandes.jsx';
import Telephone from './Telephone.jsx';
import Mails from './Mails.jsx';
import Retours from './Retours.jsx';
import Renvois from './Renvois.jsx';
import Avis from './Avis.jsx';
import Transporteur from './Transporteur.jsx';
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
    // Ouvert par le Lot Avis (18/08/2026). Trois sources, rattachement a la
    // main : la collecte est automatique, le rattachement ne l'est pas et ne
    // peut pas l'etre — voir l'en-tete de Avis.jsx.
    { id: 'avis', libelle: 'Avis', actif: false },
    { id: 'regles', libelle: 'Règles SAV', actif: false }, // Lot 6
];

const ONGLETS_VISIBLES = ONGLETS.filter((o) => o.actif);

// Numero du telephone SAV, celui que Tasker fait remonter. Il vient du cahier
// des charges, pas d'un reglage : en constante plutot qu'au milieu du JSX,
// pour qu'il se trouve du premier coup le jour ou il change.
const TELEPHONE_SAV = '07 83 34 82 95';

export default function Accueil({
    baseJoignable, surReessayer, verificationEnCours, surDeconnexion, surSessionExpiree,
}) {
    // Trois ecrans, pas de routeur : l'appli est mono-utilisateur sur un seul
    // poste, une URL partageable n'a aucun usage.
    //
    // LA FILE EST L'ACCUEIL. La recherche s'atteint depuis la file, jamais
    // l'inverse : Jay commence sa journee par ce qu'il a a faire, pas par un
    // champ vide.
    //
    // { nom: 'file' } | { nom: 'clients' } | { nom: 'fiche', clientId }
    const [ecran, setEcran] = useState({ nom: 'file' });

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

    // Ouvrir une fiche MEMORISE l'ecran d'ou l'on vient : revenir depuis une
    // fiche ouverte par la recherche doit ramener a la recherche, pas a la
    // file. Sans ca, chercher un client puis revenir renverrait ailleurs.
    const ouvrirFiche = useCallback((clientId) => {
        setEcran((precedent) => ({
            nom: 'fiche',
            clientId,
            origine: ['clients', 'commandes', 'telephone', 'mails', 'renvois',
                      'transporteur'].includes(precedent.nom)
                ? precedent.nom : 'file',
        }));
    }, []);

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
                actif={ecran.nom === 'fiche' ? (ecran.origine ?? 'file') : ecran.nom}
                surChanger={(id) => setEcran({ nom: id })}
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
                {ecran.nom === 'renvois' && (
                    <Renvois
                        surOuvrirFiche={ouvrirFiche}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'transporteur' && (
                    <Transporteur
                        surOuvrirFiche={ouvrirFiche}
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
                        surRetour={() => setEcran({ nom: ecran.origine ?? 'file' })}
                        libelleRetour={{
                            clients: '← Retour aux clients',
                            commandes: '← Retour aux commandes',
                            telephone: '← Retour au téléphone',
                            mails: '← Retour aux mails',
                            renvois: '← Retour aux renvois',
                            avis: '← Retour aux avis',
                        }[ecran.origine] ?? '← Retour à la file'}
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
