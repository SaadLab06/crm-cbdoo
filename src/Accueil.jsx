// Ossature de l'appli connectee : en-tete, bandeau de degradation, contenu.
//
// L'ecran affiche est decide ici, pas dans App.jsx : App tranche la SESSION,
// Accueil tranche la NAVIGATION. Deux questions differentes.
//
// A l'etape 1, deux ecrans seulement : la recherche et la fiche. La file du
// jour viendra a l'etape 3 — elle serait vide aujourd'hui, la tache « Appeler
// le nouveau client » dependant du Lot 4.
//
// Les six onglets hors perimetre du prototype — Mails, Regles SAV, Retours,
// Renvois, Chronopost, Avis — ne sont pas repris : ni visibles, ni vides.
// Ils appartiennent aux Lots 5, 6 et 7.

import { useCallback, useState } from 'react';
import { C, font } from './palette.js';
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
    // null = ecran de recherche ; un identifiant = fiche de ce client.
    // Pas de routeur : deux ecrans, et l'URL n'a pas a etre partageable —
    // l'appli est mono-utilisateur et sert a un seul poste.
    const [ficheOuverte, setFicheOuverte] = useState(null);

    const surErreurDonnees = useCallback((err) => {
        if (err?.name === 'SessionExpiree') surSessionExpiree();
    }, [surSessionExpiree]);

    return (
        <div style={styles.page}>
            <header style={styles.entete}>
                <button
                    type="button"
                    onClick={() => setFicheOuverte(null)}
                    style={styles.marque}
                    title="Revenir à la recherche"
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

            <main style={styles.contenu}>
                {ficheOuverte === null
                    ? <Recherche
                        surOuvrirFiche={setFicheOuverte}
                        surErreurDonnees={surErreurDonnees}
                      />
                    : <Fiche
                        clientId={ficheOuverte}
                        surRetour={() => setFicheOuverte(null)}
                        surErreurDonnees={surErreurDonnees}
                      />}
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
