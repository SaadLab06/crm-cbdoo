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
import FileDuJour from './FileDuJour.jsx';
import Recherche from './Recherche.jsx';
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
 * Commandes est visible dans le prototype mais appartient au Lot 3 seulement
 * en lecture depuis la fiche : pas d'ecran dedie a cette etape.
 */
const ONGLETS = [
    { id: 'file', libelle: 'File du jour', actif: true },
    { id: 'recherche', libelle: 'Clients', actif: true },
    { id: 'commandes', libelle: 'Commandes', actif: false },
    { id: 'telephone', libelle: 'Téléphone', actif: false },
    { id: 'mails', libelle: 'Mails', actif: false },      // Lot 5
    { id: 'retours', libelle: 'Retours', actif: false },   // Lot 6
    { id: 'renvois', libelle: 'Renvois', actif: false },   // Lot 6
    { id: 'chrono', libelle: 'Chronopost', actif: false }, // Lot 6
    { id: 'avis', libelle: 'Avis', actif: false },         // Lot 7
    { id: 'regles', libelle: 'Règles SAV', actif: false }, // Lot 6
];

const ONGLETS_VISIBLES = ONGLETS.filter((o) => o.actif);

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
    // { nom: 'file' } | { nom: 'recherche' } | { nom: 'fiche', clientId }
    const [ecran, setEcran] = useState({ nom: 'file' });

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
            origine: precedent.nom === 'recherche' ? 'recherche' : 'file',
        }));
    }, []);
    const retourFile = useCallback(() => setEcran({ nom: 'file' }), []);

    return (
        <div style={styles.page}>
            <header style={styles.entete}>
                <button
                    type="button"
                    onClick={retourFile}
                    style={styles.marque}
                    title="Revenir à la file du jour"
                >
                    CRM SAV CBDOO
                </button>
                <button type="button" onClick={surDeconnexion} style={styles.boutonSecondaire}>
                    Se déconnecter
                </button>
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
                        surOuvrirFiche={ouvrirFiche}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'recherche' && (
                    <Recherche
                        surOuvrirFiche={ouvrirFiche}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'fiche' && (
                    <Fiche
                        clientId={ecran.clientId}
                        surRetour={() => setEcran({ nom: ecran.origine ?? 'file' })}
                        libelleRetour={ecran.origine === 'recherche'
                            ? '← Retour à la recherche'
                            : '← Retour à la file'}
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
        padding: '14px 24px', background: C.card,
        borderBottom: `1px solid ${C.line}`,
    },
    marque: {
        font: `600 16px ${font}`, color: C.forest, letterSpacing: '0.04em',
        background: 'transparent', border: 'none', padding: 0, cursor: 'pointer',
    },
    boutonSecondaire: {
        font: `14px ${font}`, color: C.soft, background: 'transparent',
        border: `1px solid ${C.line}`, borderRadius: 8,
        padding: '7px 14px', cursor: 'pointer',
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
