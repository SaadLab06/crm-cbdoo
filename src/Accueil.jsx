// Ossature de l'appli connectee : en-tete, bandeau de degradation, contenu.
//
// L'ecran affiche est decide ici, pas dans App.jsx : App tranche la SESSION,
// Accueil tranche la NAVIGATION. Deux questions differentes.
//
// Trois ecrans : la FILE DU JOUR — l'accueil —, la recherche, et la fiche.
// La recherche s'atteint depuis la file, jamais l'inverse : Jay commence sa
// journee par ce qu'il a a faire, pas devant un champ vide.
//
// Les six onglets hors perimetre du prototype — Mails, Regles SAV, Retours,
// Renvois, Chronopost, Avis — ne sont pas repris : ni visibles, ni vides.
// Ils appartiennent aux Lots 5, 6 et 7.

import { useCallback, useState } from 'react';
import { C, font } from './palette.js';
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
                        surChercher={() => setEcran({ nom: 'recherche' })}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}
                {ecran.nom === 'recherche' && (
                    <Recherche
                        surOuvrirFiche={ouvrirFiche}
                        surRetour={retourFile}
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
