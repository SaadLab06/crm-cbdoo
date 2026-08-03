// Page d'accueil — volontairement VIDE.
//
// La file du jour, la recherche, la fiche client et les commandes sont
// l'etape 1. Cette page n'existe que pour prouver que la session tient et que
// la deconnexion fonctionne.
//
// Elle porte deja deux choses dont tous les ecrans de l'etape 1 auront besoin :
// l'ossature (en-tete + zone de contenu) et le bandeau de base injoignable.

import { C, font } from './palette.js';

/**
 * Bandeau de degradation. Persistant, non bloquant, sans terme technique.
 *
 * REGLE, valable pour tous les ecrans a venir : quand la base ne repond pas,
 * l'appli le DIT et laisse Jay circuler. Elle n'affiche jamais de fenetre
 * modale, jamais de message d'erreur technique, et surtout elle ne laisse
 * jamais croire qu'une liste vide signifie « aucun resultat » alors qu'elle
 * signifie « donnees indisponibles ». Ici la page est vide de toute facon,
 * mais le mecanisme doit exister avant l'etape 1.
 */
function BandeauBaseInjoignable({ surReessayer, enCours }) {
    return (
        <div style={styles.bandeau} role="status">
            <span>
                <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                L’application reste utilisable, mais aucune fiche ni commande ne
                s’affichera tant que la connexion n’est pas rétablie.
            </span>
            <button
                type="button"
                onClick={surReessayer}
                disabled={enCours}
                style={styles.boutonBandeau}
            >
                {enCours ? 'Vérification…' : 'Réessayer'}
            </button>
        </div>
    );
}

export default function Accueil({ baseJoignable, surReessayer, verificationEnCours, surDeconnexion }) {
    return (
        <div style={styles.page}>
            <header style={styles.entete}>
                <div style={styles.marque}>CRM SAV CBDOO</div>
                <button type="button" onClick={surDeconnexion} style={styles.boutonSecondaire}>
                    Se déconnecter
                </button>
            </header>

            {!baseJoignable && (
                <BandeauBaseInjoignable
                    surReessayer={surReessayer}
                    enCours={verificationEnCours}
                />
            )}

            <main style={styles.contenu}>
                <div style={styles.vide}>
                    <div style={styles.videTitre}>Vous êtes connecté.</div>
                    <div style={styles.videTexte}>
                        Les écrans de travail arriveront prochainement.
                    </div>
                </div>
            </main>
        </div>
    );
}

const styles = {
    page: {
        minHeight: '100vh',
        background: C.paper,
        font: `16px/1.5 ${font}`,
        color: C.ink,
        display: 'flex',
        flexDirection: 'column',
    },
    entete: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '14px 24px',
        background: C.card,
        borderBottom: `1px solid ${C.line}`,
    },
    marque: {
        color: C.forest,
        fontWeight: 600,
        letterSpacing: '0.04em',
    },
    boutonSecondaire: {
        font: `14px ${font}`,
        color: C.soft,
        background: 'transparent',
        border: `1px solid ${C.line}`,
        borderRadius: 8,
        padding: '7px 14px',
        cursor: 'pointer',
    },
    bandeau: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        flexWrap: 'wrap',
        background: C.amberBg,
        color: C.amber,
        borderBottom: '1px solid #E8D3AE',
        padding: '11px 24px',
        fontSize: 14,
    },
    boutonBandeau: {
        font: `600 13px ${font}`,
        color: C.amber,
        background: 'transparent',
        border: `1px solid ${C.amber}`,
        borderRadius: 8,
        padding: '6px 12px',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
    },
    contenu: {
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
    },
    vide: { textAlign: 'center' },
    videTitre: { color: C.ink, fontWeight: 600 },
    videTexte: { color: C.soft, fontSize: 14, marginTop: 6 },
};
